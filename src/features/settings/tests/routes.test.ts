import { rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { app } from '../../../app/server';
import { grantAdmin, grantPermissions, signUp } from '../../../app/tests/personas';
import { csrfHeaders, issueCsrf } from '../../../shared/security/tests/helpers';
import type { Persona } from '../../../app/tests/personas';
import type { AdminSettingsSuccess, PublicSettingsSuccess, StaleSettingsError } from '../contract';

async function postBranding(actor: Persona | undefined, variant: string, file: File): Promise<Response> {
  const form = new FormData();
  form.append('file', file);
  const headers: Record<string, string> = {};
  if (actor) {
    const csrf = await issueCsrf(app, actor.cookie);
    Object.assign(headers, csrfHeaders(csrf));
  }
  return app.request(`/api/settings/admin/branding/${variant}`, { method: 'POST', headers, body: form });
}

const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNgYAAAAAMAASsJTYQAAAAASUVORK5CYII=',
  'base64',
);

async function putSettings(actor: Persona, body: unknown): Promise<Response> {
  const csrf = await issueCsrf(app, actor.cookie);
  return app.request('/api/settings/admin', {
    method: 'PUT',
    headers: { ...csrfHeaders(csrf), 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe('settings capability', () => {
  it('serves public defaults without a session, and only public keys', async () => {
    const response = await app.request('/api/settings');
    expect(response.status).toBe(200);
    const body = (await response.json()) as PublicSettingsSuccess;
    expect(body.success).toBe(true);
    expect(body.data.settings).toMatchObject({
      'site.name': 'Bunely Platform',
      'site.logo_light': '/nara.png',
      'site.logo_dark': '/nara.png',
      'site.favicon': '/nara.png',
      'seo.og_image': '',
      'site.language': 'id',
      'appearance.theme': 'light',
      'appearance.primary_color': '#000000',
      'contact.email': 'support@bunely.dev',
      'seo.title': 'Bunely — Universal Production Starter Kit',
    });
    expect(body.data.settings).not.toHaveProperty('site.logo');
    expect(body.data.settings).not.toHaveProperty('email.from_address');
    expect(body.data.settings).not.toHaveProperty('security.session_timeout');
    expect(body.data.settings).not.toHaveProperty('security.require_email_verification');
  });

  it('refuses the admin surface to anonymous and unprivileged accounts', async () => {
    expect((await app.request('/api/settings/admin')).status).toBe(401);

    const member = await signUp('Settings Member');
    expect((await app.request('/api/settings/admin', { headers: { Cookie: member.cookie } })).status).toBe(403);
    const denied = await putSettings(member, { entries: [{ key: 'site.name', revision: 1, value: 'Nope' }] });
    expect(denied.status).toBe(403);
  });

  it('lets a view-only account read every setting but not save', async () => {
    const viewer = await signUp('Settings Viewer');
    grantPermissions(viewer.id, ['settings.view']);

    const listed = await app.request('/api/settings/admin', { headers: { Cookie: viewer.cookie } });
    expect(listed.status).toBe(200);
    const body = (await listed.json()) as AdminSettingsSuccess;
    expect(body.data.settings).toHaveLength(18);
    expect(body.data.settings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ key: 'security.session_timeout', value: 86400 }),
        expect.objectContaining({ key: 'security.require_email_verification', value: false }),
        expect.objectContaining({ key: 'email.from_address', value: 'noreply@bunely.dev' }),
      ]),
    );

    const entry = body.data.settings.find((setting) => setting.key === 'site.name');
    const denied = await putSettings(viewer, { entries: [{ key: 'site.name', revision: entry?.revision, value: 'Nope' }] });
    expect(denied.status).toBe(403);
  });

  it('saves edits against their revision and refuses stale ones with the current settings', async () => {
    const admin = await signUp('Settings Administrator');
    grantAdmin(admin.id);

    const listed = await app.request('/api/settings/admin', { headers: { Cookie: admin.cookie } });
    const { settings } = ((await listed.json()) as AdminSettingsSuccess).data;
    const nameEntry = settings.find((setting) => setting.key === 'site.name');
    expect(nameEntry).toBeDefined();

    const saved = await putSettings(admin, {
      entries: [{ key: 'site.name', revision: nameEntry?.revision, value: 'Renamed Platform' }],
    });
    expect(saved.status).toBe(200);
    const savedBody = (await saved.json()) as AdminSettingsSuccess;
    expect(savedBody.data.settings.find((setting) => setting.key === 'site.name')).toMatchObject({
      value: 'Renamed Platform',
      revision: (nameEntry?.revision ?? 0) + 1,
    });

    const stale = await putSettings(admin, {
      entries: [{ key: 'site.name', revision: nameEntry?.revision, value: 'Stale Name' }],
    });
    expect(stale.status).toBe(409);
    const staleBody = (await stale.json()) as StaleSettingsError;
    expect(staleBody.success).toBe(false);
    expect(staleBody.code).toBe('STALE_REVISION');
    expect(staleBody.current.find((setting) => setting.key === 'site.name')?.value).toBe('Renamed Platform');
  });

  it('refuses invalid values and unknown keys', async () => {
    const admin = await signUp('Settings Validator');
    grantAdmin(admin.id);
    const listed = await app.request('/api/settings/admin', { headers: { Cookie: admin.cookie } });
    const { settings } = ((await listed.json()) as AdminSettingsSuccess).data;
    const revisionOf = (key: string): number => settings.find((setting) => setting.key === key)?.revision ?? 1;

    const badLanguage = await putSettings(admin, { entries: [{ key: 'site.language', revision: revisionOf('site.language'), value: 'fr' }] });
    expect(badLanguage.status).toBe(400);
    await expect(badLanguage.json()).resolves.toMatchObject({ success: false, code: 'VALIDATION_ERROR' });

    const badTimeout = await putSettings(admin, { entries: [{ key: 'security.session_timeout', revision: revisionOf('security.session_timeout'), value: 10 }] });
    expect(badTimeout.status).toBe(400);

    const unknownKey = await putSettings(admin, { entries: [{ key: 'nope.key', revision: 1, value: 'x' }] });
    expect(unknownKey.status).toBe(400);
  });

  it('refuses branding uploads to anonymous and unprivileged accounts', async () => {
    const file = new File([PNG_1X1], 'logo.png', { type: 'image/png' });
    expect([401, 403]).toContain((await postBranding(undefined, 'logo-light', file)).status);

    const member = await signUp('Branding Member');
    expect((await postBranding(member, 'logo-light', new File([PNG_1X1], 'logo.png', { type: 'image/png' }))).status).toBe(403);
  });

  it('stores an uploaded logo, applies it to its setting, and serves it publicly', async () => {
    const admin = await signUp('Branding Admin');
    grantAdmin(admin.id);

    const uploaded = await postBranding(admin, 'logo-light', new File([PNG_1X1], 'logo.png', { type: 'image/png' }));
    expect(uploaded.status).toBe(200);
    const body = (await uploaded.json()) as { success: boolean; data: { url: string; setting: { key: string; value: unknown } } };
    expect(body.data.url).toMatch(/^\/api\/settings\/branding\/logo-light\/[a-f0-9-]+\.webp$/i);
    expect(body.data.setting).toMatchObject({ key: 'site.logo_light', value: body.data.url });

    const served = await app.request(body.data.url);
    expect(served.status).toBe(200);
    expect(served.headers.get('content-type')).toBe('image/webp');

    const publicResponse = await app.request('/api/settings');
    const publicBody = (await publicResponse.json()) as PublicSettingsSuccess;
    expect(publicBody.data.settings['site.logo_light']).toBe(body.data.url);
  });

  it('refuses non-image uploads and refuses links as setting values', async () => {
    const admin = await signUp('Branding Validator');
    grantAdmin(admin.id);

    const badType = await postBranding(admin, 'logo-dark', new File(['not an image'], 'logo.txt', { type: 'text/plain' }));
    expect(badType.status).toBe(400);
    await expect(badType.json()).resolves.toMatchObject({ success: false, code: 'INVALID_FILE_TYPE' });

    const listed = await app.request('/api/settings/admin', { headers: { Cookie: admin.cookie } });
    const { settings } = ((await listed.json()) as AdminSettingsSuccess).data;
    const revision = settings.find((setting) => setting.key === 'site.logo_dark')?.revision ?? 1;
    const link = await putSettings(admin, {
      entries: [{ key: 'site.logo_dark', revision, value: 'https://example.com/logo.svg' }],
    });
    expect(link.status).toBe(400);
    await expect(link.json()).resolves.toMatchObject({ success: false, code: 'VALIDATION_ERROR' });
  });

  afterAll(async () => {
    await rm(resolve(process.cwd(), 'storage', 'branding'), { recursive: true, force: true });
  });
});
