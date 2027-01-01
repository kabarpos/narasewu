import { describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { app } from '../../../app/server';
import { grantAdmin, grantPermissions, signUp, type Persona } from '../../../app/tests/personas';
import { csrfHeaders, issueCsrf } from '../../../shared/security/tests/helpers';
import { env } from '../../../shared/config';
import type { MediaItem } from '../contract';
import { processMediaImage } from '../server/processing';

/** A signed-in account with the media permissions an admin would grant the role. */
async function member(): Promise<Persona> {
  const persona = await signUp();
  grantPermissions(persona.id, ['media.view', 'media.upload']);
  return persona;
}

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
    const owner = await member();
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
    const owner = await member();
    const intruder = await member();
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
    const owner = await member();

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
    const owner = await member();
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
    const owner = await member();
    const admin = await member();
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
    const owner = await member();
    grantAdmin(owner.id);
    const intruder = await member();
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

  it('refuses to delete media referenced by a post until the reference is gone', async () => {
    const owner = await member();
    grantAdmin(owner.id);
    const media = await upload(owner, await pngBuffer(320, 240));

    const created = await authedRequest(owner, 'POST', '/api/blog', {
      title: 'Using Media',
      slug: `using-media-${media.id.slice(0, 8)}`,
      excerpt: 'Uses it',
      body: [{ type: 'image', mediaId: media.id, alt: 'Blue rectangle', caption: '' }],
      status: 'draft',
    });
    expect(created.status).toBe(201);
    const postPayload = (await created.json()) as { data: { post: { id: string } } };

    const blocked = await authedRequest(owner, 'DELETE', `/api/media/${media.id}`);
    expect(blocked.status).toBe(409);
    const blockedBody = (await blocked.json()) as { code: string };
    expect(blockedBody.code).toBe('MEDIA_IN_USE');

    expect((await authedRequest(owner, 'DELETE', `/api/blog/${postPayload.data.post.id}`)).status).toBe(200);
    expect((await authedRequest(owner, 'DELETE', `/api/blog/${postPayload.data.post.id}/permanent`)).status).toBe(200);
    expect((await authedRequest(owner, 'DELETE', `/api/media/${media.id}`)).status).toBe(200);
  });

  it('enforces the per-user quota on upload with 413 QUOTA_EXCEEDED', async () => {
    const owner = await member();
    const originalQuota = env.MEDIA_USER_QUOTA_BYTES;
    env.MEDIA_USER_QUOTA_BYTES = 1;
    try {
      const form = new FormData();
      form.append('file', new File([new Uint8Array(await pngBuffer(320, 240))], 'photo.png', { type: 'image/png' }));
      const response = await authedFormRequest(owner, 'POST', '/api/media', form);
      expect(response.status).toBe(413);
      const body = (await response.json()) as { code: string };
      expect(body.code).toBe('QUOTA_EXCEEDED');
    } finally {
      env.MEDIA_USER_QUOTA_BYTES = originalQuota;
    }
  });

  it('moves media to trash, restores it, and purges only from trash', async () => {
    const owner = await member();
    const intruder = await member();
    const media = await upload(owner, await pngBuffer(320, 240));

    const activePurge = await authedRequest(owner, 'DELETE', `/api/media/${media.id}/permanent`);
    expect(activePurge.status).toBe(409);

    expect((await authedRequest(owner, 'DELETE', `/api/media/${media.id}`)).status).toBe(200);
    expect((await authedRequest(owner, 'GET', `/api/media/${media.id}`)).status).toBe(404);
    expect((await authedRequest(owner, 'GET', `/api/media/${media.id}/thumb`)).status).toBe(200);
    expect((await app.request(`/api/media/${media.id}/thumb`)).status).toBe(404);

    const trashPayload = (await (await authedRequest(owner, 'GET', '/api/media/trash')).json()) as {
      data: { items: MediaItem[] };
    };
    expect(trashPayload.data.items.some((item) => item.id === media.id)).toBe(true);
    const intruderTrash = (await (await authedRequest(intruder, 'GET', '/api/media/trash')).json()) as {
      data: { items: MediaItem[] };
    };
    expect(intruderTrash.data.items.some((item) => item.id === media.id)).toBe(false);
    expect((await authedRequest(intruder, 'POST', `/api/media/${media.id}/restore`, {})).status).toBe(404);

    expect((await authedRequest(owner, 'POST', `/api/media/${media.id}/restore`, {})).status).toBe(200);
    expect((await authedRequest(owner, 'GET', `/api/media/${media.id}`)).status).toBe(200);

    expect((await authedRequest(owner, 'DELETE', `/api/media/${media.id}`)).status).toBe(200);
    expect((await authedRequest(owner, 'DELETE', `/api/media/${media.id}/permanent`)).status).toBe(200);
    expect((await authedRequest(owner, 'GET', '/api/media/trash')).status).toBe(200);
    const afterPurge = (await (await authedRequest(owner, 'GET', '/api/media/trash')).json()) as {
      data: { items: MediaItem[] };
    };
    expect(afterPurge.data.items.some((item) => item.id === media.id)).toBe(false);
  });

  it('filters unused media and records uploads in the activity feed', async () => {
    const owner = await member();
    grantAdmin(owner.id);
    const used = await upload(owner, await pngBuffer(320, 240));
    const unusedMedia = await upload(owner, await pngBuffer(320, 240));

    const created = await authedRequest(owner, 'POST', '/api/blog', {
      title: 'Quota Reference',
      slug: `quota-reference-${used.id.slice(0, 8)}`,
      excerpt: 'Uses it',
      body: [{ type: 'image', mediaId: used.id, alt: 'Blue rectangle', caption: '' }],
      status: 'draft',
    });
    expect(created.status).toBe(201);

    const response = await authedRequest(owner, 'GET', '/api/media?unused=true&limit=50');
    expect(response.status).toBe(200);
    const payload = (await response.json()) as { data: { items: MediaItem[] } };
    expect(payload.data.items.some((item) => item.id === unusedMedia.id)).toBe(true);
    expect(payload.data.items.some((item) => item.id === used.id)).toBe(false);

    const feed = await authedRequest(owner, 'GET', '/api/activity?limit=50');
    expect(feed.status).toBe(200);
    const feedText = await feed.text();
    expect(feedText).toContain('media.uploaded');
    expect(feedText).toContain(owner.id);
  });

  it('stores video and audio originals by sniffed container and refuses garbage', async () => {
    const owner = await member();
    const intruder = await member();

    async function uploadRaw(bytes: Buffer, name: string, type: string): Promise<Response> {
      const form = new FormData();
      form.append('file', new File([new Uint8Array(bytes)], name, { type }));
      return authedFormRequest(owner, 'POST', '/api/media', form);
    }

    const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.alloc(64, 7)]);
    const videoResponse = await uploadRaw(mp4, 'clip.mp4', 'video/mp4');
    expect(videoResponse.status).toBe(201);
    const video = ((await videoResponse.json()) as { data: { media: MediaItem } }).data.media;
    expect(video.kind).toBe('video');
    expect(video.mimeType).toBe('video/mp4');
    expect(video.width).toBe(0);
    expect(video.sizes).toEqual({});
    expect(video.url).toBe(`/api/media/${video.id}/original`);

    const ownFile = await authedRequest(owner, 'GET', `/api/media/${video.id}/original`);
    expect(ownFile.status).toBe(200);
    expect(ownFile.headers.get('content-type')).toContain('video/mp4');
    expect((await authedRequest(intruder, 'GET', `/api/media/${video.id}/original`)).status).toBe(404);

    const mp3 = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(64, 3)]);
    const audioResponse = await uploadRaw(mp3, 'song.mp3', 'audio/mpeg');
    expect(audioResponse.status).toBe(201);
    const audio = ((await audioResponse.json()) as { data: { media: MediaItem } }).data.media;
    expect(audio.kind).toBe('audio');
    expect(audio.mimeType).toBe('audio/mpeg');

    const garbage = await uploadRaw(Buffer.from('definitely not media bytes'), 'clip2.mp4', 'video/mp4');
    expect(garbage.status).toBe(422);
    expect(((await garbage.json()) as { code: string }).code).toBe('INVALID_FILE_TYPE');

    const csrf = await issueCsrf(app, owner.cookie);
    const replaceForm = new FormData();
    replaceForm.append('id', video.id);
    replaceForm.append('file', new File([new Uint8Array(mp3)], 'song.mp3', { type: 'audio/mpeg' }));
    const mismatch = await app.request('/api/media/replace', {
      method: 'POST',
      headers: csrfHeaders(csrf),
      body: replaceForm,
    });
    expect(mismatch.status).toBe(422);
  });
});
