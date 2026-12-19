import { getCookie } from 'hono/cookie';
import { Hono } from 'hono';
import {
  SETTINGS_STALE_REVISION,
  settingsUpdateSchema,
  type AdminSettingsSuccess,
  type PublicSettingsSuccess,
} from '../contract';
import type { SettingsServerHost } from './host';
import { listPublicSettings, listSettings, parseSettingValue, updateSettings } from './repository';
import { createGuard, jsonInput, publicRoute } from '../../../shared/security';

export function createSettingsRoutes(host: SettingsServerHost) {
  const guard = createGuard(
    (context) => host.resolveActor(getCookie(context, host.sessionCookieName)),
    (actor, rule) => host.allows(actor.id, rule),
  );

  return new Hono()
    .get('/', publicRoute, (context) =>
      context.json({
        success: true as const,
        message: 'OK',
        data: { settings: listPublicSettings() },
      } satisfies PublicSettingsSuccess),
    )
    .get('/admin', guard.allow(host.access.view), (context) =>
      context.json({
        success: true as const,
        message: 'OK',
        data: { settings: listSettings() },
      } satisfies AdminSettingsSuccess),
    )
    .put('/admin', guard.allow(host.access.edit), jsonInput(settingsUpdateSchema), (context) => {
      const input = context.req.valid('json');
      const entries = input.entries.map((entry) => ({ ...entry, value: parseSettingValue(entry.key, entry.value) }));
      const invalid = entries.find((entry) => entry.value === undefined);
      if (invalid) {
        return context.json(
          { success: false as const, message: `Invalid value for setting "${invalid.key}"`, code: 'VALIDATION_ERROR' as const },
          400,
        );
      }
      const result = updateSettings(entries as typeof input.entries);
      if (result.status === 'stale') {
        return context.json(
          {
            success: false as const,
            message: 'Settings changed since you opened them',
            code: SETTINGS_STALE_REVISION,
            current: result.current,
          },
          409,
        );
      }
      return context.json({
        success: true as const,
        message: 'Settings saved',
        data: { settings: result.settings },
      } satisfies AdminSettingsSuccess);
    });
}
