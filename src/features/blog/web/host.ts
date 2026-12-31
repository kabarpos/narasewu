/** CSRF provider for state-changing requests, supplied by the application binding (Auth owns the token). */
export interface BlogWebCsrf {
  ensureToken(): Promise<unknown>;
  headers(headers?: HeadersInit): Record<string, string>;
}

export interface BlogWebHost {
  readonly csrf: BlogWebCsrf;
}
