/** CSRF provider for state-changing requests, supplied by the application binding (Auth owns the token). */
export interface MediaWebCsrf {
  ensureToken(): Promise<unknown>;
  headers(headers?: HeadersInit): Record<string, string>;
}

export interface MediaWebHost {
  readonly csrf: MediaWebCsrf;
  /** Whether the signed-in account may browse every user's media (media.manage-all). */
  readonly canManageAll: boolean;
}
