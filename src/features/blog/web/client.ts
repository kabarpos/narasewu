import { hc } from 'hono/client';
import type {
  BlogAdminComment,
  BlogAutosaveInput,
  BlogCommentCreateInput,
  BlogCommentStatus,
  BlogPublicComment,
  BlogAutosaveResponse,
  BlogCategoryCreateInput,
  BlogCategoryListResponse,
  BlogCategoryResponse,
  BlogCategoryUpdateInput,
  BlogDeleteResponse,
  BlogListResponse,
  BlogPostCreateInput,
  BlogPostResponse,
  BlogPostUpdateInput,
  BlogRevisionRestoreInput,
  BlogRevisionsResponse,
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
  list(input?: {
    page?: number;
    limit?: number;
    status?: BlogStatus;
    q?: string;
    authorId?: string;
    categorySlug?: string;
  }): Promise<BlogListResponse>;
  clone(id: string): Promise<BlogPostResponse>;
  bulk(
    ids: string[],
    action: 'publish' | 'archive' | 'trash',
  ): Promise<{ success: boolean; message: string; data?: { results: Array<{ id: string; success: boolean; code: string }> } }>;
  comments(slug: string): Promise<{ success: boolean; message: string; data?: { comments: BlogPublicComment[] } }>;
  submitComment(
    slug: string,
    input: BlogCommentCreateInput,
  ): Promise<{ success: boolean; message: string; data?: { comment: { id: string; status: string } } }>;
  adminComments(input?: {
    status?: BlogCommentStatus;
    page?: number;
    limit?: number;
  }): Promise<{
    success: boolean;
    message: string;
    data?: { comments: BlogAdminComment[]; total: number; counts: Record<BlogCommentStatus, number> };
  }>;
  moderateComment(
    id: string,
    status: BlogCommentStatus,
  ): Promise<{ success: boolean; message: string; data?: { comment: BlogAdminComment } }>;
  deleteComment(id: string): Promise<BlogDeleteResponse>;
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
  /** Moves a post to trash (soft delete); restore brings it back. */
  restore(id: string): Promise<BlogPostResponse>;
  /** Permanently deletes a trashed post. */
  removePermanent(id: string): Promise<BlogDeleteResponse>;
  revisions(id: string): Promise<BlogRevisionsResponse>;
  revision(id: string, revisionId: string): Promise<BlogRevisionsResponse>;
  restoreRevision(id: string, revisionId: string, input: BlogRevisionRestoreInput): Promise<BlogPostResponse>;
  saveAutosave(id: string, input: BlogAutosaveInput): Promise<BlogAutosaveResponse>;
  getAutosave(id: string): Promise<BlogAutosaveResponse>;
  clearAutosave(id: string): Promise<BlogAutosaveResponse>;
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
    list: async ({ page = 1, limit = 20, status, q, authorId, categorySlug } = {}) =>
      (
        await api.index.$get({
          query: {
            page: String(page),
            limit: String(limit),
            status,
            q: q?.trim() || undefined,
            authorId,
            categorySlug,
          },
        })
      ).json() as Promise<BlogListResponse>,
    clone: async (id) => (await api[':id'].clone.$post({ param: { id } })).json() as unknown as BlogPostResponse,
    bulk: async (ids, action) =>
      (await api.bulk.$post({ json: { ids, action } })).json() as unknown as {
        success: boolean;
        message: string;
        data?: { results: Array<{ id: string; success: boolean; code: string }> };
      },
    comments: async (slug) =>
      (await api['by-slug'][':slug'].comments.$get({ param: { slug } })).json() as unknown as {
        success: boolean;
        message: string;
        data?: { comments: BlogPublicComment[] };
      },
    submitComment: async (slug, input) =>
      (await api['by-slug'][':slug'].comments.$post({ param: { slug }, json: input })).json() as unknown as {
        success: boolean;
        message: string;
        data?: { comment: { id: string; status: string } };
      },
    adminComments: async ({ status, page = 1, limit = 50 } = {}) =>
      (await api.admin.comments.$get({ query: { status, page: String(page), limit: String(limit) } })).json() as unknown as {
        success: boolean;
        message: string;
        data?: { comments: BlogAdminComment[]; total: number; counts: Record<BlogCommentStatus, number> };
      },
    moderateComment: async (id, status) =>
      (await api.admin.comments[':id'].$patch({ param: { id }, json: { status } })).json() as unknown as {
        success: boolean;
        message: string;
        data?: { comment: BlogAdminComment };
      },
    deleteComment: async (id) =>
      (await api.admin.comments[':id'].$delete({ param: { id } })).json() as unknown as BlogDeleteResponse,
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
    restore: async (id) =>
      (await api[':id'].restore.$post({ param: { id } })).json() as unknown as BlogPostResponse,
    removePermanent: async (id) =>
      (await api[':id'].permanent.$delete({ param: { id } })).json() as unknown as BlogDeleteResponse,
    revisions: async (id) =>
      (await api[':id'].revisions.$get({ param: { id } })).json() as unknown as BlogRevisionsResponse,
    revision: async (id, revisionId) =>
      (await api[':id'].revisions[':revisionId'].$get({ param: { id, revisionId } })).json() as unknown as BlogRevisionsResponse,
    restoreRevision: async (id, revisionId, input) =>
      (
        await api[':id'].revisions[':revisionId'].restore.$post({ param: { id, revisionId }, json: input })
      ).json() as unknown as BlogPostResponse,
    saveAutosave: async (id, input) =>
      (await api[':id'].autosave.$put({ param: { id }, json: input })).json() as unknown as BlogAutosaveResponse,
    getAutosave: async (id) =>
      (await api[':id'].autosave.$get({ param: { id } })).json() as unknown as BlogAutosaveResponse,
    clearAutosave: async (id) =>
      (await api[':id'].autosave.$delete({ param: { id } })).json() as unknown as BlogAutosaveResponse,
  };
}
