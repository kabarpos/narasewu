import { getDatabase } from '../../../shared/database';
import {
  SETTING_DEFINITIONS,
  SETTING_VALUE_SCHEMAS,
  settingDefinition,
  type SettingKey,
  type SettingValue,
  type SettingsUpdateEntry,
  type StoredSetting,
} from '../contract';

interface SettingRow {
  key: string;
  value_json: string;
  revision: number;
  updated_at: number;
}

const ORDER: ReadonlyMap<string, number> = new Map(SETTING_DEFINITIONS.map((definition, index) => [definition.key, index]));

/** Every registry key exists as a row, at its default until someone edits it. */
export function ensureSettingDefaults(): void {
  const now = Date.now();
  const insert = getDatabase().prepare(
    'INSERT OR IGNORE INTO settings (key, value_json, revision, updated_at) VALUES (?, ?, ?, ?)',
  );
  for (const definition of SETTING_DEFINITIONS) {
    insert.run(definition.key, JSON.stringify(definition.defaultValue), 1, now);
  }
}

function valueFromRow(row: SettingRow): SettingValue {
  const definition = settingDefinition(row.key);
  try {
    const parsed = JSON.parse(row.value_json) as unknown;
    if (definition && typeof parsed === typeof definition.defaultValue) return parsed as SettingValue;
  } catch {
    // A stored value that no longer parses or matches its definition falls back to the default.
  }
  return definition?.defaultValue ?? '';
}

function fromRow(row: SettingRow): StoredSetting {
  return {
    key: row.key as SettingKey,
    value: valueFromRow(row),
    revision: row.revision,
    updatedAt: row.updated_at,
  };
}

/** All settings in registry order, defaults materialized on first read. */
export function listSettings(): StoredSetting[] {
  ensureSettingDefaults();
  const rows = getDatabase().prepare('SELECT key, value_json, revision, updated_at FROM settings').all() as SettingRow[];
  return rows
    .map(fromRow)
    .filter((setting) => ORDER.has(setting.key))
    .sort((a, b) => (ORDER.get(a.key) ?? 0) - (ORDER.get(b.key) ?? 0));
}

/** Only the settings marked public leave the server without a session. */
export function listPublicSettings(): Record<string, SettingValue> {
  const values: Record<string, SettingValue> = {};
  for (const setting of listSettings()) {
    if (settingDefinition(setting.key)?.visibility === 'public') values[setting.key] = setting.value;
  }
  return values;
}

/** The parsed value for a key, or undefined when the key or value is not acceptable. */
export function parseSettingValue(key: string, value: unknown): SettingValue | undefined {
  const definition = settingDefinition(key);
  if (!definition) return undefined;
  const parsed = SETTING_VALUE_SCHEMAS[key as SettingKey].safeParse(value);
  if (!parsed.success || typeof parsed.data !== typeof definition.defaultValue) return undefined;
  return parsed.data as SettingValue;
}

/**
 * Writes one already-parsed value and raises its revision. Uploads apply
 * immediately whatever the revision the page holds (same precedent as an
 * avatar photo): the file is stored first, this commits its served path.
 */
export function setSettingValue(key: SettingKey, value: SettingValue): StoredSetting {
  ensureSettingDefaults();
  const now = Date.now();
  getDatabase()
    .prepare(
      `INSERT INTO settings (key, value_json, revision, updated_at) VALUES (?, ?, 1, ?)
       ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, revision = settings.revision + 1, updated_at = excluded.updated_at`,
    )
    .run(key, JSON.stringify(value), now);
  const row = getDatabase().prepare('SELECT key, value_json, revision, updated_at FROM settings WHERE key = ?').get(key) as SettingRow;
  return fromRow(row);
}

export type SettingsUpdateResult =
  | { status: 'updated'; settings: StoredSetting[] }
  | { status: 'stale'; current: StoredSetting[] };

/**
 * Applies edits that were based on the submitted revisions. Any entry whose
 * revision moved since refuses the whole batch (409 in the route) with every
 * setting as it is now, so the caller can rebase instead of overwriting.
 */
export function updateSettings(entries: readonly SettingsUpdateEntry[]): SettingsUpdateResult {
  ensureSettingDefaults();
  const database = getDatabase();
  const update = database.prepare(
    'UPDATE settings SET value_json = ?, revision = revision + 1, updated_at = ? WHERE key = ? AND revision = ?',
  );
  const apply = database.transaction((): SettingsUpdateResult => {
    for (const entry of entries) {
      const written = update.run(JSON.stringify(entry.value), Date.now(), entry.key, entry.revision);
      if (written.changes === 0) return { status: 'stale', current: listSettings() };
    }
    return { status: 'updated', settings: listSettings() };
  });
  return apply();
}
