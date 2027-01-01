import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { app } from '../../../app/server';
import { grantAdmin, signUp } from '../../../app/tests/personas';
import { csrfHeaders, issueCsrf } from '../../../shared/security/tests/helpers';
import type { Persona } from '../../../app/tests/personas';
import type { BlogPost, BlogPostResponse } from '../contract';

function uniqueSlug(prefix: string): string {
  return `${prefix}-${randomUUID().slice(0, 8)}`;
}

const baseInput = (slug: string) => ({
  title: 'Hello Blog',
  slug,
  excerpt: 'A first post',
  body: [
    { type: 'paragraph' as const, text: 'First paragraph.' },
    { type: 'heading' as const, text: 'Section' },
    { type: 'list' as const, items: ['One', 'Two'] },
  ],
  status: 'draft' as const,
});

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

async function createAs(persona: Persona, slug: string, status: 'draft' | 'published' = 'draft'): Promise<BlogPost> {
  const response = await authedRequest(persona, 'POST', '/api/blog', { ...baseInput(slug), status });
  expect(response.status).toBe(201);
  const payload = (await response.json()) as Extract<BlogPostResponse, { success: true }>;
  return payload.data.post;
}

describe('blog capability', () => {
  it('refuses writes to anonymous and unprivileged accounts', async () => {
    const slug = uniqueSlug('anon');
    const bootstrap = await issueCsrf(app);
    const anonymous = await app.request('/api/blog', {
      method: 'POST',
      headers: { ...csrfHeaders(bootstrap), 'Content-Type': 'application/json' },
      body: JSON.stringify(baseInput(slug)),
    });
    expect(anonymous.status).toBe(401);

    const plain = await signUp();
    const forbidden = await authedRequest(plain, 'POST', '/api/blog', baseInput(slug));
    expect(forbidden.status).toBe(403);
  });

  it('keeps drafts invisible publicly and publishes through a revision-checked edit', async () => {
    const admin = await signUp();
    grantAdmin(admin.id);
    const slug = uniqueSlug('draft-post');
    const draft = await createAs(admin, slug);

    const publicView = await app.request(`/api/blog/by-slug/${slug}`);
    expect(publicView.status).toBe(404);

    const publicList = await app.request('/api/blog?status=published');
    const listPayload = (await publicList.json()) as { data: { posts: BlogPost[] } };
    expect(listPayload.data.posts.some((post) => post.id === draft.id)).toBe(false);

    const published = await authedRequest(admin, 'PUT', `/api/blog/${draft.id}`, {
      ...baseInput(slug),
      status: 'published',
      revision: draft.revision,
    });
    expect(published.status).toBe(200);
    const publishedPayload = (await published.json()) as Extract<BlogPostResponse, { success: true }>;
    const saved = publishedPayload.data.post;
    expect(saved.status).toBe('published');
    expect(saved.revision).toBe(draft.revision + 1);
    expect(saved.publishedAt).not.toBeNull();

    const nowPublic = await app.request(`/api/blog/by-slug/${slug}`);
    expect(nowPublic.status).toBe(200);
    const publicPayload = (await nowPublic.json()) as Extract<BlogPostResponse, { success: true }>;
    const nowPost = publicPayload.data.post;
    expect(nowPost.id).toBe(draft.id);
  });

  it('refuses a stale revision with the current post and a duplicate slug', async () => {
    const admin = await signUp();
    grantAdmin(admin.id);
    const slug = uniqueSlug('stale-post');
    const draft = await createAs(admin, slug);

    const firstSave = await authedRequest(admin, 'PUT', `/api/blog/${draft.id}`, {
      ...baseInput(slug),
      title: 'First Save',
      revision: draft.revision,
    });
    expect(firstSave.status).toBe(200);

    const stale = await authedRequest(admin, 'PUT', `/api/blog/${draft.id}`, {
      ...baseInput(slug),
      title: 'Second Save',
      revision: draft.revision,
    });
    expect(stale.status).toBe(409);
    const staleBody = (await stale.json()) as { code: string; current: BlogPost };
    expect(staleBody.code).toBe('STALE_REVISION');
    expect(staleBody.current.title).toBe('First Save');
    expect(staleBody.current.revision).toBe(draft.revision + 1);

    const duplicate = await authedRequest(admin, 'POST', '/api/blog', baseInput(slug));
    expect(duplicate.status).toBe(409);
    const duplicateBody = (await duplicate.json()) as { code: string };
    expect(duplicateBody.code).toBe('SLUG_TAKEN');
  });

  it('validates slug shape and deletes through the admin surface', async () => {
    const admin = await signUp();
    grantAdmin(admin.id);

    const invalid = await authedRequest(admin, 'POST', '/api/blog', { ...baseInput('Bad Slug!') });
    expect(invalid.status).toBe(422);

    const slug = uniqueSlug('delete-post');
    const post = await createAs(admin, slug);
    const removed = await authedRequest(admin, 'DELETE', `/api/blog/${post.id}`);
    expect(removed.status).toBe(200);

    const gone = await authedRequest(admin, 'GET', `/api/blog/${post.id}`);
    expect(gone.status).toBe(404);
  });

  it('serves dynamic sitemap, feed, and llms.txt from published posts', async () => {
    const admin = await signUp();
    grantAdmin(admin.id);
    const slug = uniqueSlug('discovery-post');
    await createAs(admin, slug, 'published');

    const sitemap = await app.request('/sitemap.xml');
    expect(sitemap.status).toBe(200);
    expect(sitemap.headers.get('content-type')).toContain('application/xml');
    const sitemapBody = await sitemap.text();
    expect(sitemapBody).toContain(`/blog/${slug}`);
    expect(sitemapBody).toContain('<lastmod>');

    const feed = await app.request('/feed.xml');
    expect(feed.status).toBe(200);
    expect(feed.headers.get('content-type')).toContain('application/rss+xml');
    const feedBody = await feed.text();
    expect(feedBody).toContain(`/blog/${slug}`);
    expect(feedBody).toContain('<pubDate>');

    const llms = await app.request('/llms.txt');
    expect(llms.status).toBe(200);
    expect(llms.headers.get('content-type')).toContain('text/plain');
    expect(await llms.text()).toContain(`/blog/${slug}`);
  });

  it('marks app and auth surfaces noindex', async () => {
    for (const pathname of ['/dashboard', '/manage/blog', '/login']) {
      const response = await app.request(pathname);
      expect(response.headers.get('x-robots-tag')).toContain('noindex');
    }
    const home = await app.request('/');
    expect(home.headers.get('x-robots-tag') ?? '').not.toContain('noindex');
  });

  it('removes every blog surface while the module is disabled, and restores it when re-enabled', async () => {
    const admin = await signUp();
    grantAdmin(admin.id);
    const slug = uniqueSlug('module-post');
    const post = await createAs(admin, slug, 'published');
    expect((await app.request(`/api/blog/by-slug/${slug}`)).status).toBe(200);

    async function setBlogEnabled(enabled: boolean): Promise<void> {
      const listResponse = await authedRequest(admin, 'GET', '/api/settings/admin');
      const listPayload = (await listResponse.json()) as {
        data: { settings: Array<{ key: string; revision: number } > };
      };
      const entry = listPayload.data.settings.find((setting) => setting.key === 'modules.blog_enabled');
      if (!entry) throw new Error('modules.blog_enabled entry missing from admin settings');
      const saveResponse = await authedRequest(admin, 'PUT', '/api/settings/admin', {
        entries: [{ key: 'modules.blog_enabled', revision: entry.revision, value: enabled }],
      });
      expect(saveResponse.status).toBe(200);
    }

    await setBlogEnabled(false);

    const publicList = await app.request('/api/blog');
    expect(publicList.status).toBe(404);
    const disabledBody = (await publicList.json()) as { code: string };
    expect(disabledBody.code).toBe('MODULE_DISABLED');
    expect((await app.request(`/api/blog/by-slug/${slug}`)).status).toBe(404);
    const adminCreate = await authedRequest(admin, 'POST', '/api/blog', baseInput(uniqueSlug('while-off')));
    expect(adminCreate.status).toBe(404);
    const adminRead = await authedRequest(admin, 'GET', `/api/blog/${post.id}`);
    expect(adminRead.status).toBe(404);

    await setBlogEnabled(true);
    expect((await app.request(`/api/blog/by-slug/${slug}`)).status).toBe(200);
  });
});
