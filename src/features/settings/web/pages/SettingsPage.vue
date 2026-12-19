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
  <div class="settings-page">
    <header class="settings-head">
      <div>
        <h1>Site Settings</h1>
        <p>General, appearance, contact, SEO, email, and session settings for this site.</p>
      </div>
      <button type="button" class="settings-save" :disabled="isLoading || isSaving" @click="save">
        {{ isSaving ? 'Saving…' : 'Save settings' }}
      </button>
    </header>

    <p v-if="errorMessage" class="settings-error" role="alert">{{ errorMessage }}</p>
    <p v-else-if="successMessage" class="settings-success" role="status">{{ successMessage }}</p>
    <p v-if="isLoading" class="settings-loading" role="status">Loading settings…</p>

    <section v-for="section in sections" :key="section.id" class="settings-group">
      <div class="settings-group-head">
        <h2>{{ section.label }}</h2>
        <span v-if="section.internal" class="settings-badge">Internal</span>
      </div>

      <label v-for="field in section.fields" :key="field.key" class="settings-field">
        <span class="settings-label">{{ field.label }}</span>
        <span class="settings-key">{{ field.key }}</span>

        <input
          v-if="field.type === 'string' || field.type === 'file'"
          type="text"
          :value="String(values[field.key] ?? '')"
          @input="setValue(field.key, textValue($event))"
        />
        <textarea
          v-else-if="field.type === 'textarea'"
          rows="3"
          :value="String(values[field.key] ?? '')"
          @input="setValue(field.key, textValue($event))"
        />
        <select
          v-else-if="field.type === 'select'"
          :value="String(values[field.key] ?? '')"
          @change="setValue(field.key, textValue($event))"
        >
          <option v-for="option in field.options" :key="option" :value="option">{{ option }}</option>
        </select>
        <input
          v-else-if="field.type === 'number'"
          type="number"
          min="60"
          :value="values[field.key] ?? ''"
          @input="setValue(field.key, Number(textValue($event)))"
        />
        <input
          v-else-if="field.type === 'boolean'"
          type="checkbox"
          :checked="values[field.key] === true"
          @change="setValue(field.key, ($event.target as HTMLInputElement).checked)"
        />
        <input
          v-else-if="field.type === 'color'"
          type="color"
          :value="String(values[field.key] ?? '#000000')"
          @input="setValue(field.key, textValue($event))"
        />
        <small v-if="fieldHint(field)" class="settings-hint">{{ fieldHint(field) }}</small>
      </label>
    </section>
  </div>
</template>

<style scoped>
.settings-page {
  display: flex;
  flex-direction: column;
  gap: 1.25rem;
  max-width: 52rem;
}
.settings-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 1rem;
}
.settings-head h1 {
  margin: 0;
  font-size: 1.5rem;
}
.settings-head p {
  margin: 0.25rem 0 0;
  opacity: 0.7;
}
.settings-save {
  flex: none;
  padding: 0.5rem 1rem;
  border-radius: 0.5rem;
  border: 1px solid transparent;
  background: var(--accent, #111827);
  color: #fff;
  cursor: pointer;
}
.settings-save:disabled {
  opacity: 0.5;
  cursor: default;
}
.settings-error {
  border: 1px solid var(--error, #dc2626);
  border-radius: 0.5rem;
  padding: 0.75rem 1rem;
}
.settings-success {
  border: 1px solid var(--success, #16a34a);
  border-radius: 0.5rem;
  padding: 0.75rem 1rem;
}
.settings-group {
  border: 1px solid var(--border, #e5e7eb);
  border-radius: 0.75rem;
  padding: 1rem 1.25rem;
  display: flex;
  flex-direction: column;
  gap: 0.9rem;
}
.settings-group-head {
  display: flex;
  align-items: center;
  gap: 0.5rem;
}
.settings-group-head h2 {
  margin: 0;
  font-size: 1.05rem;
}
.settings-badge {
  font-size: 0.7rem;
  border: 1px solid var(--border, #e5e7eb);
  border-radius: 999px;
  padding: 0.1rem 0.5rem;
  opacity: 0.75;
}
.settings-field {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
}
.settings-label {
  font-weight: 600;
}
.settings-key {
  font-size: 0.75rem;
  opacity: 0.6;
  font-family: ui-monospace, monospace;
}
.settings-field input[type='text'],
.settings-field input[type='number'],
.settings-field select,
.settings-field textarea {
  padding: 0.45rem 0.6rem;
  border: 1px solid var(--border, #d1d5db);
  border-radius: 0.5rem;
  background: transparent;
  color: inherit;
  max-width: 32rem;
}
.settings-field input[type='checkbox'] {
  width: 1.15rem;
  height: 1.15rem;
}
.settings-hint {
  opacity: 0.65;
}
</style>
