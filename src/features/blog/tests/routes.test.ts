import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { app } from '../../../app/server';
import { grantAdmin, grantPermissions, signUp } from '../../../app/tests/personas';
import { csrfHeaders, issueCsrf } from '../../../shared/security/tests/helpers';
import type { Persona } from '../../../app/tests/personas';
import type { BlogPost, BlogPostResponse } from '../contract';
import { promoteDueScheduledPosts } from '../server/repository';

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

async function uploadMedia(persona: Persona, width = 800, height = 600): Promise<{ id: string }> {
  const bytes = await sharp({
    create: { width, height, channels: 3, background: { r: 37, g: 99, b: 235 } },
  })
    .png()
    .toBuffer();
  const csrf = await issueCsrf(app, persona.cookie);
  const form = new FormData();
  form.append('file', new File([new Uint8Array(bytes)], 'cover.png', { type: 'image/png' }));
  const response = await app.request('/api/media', { method: 'POST', headers: csrfHeaders(csrf), body: form });
  expect(response.status).toBe(201);
  const payload = (await response.json()) as { data: { media: { id: string } } };
  return payload.data.media;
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
    const trashed = await authedRequest(admin, 'DELETE', `/api/blog/${post.id}`);
    expect(trashed.status).toBe(200);

    const inTrash = await authedRequest(admin, 'GET', `/api/blog/${post.id}`);
    expect(inTrash.status).toBe(200);
    const trashedPayload = (await inTrash.json()) as { data: { post: BlogPost } };
    expect(trashedPayload.data.post.status).toBe('trashed');

    const removed = await authedRequest(admin, 'DELETE', `/api/blog/${post.id}/permanent`);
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

    const catalogWhileOff = await authedRequest(admin, 'GET', '/api/roles/permissions');
    expect(catalogWhileOff.status).toBe(200);
    const catalogOffData = ((await catalogWhileOff.json()) as { data: Record<string, unknown> }).data;
    expect(catalogOffData.blog).toBeUndefined();
    expect(catalogOffData.roles).toBeDefined();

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

    const catalogWhileOn = await authedRequest(admin, 'GET', '/api/roles/permissions');
    const catalogOnData = ((await catalogWhileOn.json()) as { data: Record<string, unknown> }).data;
    expect(Array.isArray(catalogOnData.blog)).toBe(true);
  });

  it('supports categories, tags, cover, sticky ordering, and auto excerpt', async () => {
    const admin = await signUp();
    grantAdmin(admin.id);

    const categoryResponse = await authedRequest(admin, 'POST', '/api/blog/admin/categories', {
      name: 'Tech News',
      description: 'All the tech',
    });
    expect(categoryResponse.status).toBe(201);
    const categoryPayload = (await categoryResponse.json()) as { data: { category: { id: string; slug: string } } };
    expect(categoryPayload.data.category.slug).toBe('tech-news');
    const duplicateCategory = await authedRequest(admin, 'POST', '/api/blog/admin/categories', { name: 'Tech News' });
    expect(duplicateCategory.status).toBe(409);

    const tagResponse = await authedRequest(admin, 'POST', '/api/blog/admin/tags', { name: 'AI' });
    expect(tagResponse.status).toBe(201);
    const tagPayload = (await tagResponse.json()) as { data: { tag: { id: string; slug: string } } };
    expect(tagPayload.data.tag.slug).toBe('ai');

    const cover = await uploadMedia(admin);
    const slug = uniqueSlug('taxonomy-post');
    const created = await authedRequest(admin, 'POST', '/api/blog', {
      ...baseInput(slug),
      excerpt: '',
      status: 'published',
      coverMediaId: cover.id,
      sticky: true,
      categoryIds: [categoryPayload.data.category.id],
      tagIds: [tagPayload.data.tag.id],
    });
    expect(created.status).toBe(201);
    const createdPayload = (await created.json()) as { data: { post: BlogPost } };
    const post = createdPayload.data.post;
    expect(post.excerpt).toBe('First paragraph.');
    expect(post.sticky).toBe(true);
    expect(post.coverMediaId).toBe(cover.id);
    expect(post.coverUrl).toContain(`/api/media/${cover.id}/medium`);
    expect(post.categories).toEqual([{ id: categoryPayload.data.category.id, name: 'Tech News', slug: 'tech-news' }]);
    expect(post.tags).toEqual([{ id: tagPayload.data.tag.id, name: 'AI', slug: 'ai' }]);

    const stranger = await signUp();
    grantPermissions(stranger.id, ['blog.create', 'blog.view']);
    const foreignCover = await authedRequest(stranger, 'POST', '/api/blog', {
      ...baseInput(uniqueSlug('foreign-cover')),
      coverMediaId: cover.id,
    });
    expect(foreignCover.status).toBe(422);

    const unknownCategory = await authedRequest(admin, 'POST', '/api/blog', {
      ...baseInput(uniqueSlug('bad-category')),
      categoryIds: ['missing-category-id'],
    });
    expect(unknownCategory.status).toBe(422);

    const otherSlug = uniqueSlug('plain-post');
    await createAs(admin, otherSlug, 'published');
    const publicList = await app.request('/api/blog?status=published&limit=100');
    const publicPayload = (await publicList.json()) as { data: { posts: BlogPost[] } };
    expect(publicPayload.data.posts[0]?.id).toBe(post.id);

    const archive = await app.request('/api/blog/category/tech-news');
    expect(archive.status).toBe(200);
    const archivePayload = (await archive.json()) as { data: { posts: BlogPost[] } };
    expect(archivePayload.data.posts.some((candidate) => candidate.id === post.id)).toBe(true);
    expect((await app.request('/api/blog/category/nope')).status).toBe(404);

    const categoriesResponse = await app.request('/api/blog/categories');
    const categoriesPayload = (await categoriesResponse.json()) as {
      data: { categories: Array<{ slug: string; publishedCount: number }> };
    };
    expect(categoriesPayload.data.categories).toContainEqual(
      expect.objectContaining({ slug: 'tech-news', publishedCount: expect.any(Number) }),
    );
  });

  it('promotes scheduled posts, trashes and restores, restores revisions, and round-trips autosave', async () => {
    const admin = await signUp();
    grantAdmin(admin.id);
    const future = Math.floor(Date.now() / 1000) + 3600;
    const slug = uniqueSlug('scheduled-post');
    const scheduledResponse = await authedRequest(admin, 'POST', '/api/blog', {
      ...baseInput(slug),
      status: 'scheduled',
      scheduledAt: future,
    });
    expect(scheduledResponse.status).toBe(201);
    const scheduledPayload = (await scheduledResponse.json()) as { data: { post: BlogPost } };
    const scheduled = scheduledPayload.data.post;
    expect(scheduled.status).toBe('scheduled');
    expect(scheduled.publishedAt).toBe(future);
    expect((await app.request(`/api/blog/by-slug/${slug}`)).status).toBe(404);

    expect(promoteDueScheduledPosts(future + 60)).toContain(slug);
    expect((await app.request(`/api/blog/by-slug/${slug}`)).status).toBe(200);

    const renamed = await authedRequest(admin, 'PUT', `/api/blog/${scheduled.id}`, {
      ...baseInput(slug),
      title: 'Renamed Title',
      status: 'published',
      revision: scheduled.revision,
    });
    expect(renamed.status).toBe(200);

    const revisionsResponse = await authedRequest(admin, 'GET', `/api/blog/${scheduled.id}/revisions`);
    const revisionsPayload = (await revisionsResponse.json()) as {
      data: { revisions: Array<{ id: string; revision: number; title: string }> };
    };
    expect(revisionsPayload.data.revisions.length).toBeGreaterThanOrEqual(2);
    const firstRevision = revisionsPayload.data.revisions[revisionsPayload.data.revisions.length - 1];
    if (!firstRevision) throw new Error('first revision missing');
    expect(firstRevision.title).toBe('Hello Blog');

    const currentResponse = await authedRequest(admin, 'GET', `/api/blog/${scheduled.id}`);
    const currentPost = ((await currentResponse.json()) as { data: { post: BlogPost } }).data.post;
    const restored = await authedRequest(admin, 'POST', `/api/blog/${scheduled.id}/revisions/${firstRevision.id}/restore`, {
      revision: currentPost.revision,
    });
    expect(restored.status).toBe(200);
    const restoredPayload = (await restored.json()) as { data: { post: BlogPost } };
    expect(restoredPayload.data.post.title).toBe('Hello Blog');

    const autosaveResponse = await authedRequest(admin, 'PUT', `/api/blog/${scheduled.id}/autosave`, {
      ...baseInput(slug),
      title: 'Autosaved Title',
      status: 'published',
      sticky: false,
      categoryIds: [],
      tagIds: [],
    });
    expect(autosaveResponse.status).toBe(200);
    const autosavePayload = (await autosaveResponse.json()) as { data: { autosave: { title: string } | null } };
    expect(autosavePayload.data.autosave?.title).toBe('Autosaved Title');

    const saved = await authedRequest(admin, 'PUT', `/api/blog/${scheduled.id}`, {
      ...baseInput(slug),
      title: 'Final Title',
      status: 'published',
      revision: restoredPayload.data.post.revision,
    });
    expect(saved.status).toBe(200);
    const afterSave = await authedRequest(admin, 'GET', `/api/blog/${scheduled.id}/autosave`);
    const afterSavePayload = (await afterSave.json()) as { data: { autosave: unknown } };
    expect(afterSavePayload.data.autosave).toBeNull();

    const trashed = await authedRequest(admin, 'DELETE', `/api/blog/${scheduled.id}`);
    expect(trashed.status).toBe(200);
    expect((await app.request(`/api/blog/by-slug/${slug}`)).status).toBe(404);
    const restoredPost = await authedRequest(admin, 'POST', `/api/blog/${scheduled.id}/restore`, {});
    expect(restoredPost.status).toBe(200);
    expect((await app.request(`/api/blog/by-slug/${slug}`)).status).toBe(200);
  });

  it('filters the public list by author', async () => {
    const first = await signUp();
    grantAdmin(first.id);
    const second = await signUp();
    grantAdmin(second.id);
    const firstSlug = uniqueSlug('author-one');
    const secondSlug = uniqueSlug('author-two');
    await createAs(first, firstSlug, 'published');
    await createAs(second, secondSlug, 'published');

    const response = await app.request(`/api/blog?authorId=${first.id}&limit=50`);
    expect(response.status).toBe(200);
    const payload = (await response.json()) as { data: { posts: BlogPost[] } };
    expect(payload.data.posts.map((item) => item.slug)).toEqual([firstSlug]);
  });

  it('limits edit-own accounts to their own posts and requires the publish permission', async () => {
    const owner = await signUp();
    grantPermissions(owner.id, ['blog.view', 'blog.create', 'blog.edit-own']);
    const other = await signUp();
    grantPermissions(other.id, ['blog.view', 'blog.create', 'blog.edit-own', 'blog.publish']);

    const ownPost = await createAs(owner, uniqueSlug('own'), 'draft');
    const otherPost = await createAs(other, uniqueSlug('other'), 'published');

    const publishCreate = await authedRequest(owner, 'POST', '/api/blog', {
      ...baseInput(uniqueSlug('try-publish')),
      status: 'published',
    });
    expect(publishCreate.status).toBe(422);
    expect(((await publishCreate.json()) as { code: string }).code).toBe('VALIDATION_ERROR');

    const editOther = await authedRequest(owner, 'PUT', `/api/blog/${otherPost.id}`, {
      ...baseInput(otherPost.slug),
      title: 'Hijacked',
      status: 'published',
      revision: otherPost.revision,
    });
    expect(editOther.status).toBe(403);
    expect(((await editOther.json()) as { code: string }).code).toBe('FORBIDDEN');

    const editOwn = await authedRequest(owner, 'PUT', `/api/blog/${ownPost.id}`, {
      ...baseInput(ownPost.slug),
      title: 'Own Edited',
      status: 'draft',
      revision: ownPost.revision,
    });
    expect(editOwn.status).toBe(200);

    const publishOwn = await authedRequest(owner, 'PUT', `/api/blog/${ownPost.id}`, {
      ...baseInput(ownPost.slug),
      title: 'Own Edited',
      status: 'published',
      revision: ownPost.revision + 1,
    });
    expect(publishOwn.status).toBe(422);
  });

  it('clones a post as a new draft and applies bulk actions per post', async () => {
    const admin = await signUp();
    grantAdmin(admin.id);
    const slug = uniqueSlug('clone-source');
    const source = await createAs(admin, slug, 'published');

    const clonedResponse = await authedRequest(admin, 'POST', `/api/blog/${source.id}/clone`, {});
    expect(clonedResponse.status).toBe(201);
    const cloned = ((await clonedResponse.json()) as { data: { post: BlogPost } }).data.post;
    expect(cloned.status).toBe('draft');
    expect(cloned.slug).toBe(`${slug}-copy`);
    expect(cloned.title).toContain('(copy)');
    expect(cloned.revision).toBe(1);
    expect(cloned.authorId).toBe(admin.id);

    const secondCloneResponse = await authedRequest(admin, 'POST', `/api/blog/${source.id}/clone`, {});
    expect(secondCloneResponse.status).toBe(201);
    const secondClone = ((await secondCloneResponse.json()) as { data: { post: BlogPost } }).data.post;
    expect(secondClone.slug).toBe(`${slug}-copy-2`);

    interface BulkPayload {
      data: { results: Array<{ id: string; success: boolean; code: string }> };
    }
    const published = (await (await authedRequest(admin, 'POST', '/api/blog/bulk', { ids: [cloned.id], action: 'publish' })).json()) as BulkPayload;
    expect(published.data.results).toEqual([{ id: cloned.id, success: true, code: 'OK' }]);
    expect((await app.request(`/api/blog/by-slug/${cloned.slug}`)).status).toBe(200);

    const archived = (await (await authedRequest(admin, 'POST', '/api/blog/bulk', { ids: [cloned.id, 'missing-id'], action: 'archive' })).json()) as BulkPayload;
    expect(archived.data.results).toEqual([
      { id: cloned.id, success: true, code: 'OK' },
      { id: 'missing-id', success: false, code: 'NOT_FOUND' },
    ]);
    expect((await app.request(`/api/blog/by-slug/${cloned.slug}`)).status).toBe(404);

    const trashed = (await (await authedRequest(admin, 'POST', '/api/blog/bulk', { ids: [cloned.id], action: 'trash' })).json()) as BulkPayload;
    expect(trashed.data.results[0]?.success).toBe(true);

    const feed = await authedRequest(admin, 'GET', '/api/activity?limit=50');
    expect(feed.status).toBe(200);
    expect(await feed.text()).toContain('blog.published');
  });

  it('moderates public comments: pending first, approval publishes, replies nest one level', async () => {
    const admin = await signUp();
    grantAdmin(admin.id);
    const slug = uniqueSlug('commented');
    await createAs(admin, slug, 'published');
    const draftSlug = uniqueSlug('comment-draft');
    await createAs(admin, draftSlug, 'draft');

    async function submitComment(
      targetSlug: string,
      input: Record<string, unknown>,
    ): Promise<Response> {
      const bootstrap = await issueCsrf(app);
      return app.request(`/api/blog/by-slug/${targetSlug}/comments`, {
        method: 'POST',
        headers: csrfHeaders(bootstrap, {
          'Content-Type': 'application/json',
          'x-forwarded-for': '203.0.113.1',
        }),
        body: JSON.stringify(input),
      });
    }

    async function pendingTotal(): Promise<number> {
      const response = await authedRequest(admin, 'GET', '/api/blog/admin/comments?status=pending&limit=100');
      const payload = (await response.json()) as { data: { total: number } };
      return payload.data.total;
    }

    const submitted = await submitComment(slug, {
      name: 'Reader One',
      email: 'reader@example.com',
      body: 'First thought',
    });
    expect(submitted.status).toBe(201);
    const submittedBody = (await submitted.json()) as { data: { comment: { id: string; status: string } } };
    expect(submittedBody.data.comment.status).toBe('pending');
    const commentId = submittedBody.data.comment.id;

    const hidden = await app.request(`/api/blog/by-slug/${slug}/comments`);
    expect(((await hidden.json()) as { data: { comments: unknown[] } }).data.comments).toEqual([]);

    const replySubmitted = await submitComment(slug, {
      name: 'Reader Two',
      body: 'Nested reply',
      parentId: commentId,
    });
    expect(replySubmitted.status).toBe(201);
    const replyId = ((await replySubmitted.json()) as { data: { comment: { id: string } } }).data.comment.id;

    const depthTwo = await submitComment(slug, { name: 'Reader Three', body: 'Too deep', parentId: replyId });
    expect(depthTwo.status).toBe(422);

    const pendingBeforeHoneypot = await pendingTotal();
    const honeypot = await submitComment(slug, {
      name: 'Bot',
      body: 'Buy things',
      website: 'https://spam.example',
    });
    expect(honeypot.status).toBe(201);
    expect(await pendingTotal()).toBe(pendingBeforeHoneypot);

    const draftSubmit = await submitComment(draftSlug, { name: 'Reader One', body: 'Too early' });
    expect(draftSubmit.status).toBe(404);

    for (const id of [commentId, replyId]) {
      const approved = await authedRequest(admin, 'PATCH', `/api/blog/admin/comments/${id}`, { status: 'approved' });
      expect(approved.status).toBe(200);
    }

    const publicResponse = await app.request(`/api/blog/by-slug/${slug}/comments`);
    const publicText = await publicResponse.clone().text();
    expect(publicText).not.toContain('reader@example.com');
    const threads = ((await publicResponse.json()) as {
      data: { comments: Array<{ body: string; replies: Array<{ body: string }> }> };
    }).data.comments;
    expect(threads).toHaveLength(1);
    expect(threads[0]?.body).toBe('First thought');
    expect(threads[0]?.replies.map((reply) => reply.body)).toEqual(['Nested reply']);

    const spammed = await authedRequest(admin, 'PATCH', `/api/blog/admin/comments/${commentId}`, { status: 'spam' });
    expect(spammed.status).toBe(200);
    const afterSpam = ((await (await app.request(`/api/blog/by-slug/${slug}/comments`)).json()) as {
      data: { comments: Array<{ body: string }> };
    }).data.comments;
    expect(afterSpam.map((comment) => comment.body)).toEqual(['Nested reply']);

    const deleted = await authedRequest(admin, 'DELETE', `/api/blog/admin/comments/${replyId}`);
    expect(deleted.status).toBe(200);
    const afterDelete = ((await (await app.request(`/api/blog/by-slug/${slug}/comments`)).json()) as {
      data: { comments: unknown[] };
    }).data.comments;
    expect(afterDelete).toEqual([]);
  });

  it('rate-limits public comment submissions per source', async () => {
    const admin = await signUp();
    grantAdmin(admin.id);
    const slug = uniqueSlug('rate-limited');
    await createAs(admin, slug, 'published');

    async function submitFrom(source: string): Promise<Response> {
      const bootstrap = await issueCsrf(app);
      return app.request(`/api/blog/by-slug/${slug}/comments`, {
        method: 'POST',
        headers: csrfHeaders(bootstrap, { 'Content-Type': 'application/json', 'x-forwarded-for': source }),
        body: JSON.stringify({ name: 'Chatty', body: 'Hello again' }),
      });
    }

    for (let attempt = 0; attempt < 5; attempt += 1) {
      expect((await submitFrom('203.0.113.9')).status).toBe(201);
    }
    const limited = await submitFrom('203.0.113.9');
    expect(limited.status).toBe(429);
    expect(((await limited.json()) as { code: string }).code).toBe('RATE_LIMITED');
    expect((await submitFrom('203.0.113.10')).status).toBe(201);
  });

  it('accepts YouTube and Vimeo embeds and refuses other providers', async () => {
    const admin = await signUp();
    grantAdmin(admin.id);

    const valid = await authedRequest(admin, 'POST', '/api/blog', {
      ...baseInput(uniqueSlug('embed-ok')),
      body: [
        { type: 'paragraph', text: 'Watch this.' },
        { type: 'embed', url: 'https://www.youtube.com/watch?v=abc123XYZ', title: 'Demo' },
      ],
      status: 'published',
    });
    expect(valid.status).toBe(201);

    const invalid = await authedRequest(admin, 'POST', '/api/blog', {
      ...baseInput(uniqueSlug('embed-bad')),
      body: [{ type: 'embed', url: 'https://example.com/video/1', title: '' }],
      status: 'draft',
    });
    expect(invalid.status).toBe(422);
  });

  it('hides a disabled excerpt from public responses but keeps it for editors', async () => {
    const admin = await signUp();
    grantAdmin(admin.id);
    const slug = uniqueSlug('hidden-excerpt');

    const created = await authedRequest(admin, 'POST', '/api/blog', {
      ...baseInput(slug),
      excerpt: 'Secret summary text',
      showExcerpt: false,
      status: 'published',
    });
    expect(created.status).toBe(201);
    const createdPost = ((await created.json()) as { data: { post: BlogPost } }).data.post;
    expect(createdPost.excerpt).toBe('Secret summary text');

    const publicPost = ((await (await app.request(`/api/blog/by-slug/${slug}`)).json()) as {
      data: { post: BlogPost };
    }).data.post;
    expect(publicPost.showExcerpt).toBe(false);
    expect(publicPost.excerpt).toBe('');

    const publicList = ((await (await app.request('/api/blog?limit=50')).json()) as {
      data: { posts: BlogPost[] };
    }).data.posts.find((post) => post.slug === slug);
    expect(publicList?.excerpt).toBe('');

    const editorView = ((await (await authedRequest(admin, 'GET', `/api/blog/${createdPost.id}`)).json()) as {
      data: { post: BlogPost };
    }).data.post;
    expect(editorView.excerpt).toBe('Secret summary text');

    const shown = await authedRequest(admin, 'PUT', `/api/blog/${createdPost.id}`, {
      ...baseInput(slug),
      excerpt: 'Secret summary text',
      showExcerpt: true,
      status: 'published',
      revision: createdPost.revision,
    });
    expect(shown.status).toBe(200);
    const publicAgain = ((await (await app.request(`/api/blog/by-slug/${slug}`)).json()) as {
      data: { post: BlogPost };
    }).data.post;
    expect(publicAgain.excerpt).toBe('Secret summary text');
  });
});
