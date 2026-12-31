/**
 * In-process cache for server-rendered public pages.
 *
 * Keyed by pathname (public pages do not vary by query or session — drafts
 * are never rendered by the SSR entry, only published posts). Entries live
 * 60 seconds; blog writes invalidate their slug and the listing immediately
 * through the binding's host callback, so the TTL is only a safety bound.
 */
export interface PublicPageCacheEntry {
  body: string;
  status: number;
  etag: string;
  expiresAt: number;
}

const TTL_MS = 60_000;
const entries = new Map<string, PublicPageCacheEntry>();

export const publicPageCache = {
  get(pathname: string): PublicPageCacheEntry | undefined {
    const entry = entries.get(pathname);
    if (!entry) return undefined;
    if (Date.now() > entry.expiresAt) {
      entries.delete(pathname);
      return undefined;
    }
    return entry;
  },
  set(pathname: string, entry: Omit<PublicPageCacheEntry, 'expiresAt'>): void {
    entries.set(pathname, { ...entry, expiresAt: Date.now() + TTL_MS });
  },
  invalidateBlog(slug?: string): void {
    entries.delete('/blog');
    if (slug) entries.delete(`/blog/${slug}`);
  },
};
