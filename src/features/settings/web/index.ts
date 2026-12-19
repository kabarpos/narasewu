export { SETTINGS_PERMISSIONS, settingsAccess } from '../contract';
export type { SettingsAccess } from '../contract';
export { createSettingsClient, type SettingsClient, type SettingsClientOptions } from './client';
export type { SettingsWebCsrf, SettingsWebHost } from './host';
export { default as SettingsPage } from './pages/SettingsPage.vue';
