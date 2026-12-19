import { describe, expect, it } from 'vitest';
import { app } from '../../../app/server';
import { grantAdmin, grantPermissions, signUp } from '../../../app/tests/personas';
import { csrfHeaders, issueCsrf } from '../../../shared/security/tests/helpers';
import type { Persona } from '../../../app/tests/personas';
import type { AdminSettingsSuccess, PublicSettingsSuccess, StaleSettingsError } from '../contract';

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
      'site.language': 'id',
      'appearance.theme': 'light',
      'appearance.primary_color': '#000000',
      'contact.email': 'support@bunely.dev',
      'seo.title': 'Bunely — Universal Production Starter Kit',
    });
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
    expect(body.data.settings).toHaveLength(16);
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
});
