import type { Hono } from 'hono';
import {
  createSettingsRoutes,
  SETTINGS_PERMISSIONS,
  settingsAccess,
  type SettingsServerHost,
} from '../../features/settings';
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
const settingsServerHost: SettingsServerHost = {
  sessionCookieName: SESSION_COOKIE_NAME,
  resolveActor: (sessionToken) => {
    const user = getCurrentUser(sessionToken);
    return user ? { id: user.id } : undefined;
  },
  access: settingsAccess('settings'),
  allows: (actorId, rule) => isAllowed(actorId, rule),
};

const settingsRoutes = createSettingsRoutes(settingsServerHost);

export default function composeSettingsServer(app: Hono): void {
  app.route('/api/settings', settingsRoutes);
}
