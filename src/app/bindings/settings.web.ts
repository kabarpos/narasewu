import type { RouteRecordRaw } from 'vue-router';
import { SettingsPage, type SettingsWebHost } from '../../features/settings/web';
import { settingsAccess } from '../../features/settings';
import { csrfHeaders, ensureCsrfToken } from '../../features/auth/web';

// Application-owned Auth adapter and route placement for Settings.
const access = settingsAccess('settings');

const settingsWebHost: SettingsWebHost = {
  csrf: {
    headers: (extra) => csrfHeaders(extra),
    ensureToken: () => ensureCsrfToken(),
  },
};

export default [
  {
    path: '/settings',
    name: 'settings',
    component: SettingsPage,
    props: { host: settingsWebHost },
    meta: { requiresAuth: true, requiresAccess: access.view, nav: { label: 'Settings' } },
  },
] satisfies RouteRecordRaw[];
