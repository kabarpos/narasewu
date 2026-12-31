import { hc } from 'hono/client';
import type {
  BlogDeleteResponse,
  BlogListResponse,
  BlogPostCreateInput,
  BlogPostResponse,
  BlogPostUpdateInput,
  BlogStatus,
} from '../contract';
import type { createBlogRoutes } from '..';
import type { BlogWebCsrf } from './host';

export interface BlogClient {
  /** Published posts for anyone; drafts and every status for holders of blog.view. */
  list(input?: { page?: number; limit?: number; status?: BlogStatus; q?: string }): Promise<BlogListResponse>;
  /** One post by slug; unpublished posts answer NOT_FOUND unless the caller holds blog.view. */
  getBySlug(slug: string): Promise<BlogPostResponse>;
  /** One post by id, any status; requires blog.view. */
  getById(id: string): Promise<BlogPostResponse>;
  create(input: BlogPostCreateInput): Promise<BlogPostResponse>;
  update(id: string, input: BlogPostUpdateInput): Promise<BlogPostResponse>;
  remove(id: string): Promise<BlogDeleteResponse>;
}

export interface BlogClientOptions {
  baseUrl?: string;
  /**
   * CSRF provider for state-changing requests. Supplied by the caller —
   * usually the page's `BlogWebHost` from the application binding. Without
   * it, mutations reach the server without a CSRF token and fail closed there.
   */
  csrf?: BlogWebCsrf;
}

export function createBlogClient(options: BlogClientOptions = {}): BlogClient {
  const { baseUrl = '/api/blog', csrf } = options;

  /** Same-origin `fetch` carrying the session cookie and, on writes, the host's CSRF token. */
  const apiFetch: typeof fetch = async (input, init = {}) => {
    const method = (init.method ?? 'GET').toUpperCase();
    if (method !== 'GET' && method !== 'HEAD') await csrf?.ensureToken();
    return fetch(input, {
      ...init,
      credentials: 'include',
      headers: csrf ? csrf.headers(init.headers) : init.headers,
    });
  };
  const api = hc<ReturnType<typeof createBlogRoutes>>(baseUrl.replace(/\/$/, ''), { fetch: apiFetch });

  return {
    list: async ({ page = 1, limit = 20, status, q } = {}) =>
      (
        await api.index.$get({
          query: {
            page: String(page),
            limit: String(limit),
            status,
            q: q?.trim() || undefined,
          },
        })
      ).json() as Promise<BlogListResponse>,
    // hc infers only the success shape; guard refusals share the contract error shapes.
    getBySlug: async (slug) =>
      (await api['by-slug'][':slug'].$get({ param: { slug } })).json() as unknown as BlogPostResponse,
    getById: async (id) => (await api[':id'].$get({ param: { id } })).json() as unknown as BlogPostResponse,
    create: async (input) => (await api.index.$post({ json: input })).json() as unknown as BlogPostResponse,
    update: async (id, input) =>
      (await api[':id'].$put({ param: { id }, json: input })).json() as unknown as BlogPostResponse,
    remove: async (id) => (await api[':id'].$delete({ param: { id } })).json() as unknown as BlogDeleteResponse,
  };
}
