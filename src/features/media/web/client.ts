import { hc } from 'hono/client';
import type {
  MediaDeleteResponse,
  MediaItemResponse,
  MediaListResponse,
  MediaUpdateInput,
  MediaUsagesResponse,
} from '../contract';
import type { createMediaRoutes } from '..';
import type { MediaWebCsrf } from './host';
import type { MediaKind, MediaSort } from '../contract';

export interface MediaClient {
  list(input?: {
    page?: number;
    limit?: number;
    q?: string;
    scope?: 'mine' | 'all';
    sort?: MediaSort;
    unused?: boolean;
    kind?: MediaKind;
  }): Promise<MediaListResponse>;
  trash(): Promise<MediaListResponse>;
  restore(id: string): Promise<MediaDeleteResponse>;
  purge(id: string): Promise<MediaDeleteResponse>;
  getById(id: string): Promise<MediaItemResponse>;
  upload(file: File): Promise<MediaItemResponse>;
  replace(id: string, file: File): Promise<MediaItemResponse>;
  update(id: string, input: MediaUpdateInput): Promise<MediaItemResponse>;
  remove(id: string): Promise<MediaDeleteResponse>;
  usages(id: string): Promise<MediaUsagesResponse>;
}

export interface MediaClientOptions {
  baseUrl?: string;
  /**
   * CSRF provider for state-changing requests. Supplied by the caller —
   * usually the page's `MediaWebHost` from the application binding.
   */
  csrf?: MediaWebCsrf;
}

export function createMediaClient(options: MediaClientOptions = {}): MediaClient {
  const { baseUrl = '/api/media', csrf } = options;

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
  const api = hc<ReturnType<typeof createMediaRoutes>>(baseUrl.replace(/\/$/, ''), { fetch: apiFetch });

  return {
    list: async ({ page = 1, limit = 24, q, scope = 'mine', sort = 'newest', unused, kind } = {}) =>
      (
        await api.index.$get({
          query: {
            page: String(page),
            limit: String(limit),
            q: q?.trim() || undefined,
            scope,
            sort,
            unused: unused ? 'true' : undefined,
            kind,
          },
        })
      ).json() as Promise<MediaListResponse>,
    trash: async () => (await api.trash.$get()).json() as unknown as MediaListResponse,
    restore: async (id) =>
      (await api[':id'].restore.$post({ param: { id } })).json() as unknown as MediaDeleteResponse,
    purge: async (id) =>
      (await api[':id'].permanent.$delete({ param: { id } })).json() as unknown as MediaDeleteResponse,
    // hc infers only the success shape; guard refusals share the contract error shapes.
    getById: async (id) => (await api[':id'].$get({ param: { id } })).json() as unknown as MediaItemResponse,
    upload: async (file) => (await api.index.$post({ form: { file } })).json() as unknown as MediaItemResponse,
    // The replace route parses multipart manually, so hc infers no form
    // input; post the FormData through the same CSRF-aware fetch directly.
    replace: async (id, file) => {
      const form = new FormData();
      form.append('id', id);
      form.append('file', file);
      const response = await apiFetch(`${baseUrl.replace(/\/$/, '')}/replace`, { method: 'POST', body: form });
      return response.json() as Promise<MediaItemResponse>;
    },
    update: async (id, input) =>
      (await api[':id'].$patch({ param: { id }, json: input })).json() as unknown as MediaItemResponse,
    remove: async (id) => (await api[':id'].$delete({ param: { id } })).json() as unknown as MediaDeleteResponse,
    usages: async (id) =>
      (await api[':id'].usages.$get({ param: { id } })).json() as unknown as MediaUsagesResponse,
  };
}
