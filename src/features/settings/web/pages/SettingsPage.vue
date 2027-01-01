<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import {
  BRANDING_MAX_FILE_SIZE_MB,
  SETTING_DEFINITIONS,
  SETTING_GROUPS,
  SETTINGS_STALE_REVISION,
  brandingVariantForSetting,
  type SettingDefinition,
  type SettingValue,
  type SettingsUpdateResponse,
  type StoredSetting,
} from '../../contract';
import { createSettingsClient } from '../client';
import type { SettingsWebHost } from '../host';
import NaraSelect from '../../../../shared/ui/NaraSelect.vue';

const props = defineProps<{ host: SettingsWebHost }>();
const client = createSettingsClient({ csrf: props.host.csrf });

const entries = ref<StoredSetting[]>([]);
const values = ref<Record<string, SettingValue>>({});
const isLoading = ref(false);
const isSaving = ref(false);
const uploadingKey = ref('');
const activeSectionId = ref('');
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
    if (!sections.value.some((section) => section.id === activeSectionId.value)) {
      activeSectionId.value = sections.value[0]?.id ?? '';
    }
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

function selectOptions(field: SettingDefinition) {
  return (field.options ?? []).map((option) => ({ value: option, label: option }));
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
      if (changed.some((entry) => entry.key.startsWith('modules.'))) {
        window.dispatchEvent(new Event('nara-modules-changed'));
      }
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
  if (field.type !== 'file') return '';
  const required = field.key === 'site.logo_light' || field.key === 'site.logo_dark' ? 'Required — both light and dark logos must be set. ' : '';
  return `${required}Upload a PNG, JPEG, WebP or GIF (max ${BRANDING_MAX_FILE_SIZE_MB}MB). It is stored on this site; external links are not accepted.`;
}

async function uploadFile(field: SettingDefinition, event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  const variant = brandingVariantForSetting(field.key);
  if (!file || !variant) return;
  uploadingKey.value = field.key;
  errorMessage.value = '';
  successMessage.value = '';
  try {
    const response = await client.uploadBranding(variant, file);
    if (!response.success) {
      errorMessage.value = response.message;
      return;
    }
    entries.value = entries.value.map((entry) => (entry.key === response.data.setting.key ? response.data.setting : entry));
    values.value = { ...values.value, [response.data.setting.key]: response.data.setting.value };
    successMessage.value = `${field.label} uploaded.`;
  } catch {
    errorMessage.value = 'Unable to upload file';
  } finally {
    uploadingKey.value = '';
    input.value = '';
  }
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

      <div class="settings-layout">
        <nav class="settings-rail" aria-label="Settings sections">
          <button
            v-for="section in sections"
            :key="section.id"
            type="button"
            role="tab"
            class="settings-rail-link"
            :class="{ 'is-active': section.id === activeSectionId }"
            :aria-selected="section.id === activeSectionId"
            @click="activeSectionId = section.id"
          >
            {{ section.label }}
          </button>
        </nav>
        <div class="nara-page-body settings-groups">
        <section v-for="section in sections" :key="section.id" v-show="section.id === activeSectionId" role="tabpanel" class="settings-group">
          <div class="settings-group-head">
            <h2>{{ section.label }}</h2>
            <span v-if="section.internal" class="settings-badge">Internal</span>
          </div>

          <div v-for="field in section.fields" :key="field.key" class="settings-field">
            <div class="settings-field-label">
              <span class="settings-label">{{ field.label }}</span>
              <small v-if="fieldHint(field)" class="settings-hint">{{ fieldHint(field) }}</small>
            </div>
            <div class="settings-control">
              <input
                v-if="field.type === 'string'"
                type="text"
                class="settings-input"
                :aria-label="field.label"
                :value="String(values[field.key] ?? '')"
                @input="setValue(field.key, textValue($event))"
              />
              <div v-else-if="field.type === 'file'" class="settings-file">
                <img v-if="values[field.key]" :src="String(values[field.key])" alt="" class="settings-file-preview" />
                <input
                  type="file"
                  class="settings-input settings-file-input"
                  accept="image/png,image/jpeg,image/webp,image/gif"
                  :aria-label="field.label"
                  :disabled="uploadingKey === field.key"
                  @change="uploadFile(field, $event)"
                />
                <small class="settings-file-status">{{ uploadingKey === field.key ? 'Uploading…' : values[field.key] ? String(values[field.key]) : 'Not uploaded yet' }}</small>
              </div>
              <textarea
                v-else-if="field.type === 'textarea'"
                rows="3"
                class="settings-input settings-textarea"
                :aria-label="field.label"
                :value="String(values[field.key] ?? '')"
                @input="setValue(field.key, textValue($event))"
              />
              <NaraSelect
                v-else-if="field.type === 'select'"
                class="settings-select-input"
                :aria-label="field.label"
                :model-value="String(values[field.key] ?? '')"
                :options="selectOptions(field)"
                @update:model-value="(value) => setValue(field.key, String(value))"
              />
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
      </div>

      <button type="button" class="settings-primary" :disabled="isLoading || isSaving" @click="save">
        {{ isSaving ? 'Saving…' : 'Save settings' }}
      </button>
    </section>
  </main>
</template>

<style scoped>
.settings-stack {
  display: flex;
  flex-direction: column;
  gap: 20px;
  max-width: 1240px;
}
.settings-layout {
  display: grid;
  gap: 28px;
  align-items: start;
}
@media (min-width: 1024px) {
  .settings-layout { grid-template-columns: 220px minmax(0, 1fr); }
}
.settings-rail {
  display: flex;
  gap: 6px;
  overflow-x: auto;
  padding-bottom: 12px;
  overscroll-behavior-x: contain;
  scrollbar-width: thin;
  scrollbar-color: color-mix(in srgb, var(--muted-foreground) 60%, transparent) transparent;
}
.settings-rail::-webkit-scrollbar { height: 8px; }
.settings-rail::-webkit-scrollbar-track {
  border-radius: 999px;
  background: color-mix(in srgb, var(--muted-foreground) 15%, transparent);
}
.settings-rail::-webkit-scrollbar-thumb {
  border-radius: 999px;
  background: color-mix(in srgb, var(--muted-foreground) 60%, transparent);
}
.settings-rail::-webkit-scrollbar-thumb:hover {
  background: color-mix(in srgb, var(--muted-foreground) 85%, transparent);
}
.settings-rail::-webkit-scrollbar-button { display: none; width: 0; height: 0; }
@media (min-width: 1024px) {
  .settings-rail { position: sticky; top: 24px; flex-direction: column; overflow-x: visible; padding-bottom: 0; }
}
.settings-rail-link {
  flex: none;
  padding: 10px 16px;
  border: 1px solid var(--border);
  border-radius: 18px;
  background: var(--card);
  color: var(--muted-foreground);
  font: inherit;
  font-size: 14px;
  font-weight: 600;
  text-align: left;
  cursor: pointer;
  transition: background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease;
}
.settings-rail-link:hover { border-color: var(--primary); color: var(--primary); }
.settings-rail-link.is-active { border-color: var(--nara-ink); background: var(--nara-ink); color: var(--nara-ink-fg); }
.settings-rail-link.is-active:hover { color: var(--nara-ink-fg); }
.settings-rail-link:focus-visible { outline: 2px solid var(--primary); outline-offset: 3px; }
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
  border-radius: 18px;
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
  border-radius: 24px;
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
  border-radius: 18px;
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
.settings-select-input {
  flex: 1 1 auto;
  width: 100%;
  max-width: 480px;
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
.settings-file {
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-width: 480px;
  width: 100%;
}
.settings-file-preview {
  width: 56px;
  height: 56px;
  object-fit: contain;
  border: 1px solid var(--border);
  border-radius: 18px;
  background: var(--background);
  padding: 6px;
}
.settings-file-input {
  padding: 10px 14px;
  height: auto;
  cursor: pointer;
}
.settings-file-status {
  font-size: 12px;
  color: var(--nara-muted);
  overflow-wrap: anywhere;
}
.settings-color {
  width: 52px;
  height: 44px;
  padding: 0;
  border: 1px solid var(--border);
  border-radius: 18px;
  background: var(--background);
  cursor: pointer;
  -webkit-appearance: none;
  appearance: none;
}
.settings-color::-webkit-color-swatch-wrapper { padding: 0; }
.settings-color::-webkit-color-swatch { border: 0; border-radius: 17px; }
.settings-color::-moz-color-swatch { border: 0; border-radius: 17px; }
.settings-primary { display: inline-flex; flex: none; align-self: flex-end; height: 44px; align-items: center; padding: 0 20px; border-radius: 18px;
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
