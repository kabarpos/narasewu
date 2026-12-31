import { defineAsyncComponent } from 'vue';

export { SETTINGS_PERMISSIONS, settingsAccess } from '../contract';
export type { SettingsAccess } from '../contract';
export { createSettingsClient, type SettingsClient, type SettingsClientOptions } from './client';
export type { SettingsWebCsrf, SettingsWebHost } from './host';
export const SettingsPage = defineAsyncComponent(() => import('./pages/SettingsPage.vue'));
