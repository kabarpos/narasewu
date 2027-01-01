import { describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { app } from '../../../app/server';
import { grantAdmin, signUp, type Persona } from '../../../app/tests/personas';
import { csrfHeaders, issueCsrf } from '../../../shared/security/tests/helpers';
import type { MediaItem } from '../contract';
import { processMediaImage } from '../server/processing';

async function pngBuffer(width = 800, height = 600): Promise<Buffer> {
  return sharp({
    create: { width, height, channels: 3, background: { r: 37, g: 99, b: 235 } },
  })
    .png()
    .toBuffer();
}

async function authedFormRequest(persona: Persona, method: string, pathname: string, form: FormData): Promise<Response> {
  const csrf = await issueCsrf(app, persona.cookie);
  return app.request(pathname, { method, headers: csrfHeaders(csrf), body: form });
}

async function authedRequest(persona: Persona, method: string, pathname: string, body?: unknown): Promise<Response> {
  const csrf = await issueCsrf(app, persona.cookie);
  return app.request(pathname, {
    method,
    headers: {
      ...csrfHeaders(csrf),
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function upload(persona: Persona, bytes: Buffer, name = 'photo.png', type = 'image/png'): Promise<MediaItem> {
  const form = new FormData();
  form.append('file', new File([new Uint8Array(bytes)], name, { type }));
  const response = await authedFormRequest(persona, 'POST', '/api/media', form);
  expect(response.status).toBe(201);
  const payload = (await response.json()) as { data: { media: MediaItem } };
  return payload.data.media;
}

describe('media capability', () => {
  it('requires a session for library and upload routes', async () => {
    expect((await app.request('/api/media')).status).toBe(401);

    const bootstrap = await issueCsrf(app);
    const form = new FormData();
    form.append('file', new File([new Uint8Array(await pngBuffer())], 'photo.png', { type: 'image/png' }));
    const response = await app.request('/api/media', {
      method: 'POST',
      headers: csrfHeaders(bootstrap),
      body: form,
    });
    expect(response.status).toBe(401);
  });

  it('uploads, processes variants, and serves only to its owner while unattached', async () => {
    const owner = await signUp();
    const media = await upload(owner, await pngBuffer());

    expect(media.width).toBe(800);
    expect(media.mimeType).toBe('image/webp');
    expect(media.sizes.medium?.width).toBe(768);
    expect(media.sizes.large).toBeUndefined();
    expect(media.url).toBe(`/api/media/${media.id}/original`);

    const ownList = await authedRequest(owner, 'GET', '/api/media');
    const ownPayload = (await ownList.json()) as { data: { items: MediaItem[]; usageBytes: number } };
    expect(ownPayload.data.items.some((item) => item.id === media.id)).toBe(true);
    expect(ownPayload.data.usageBytes).toBeGreaterThan(0);

    const ownFile = await authedRequest(owner, 'GET', `/api/media/${media.id}/thumb`);
    expect(ownFile.status).toBe(200);
    expect(ownFile.headers.get('content-type')).toContain('image/webp');
    expect(ownFile.headers.get('cache-control')).toContain('private');

    const patched = await authedRequest(owner, 'PATCH', `/api/media/${media.id}`, {
      altText: 'Blue rectangle',
      revision: media.revision,
    });
    expect(patched.status).toBe(200);
    const patchedPayload = (await patched.json()) as { data: { media: MediaItem } };
    expect(patchedPayload.data.media.altText).toBe('Blue rectangle');

    const stale = await authedRequest(owner, 'PATCH', `/api/media/${media.id}`, {
      altText: 'Stale alt',
      revision: media.revision,
    });
    expect(stale.status).toBe(409);
    const staleBody = (await stale.json()) as { code: string };
    expect(staleBody.code).toBe('STALE_REVISION');
  });

  it('hides another user\'s media entirely: list, detail, file, patch, and delete all miss', async () => {
    const owner = await signUp();
    const intruder = await signUp();
    const media = await upload(owner, await pngBuffer());

    const intruderList = await authedRequest(intruder, 'GET', '/api/media');
    const intruderPayload = (await intruderList.json()) as { data: { items: MediaItem[] } };
    expect(intruderPayload.data.items.some((item) => item.id === media.id)).toBe(false);

    expect((await authedRequest(intruder, 'GET', `/api/media/${media.id}`)).status).toBe(404);
    expect((await app.request(`/api/media/${media.id}/thumb`)).status).toBe(404);
    expect(
      (await authedRequest(intruder, 'PATCH', `/api/media/${media.id}`, { altText: 'Hijacked', revision: media.revision })).status,
    ).toBe(404);
    expect((await authedRequest(intruder, 'DELETE', `/api/media/${media.id}`)).status).toBe(404);

    const ownerStillSees = await authedRequest(owner, 'GET', `/api/media/${media.id}`);
    expect(ownerStillSees.status).toBe(200);
  });

  it('rejects spoofed image bytes and oversize uploads', async () => {
    const owner = await signUp();

    const form = new FormData();
    form.append('file', new File(['this is not an image'], 'fake.png', { type: 'image/png' }));
    const spoofed = await authedFormRequest(owner, 'POST', '/api/media', form);
    expect(spoofed.status).toBe(422);
    const spoofedBody = (await spoofed.json()) as { code: string };
    expect(spoofedBody.code).toBe('INVALID_FILE_TYPE');

    const oversizeBytes = Buffer.alloc(11 * 1024 * 1024);
    oversizeBytes.set([0x89, 0x50, 0x4e, 0x47]);
    const oversizeForm = new FormData();
    oversizeForm.append('file', new File([new Uint8Array(oversizeBytes)], 'huge.png', { type: 'image/png' }));
    const oversize = await authedFormRequest(owner, 'POST', '/api/media', oversizeForm);
    expect(oversize.status).toBe(413);
    const oversizeBody = (await oversize.json()) as { code: string };
    expect(oversizeBody.code).toBe('FILE_TOO_LARGE');

    const unitResult = await processMediaImage(await pngBuffer(10, 10), 'image/png', 16);
    expect(unitResult.status).toBe('too-large');
  });

  it('serves the file publicly once a published post references it', async () => {
    const owner = await signUp();
    grantAdmin(owner.id);
    const media = await upload(owner, await pngBuffer(320, 240));
    expect((await app.request(`/api/media/${media.id}/original`)).status).toBe(404);

    const slug = `media-post-${media.id.slice(0, 8)}`;
    const created = await authedRequest(owner, 'POST', '/api/blog', {
      title: 'Media Post',
      slug,
      excerpt: 'References an image',
      body: [{ type: 'paragraph', text: `Image ${media.id} inline` }],
      status: 'published',
    });
    expect(created.status).toBe(201);

    const anonymous = await app.request(`/api/media/${media.id}/original`);
    expect(anonymous.status).toBe(200);
    expect(anonymous.headers.get('cache-control')).toContain('public');
  });

  it('lets manage_all see every user\'s media in scope=all, and soft-deletes for the owner', async () => {
    const owner = await signUp();
    const admin = await signUp();
    grantAdmin(admin.id);
    const media = await upload(owner, await pngBuffer(320, 240));

    const allList = await authedRequest(admin, 'GET', '/api/media?scope=all');
    const allPayload = (await allList.json()) as { data: { items: MediaItem[] } };
    expect(allPayload.data.items.some((item) => item.id === media.id)).toBe(true);

    const removed = await authedRequest(owner, 'DELETE', `/api/media/${media.id}`);
    expect(removed.status).toBe(200);
    expect((await authedRequest(owner, 'GET', `/api/media/${media.id}`)).status).toBe(404);
    expect((await app.request(`/api/media/${media.id}/original`)).status).toBe(404);
  });

  it('replaces the file in place and reports post usages to the owner only', async () => {
    const owner = await signUp();
    grantAdmin(owner.id);
    const intruder = await signUp();
    const media = await upload(owner, await pngBuffer(800, 600));

    const replaceForm = new FormData();
    replaceForm.append('id', media.id);
    replaceForm.append('file', new File([new Uint8Array(await pngBuffer(400, 300))], 'smaller.png', { type: 'image/png' }));
    const replaced = await authedFormRequest(owner, 'POST', '/api/media/replace', replaceForm);
    expect(replaced.status).toBe(200);
    const replacedPayload = (await replaced.json()) as { data: { media: MediaItem } };
    expect(replacedPayload.data.media.id).toBe(media.id);
    expect(replacedPayload.data.media.width).toBe(400);
    expect(replacedPayload.data.media.revision).toBe(media.revision + 1);

    const intruderReplaceForm = new FormData();
    intruderReplaceForm.append('id', media.id);
    intruderReplaceForm.append('file', new File([new Uint8Array(await pngBuffer(10, 10))], 'evil.png', { type: 'image/png' }));
    const intruderReplace = await authedFormRequest(intruder, 'POST', '/api/media/replace', intruderReplaceForm);
    expect(intruderReplace.status).toBe(404);

    const slug = `usage-post-${media.id.slice(0, 8)}`;
    const created = await authedRequest(owner, 'POST', '/api/blog', {
      title: 'Usage Post',
      slug,
      excerpt: 'Uses the image',
      body: [{ type: 'paragraph', text: `Image ${media.id} inline` }],
      status: 'draft',
    });
    expect(created.status).toBe(201);

    const usagesResponse = await authedRequest(owner, 'GET', `/api/media/${media.id}/usages`);
    expect(usagesResponse.status).toBe(200);
    const usagesPayload = (await usagesResponse.json()) as { data: { usages: Array<{ slug: string; status: string }> } };
    expect(usagesPayload.data.usages).toEqual([{ postId: expect.any(String), slug, title: 'Usage Post', status: 'draft' }]);

    expect((await authedRequest(intruder, 'GET', `/api/media/${media.id}/usages`)).status).toBe(404);
  });
});
