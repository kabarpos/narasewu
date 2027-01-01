<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { RouterLink } from 'vue-router';
import {
  AlertCircle,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  FileAudio,
  ImagePlus,
  LayoutGrid,
  List,
  LoaderCircle,
  RefreshCw,
  Search,
  Trash2,
  X,
} from '@lucide/vue';
import type { MediaItem, MediaKind, MediaSort, MediaUsage } from '../../contract';
import { createMediaClient } from '../client';
import type { MediaWebHost } from '../host';
import NaraSelect from '../../../../shared/ui/NaraSelect.vue';

const props = defineProps<{ host: MediaWebHost }>();
const client = createMediaClient({ csrf: props.host.csrf });
const canManageAll = computed(() => props.host.canManageAll);

const items = ref<MediaItem[]>([]);
const total = ref(0);
const page = ref(1);
const limit = 24;
const usageBytes = ref(0);
const quotaBytes = ref(0);
const isLoading = ref(false);
const errorMessage = ref('');
const noticeMessage = ref('');

const searchText = ref('');
const sort = ref<MediaSort>('newest');
const scopeAll = ref(false);
const trashMode = ref(false);
const unusedOnly = ref(false);
const kindFilter = ref<'all' | MediaKind>('all');
const kindOptions: Array<{ value: 'all' | MediaKind; label: string }> = [
  { value: 'all', label: 'All types' },
  { value: 'image', label: 'Images' },
  { value: 'video', label: 'Video' },
  { value: 'audio', label: 'Audio' },
];
const confirmPurgeId = ref<string | null>(null);
const viewMode = ref<'grid' | 'list'>('grid');
const selectedIds = ref<ReadonlySet<string>>(new Set());

const sortOptions: Array<{ value: MediaSort; label: string }> = [
  { value: 'newest', label: 'Newest first' },
  { value: 'oldest', label: 'Oldest first' },
  { value: 'title', label: 'Title A–Z' },
  { value: 'size', label: 'Largest first' },
];

interface UploadQueueEntry {
  key: string;
  name: string;
  status: 'queued' | 'uploading' | 'done' | 'error';
  error?: string;
}
const uploadQueue = ref<UploadQueueEntry[]>([]);
const isDragging = ref(false);

const dialog = ref<HTMLDialogElement | null>(null);
const detail = ref<MediaItem | null>(null);
const detailUsages = ref<MediaUsage[]>([]);
const detailError = ref('');
const saveState = ref<'idle' | 'saving' | 'saved' | 'error'>('idle');
const form = reactive({ title: '', altText: '', caption: '', description: '', focalX: 0.5, focalY: 0.5 });
let saveTimer: ReturnType<typeof setTimeout> | undefined;

const totalPages = computed(() => Math.max(1, Math.ceil(total.value / limit)));
const quotaPercent = computed(() =>
  quotaBytes.value > 0 ? Math.min(100, Math.round((usageBytes.value / quotaBytes.value) * 100)) : 0,
);
const detailIsPublic = computed(() => detailUsages.value.some((usage) => usage.status === 'published'));

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 102.4) / 10} KB`;
  return `${Math.round((bytes / (1024 * 1024)) * 10) / 10} MB`;
}

function formatDate(seconds: number): string {
  return new Date(seconds * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

function thumbUrl(item: MediaItem): string {
  return item.sizes.thumb?.url ?? item.sizes.medium?.url ?? item.url;
}

async function load(): Promise<void> {
  isLoading.value = true;
  errorMessage.value = '';
  try {
    const response = trashMode.value
      ? await client.trash()
      : await client.list({
          page: page.value,
          limit,
          q: searchText.value || undefined,
          scope: scopeAll.value && canManageAll.value ? 'all' : 'mine',
          sort: sort.value,
          unused: unusedOnly.value || undefined,
          kind: kindFilter.value === 'all' ? undefined : kindFilter.value,
        });
    if (!response.success) {
      errorMessage.value = response.message;
      return;
    }
    items.value = response.data.items;
    total.value = response.data.total;
    usageBytes.value = response.data.usageBytes;
    quotaBytes.value = response.data.quotaBytes;
  } catch {
    errorMessage.value = 'Unable to load your media library';
  } finally {
    isLoading.value = false;
  }
}

let searchTimer: ReturnType<typeof setTimeout> | undefined;
watch(searchText, () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    page.value = 1;
    void load();
  }, 300);
});
watch([sort, scopeAll, unusedOnly, trashMode, kindFilter], () => {
  page.value = 1;
  void load();
});

async function restoreItem(item: MediaItem): Promise<void> {
  const response = await client.restore(item.id).catch(() => null);
  noticeMessage.value = response?.success ? `Restored "${item.title}"` : response?.message ?? 'Unable to restore media';
  void load();
}

async function purgeItem(item: MediaItem): Promise<void> {
  const response = await client.purge(item.id).catch(() => null);
  confirmPurgeId.value = null;
  noticeMessage.value = response?.success
    ? `Deleted "${item.title}" permanently`
    : response?.message ?? 'Unable to delete media permanently';
  void load();
}

async function uploadFiles(files: FileList | File[]): Promise<void> {
  const queue = [...files].map((file) => ({
    key: `${file.name}-${file.size}-${Math.random()}`,
    name: file.name,
    status: 'queued' as const,
  }));
  uploadQueue.value = [...uploadQueue.value, ...queue];
  let uploadedAny = false;
  for (const entry of queue) {
    const current = uploadQueue.value.find((candidate) => candidate.key === entry.key);
    if (!current) continue;
    current.status = 'uploading';
    const file = [...files].find((candidate) => `${candidate.name}-${candidate.size}` === entry.key.slice(0, entry.key.lastIndexOf('-')));
    try {
      const response = await client.upload(file as File);
      if (!response.success) throw new Error(response.message);
      current.status = 'done';
      uploadedAny = true;
    } catch (error) {
      current.status = 'error';
      current.error = error instanceof Error ? error.message : 'Upload failed';
    }
  }
  if (uploadedAny) {
    page.value = 1;
    await load();
  }
  setTimeout(() => {
    uploadQueue.value = uploadQueue.value.filter((entry) => entry.status === 'queued' || entry.status === 'uploading');
  }, 4000);
}

function onFileInput(event: Event): void {
  const input = event.target as HTMLInputElement;
  if (input.files && input.files.length > 0) void uploadFiles(input.files);
  input.value = '';
}

function onDrop(event: DragEvent): void {
  isDragging.value = false;
  if (event.dataTransfer?.files && event.dataTransfer.files.length > 0) {
    void uploadFiles(event.dataTransfer.files);
  }
}

function toggleSelected(id: string): void {
  const next = new Set(selectedIds.value);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  selectedIds.value = next;
}

async function deleteSelected(): Promise<void> {
  const ids = [...selectedIds.value];
  if (ids.length === 0) return;
  if (!window.confirm(`Delete ${ids.length} ${ids.length === 1 ? 'item' : 'items'}? This cannot be undone.`)) return;
  let failures = 0;
  for (const id of ids) {
    const response = await client.remove(id).catch(() => null);
    if (!response?.success) failures += 1;
  }
  selectedIds.value = new Set();
  noticeMessage.value = failures > 0 ? `${failures} item(s) could not be deleted.` : 'Media deleted.';
  await load();
}

function syncDetailForm(media: MediaItem): void {
  form.title = media.title;
  form.altText = media.altText;
  form.caption = media.caption;
  form.description = media.description;
  form.focalX = media.focalX ?? 0.5;
  form.focalY = media.focalY ?? 0.5;
}

async function openDetail(item: MediaItem): Promise<void> {
  detail.value = item;
  syncDetailForm(item);
  detailError.value = '';
  saveState.value = 'idle';
  detailUsages.value = [];
  dialog.value?.showModal();
  const response = await client.usages(item.id).catch(() => null);
  if (response?.success) detailUsages.value = response.data.usages;
}

function closeDetail(): void {
  dialog.value?.close();
}

function onDialogClose(): void {
  detail.value = null;
}

function scheduleSave(): void {
  if (!detail.value) return;
  saveState.value = 'saving';
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    void saveDetail();
  }, 600);
}

async function saveDetail(): Promise<void> {
  const current = detail.value;
  if (!current) return;
  saveState.value = 'saving';
  const response = await client
    .update(current.id, {
      title: form.title.trim() || current.title,
      altText: form.altText.trim(),
      caption: form.caption.trim(),
      description: form.description.trim(),
      focalX: form.focalX,
      focalY: form.focalY,
      revision: current.revision,
    })
    .catch(() => null);
  if (!response) {
    saveState.value = 'error';
    detailError.value = 'Unable to save changes';
    return;
  }
  if (!response.success) {
    if ('current' in response) {
      detail.value = response.current;
      syncDetailForm(response.current);
      items.value = items.value.map((item) => (item.id === response.current.id ? response.current : item));
      detailError.value = 'This media changed elsewhere. Showing the latest values.';
    } else {
      detailError.value = response.message;
    }
    saveState.value = 'error';
    return;
  }
  detail.value = response.data.media;
  items.value = items.value.map((item) => (item.id === response.data.media.id ? response.data.media : item));
  saveState.value = 'saved';
}

function onPreviewClick(event: MouseEvent): void {
  const frame = event.currentTarget as HTMLElement;
  const rect = frame.getBoundingClientRect();
  form.focalX = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
  form.focalY = Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height));
  scheduleSave();
}

function copyVariantUrl(url: string): void {
  void copyText(`${window.location.origin}${url}`);
}

async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    noticeMessage.value = 'Link copied.';
  } catch {
    detailError.value = 'Unable to copy the link in this browser.';
  }
}

async function replaceFile(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file || !detail.value) return;
  const response = await client.replace(detail.value.id, file).catch(() => null);
  if (!response?.success) {
    detailError.value = response === null ? 'Unable to replace this file' : response.message;
    return;
  }
  detail.value = response.data.media;
  syncDetailForm(response.data.media);
  items.value = items.value.map((item) => (item.id === response.data.media.id ? response.data.media : item));
  noticeMessage.value = 'File replaced.';
  await load();
}

async function deleteDetail(): Promise<void> {
  if (!detail.value) return;
  if (!window.confirm(`Delete "${detail.value.title}"? This cannot be undone.`)) return;
  const response = await client.remove(detail.value.id).catch(() => null);
  if (!response?.success) {
    detailError.value = response === null ? 'Unable to delete this media' : response.message;
    return;
  }
  closeDetail();
  await load();
}

function variantRows(item: MediaItem): Array<{ name: string; url: string; width: number; height: number; bytes: number }> {
  const rows = [{ name: 'Original', url: item.url, width: item.width, height: item.height, bytes: item.sizeBytes }];
  if (item.sizes.thumb) rows.push({ name: 'Thumbnail', ...item.sizes.thumb });
  if (item.sizes.medium) rows.push({ name: 'Medium', ...item.sizes.medium });
  if (item.sizes.large) rows.push({ name: 'Large', ...item.sizes.large });
  return rows;
}

onMounted(() => {
  void load();
});
</script>

<template>
  <main class="nara-page">
    <section class="nara-page-inner">
      <header>
        <h1 class="nara-page-title">Media<span class="nara-page-title-accent">.</span></h1>
        <p class="nara-page-lede">Images you uploaded, ready to drop into posts. Only you can see your library.</p>
      </header>

      <div class="nara-page-body">
        <div class="media-quota" aria-label="Storage usage">
          <span>{{ formatBytes(usageBytes) }} of {{ formatBytes(quotaBytes) }} used</span>
          <span class="media-quota-bar" aria-hidden="true"><span class="media-quota-fill" :style="{ width: `${quotaPercent}%` }"></span></span>
        </div>

        <div
          class="media-dropzone"
          :class="{ 'media-dropzone--active': isDragging }"
          @dragover.prevent="isDragging = true"
          @dragleave="isDragging = false"
          @drop.prevent="onDrop"
        >
          <ImagePlus class="media-dropzone-icon" aria-hidden="true" />
          <p>Drag images here, or</p>
          <label class="media-btn media-btn--primary" for="media-upload">
            Upload media
            <input id="media-upload" type="file" accept="image/jpeg,image/png,image/gif,image/webp" multiple class="media-sr-only" @change="onFileInput">
          </label>
          <small>JPG, PNG, GIF, or WebP. You can select several at once.</small>
        </div>

        <ul v-if="uploadQueue.length" class="media-queue" aria-label="Uploads">
          <li v-for="entry in uploadQueue" :key="entry.key" class="media-queue-row">
            <LoaderCircle v-if="entry.status === 'uploading' || entry.status === 'queued'" class="media-spin" aria-hidden="true" />
            <Check v-else-if="entry.status === 'done'" class="media-ok" aria-hidden="true" />
            <AlertCircle v-else class="media-bad" aria-hidden="true" />
            <span class="media-queue-name">{{ entry.name }}</span>
            <span v-if="entry.status === 'error'" class="media-queue-error">{{ entry.error }}</span>
            <span v-else class="media-muted">{{ entry.status === 'done' ? 'Uploaded' : 'Uploading…' }}</span>
          </li>
        </ul>

        <div class="media-toolbar">
          <label class="media-search">
            <Search class="media-search-icon" aria-hidden="true" />
            <input v-model="searchText" type="search" placeholder="Search title or alt text…" aria-label="Search media">
          </label>
          <NaraSelect v-model="sort" :options="sortOptions" aria-label="Sort media" class="media-sort" />
          <NaraSelect v-if="!trashMode" v-model="kindFilter" :options="kindOptions" aria-label="Filter by media type" class="media-sort" />
          <label v-if="canManageAll && !trashMode" class="media-scope">
            <input v-model="scopeAll" type="checkbox">
            Everyone's media
          </label>
          <label v-if="!trashMode" class="media-scope">
            <input v-model="unusedOnly" type="checkbox">
            Unused only
          </label>
          <button type="button" class="media-btn media-btn--sm" :aria-pressed="trashMode" @click="trashMode = !trashMode">
            <Trash2 aria-hidden="true" /> {{ trashMode ? 'Back to library' : 'Trash' }}
          </button>
          <div class="media-view-toggle" role="group" aria-label="View mode">
            <button type="button" :aria-pressed="viewMode === 'grid'" :class="{ 'media-view-btn--active': viewMode === 'grid' }" class="media-view-btn" @click="viewMode = 'grid'">
              <LayoutGrid aria-hidden="true" /> Grid
            </button>
            <button type="button" :aria-pressed="viewMode === 'list'" :class="{ 'media-view-btn--active': viewMode === 'list' }" class="media-view-btn" @click="viewMode = 'list'">
              <List aria-hidden="true" /> List
            </button>
          </div>
        </div>

        <p v-if="noticeMessage" class="media-notice">{{ noticeMessage }}</p>
        <p v-if="errorMessage" role="alert" class="media-error">{{ errorMessage }}</p>

        <p v-if="trashMode" class="media-muted">Trashed media stays here until it is restored or purged. Items are deleted permanently automatically after 30 days.</p>

        <div v-if="!trashMode && selectedIds.size > 0" class="media-bulkbar">
          <span>{{ selectedIds.size }} selected</span>
          <button type="button" class="media-btn media-btn--danger" @click="deleteSelected">
            <Trash2 aria-hidden="true" /> Delete selected
          </button>
          <button type="button" class="media-btn" @click="selectedIds = new Set()">Clear</button>
        </div>

        <p v-if="isLoading" role="status" class="media-muted">Loading media…</p>

        <div v-else-if="items.length === 0" class="media-empty">
          <ImagePlus class="media-empty-icon" aria-hidden="true" />
          <p>{{ trashMode ? 'Trash is empty.' : searchText ? 'No media matches your search.' : unusedOnly ? 'No unused media.' : 'No media uploaded yet.' }}</p>
        </div>

        <div v-else-if="viewMode === 'grid'" class="media-grid">
          <article v-for="item in items" :key="item.id" class="media-tile" :class="{ 'media-tile--selected': selectedIds.has(item.id) }">
            <input
              v-if="!trashMode"
              type="checkbox"
              class="media-tile-check"
              :checked="selectedIds.has(item.id)"
              :aria-label="`Select ${item.title}`"
              @click.stop
              @change="toggleSelected(item.id)"
            >
            <button type="button" class="media-tile-open" @click="openDetail(item)">
              <video v-if="item.kind === 'video'" :src="item.url" preload="metadata" muted playsinline></video>
              <img v-else-if="item.kind === 'image'" :src="thumbUrl(item)" :alt="item.altText || item.title" loading="lazy">
              <span v-else class="media-tile-unknown"><FileAudio aria-hidden="true" /></span>
              <span class="media-tile-title">{{ item.title }}</span>
              <span class="media-tile-meta">{{ item.width > 0 ? `${item.width}×${item.height} · ` : '' }}{{ formatBytes(item.sizeBytes) }}</span>
            </button>
            <div v-if="trashMode" class="media-tile-actions">
              <button type="button" class="media-btn media-btn--sm" @click="restoreItem(item)">Restore</button>
              <button
                v-if="confirmPurgeId !== item.id"
                type="button"
                class="media-btn media-btn--sm media-btn--danger"
                @click="confirmPurgeId = item.id"
              >
                Delete forever
              </button>
              <button
                v-else
                type="button"
                class="media-btn media-btn--sm media-btn--danger"
                @click="purgeItem(item)"
              >
                Confirm delete forever
              </button>
            </div>
          </article>
        </div>

        <ul v-else class="media-rows">
          <li v-for="item in items" :key="item.id">
            <button type="button" class="media-row" @click="openDetail(item)">
              <video v-if="item.kind === 'video'" :src="item.url" preload="metadata" muted playsinline></video>
              <img v-else-if="item.kind === 'image'" :src="thumbUrl(item)" :alt="item.altText || item.title" loading="lazy">
              <span v-else class="media-tile-unknown"><FileAudio aria-hidden="true" /></span>
              <span class="media-row-main">
                <strong>{{ item.title }}</strong>
                <small>{{ item.altText || 'No alt text' }}</small>
              </span>
              <span class="media-row-meta">{{ item.width }}×{{ item.height }} · {{ formatBytes(item.sizeBytes) }} · {{ formatDate(item.createdAt) }}</span>
            </button>
          </li>
        </ul>

        <div v-if="totalPages > 1" class="media-pager">
          <button type="button" class="media-btn media-btn--sm" :disabled="page <= 1 || isLoading" @click="page -= 1; void load()">
            <ChevronLeft aria-hidden="true" /> Previous
          </button>
          <span>Page {{ page }} of {{ totalPages }}</span>
          <button type="button" class="media-btn media-btn--sm" :disabled="page >= totalPages || isLoading" @click="page += 1; void load()">
            Next <ChevronRight aria-hidden="true" />
          </button>
        </div>
      </div>
    </section>

    <dialog ref="dialog" class="media-dialog" @close="onDialogClose">
      <div v-if="detail" class="media-detail">
        <div class="media-detail-previewcol">
          <button
            type="button"
            class="media-preview"
            title="Click to set the focal point"
            :style="{ '--focal-x': `${form.focalX * 100}%`, '--focal-y': `${form.focalY * 100}%` }"
            @click="onPreviewClick"
          >
            <video v-if="detail.kind === 'video'" :src="detail.url" controls preload="metadata"></video>
            <audio v-else-if="detail.kind === 'audio'" :src="detail.url" controls></audio>
            <img v-else :src="detail.sizes.medium?.url ?? detail.url" :alt="form.altText || detail.title">
          </button>
          <small class="media-muted">Click the image to set its focal point (used for cover crops).</small>

          <h3>Variants</h3>
          <ul class="media-variants">
            <li v-for="variant in variantRows(detail)" :key="variant.name">
              <span>{{ variant.name }} · {{ variant.width }}×{{ variant.height }} · {{ formatBytes(variant.bytes) }}</span>
              <button
                type="button"
                class="media-btn media-btn--sm"
                :disabled="!detailIsPublic"
                :title="detailIsPublic ? 'Copy public link' : 'Private until a published post uses this media'"
                @click="copyVariantUrl(variant.url)"
              >
                <Copy aria-hidden="true" /> Copy link
              </button>
            </li>
          </ul>
          <p v-if="!detailIsPublic" class="media-muted">Private for now — its link opens only for you until a published post uses it.</p>

          <h3>Used in</h3>
          <p v-if="detailUsages.length === 0" class="media-muted">Not used yet.</p>
          <ul v-else class="media-usages">
            <li v-for="usage in detailUsages" :key="usage.postId">
              <RouterLink v-if="usage.status === 'published'" :to="`/blog/${usage.slug}`">{{ usage.title }}</RouterLink>
              <RouterLink v-else to="/manage/blog">{{ usage.title }}</RouterLink>
              <span class="media-badge">{{ usage.status }}</span>
            </li>
          </ul>
        </div>

        <div class="media-detail-form">
          <button type="button" class="media-icon-btn media-detail-close" aria-label="Close details" @click="closeDetail">
            <X aria-hidden="true" />
          </button>
          <p v-if="detailError" role="alert" class="media-error">{{ detailError }}</p>
          <p v-else-if="saveState === 'saved'" class="media-notice">Saved.</p>
          <p v-else-if="saveState === 'saving'" class="media-muted">Saving…</p>

          <label>Title<input v-model="form.title" type="text" maxlength="200" @change="scheduleSave"></label>
          <label>
            Alt text
            <input v-model="form.altText" type="text" maxlength="500" placeholder="Describe the image for screen readers and search" @change="scheduleSave">
          </label>
          <label>Caption<input v-model="form.caption" type="text" maxlength="500" @change="scheduleSave"></label>
          <label>Description<textarea v-model="form.description" rows="4" maxlength="2000" @change="scheduleSave"></textarea></label>

          <dl class="media-fileinfo">
            <div><dt>Dimensions</dt><dd>{{ detail.width }}×{{ detail.height }}</dd></div>
            <div><dt>Size</dt><dd>{{ formatBytes(detail.sizeBytes) }}</dd></div>
            <div><dt>Uploaded</dt><dd>{{ formatDate(detail.createdAt) }}</dd></div>
            <div><dt>Owner</dt><dd>{{ scopeAll && canManageAll ? detail.ownerId : 'You' }}</dd></div>
          </dl>

          <div class="media-detail-actions">
            <label class="media-btn">
              <RefreshCw aria-hidden="true" /> Replace file
              <input type="file" accept="image/jpeg,image/png,image/gif,image/webp,video/mp4,video/webm,audio/mpeg,audio/ogg,audio/wav" class="media-sr-only" @change="replaceFile">
            </label>
            <button type="button" class="media-btn media-btn--danger" @click="deleteDetail">
              <Trash2 aria-hidden="true" /> Delete
            </button>
          </div>
        </div>
      </div>
    </dialog>
  </main>
</template>

<style scoped>
.media-quota { display: flex; align-items: center; gap: 14px; max-width: 420px; margin-bottom: 20px; color: var(--nara-muted); font-size: 13px; }
.media-quota-bar { flex: 1; height: 8px; overflow: hidden; border-radius: 999px; background: var(--nara-surface-soft); border: 1px solid var(--nara-line); }
.media-quota-fill { display: block; height: 100%; border-radius: inherit; background: var(--nara-ink); }
.media-dropzone {
  display: flex; flex-direction: column; align-items: center; gap: 10px;
  padding: 36px 20px; margin-bottom: 20px;
  border: 1.5px dashed var(--nara-line-strong); border-radius: 24px;
  background: var(--nara-surface-soft); text-align: center; color: var(--nara-muted);
}
.media-dropzone--active { border-color: var(--nara-fg); color: var(--nara-fg); }
.media-dropzone p { margin: 0; font-weight: 600; color: var(--nara-fg); }
.media-dropzone-icon { width: 28px; height: 28px; }
.media-sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
.media-btn {
  display: inline-flex; align-items: center; justify-content: center; gap: 7px;
  min-height: 40px; padding: 8px 16px;
  border: 1px solid var(--nara-line-strong); border-radius: 999px;
  background: var(--nara-surface); color: var(--nara-fg);
  font: inherit; font-size: 13.5px; font-weight: 600; cursor: pointer; text-decoration: none;
}
.media-btn svg { width: 16px; height: 16px; }
.media-btn:hover { background: var(--nara-surface-soft); }
.media-btn:disabled { opacity: 0.5; cursor: not-allowed; }
.media-btn--primary { border-color: var(--nara-ink); background: var(--nara-ink); color: var(--nara-ink-fg); }
.media-btn--primary:hover { background: var(--nara-ink); opacity: 0.9; }
.media-btn--danger:hover { border-color: var(--nara-danger); color: var(--nara-danger); }
.media-btn--sm { min-height: 34px; padding: 5px 12px; font-size: 12.5px; }
.media-queue { display: flex; flex-direction: column; gap: 8px; margin: 0 0 20px; padding: 0; list-style: none; }
.media-queue-row { display: flex; align-items: center; gap: 10px; padding: 10px 14px; border: 1px solid var(--nara-line); border-radius: 14px; background: var(--nara-surface); font-size: 13.5px; }
.media-queue-row svg { width: 17px; height: 17px; flex: none; }
.media-spin { animation: media-spin 1s linear infinite; }
@keyframes media-spin { to { transform: rotate(360deg); } }
.media-ok { color: var(--nara-success, #15803d); }
.media-bad, .media-queue-error, .media-error { color: var(--nara-danger); }
.media-queue-name { min-width: 0; flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.media-toolbar { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; margin-bottom: 16px; }
.media-search { display: flex; align-items: center; gap: 8px; flex: 1 1 240px; min-width: 0; padding: 0 14px; border: 1px solid var(--nara-line); border-radius: 999px; background: var(--nara-surface); }
.media-search-icon { width: 17px; height: 17px; flex: none; color: var(--nara-faint); }
.media-search input { flex: 1; min-width: 0; height: 42px; border: 0; background: transparent; color: var(--nara-fg); font: inherit; font-size: 14px; outline: none; }
.media-sort { flex: 0 1 190px; }
.media-scope { display: inline-flex; align-items: center; gap: 8px; font-size: 13.5px; font-weight: 550; cursor: pointer; }
.media-tile-actions { display: flex; flex-wrap: wrap; gap: 8px; padding: 10px 12px 12px; }
.media-tile-unknown { display: flex; align-items: center; justify-content: center; aspect-ratio: 4 / 3; color: var(--nara-faint); background: var(--nara-surface-soft); }
.media-tile-unknown svg { width: 34px; height: 34px; }
.media-detail-previewcol video, .media-detail-previewcol audio { display: block; width: 100%; }
.media-view-toggle { display: inline-flex; gap: 6px; margin-left: auto; }
.media-view-btn { display: inline-flex; align-items: center; gap: 6px; min-height: 38px; padding: 6px 12px; border: 1px solid var(--nara-line-strong); border-radius: 999px; background: var(--nara-surface); color: var(--nara-muted); font: inherit; font-size: 13px; font-weight: 600; cursor: pointer; }
.media-view-btn svg { width: 16px; height: 16px; }
.media-view-btn--active { border-color: var(--nara-ink); background: var(--nara-ink); color: var(--nara-ink-fg); }
.media-notice { color: var(--nara-muted); margin: 0 0 14px; }
.media-error { margin: 0 0 14px; }
.media-muted { color: var(--nara-muted); }
.media-bulkbar { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin-bottom: 16px; padding: 10px 14px; border: 1px solid var(--nara-line); border-radius: 16px; background: var(--nara-surface-soft); font-size: 13.5px; font-weight: 550; }
.media-empty { display: flex; flex-direction: column; align-items: center; gap: 10px; padding: 64px 20px; color: var(--nara-muted); text-align: center; }
.media-empty-icon { width: 36px; height: 36px; color: var(--nara-faint); }
.media-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(168px, 1fr)); gap: 16px; }
.media-tile { position: relative; border: 1px solid var(--nara-line); border-radius: 20px; background: var(--nara-surface); overflow: hidden; }
.media-tile--selected { border-color: var(--nara-fg); box-shadow: 0 0 0 2px var(--nara-fg); }
.media-tile-check { position: absolute; top: 10px; left: 10px; z-index: 2; width: 20px; height: 20px; accent-color: var(--nara-ink); cursor: pointer; }
.media-tile-open { display: flex; flex-direction: column; gap: 3px; width: 100%; padding: 0 0 12px; border: 0; background: transparent; color: var(--nara-fg); font: inherit; text-align: left; cursor: pointer; }
.media-tile-open img { width: 100%; aspect-ratio: 4 / 3; object-fit: cover; background: var(--nara-surface-soft); }
.media-tile-title { padding: 0 14px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 13.5px; font-weight: 600; }
.media-tile-meta { padding: 0 14px; color: var(--nara-faint); font-size: 12px; }
.media-rows { display: flex; flex-direction: column; margin: 0; padding: 0; list-style: none; border: 1px solid var(--nara-line); border-radius: 20px; background: var(--nara-surface); overflow: hidden; }
.media-rows li + li { border-top: 1px solid var(--nara-line); }
.media-row { display: flex; align-items: center; gap: 14px; width: 100%; padding: 10px 16px; border: 0; background: transparent; color: var(--nara-fg); font: inherit; text-align: left; cursor: pointer; }
.media-row:hover { background: var(--nara-surface-soft); }
.media-row img { width: 52px; height: 52px; flex: none; border-radius: 12px; object-fit: cover; background: var(--nara-surface-soft); }
.media-row-main { display: flex; min-width: 0; flex: 1; flex-direction: column; gap: 1px; }
.media-row-main strong { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 14px; }
.media-row-main small { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--nara-muted); font-size: 12.5px; }
.media-row-meta { flex: none; color: var(--nara-faint); font-size: 12px; white-space: nowrap; }
@media (max-width: 640px) { .media-row-meta { display: none; } }
.media-pager { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-top: 18px; color: var(--nara-muted); font-size: 13px; }
.media-dialog { width: min(980px, calc(100vw - 32px)); max-height: calc(100dvh - 40px); margin: auto; padding: 0; border: 1px solid var(--nara-line-strong); border-radius: 24px; background: var(--nara-surface); color: var(--nara-fg); box-shadow: var(--nara-shadow-lift); }
.media-dialog::backdrop { background: rgba(10, 10, 10, 0.45); }
.media-detail { display: grid; grid-template-columns: minmax(0, 1fr) minmax(280px, 360px); gap: 0; max-height: calc(100dvh - 40px); overflow: auto; }
.media-detail-previewcol { padding: 22px; border-right: 1px solid var(--nara-line); }
.media-preview { position: relative; display: block; width: 100%; padding: 0; border: 0; border-radius: 18px; overflow: hidden; background: var(--nara-surface-soft); cursor: crosshair; }
.media-preview img { display: block; width: 100%; max-height: 420px; object-fit: cover; }
.media-preview::after {
  content: ''; position: absolute; left: var(--focal-x); top: var(--focal-y);
  width: 18px; height: 18px; transform: translate(-50%, -50%);
  border: 2.5px solid #fff; border-radius: 999px; box-shadow: 0 0 0 1.5px rgba(0, 0, 0, 0.45);
}
.media-detail h3 { margin: 22px 0 10px; font-size: 14px; }
.media-variants, .media-usages { display: flex; flex-direction: column; gap: 8px; margin: 0; padding: 0; list-style: none; }
.media-variants li, .media-usages li { display: flex; align-items: center; justify-content: space-between; gap: 10px; font-size: 13px; }
.media-usages a { color: var(--nara-fg); font-weight: 600; }
.media-badge { padding: 2px 9px; border: 1px solid var(--nara-line-strong); border-radius: 999px; color: var(--nara-muted); font-size: 11px; font-weight: 600; text-transform: capitalize; }
.media-detail-form { position: relative; display: flex; flex-direction: column; gap: 14px; padding: 22px; }
.media-detail-form label:not(.media-btn) { display: flex; flex-direction: column; gap: 6px; font-size: 13px; font-weight: 550; }
.media-detail-form input[type='text'], .media-detail-form textarea { padding: 10px 12px; border: 1px solid var(--nara-line); border-radius: 12px; background: var(--nara-surface-soft); color: var(--nara-fg); font: inherit; font-size: 14px; }
.media-detail-close { position: absolute; top: 14px; right: 14px; }
.media-icon-btn { display: inline-flex; align-items: center; justify-content: center; width: 36px; height: 36px; border: 1px solid var(--nara-line); border-radius: 999px; background: var(--nara-surface); color: var(--nara-muted); cursor: pointer; }
.media-icon-btn svg { width: 17px; height: 17px; }
.media-fileinfo { display: grid; grid-template-columns: 1fr 1fr; gap: 10px 16px; margin: 4px 0; }
.media-fileinfo dt { color: var(--nara-faint); font-size: 11.5px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.05em; }
.media-fileinfo dd { margin: 2px 0 0; font-size: 13.5px; overflow-wrap: anywhere; }
.media-detail-actions { display: flex; gap: 10px; margin-top: auto; padding-top: 16px; border-top: 1px solid var(--nara-line); }
.media-detail-actions .media-btn { flex: 1 1 0; min-width: 0; }
.media-detail-actions .media-btn svg { flex: none; }
@media (max-width: 760px) {
  .media-detail { grid-template-columns: 1fr; }
  .media-detail-previewcol { border-right: 0; border-bottom: 1px solid var(--nara-line); }
}
</style>
