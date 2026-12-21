<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import {
  SETTING_DEFINITIONS,
  SETTING_GROUPS,
  SETTINGS_STALE_REVISION,
  type SettingDefinition,
  type SettingValue,
  type SettingsUpdateResponse,
  type StoredSetting,
} from '../../contract';
import { createSettingsClient } from '../client';
import type { SettingsWebHost } from '../host';

const props = defineProps<{ host: SettingsWebHost }>();
const client = createSettingsClient({ csrf: props.host.csrf });

const entries = ref<StoredSetting[]>([]);
const values = ref<Record<string, SettingValue>>({});
const isLoading = ref(false);
const isSaving = ref(false);
const errorMessage = ref('');
const successMessage = ref('');

const sections = computed(() =>
  SETTING_GROUPS.map((group) => ({
    ...group,
    fields: SETTING_DEFINITIONS.filter((field) => field.group === group.id && field.visibleInUi),
    internal: SETTING_DEFINITIONS.some((field) => field.group === group.id && field.visibility === 'internal'),
  })).filter((section) => section.fields.length > 0),
);

function adopt(settings: StoredSetting[]): void {
  entries.value = settings;
  const next: Record<string, SettingValue> = {};
  for (const setting of settings) next[setting.key] = setting.value;
  values.value = next;
}

async function load(): Promise<void> {
  isLoading.value = true;
  errorMessage.value = '';
  try {
    const response = await client.listAdmin();
    if (!response.success) throw new Error(response.message || 'Unable to load settings');
    adopt(response.data.settings);
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : 'Unable to load settings';
  } finally {
    isLoading.value = false;
  }
}

function isStale(response: SettingsUpdateResponse): response is Extract<SettingsUpdateResponse, { code: typeof SETTINGS_STALE_REVISION }> {
  return !response.success && response.code === SETTINGS_STALE_REVISION && 'current' in response;
}

function setValue(key: string, value: SettingValue): void {
  values.value = { ...values.value, [key]: value };
}

function textValue(event: Event): string {
  return (event.target as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement).value;
}

async function save(): Promise<void> {
  isSaving.value = true;
  errorMessage.value = '';
  successMessage.value = '';
  try {
    const changed = entries.value
      .filter((entry) => values.value[entry.key] !== undefined)
      .map((entry) => ({ key: entry.key, revision: entry.revision, value: values.value[entry.key] as SettingValue }));
    const response = await client.update(changed);
    if (response.success) {
      adopt(response.data.settings);
      successMessage.value = 'Settings saved.';
      return;
    }
    if (isStale(response)) {
      adopt(response.current);
      errorMessage.value = 'Settings changed since you opened them. Showing the latest values — review and save again.';
      return;
    }
    errorMessage.value = response.message;
  } catch {
    errorMessage.value = 'Unable to save settings';
  } finally {
    isSaving.value = false;
  }
}

function fieldHint(field: SettingDefinition): string {
  if (field.type === 'file') return 'Absolute path (e.g. /images/logo.svg) or https URL.';
  return '';
}

onMounted(() => {
  void load();
});
</script>

<template>
  <main class="nara-page">
    <section class="nara-page-inner settings-stack">
      <header>
        <h1 class="nara-page-title">Settings<span class="nara-page-title-accent">.</span></h1>
        <p class="nara-page-lede">General, appearance, contact, SEO, email, and session settings for this site. Public values are readable without signing in; internal ones stay on the server.</p>
      </header>

      <p v-if="errorMessage" class="settings-alert settings-alert--error" role="alert">{{ errorMessage }}</p>
      <p v-else-if="successMessage" class="settings-alert settings-alert--ok" role="status">{{ successMessage }}</p>

      <div class="nara-page-body settings-groups">
        <section v-for="section in sections" :key="section.id" class="settings-group">
          <div class="settings-group-head">
            <h2>{{ section.label }}</h2>
            <span v-if="section.internal" class="settings-badge">Internal</span>
          </div>

          <div v-for="field in section.fields" :key="field.key" class="settings-field">
            <div class="settings-field-label">
              <span class="settings-label">{{ field.label }}</span>
              <span class="settings-key">{{ field.key }}</span>
              <small v-if="fieldHint(field)" class="settings-hint">{{ fieldHint(field) }}</small>
            </div>
            <div class="settings-control">
              <input
                v-if="field.type === 'string' || field.type === 'file'"
                type="text"
                class="settings-input"
                :aria-label="field.label"
                :value="String(values[field.key] ?? '')"
                @input="setValue(field.key, textValue($event))"
              />
              <textarea
                v-else-if="field.type === 'textarea'"
                rows="3"
                class="settings-input settings-textarea"
                :aria-label="field.label"
                :value="String(values[field.key] ?? '')"
                @input="setValue(field.key, textValue($event))"
              />
              <select
                v-else-if="field.type === 'select'"
                class="settings-input settings-select"
                :aria-label="field.label"
                :value="String(values[field.key] ?? '')"
                @change="setValue(field.key, textValue($event))"
              >
                <option v-for="option in field.options" :key="option" :value="option">{{ option }}</option>
              </select>
              <input
                v-else-if="field.type === 'number'"
                type="number"
                min="60"
                class="settings-input settings-number"
                :aria-label="field.label"
                :value="values[field.key] ?? ''"
                @input="setValue(field.key, Number(textValue($event)))"
              />
              <input
                v-else-if="field.type === 'boolean'"
                type="checkbox"
                class="settings-check"
                :aria-label="field.label"
                :checked="values[field.key] === true"
                @change="setValue(field.key, ($event.target as HTMLInputElement).checked)"
              />
              <input
                v-else-if="field.type === 'color'"
                type="color"
                class="settings-color"
                :aria-label="field.label"
                :value="String(values[field.key] ?? '#000000')"
                @input="setValue(field.key, textValue($event))"
              />
            </div>
          </div>
        </section>
      </div>

      <div class="settings-actionbar">
        <p class="settings-actionbar-status" role="status">
          {{ isLoading ? 'Loading settings…' : isSaving ? 'Saving…' : successMessage || 'Changes apply to the whole site.' }}
        </p>
        <button type="button" class="settings-primary" :disabled="isLoading || isSaving" @click="save">
          {{ isSaving ? 'Saving…' : 'Save settings' }}
        </button>
      </div>
    </section>
  </main>
</template>

<style scoped>
.settings-stack {
  display: flex;
  flex-direction: column;
  gap: 20px;
}
.settings-groups {
  display: flex;
  flex-direction: column;
  gap: 20px;
  margin-top: 0;
}
.settings-alert {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 12px 16px;
  border: 1px solid;
  border-radius: 14px;
  font-size: 14px;
}
.settings-alert--error {
  border-color: color-mix(in srgb, var(--destructive) 30%, transparent);
  background: color-mix(in srgb, var(--destructive) 8%, transparent);
  color: var(--nara-danger);
}
.settings-alert--ok {
  border-color: color-mix(in srgb, var(--primary) 30%, transparent);
  background: color-mix(in srgb, var(--primary) 8%, transparent);
  color: var(--primary);
}
.settings-group {
  border: 1px solid var(--border);
  border-radius: 16px;
  background: var(--card);
  padding: 20px 24px 8px;
}
.settings-group-head {
  display: flex;
  align-items: center;
  gap: 10px;
  padding-bottom: 6px;
}
.settings-group-head h2 {
  margin: 0;
  font-family: var(--font-heading);
  font-size: 17px;
  font-weight: 700;
  letter-spacing: -0.01em;
}
.settings-badge {
  font-size: 11px;
  font-weight: 600;
  color: var(--nara-muted);
  border: 1px solid var(--border);
  border-radius: 999px;
  padding: 2px 8px;
}
.settings-field {
  display: grid;
  gap: 8px;
  padding: 16px 0;
  border-top: 1px solid color-mix(in srgb, var(--border) 65%, transparent);
}
@media (min-width: 760px) {
  .settings-field {
    grid-template-columns: 260px minmax(0, 1fr);
    gap: 24px;
    align-items: start;
  }
}
.settings-field-label {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.settings-label {
  font-size: 14px;
  font-weight: 650;
}
.settings-key {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11.5px;
  color: var(--nara-muted);
}
.settings-hint {
  font-size: 12px;
  color: var(--nara-muted);
  margin-top: 4px;
}
.settings-control {
  display: flex;
  align-items: center;
  min-width: 0;
}
.settings-input {
  width: 100%;
  max-width: 480px;
  height: 44px;
  padding: 0 14px;
  border: 1px solid var(--border);
  border-radius: 12px;
  background: var(--background);
  color: var(--foreground);
  font-size: 14px;
  outline: none;
  transition: border-color 0.15s ease, box-shadow 0.15s ease;
}
.settings-input:focus {
  border-color: var(--primary);
  box-shadow: 0 0 0 4px color-mix(in srgb, var(--primary) 12%, transparent);
}
.settings-textarea {
  height: auto;
  min-height: 76px;
  padding: 10px 14px;
  line-height: 1.5;
  resize: vertical;
}
.settings-select {
  text-transform: capitalize;
}
.settings-number {
  max-width: 200px;
}
.settings-check {
  width: 22px;
  height: 22px;
  accent-color: var(--primary);
  cursor: pointer;
}
.settings-color {
  width: 52px;
  height: 44px;
  padding: 4px;
  border: 1px solid var(--border);
  border-radius: 12px;
  background: var(--background);
  cursor: pointer;
}
.settings-actionbar {
  position: sticky;
  bottom: 16px;
  z-index: 5;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 12px 16px;
  border: 1px solid var(--border);
  border-radius: 16px;
  background: var(--card);
  box-shadow: var(--nara-shadow);
}
.settings-actionbar-status {
  margin: 0;
  font-size: 13.5px;
  color: var(--nara-muted);
}
.settings-primary {
  display: inline-flex;
  flex: none;
  height: 44px;
  align-items: center;
  padding: 0 20px;
  border-radius: 13px;
  background: var(--nara-ink-raised);
  color: var(--nara-ink-fg);
  font-size: 14px;
  font-weight: 700;
  box-shadow: inset 0 0 0 1px var(--nara-ink-raised-line), var(--nara-shadow);
  transition: transform 0.15s ease, box-shadow 0.15s ease, opacity 0.15s ease;
}
.settings-primary:hover:not(:disabled) {
  transform: translateY(-1px);
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--primary) 60%, transparent), var(--nara-shadow);
}
.settings-primary:disabled {
  cursor: not-allowed;
  opacity: 0.5;
}
</style>
