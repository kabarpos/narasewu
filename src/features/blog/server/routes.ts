import { createHash } from 'node:crypto';
import { getCookie } from 'hono/cookie';
import { Hono, type Context } from 'hono';
import {
  BLOG_MODULE_DISABLED,
  BLOG_NOT_FOUND,
  BLOG_SLUG_TAKEN,
  BLOG_STALE_REVISION,
  blogAutosaveSchema,
  blogBulkSchema,
  blogCommentCreateSchema,
  blogCommentModerateSchema,
  blogCommentQuerySchema,
  blogCategoryCreateSchema,
  blogCategoryUpdateSchema,
  blogPostCreateSchema,
  blogPostUpdateSchema,
  blogRevisionRestoreSchema,
  blogQuerySchema,
  blogSlugSchema,
  blogTagCreateSchema,
  blogTagUpdateSchema,
  type BlogBlock,
  type BlogCategoryListSuccess,
  type BlogCategorySuccess,
  type BlogDeletedSuccess,
  type BlogListSuccess,
  type BlogPost,
  type BlogPostSuccess,
  type BlogStatus,
  type BlogTagListSuccess,
  type BlogTagSuccess,
  type BlogAutosaveResponse,
  type StaleBlogCategoryError,
  type StaleBlogTagError,
} from '../contract';
import type { BlogActivityEvent, BlogServerHost } from './host';
import {
  clearAutosave,
  createCategory,
  clonePost,
  countCommentsByIpSince,
  createComment,
  createPost,
  deleteComment,
  findCommentParent,
  listAdminComments,
  listApprovedCommentThreads,
  moderateComment,
  createTag,
  deleteCategory,
  deletePost,
  deleteTag,
  getAutosave,
  getPostById,
  getPostBySlug,
  getRevision,
  listCategories,
  listPosts,
  listRevisions,
  listTags,
  restorePost,
  restoreRevision,
  saveAutosave,
  trashPost,
  updateCategory,
  updatePost,
  updateTag,
} from './repository';
import { createGuard, jsonInput, publicRoute, queryInput, type RoutePolicy } from '../../../shared/security';

/** Writes count toward the strict per-client limit; the JSON body budget keeps the global 1 MiB cap. */
export const BLOG_ROUTE_POLICIES = [
  { method: 'POST', path: '/', sensitive: true },
  { method: 'POST', path: '/admin/*', sensitive: true },
  { method: 'PUT', path: '/*', sensitive: true },
  { method: 'PATCH', path: '/*', sensitive: true },
  { method: 'DELETE', path: '/*', sensitive: true },
] as const satisfies readonly RoutePolicy[];

export function createBlogRoutes(host: BlogServerHost) {
  const guard = createGuard(
    (context) => host.resolveActor(getCookie(context, host.sessionCookieName)),
    (actor, rule) => host.allows(actor.id, rule),
  );
  const withAuthor = (post: BlogPost): BlogPost => ({
    ...post,
    authorName: host.resolveAuthorName?.(post.authorId) ?? null,
  });
  /** Excerpts the author hid never leave through a public response. */
  const presentExcerpt = (post: BlogPost, privileged: boolean): BlogPost =>
    privileged || post.showExcerpt ? post : { ...post, excerpt: '' };
  const coverUnavailable = (coverMediaId: string | null | undefined, actorId: string): boolean =>
    Boolean(coverMediaId) && !(host.coverMediaAvailable?.(coverMediaId as string, actorId) ?? false);
  const imageBlockError = (body: BlogBlock[], status: string, actorId: string): string | null => {
    for (const block of body) {
      if (block.type !== 'image') continue;
      if (!(host.coverMediaAvailable?.(block.mediaId, actorId) ?? false)) return 'Image media is not available';
      if (status === 'published' && !block.alt.trim()) return 'Image blocks on published posts need alt text';
    }
    return null;
  };
  const canEditPost = (actorId: string, post: BlogPost): boolean =>
    host.allows(actorId, host.access.editAny) ||
    (host.allows(actorId, host.access.editOwn) && post.authorId === actorId);
  const canPublish = (actorId: string): boolean => host.allows(actorId, host.access.publish);
  const editRefused = (context: Context) =>
    context.json({ success: false as const, message: 'You can only edit your own posts', code: 'FORBIDDEN' }, 403);
  const publishRefused = (context: Context) =>
    context.json(
      { success: false as const, message: 'Publishing requires the publish permission', code: 'VALIDATION_ERROR' },
      422,
    );
  const recordPostActivity = (
    action: BlogActivityEvent['action'],
    actorId: string,
    post: { id: string; title: string },
  ): void => {
    host.recordActivity?.({ action, resource: 'blog', actorId, targetId: post.id, targetLabel: post.title });
  };
  const createdActivityAction = (status: BlogStatus): BlogActivityEvent['action'] =>
    status === 'published' ? 'blog.published' : status === 'scheduled' ? 'blog.scheduled' : 'blog.created';
  const updatedActivityAction = (beforeStatus: BlogStatus | undefined, nextStatus: BlogStatus): BlogActivityEvent['action'] =>
    nextStatus === 'published' && beforeStatus !== 'published'
      ? 'blog.published'
      : nextStatus === 'scheduled' && beforeStatus !== 'scheduled'
        ? 'blog.scheduled'
        : 'blog.updated';
  return new Hono()
    .use('*', async (context, next) => {
      if (!host.isEnabled()) {
        return context.json(
          { success: false as const, message: 'Blog module is disabled', code: BLOG_MODULE_DISABLED },
          404,
        );
      }
      await next();
    })
    .get('/', publicRoute, queryInput(blogQuerySchema), (context) => {
      const query = context.req.valid('query');
      const actor = host.resolveActor(getCookie(context, host.sessionCookieName));
      const privileged = actor ? host.allows(actor.id, host.access.view) : false;
      const result = listPosts({ ...query, status: privileged ? query.status : 'published' });
      return context.json({
        success: true as const,
        message: 'OK',
        data: { posts: result.posts.map((post) => withAuthor(presentExcerpt(post, privileged))), total: result.total, page: query.page, limit: query.limit },
      } satisfies BlogListSuccess);
    })
    .get('/by-slug/:slug', publicRoute, (context) => {
      const slug = blogSlugSchema.safeParse(context.req.param('slug'));
      const post = slug.success ? getPostBySlug(slug.data) : undefined;
      const actor = host.resolveActor(getCookie(context, host.sessionCookieName));
      const privileged = actor ? host.allows(actor.id, host.access.view) : false;
      if (!post || (post.status !== 'published' && !privileged)) {
        return context.json({ success: false as const, message: 'Post not found', code: BLOG_NOT_FOUND }, 404);
      }
      return context.json({
        success: true as const,
        message: 'OK',
        data: { post: withAuthor(presentExcerpt(post, privileged)) },
      } satisfies BlogPostSuccess);
    })
    .get('/by-slug/:slug/comments', publicRoute, (context) => {
      const slug = blogSlugSchema.safeParse(context.req.param('slug'));
      const post = slug.success ? getPostBySlug(slug.data) : undefined;
      if (!post || post.status !== 'published') {
        return context.json({ success: false as const, message: 'Post not found', code: BLOG_NOT_FOUND }, 404);
      }
      return context.json({
        success: true as const,
        message: 'OK',
        data: { comments: listApprovedCommentThreads(post.id) },
      });
    })
    .post('/by-slug/:slug/comments', publicRoute, jsonInput(blogCommentCreateSchema), (context) => {
      const slug = blogSlugSchema.safeParse(context.req.param('slug'));
      const post = slug.success ? getPostBySlug(slug.data) : undefined;
      if (!post || post.status !== 'published') {
        return context.json({ success: false as const, message: 'Post not found', code: BLOG_NOT_FOUND }, 404);
      }
      const input = context.req.valid('json');
      // Honeypot: silently accept so bots learn nothing, store nothing.
      if (input.website?.trim()) {
        return context.json(
          { success: true as const, message: 'Comment received', data: { comment: { id: 'pending', status: 'pending' } } },
          201,
        );
      }
      const forwarded = context.req.header('x-forwarded-for')?.split(',')[0]?.trim() ?? '';
      const ipHash = createHash('sha256').update(forwarded || 'direct').digest('hex');
      const since = Math.floor(Date.now() / 1000) - 3600;
      if (countCommentsByIpSince(ipHash, since) >= 5) {
        return context.json(
          { success: false as const, message: 'Too many comments, please try again later', code: 'RATE_LIMITED' },
          429,
        );
      }
      if (input.parentId) {
        const parent = findCommentParent(input.parentId);
        if (!parent || parent.postId !== post.id || parent.parentId !== null) {
          return context.json(
            { success: false as const, message: 'Invalid parent comment', code: 'VALIDATION_ERROR' },
            422,
          );
        }
      }
      const actor = host.resolveActor(getCookie(context, host.sessionCookieName));
      const comment = createComment({
        postId: post.id,
        parentId: input.parentId ?? null,
        authorName: actor ? (host.resolveAuthorName?.(actor.id) ?? input.name) : input.name,
        authorEmail: input.email ?? '',
        authorId: actor?.id ?? null,
        body: input.body,
        ipHash,
      });
      return context.json(
        { success: true as const, message: 'Comment received', data: { comment } },
        201,
      );
    })
    .get('/categories', publicRoute, (context) =>
      context.json({
        success: true as const,
        message: 'OK',
        data: { categories: listCategories(true) },
      } satisfies BlogCategoryListSuccess),
    )
    .get('/tags', publicRoute, (context) =>
      context.json({
        success: true as const,
        message: 'OK',
        data: { tags: listTags(true) },
      } satisfies BlogTagListSuccess),
    )
    .get('/category/:slug', publicRoute, queryInput(blogQuerySchema), (context) => {
      const slug = context.req.param('slug');
      if (!listCategories(false).some((category) => category.slug === slug)) {
        return context.json({ success: false as const, message: 'Category not found', code: BLOG_NOT_FOUND }, 404);
      }
      const query = context.req.valid('query');
      const actor = host.resolveActor(getCookie(context, host.sessionCookieName));
      const privileged = actor ? host.allows(actor.id, host.access.view) : false;
      const result = listPosts({
        ...query,
        status: privileged ? query.status : 'published',
        categorySlug: slug,
      });
      return context.json({
        success: true as const,
        message: 'OK',
        data: { posts: result.posts.map((post) => withAuthor(presentExcerpt(post, privileged))), total: result.total, page: query.page, limit: query.limit },
      } satisfies BlogListSuccess);
    })
    .get('/tag/:slug', publicRoute, queryInput(blogQuerySchema), (context) => {
      const slug = context.req.param('slug');
      if (!listTags(false).some((tag) => tag.slug === slug)) {
        return context.json({ success: false as const, message: 'Tag not found', code: BLOG_NOT_FOUND }, 404);
      }
      const query = context.req.valid('query');
      const actor = host.resolveActor(getCookie(context, host.sessionCookieName));
      const privileged = actor ? host.allows(actor.id, host.access.view) : false;
      const result = listPosts({
        ...query,
        status: privileged ? query.status : 'published',
        tagSlug: slug,
      });
      return context.json({
        success: true as const,
        message: 'OK',
        data: { posts: result.posts.map((post) => withAuthor(presentExcerpt(post, privileged))), total: result.total, page: query.page, limit: query.limit },
      } satisfies BlogListSuccess);
    })
    .get('/admin/categories', guard.allow(host.access.view), (context) =>
      context.json({
        success: true as const,
        message: 'OK',
        data: { categories: listCategories(false) },
      } satisfies BlogCategoryListSuccess),
    )
    .post('/admin/categories', guard.allow(host.access.create), jsonInput(blogCategoryCreateSchema), (context) => {
      const result = createCategory(context.req.valid('json'));
      if (result.status === 'slug-taken') {
        return context.json(
          { success: false as const, message: 'A category with this slug already exists', code: BLOG_SLUG_TAKEN },
          409,
        );
      }
      return context.json(
        { success: true as const, message: 'Category created', data: { category: result.category } } satisfies BlogCategorySuccess,
        201,
      );
    })
    .patch('/admin/categories/:id', guard.allow(host.access.editAny), jsonInput(blogCategoryUpdateSchema), (context) => {
      const result = updateCategory(context.req.param('id'), context.req.valid('json'));
      if (result.status === 'stale') {
        return context.json(
          { success: false as const, message: 'Category changed since you opened it', code: BLOG_STALE_REVISION, current: result.current } satisfies StaleBlogCategoryError,
          409,
        );
      }
      if (result.status === 'slug-taken') {
        return context.json(
          { success: false as const, message: 'A category with this slug already exists', code: BLOG_SLUG_TAKEN },
          409,
        );
      }
      if (result.status === 'not-found') {
        return context.json({ success: false as const, message: 'Category not found', code: BLOG_NOT_FOUND }, 404);
      }
      return context.json({
        success: true as const,
        message: 'Category saved',
        data: { category: result.category },
      } satisfies BlogCategorySuccess);
    })
    .delete('/admin/categories/:id', guard.allow(host.access.delete), (context) => {
      if (!deleteCategory(context.req.param('id'))) {
        return context.json({ success: false as const, message: 'Category not found', code: BLOG_NOT_FOUND }, 404);
      }
      return context.json({
        success: true as const,
        message: 'Category deleted',
        data: { id: context.req.param('id') },
      } satisfies BlogDeletedSuccess);
    })
    .get('/admin/tags', guard.allow(host.access.view), (context) =>
      context.json({
        success: true as const,
        message: 'OK',
        data: { tags: listTags(false) },
      } satisfies BlogTagListSuccess),
    )
    .post('/admin/tags', guard.allow(host.access.create), jsonInput(blogTagCreateSchema), (context) => {
      const result = createTag(context.req.valid('json'));
      if (result.status === 'slug-taken') {
        return context.json(
          { success: false as const, message: 'A tag with this slug already exists', code: BLOG_SLUG_TAKEN },
          409,
        );
      }
      return context.json(
        { success: true as const, message: 'Tag created', data: { tag: result.tag } } satisfies BlogTagSuccess,
        201,
      );
    })
    .patch('/admin/tags/:id', guard.allow(host.access.editAny), jsonInput(blogTagUpdateSchema), (context) => {
      const result = updateTag(context.req.param('id'), context.req.valid('json'));
      if (result.status === 'stale') {
        return context.json(
          { success: false as const, message: 'Tag changed since you opened it', code: BLOG_STALE_REVISION, current: result.current } satisfies StaleBlogTagError,
          409,
        );
      }
      if (result.status === 'slug-taken') {
        return context.json(
          { success: false as const, message: 'A tag with this slug already exists', code: BLOG_SLUG_TAKEN },
          409,
        );
      }
      if (result.status === 'not-found') {
        return context.json({ success: false as const, message: 'Tag not found', code: BLOG_NOT_FOUND }, 404);
      }
      return context.json({
        success: true as const,
        message: 'Tag saved',
        data: { tag: result.tag },
      } satisfies BlogTagSuccess);
    })
    .delete('/admin/tags/:id', guard.allow(host.access.delete), (context) => {
      if (!deleteTag(context.req.param('id'))) {
        return context.json({ success: false as const, message: 'Tag not found', code: BLOG_NOT_FOUND }, 404);
      }
      return context.json({
        success: true as const,
        message: 'Tag deleted',
        data: { id: context.req.param('id') },
      } satisfies BlogDeletedSuccess);
    })
    .get('/:id', guard.allow(host.access.view), (context) => {
      const post = getPostById(context.req.param('id'));
      if (!post) {
        return context.json({ success: false as const, message: 'Post not found', code: BLOG_NOT_FOUND }, 404);
      }
      return context.json({
        success: true as const,
        message: 'OK',
        data: { post: withAuthor(post) },
      } satisfies BlogPostSuccess);
    })
    .post('/', guard.allow(host.access.create), jsonInput(blogPostCreateSchema), (context) => {
      const input = context.req.valid('json');
      if (coverUnavailable(input.coverMediaId, guard.actor(context).id)) {
        return context.json(
          { success: false as const, message: 'Cover media is not available', code: 'VALIDATION_ERROR' },
          422,
        );
      }
      const imageError = imageBlockError(input.body, input.status, guard.actor(context).id);
      if (imageError) {
        return context.json({ success: false as const, message: imageError, code: 'VALIDATION_ERROR' }, 422);
      }
      if ((input.status === 'published' || input.status === 'scheduled') && !canPublish(guard.actor(context).id)) {
        return publishRefused(context);
      }
      const result = createPost(input, guard.actor(context).id);
      if (result.status === 'taxonomy-missing') {
        return context.json(
          { success: false as const, message: 'Unknown category or tag', code: 'VALIDATION_ERROR' },
          422,
        );
      }
      if (result.status === 'slug-taken') {
        return context.json(
          { success: false as const, message: 'A post with this slug already exists', code: BLOG_SLUG_TAKEN },
          409,
        );
      }
      recordPostActivity(createdActivityAction(result.post.status), guard.actor(context).id, result.post);
      host.onPostChanged?.(result.post.slug);
      return context.json(
        { success: true as const, message: 'Post created', data: { post: withAuthor(result.post) } } satisfies BlogPostSuccess,
        201,
      );
    })
    .put('/:id', guard.allow(host.access.view), jsonInput(blogPostUpdateSchema), (context) => {
      const input = context.req.valid('json');
      if (coverUnavailable(input.coverMediaId, guard.actor(context).id)) {
        return context.json(
          { success: false as const, message: 'Cover media is not available', code: 'VALIDATION_ERROR' },
          422,
        );
      }
      const imageError = imageBlockError(input.body, input.status, guard.actor(context).id);
      if (imageError) {
        return context.json({ success: false as const, message: imageError, code: 'VALIDATION_ERROR' }, 422);
      }
      const before = getPostById(context.req.param('id'));
      if (before && !canEditPost(guard.actor(context).id, before)) return editRefused(context);
      const needsPublish =
        before !== undefined &&
        ((input.status === 'published' && before.status !== 'published') ||
          (input.status === 'scheduled' && before.status !== 'scheduled'));
      if (needsPublish && !canPublish(guard.actor(context).id)) return publishRefused(context);
      const result = updatePost(context.req.param('id'), input, guard.actor(context).id);
      if (result.status === 'taxonomy-missing') {
        return context.json(
          { success: false as const, message: 'Unknown category or tag', code: 'VALIDATION_ERROR' },
          422,
        );
      }
      if (result.status === 'stale') {
        return context.json(
          {
            success: false as const,
            message: 'Post changed since you opened it',
            code: BLOG_STALE_REVISION,
            current: withAuthor(result.current),
          },
          409,
        );
      }
      if (result.status === 'slug-taken') {
        return context.json(
          { success: false as const, message: 'A post with this slug already exists', code: BLOG_SLUG_TAKEN },
          409,
        );
      }
      if (result.status === 'not-found') {
        return context.json({ success: false as const, message: 'Post not found', code: BLOG_NOT_FOUND }, 404);
      }
      recordPostActivity(updatedActivityAction(before?.status, result.post.status), guard.actor(context).id, result.post);
      host.onPostChanged?.(result.post.slug);
      if (before && before.slug !== result.post.slug) host.onPostChanged?.(before.slug);
      return context.json({
        success: true as const,
        message: 'Post saved',
        data: { post: withAuthor(result.post) },
      } satisfies BlogPostSuccess);
    })
    .post('/:id/clone', guard.allow(host.access.create), (context) => {
      const source = getPostById(context.req.param('id'));
      if (!source) {
        return context.json({ success: false as const, message: 'Post not found', code: BLOG_NOT_FOUND }, 404);
      }
      if (!canEditPost(guard.actor(context).id, source)) return editRefused(context);
      const post = clonePost(source.id, guard.actor(context).id);
      recordPostActivity('blog.created', guard.actor(context).id, post);
      host.onPostChanged?.(post.slug);
      return context.json(
        { success: true as const, message: 'Post cloned', data: { post: withAuthor(post) } } satisfies BlogPostSuccess,
        201,
      );
    })
    .post('/bulk', guard.allow(host.access.view), jsonInput(blogBulkSchema), (context) => {
      const actor = guard.actor(context);
      const input = context.req.valid('json');
      const results: Array<{ id: string; success: boolean; code: string }> = [];
      for (const id of input.ids) {
        const post = getPostById(id);
        if (!post) {
          results.push({ id, success: false, code: BLOG_NOT_FOUND });
          continue;
        }
        if (!canEditPost(actor.id, post)) {
          results.push({ id, success: false, code: 'FORBIDDEN' });
          continue;
        }
        if (input.action === 'publish' && !canPublish(actor.id)) {
          results.push({ id, success: false, code: 'FORBIDDEN' });
          continue;
        }
        if (input.action === 'publish' && post.body.some((block) => block.type === 'image' && !block.alt.trim())) {
          results.push({ id, success: false, code: 'VALIDATION_ERROR' });
          continue;
        }
        if (input.action === 'trash') {
          if (!trashPost(id)) {
            results.push({ id, success: false, code: BLOG_NOT_FOUND });
            continue;
          }
          recordPostActivity('blog.trashed', actor.id, post);
          host.onPostChanged?.(post.slug);
          results.push({ id, success: true, code: 'OK' });
          continue;
        }
        const toStatus: BlogStatus = input.action === 'publish' ? 'published' : 'archived';
        const updated = updatePost(
          id,
          {
            title: post.title,
            slug: post.slug,
            excerpt: post.excerpt,
            body: post.body,
            status: toStatus,
            seoTitle: post.seoTitle ?? undefined,
            seoDescription: post.seoDescription ?? undefined,
            coverMediaId: post.coverMediaId,
            sticky: post.sticky,
            showExcerpt: post.showExcerpt,
            categoryIds: post.categories.map((category) => category.id),
            tagIds: post.tags.map((tag) => tag.id),
            scheduledAt: null,
            revision: post.revision,
          },
          actor.id,
        );
        if (updated.status !== 'updated') {
          results.push({
            id,
            success: false,
            code: updated.status === 'stale' ? BLOG_STALE_REVISION : updated.status === 'slug-taken' ? BLOG_SLUG_TAKEN : 'VALIDATION_ERROR',
          });
          continue;
        }
        recordPostActivity(updatedActivityAction(post.status, toStatus), actor.id, updated.post);
        host.onPostChanged?.(updated.post.slug);
        results.push({ id, success: true, code: 'OK' });
      }
      const applied = results.filter((result) => result.success).length;
      return context.json({
        success: true as const,
        message: `Bulk ${input.action} applied to ${applied} of ${results.length} posts`,
        data: { results },
      });
    })
    .delete('/:id', guard.allow(host.access.view), (context) => {
      const id = context.req.param('id');
      const before = getPostById(id);
      if (before && !canEditPost(guard.actor(context).id, before)) return editRefused(context);
      if (!trashPost(id)) {
        return context.json({ success: false as const, message: 'Post not found', code: BLOG_NOT_FOUND }, 404);
      }
      if (before) recordPostActivity('blog.trashed', guard.actor(context).id, before);
      if (before) host.onPostChanged?.(before.slug);
      return context.json({
        success: true as const,
        message: 'Post trashed',
        data: { id },
      } satisfies BlogDeletedSuccess);
    })
    .delete('/:id/permanent', guard.allow(host.access.delete), (context) => {
      const id = context.req.param('id');
      const before = getPostById(id);
      if (before && !canEditPost(guard.actor(context).id, before)) return editRefused(context);
      if (!before || before.status !== 'trashed' || !deletePost(id)) {
        return context.json({ success: false as const, message: 'Post not found', code: BLOG_NOT_FOUND }, 404);
      }
      recordPostActivity('blog.purged', guard.actor(context).id, before);
      host.onPostChanged?.(before.slug);
      return context.json({
        success: true as const,
        message: 'Post deleted permanently',
        data: { id },
      } satisfies BlogDeletedSuccess);
    })
    .post('/:id/restore', guard.allow(host.access.view), (context) => {
      const before = getPostById(context.req.param('id'));
      if (before && !canEditPost(guard.actor(context).id, before)) return editRefused(context);
      const post = restorePost(context.req.param('id'));
      if (!post) {
        return context.json({ success: false as const, message: 'Post not found', code: BLOG_NOT_FOUND }, 404);
      }
      recordPostActivity('blog.restored', guard.actor(context).id, post);
      host.onPostChanged?.(post.slug);
      if (before && before.slug !== post.slug) host.onPostChanged?.(before.slug);
      return context.json({
        success: true as const,
        message: 'Post restored',
        data: { post: withAuthor(post) },
      } satisfies BlogPostSuccess);
    })
    .get('/admin/comments', guard.allow(host.access.view), queryInput(blogCommentQuerySchema), (context) => {
      const query = context.req.valid('query');
      const result = listAdminComments({ status: query.status, page: query.page, limit: query.limit });
      return context.json({ success: true as const, message: 'OK', data: result });
    })
    .patch('/admin/comments/:id', guard.allow(host.access.editAny), jsonInput(blogCommentModerateSchema), (context) => {
      const comment = moderateComment(context.req.param('id'), context.req.valid('json').status);
      if (!comment) {
        return context.json({ success: false as const, message: 'Comment not found', code: BLOG_NOT_FOUND }, 404);
      }
      return context.json({ success: true as const, message: 'Comment updated', data: { comment } });
    })
    .delete('/admin/comments/:id', guard.allow(host.access.editAny), (context) => {
      const id = context.req.param('id');
      if (!deleteComment(id)) {
        return context.json({ success: false as const, message: 'Comment not found', code: BLOG_NOT_FOUND }, 404);
      }
      return context.json({ success: true as const, message: 'Comment deleted', data: { id } });
    })
    .get('/:id/revisions', guard.allow(host.access.view), (context) => {
      if (!getPostById(context.req.param('id'))) {
        return context.json({ success: false as const, message: 'Post not found', code: BLOG_NOT_FOUND }, 404);
      }
      return context.json({
        success: true as const,
        message: 'OK',
        data: { revisions: listRevisions(context.req.param('id')) },
      });
    })
    .get('/:id/revisions/:revisionId', guard.allow(host.access.view), (context) => {
      const revision = getRevision(context.req.param('id'), context.req.param('revisionId'));
      if (!revision) {
        return context.json({ success: false as const, message: 'Revision not found', code: BLOG_NOT_FOUND }, 404);
      }
      return context.json({
        success: true as const,
        message: 'OK',
        data: { revision },
      });
    })
    .post(
      '/:id/revisions/:revisionId/restore',
      guard.allow(host.access.view),
      jsonInput(blogRevisionRestoreSchema),
      (context) => {
        const before = getPostById(context.req.param('id'));
        if (before && !canEditPost(guard.actor(context).id, before)) return editRefused(context);
        const snapshot = getRevision(context.req.param('id'), context.req.param('revisionId'));
        if (
          snapshot &&
          snapshot.status === 'published' &&
          before?.status !== 'published' &&
          !canPublish(guard.actor(context).id)
        ) {
          return publishRefused(context);
        }
        const result = restoreRevision(
          context.req.param('id'),
          context.req.param('revisionId'),
          context.req.valid('json').revision,
          guard.actor(context).id,
        );
        if (result.status === 'stale') {
          return context.json(
            {
              success: false as const,
              message: 'Post changed since you opened it',
              code: BLOG_STALE_REVISION,
              current: withAuthor(result.current),
            },
            409,
          );
        }
        if (result.status === 'taxonomy-missing') {
          return context.json(
            { success: false as const, message: 'Unknown category or tag', code: 'VALIDATION_ERROR' },
            422,
          );
        }
        if (result.status === 'not-found') {
          return context.json({ success: false as const, message: 'Post not found', code: BLOG_NOT_FOUND }, 404);
        }
        host.onPostChanged?.(result.post.slug);
        if (before && before.slug !== result.post.slug) host.onPostChanged?.(before.slug);
        return context.json({
          success: true as const,
          message: 'Revision restored',
          data: { post: withAuthor(result.post) },
        } satisfies BlogPostSuccess);
      },
    )
    .put('/:id/autosave', guard.allow(host.access.view), jsonInput(blogAutosaveSchema), (context) => {
      const existing = getPostById(context.req.param('id'));
      if (!existing || existing.status === 'trashed') {
        return context.json({ success: false as const, message: 'Post not found', code: BLOG_NOT_FOUND }, 404);
      }
      if (!canEditPost(guard.actor(context).id, existing)) return editRefused(context);
      if (!saveAutosave(existing.id, context.req.valid('json'), guard.actor(context).id)) {
        return context.json({ success: false as const, message: 'Post not found', code: BLOG_NOT_FOUND }, 404);
      }
      return context.json({
        success: true as const,
        message: 'Autosaved',
        data: { autosave: getAutosave(existing.id) },
      } satisfies BlogAutosaveResponse);
    })
    .get('/:id/autosave', guard.allow(host.access.view), (context) => {
      if (!getPostById(context.req.param('id'))) {
        return context.json({ success: false as const, message: 'Post not found', code: BLOG_NOT_FOUND }, 404);
      }
      return context.json({
        success: true as const,
        message: 'OK',
        data: { autosave: getAutosave(context.req.param('id')) },
      } satisfies BlogAutosaveResponse);
    })
    .delete('/:id/autosave', guard.allow(host.access.view), (context) => {
      const existing = getPostById(context.req.param('id'));
      if (!existing) {
        return context.json({ success: false as const, message: 'Post not found', code: BLOG_NOT_FOUND }, 404);
      }
      if (!canEditPost(guard.actor(context).id, existing)) return editRefused(context);
      clearAutosave(context.req.param('id'));
      return context.json({
        success: true as const,
        message: 'Autosave discarded',
        data: { autosave: null },
      } satisfies BlogAutosaveResponse);
    });
}
