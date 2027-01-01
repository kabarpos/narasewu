import { ref } from 'vue';
import { createSettingsClient } from '../features/settings/web';

/**
 * Which optional modules (blog, a future shop, …) this install switched on.
 * The switches themselves are public settings (`modules.<key>_enabled`, owned
 * and toggled from the Settings page); this state just mirrors them for the
 * router guard and the shell navigation. Modules default on so installing a
 * Feature shows it until an administrator switches it off.
 */
export const enabledModules = ref<ReadonlySet<string>>(new Set(['blog']));

let loadPromise: Promise<void> | undefined;

function parseEnabledModules(settings: Record<string, unknown>): ReadonlySet<string> {
  const enabled = new Set<string>(['blog']);
  for (const [key, value] of Object.entries(settings)) {
    if (!key.startsWith('modules.') || !key.endsWith('_enabled')) continue;
    const moduleKey = key.slice('modules.'.length, -'_enabled'.length);
    if (value === true) enabled.add(moduleKey);
    else if (value === false) enabled.delete(moduleKey);
  }
  return enabled;
}

export function loadEnabledModules(): Promise<void> {
  loadPromise ??= (async () => {
    try {
      const response = await createSettingsClient().getPublic();
      if (response.success) {
        enabledModules.value = parseEnabledModules(response.data.settings);
      }
    } catch {
      // Keep the defaults: a transient settings failure must not make
      // installed modules vanish from navigation.
    }
  })();
  return loadPromise;
}

export function refreshEnabledModules(): Promise<void> {
  loadPromise = undefined;
  return loadEnabledModules();
}

if (typeof window !== 'undefined') {
  window.addEventListener('nara-modules-changed', () => {
    void refreshEnabledModules();
  });
}
