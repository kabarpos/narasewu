import { hc } from 'hono/client';
import type {
  BlogCategoryCreateInput,
  BlogCategoryListResponse,
  BlogCategoryResponse,
  BlogCategoryUpdateInput,
  BlogDeleteResponse,
  BlogListResponse,
  BlogPostCreateInput,
  BlogPostResponse,
  BlogPostUpdateInput,
  BlogStatus,
  BlogTagCreateInput,
  BlogTagListResponse,
  BlogTagResponse,
  BlogTagUpdateInput,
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
  /** Categories that have at least one published post. */
  listCategories(): Promise<BlogCategoryListResponse>;
  /** Tags that have at least one published post. */
  listTags(): Promise<BlogTagListResponse>;
  /** Published posts in one category archive. */
  listByCategory(slug: string, input?: { page?: number; limit?: number }): Promise<BlogListResponse>;
  /** Published posts in one tag archive. */
  listByTag(slug: string, input?: { page?: number; limit?: number }): Promise<BlogListResponse>;
  /** Every category with counts, for the admin taxonomy manager. */
  listAdminCategories(): Promise<BlogCategoryListResponse>;
  createCategory(input: BlogCategoryCreateInput): Promise<BlogCategoryResponse>;
  updateCategory(id: string, input: BlogCategoryUpdateInput): Promise<BlogCategoryResponse>;
  deleteCategory(id: string): Promise<BlogDeleteResponse>;
  /** Every tag with counts, for the admin taxonomy manager. */
  listAdminTags(): Promise<BlogTagListResponse>;
  createTag(input: BlogTagCreateInput): Promise<BlogTagResponse>;
  updateTag(id: string, input: BlogTagUpdateInput): Promise<BlogTagResponse>;
  deleteTag(id: string): Promise<BlogDeleteResponse>;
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
    listCategories: async () => (await api.categories.$get()).json() as unknown as BlogCategoryListResponse,
    listTags: async () => (await api.tags.$get()).json() as unknown as BlogTagListResponse,
    listByCategory: async (slug, { page = 1, limit = 20 } = {}) =>
      (
        await api.category[':slug'].$get({
          param: { slug },
          query: { page: String(page), limit: String(limit) },
        })
      ).json() as unknown as BlogListResponse,
    listByTag: async (slug, { page = 1, limit = 20 } = {}) =>
      (
        await api.tag[':slug'].$get({
          param: { slug },
          query: { page: String(page), limit: String(limit) },
        })
      ).json() as unknown as BlogListResponse,
    listAdminCategories: async () =>
      (await api.admin.categories.$get()).json() as unknown as BlogCategoryListResponse,
    createCategory: async (input) =>
      (await api.admin.categories.$post({ json: input })).json() as unknown as BlogCategoryResponse,
    updateCategory: async (id, input) =>
      (await api.admin.categories[':id'].$patch({ param: { id }, json: input })).json() as unknown as BlogCategoryResponse,
    deleteCategory: async (id) =>
      (await api.admin.categories[':id'].$delete({ param: { id } })).json() as unknown as BlogDeleteResponse,
    listAdminTags: async () => (await api.admin.tags.$get()).json() as unknown as BlogTagListResponse,
    createTag: async (input) =>
      (await api.admin.tags.$post({ json: input })).json() as unknown as BlogTagResponse,
    updateTag: async (id, input) =>
      (await api.admin.tags[':id'].$patch({ param: { id }, json: input })).json() as unknown as BlogTagResponse,
    deleteTag: async (id) =>
      (await api.admin.tags[':id'].$delete({ param: { id } })).json() as unknown as BlogDeleteResponse,
  };
}
