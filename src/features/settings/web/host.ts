/** CSRF provider for state-changing requests, supplied by the application binding (Auth owns the token). */
export interface SettingsWebCsrf {
  ensureToken(): Promise<unknown>;
  headers(headers?: HeadersInit): Record<string, string>;
}

export interface SettingsWebHost {
  readonly csrf: SettingsWebCsrf;
}
