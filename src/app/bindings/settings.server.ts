import type { Hono } from 'hono';
import { resolve } from 'node:path';
import {
  createSettingsRoutes,
  SETTINGS_PERMISSIONS,
  SETTINGS_ROUTE_POLICIES,
  settingsAccess,
  type SettingsServerHost,
} from '../../features/settings';
import { declareRoutePolicies } from '../../shared/security';
import { createLocalAssetStorage } from '../../shared/storage';
import {
  declarePermissions,
  getCurrentUser,
  isAllowed,
  SESSION_COOKIE_NAME,
} from '../../features/auth';

// Auth owns the permission rows; it writes settings.view and settings.edit at startup.
declarePermissions('settings', SETTINGS_PERMISSIONS);

/**
 * Application-owned Auth adapter for Settings: Auth supplies identity and
 * RBAC, Settings enforces the rules its routes declare.
 */
const assetStorage = createLocalAssetStorage({ root: resolve(process.cwd(), 'storage') });

const settingsServerHost: SettingsServerHost = {
  sessionCookieName: SESSION_COOKIE_NAME,
  assetStorage,
  resolveActor: (sessionToken) => {
    const user = getCurrentUser(sessionToken);
    return user ? { id: user.id } : undefined;
  },
  access: settingsAccess('settings'),
  allows: (actorId, rule) => isAllowed(actorId, rule),
};

const settingsRoutes = createSettingsRoutes(settingsServerHost);

export default function composeSettingsServer(app: Hono): void {
  declareRoutePolicies(app, '/api/settings', SETTINGS_ROUTE_POLICIES);
  app.route('/api/settings', settingsRoutes);
}
