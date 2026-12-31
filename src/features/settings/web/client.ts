import { hc } from 'hono/client';
import type {
  AdminSettingsSuccess,
  BrandingVariant,
  PublicSettingsSuccess,
  SettingsError,
  SettingsUpdateEntry,
  SettingsUpdateResponse,
  SettingsUploadResponse,
} from '../contract';
import type { createSettingsRoutes } from '..';
import type { SettingsWebCsrf } from './host';

export interface SettingsClient {
  /** Public branding/appearance/contact/SEO values; safe to call without a session. */
  getPublic(): Promise<PublicSettingsSuccess>;
  /** Every setting with its revision, for the settings page. */
  listAdmin(): Promise<AdminSettingsSuccess | { success: false; message: string; code: string }>;
  update(entries: SettingsUpdateEntry[]): Promise<SettingsUpdateResponse>;
  /** Uploads one branding file (logo, favicon, OG image); the server stores it and applies it to its setting. */
  uploadBranding(variant: BrandingVariant, file: File): Promise<SettingsUploadResponse>;
}

export interface SettingsClientOptions {
  baseUrl?: string;
  /**
   * CSRF provider for state-changing requests. Supplied by the caller —
   * usually the page's `SettingsWebHost` from the application binding. Without
   * it, mutations reach the server without a CSRF token and fail closed
   * there instead of masking the missing provider.
   */
  csrf?: SettingsWebCsrf;
}

export function createSettingsClient(options: SettingsClientOptions = {}): SettingsClient {
  const { baseUrl = '/api/settings', csrf } = options;

  /** Same-origin `fetch` carrying the session cookie and, on writes, the host's CSRF token. */
  const apiFetch: typeof fetch = async (input, init = {}) => {
    const method = (init.method ?? 'GET').toUpperCase();
    if (method !== 'GET' && method !== 'HEAD') await csrf?.ensureToken();
    return fetch(input, { ...init, credentials: 'include', headers: csrf ? csrf.headers(init.headers) : init.headers });
  };
  const api = hc<ReturnType<typeof createSettingsRoutes>>(baseUrl.replace(/\/$/, ''), { fetch: apiFetch });

  return {
    getPublic: async () => (await api.index.$get()).json() as Promise<PublicSettingsSuccess>,
    // hc infers only the 200 shape; guard refusals share the contract error shape.
    listAdmin: async () => (await api.admin.$get()).json() as unknown as AdminSettingsSuccess | SettingsError,
    update: async (entries) => (await api.admin.$put({ json: { entries } })).json() as Promise<SettingsUpdateResponse>,
    uploadBranding: async (variant, file) => {
      const form = new FormData();
      form.append('file', file);
      const response = await apiFetch(`${baseUrl.replace(/\/$/, '')}/admin/branding/${variant}`, { method: 'POST', body: form });
      return response.json() as Promise<SettingsUploadResponse>;
    },
  };
}
