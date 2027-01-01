<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { ImagePlus, LoaderCircle, Search, X } from '@lucide/vue';
import type { MediaItem } from '../../contract';
import { createMediaClient } from '../client';
import type { MediaWebHost } from '../host';

const props = withDefaults(
  defineProps<{
    host: MediaWebHost;
    modelValue: string | null;
    label?: string;
  }>(),
  { label: 'Choose image' },
);

const emit = defineEmits<{
  'update:modelValue': [value: string | null];
  select: [media: MediaItem];
}>();

const client = createMediaClient({ csrf: props.host.csrf });
const dialog = ref<HTMLDialogElement | null>(null);
const items = ref<MediaItem[]>([]);
const isLoading = ref(false);
const isUploading = ref(false);
const errorMessage = ref('');
const searchText = ref('');

async function load(): Promise<void> {
  isLoading.value = true;
  errorMessage.value = '';
  try {
    const response = await client.list({ page: 1, limit: 48, q: searchText.value || undefined, scope: 'mine', kind: 'image' });
    if (!response.success) {
      errorMessage.value = response.message;
      return;
    }
    items.value = response.data.items;
  } catch {
    errorMessage.value = 'Unable to load your media';
  } finally {
    isLoading.value = false;
  }
}

function open(): void {
  dialog.value?.showModal();
  void load();
}

function choose(media: MediaItem): void {
  emit('update:modelValue', media.id);
  emit('select', media);
  dialog.value?.close();
}

async function onUpload(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  isUploading.value = true;
  errorMessage.value = '';
  try {
    const response = await client.upload(file);
    if (!response.success) {
      errorMessage.value = response.message;
      return;
    }
    choose(response.data.media);
  } catch {
    errorMessage.value = 'Upload failed';
  } finally {
    isUploading.value = false;
  }
}

let searchTimer: ReturnType<typeof setTimeout> | undefined;
function onSearchInput(): void {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    void load();
  }, 300);
}

onMounted(() => {
  // Items load lazily on open; nothing to fetch at mount.
});
</script>

<template>
  <span class="media-picker">
    <button type="button" class="media-picker-trigger" @click="open">{{ label }}</button>
    <dialog ref="dialog" class="media-picker-dialog" aria-label="Choose media">
      <div class="media-picker-head">
        <h3>Choose image</h3>
        <button type="button" class="media-picker-close" aria-label="Close picker" @click="dialog?.close()">
          <X aria-hidden="true" />
        </button>
      </div>

      <div class="media-picker-tools">
        <label class="media-picker-search">
          <Search aria-hidden="true" />
          <input v-model="searchText" type="search" placeholder="Search your media…" aria-label="Search media" @input="onSearchInput">
        </label>
        <label class="media-picker-upload">
          <LoaderCircle v-if="isUploading" class="media-picker-spin" aria-hidden="true" />
          <ImagePlus v-else aria-hidden="true" />
          {{ isUploading ? 'Uploading…' : 'Upload new' }}
          <input type="file" accept="image/jpeg,image/png,image/gif,image/webp" class="media-picker-sr" :disabled="isUploading" @change="onUpload">
        </label>
      </div>

      <p v-if="errorMessage" role="alert" class="media-picker-error">{{ errorMessage }}</p>
      <p v-if="isLoading" class="media-picker-muted">Loading media…</p>
      <p v-else-if="items.length === 0" class="media-picker-muted">No media matches. Upload your first image above.</p>

      <ul v-else class="media-picker-grid">
        <li v-for="item in items" :key="item.id">
          <button
            type="button"
            class="media-picker-tile"
            :class="{ 'media-picker-tile--selected': item.id === modelValue }"
            @click="choose(item)"
          >
            <img :src="item.sizes.thumb?.url ?? item.url" :alt="item.altText || item.title" loading="lazy">
            <span>{{ item.title }}</span>
          </button>
        </li>
      </ul>
    </dialog>
  </span>
</template>

<style scoped>
.media-picker-trigger {
  display: inline-flex; align-items: center; justify-content: center; gap: 7px;
  min-height: 38px; padding: 7px 14px;
  border: 1px solid var(--nara-line-strong); border-radius: 999px;
  background: var(--nara-surface); color: var(--nara-fg);
  font: inherit; font-size: 13px; font-weight: 600; cursor: pointer;
}
.media-picker-trigger:hover { background: var(--nara-surface-soft); }
.media-picker-dialog {
  width: min(760px, calc(100vw - 32px)); max-height: calc(100dvh - 40px); margin: auto;
  padding: 20px; border: 1px solid var(--nara-line-strong); border-radius: 24px;
  background: var(--nara-surface); color: var(--nara-fg); box-shadow: var(--nara-shadow-lift);
}
.media-picker-dialog::backdrop { background: rgba(10, 10, 10, 0.45); }
.media-picker-head { display: flex; align-items: center; justify-content: space-between; }
.media-picker-head h3 { margin: 0; font-size: 17px; }
.media-picker-close { display: inline-flex; align-items: center; justify-content: center; width: 34px; height: 34px; border: 1px solid var(--nara-line); border-radius: 999px; background: var(--nara-surface); color: var(--nara-muted); cursor: pointer; }
.media-picker-close svg { width: 16px; height: 16px; }
.media-picker-tools { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; margin: 16px 0; }
.media-picker-search { display: flex; align-items: center; gap: 8px; flex: 1 1 220px; min-width: 0; padding: 0 14px; border: 1px solid var(--nara-line); border-radius: 999px; background: var(--nara-surface-soft); }
.media-picker-search svg { width: 16px; height: 16px; flex: none; color: var(--nara-faint); }
.media-picker-search input { flex: 1; min-width: 0; height: 40px; border: 0; background: transparent; color: var(--nara-fg); font: inherit; font-size: 14px; outline: none; }
.media-picker-upload {
  display: inline-flex; align-items: center; gap: 7px; min-height: 38px; padding: 7px 14px;
  border: 1px solid var(--nara-ink); border-radius: 999px; background: var(--nara-ink); color: var(--nara-ink-fg);
  font-size: 13px; font-weight: 600; cursor: pointer;
}
.media-picker-upload svg { width: 16px; height: 16px; }
.media-picker-spin { animation: media-picker-spin 1s linear infinite; }
@keyframes media-picker-spin { to { transform: rotate(360deg); } }
.media-picker-sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
.media-picker-error { color: var(--nara-danger); }
.media-picker-muted { color: var(--nara-muted); }
.media-picker-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(140px, 1fr)); gap: 12px; margin: 0; padding: 0; list-style: none; max-height: 52dvh; overflow: auto; }
.media-picker-tile { display: flex; flex-direction: column; gap: 6px; width: 100%; padding: 0 0 10px; border: 1px solid var(--nara-line); border-radius: 16px; background: var(--nara-surface); color: var(--nara-fg); font: inherit; text-align: left; cursor: pointer; overflow: hidden; }
.media-picker-tile:hover { border-color: var(--nara-line-strong); }
.media-picker-tile--selected { border-color: var(--nara-fg); box-shadow: 0 0 0 2px var(--nara-fg); }
.media-picker-tile img { width: 100%; aspect-ratio: 4 / 3; object-fit: cover; background: var(--nara-surface-soft); }
.media-picker-tile span { padding: 0 10px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12.5px; font-weight: 550; }
</style>
