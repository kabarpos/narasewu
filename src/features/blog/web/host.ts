import type { Component } from 'vue';
import type { MediaWebHost } from '../../media/web';

/** CSRF provider for state-changing requests, supplied by the application binding (Auth owns the token). */
export interface BlogWebCsrf {
  ensureToken(): Promise<unknown>;
  headers(headers?: HeadersInit): Record<string, string>;
}

export interface BlogWebHost {
  readonly csrf: BlogWebCsrf;
  /** Media library access for the cover picker, supplied by the application binding. */
  readonly media: MediaWebHost;
  /** The media picker's component, supplied by the application binding (this Feature does not import Media's internals). */
  readonly mediaPicker: Component;
}
