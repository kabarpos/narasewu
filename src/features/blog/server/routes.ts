import { getCookie } from 'hono/cookie';
import { Hono } from 'hono';
import {
  BLOG_MODULE_DISABLED,
  BLOG_NOT_FOUND,
  BLOG_SLUG_TAKEN,
  BLOG_STALE_REVISION,
  blogPostCreateSchema,
  blogPostUpdateSchema,
  blogQuerySchema,
  blogSlugSchema,
  type BlogDeletedSuccess,
  type BlogListSuccess,
  type BlogPost,
  type BlogPostSuccess,
} from '../contract';
import type { BlogServerHost } from './host';
import { createPost, deletePost, getPostById, getPostBySlug, listPosts, updatePost } from './repository';
import { createGuard, jsonInput, publicRoute, queryInput, type RoutePolicy } from '../../../shared/security';

/** Writes count toward the strict per-client limit; the JSON body budget keeps the global 1 MiB cap. */
export const BLOG_ROUTE_POLICIES = [
  { method: 'POST', path: '/', sensitive: true },
  { method: 'PUT', path: '/*', sensitive: true },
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
        data: { posts: result.posts.map(withAuthor), total: result.total, page: query.page, limit: query.limit },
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
        data: { post: withAuthor(post) },
      } satisfies BlogPostSuccess);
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
      const result = createPost(input, guard.actor(context).id);
      if (result.status === 'slug-taken') {
        return context.json(
          { success: false as const, message: 'A post with this slug already exists', code: BLOG_SLUG_TAKEN },
          409,
        );
      }
      host.onPostChanged?.(result.post.slug);
      return context.json(
        { success: true as const, message: 'Post created', data: { post: withAuthor(result.post) } } satisfies BlogPostSuccess,
        201,
      );
    })
    .put('/:id', guard.allow(host.access.edit), jsonInput(blogPostUpdateSchema), (context) => {
      const input = context.req.valid('json');
      const before = getPostById(context.req.param('id'));
      const result = updatePost(context.req.param('id'), input);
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
      host.onPostChanged?.(result.post.slug);
      if (before && before.slug !== result.post.slug) host.onPostChanged?.(before.slug);
      return context.json({
        success: true as const,
        message: 'Post saved',
        data: { post: withAuthor(result.post) },
      } satisfies BlogPostSuccess);
    })
    .delete('/:id', guard.allow(host.access.delete), (context) => {
      const id = context.req.param('id');
      const before = getPostById(id);
      if (!deletePost(id)) {
        return context.json({ success: false as const, message: 'Post not found', code: BLOG_NOT_FOUND }, 404);
      }
      if (before) host.onPostChanged?.(before.slug);
      return context.json({
        success: true as const,
        message: 'Post deleted',
        data: { id },
      } satisfies BlogDeletedSuccess);
    });
}
