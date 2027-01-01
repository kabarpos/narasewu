import type { BlogCategory, BlogPost } from '../contract';

/**
 * Data the server renderer prefetched for this request. On the server it
 * arrives through Vue's SSR context; in the browser the entry injects the
 * same object as `window.__NARA_SSR__` so hydration starts from the exact
 * server-rendered state instead of refetching.
 */
export interface BlogSsrState {
  posts?: BlogPost[];
  post?: BlogPost;
  postError?: string;
  page?: number;
  totalPages?: number;
  archiveTitle?: string;
  categories?: BlogCategory[];
}

export function initialBlogState(context: unknown): BlogSsrState {
  if (context && typeof context === 'object') return context as BlogSsrState;
  const injected = (globalThis as { __NARA_SSR__?: unknown }).__NARA_SSR__;
  if (injected && typeof injected === 'object') return injected as BlogSsrState;
  return {};
}
