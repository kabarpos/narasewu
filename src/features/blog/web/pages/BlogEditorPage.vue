<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { RouterLink, useRoute, useRouter } from 'vue-router';
import { ArrowDown, ArrowLeft, ArrowUp, Plus, Trash2 } from '@lucide/vue';
import {
  BLOG_STALE_REVISION,
  type BlogAutosaveRecord,
  type BlogBlock,
  type BlogCategory,
  type BlogPost,
  type BlogPostResponse,
  type BlogRevision,
  type BlogStatus,
  type BlogTag,
} from '../../contract';
import NaraSelect from '../../../../shared/ui/NaraSelect.vue';
import { createBlogClient } from '../client';
import { createMediaClient } from '../../../media/web';
import type { MediaItem } from '../../../media';
import type { BlogWebHost } from '../host';

const props = defineProps<{ host: BlogWebHost }>();
const route = useRoute();
const router = useRouter();
const client = createBlogClient({ csrf: props.host.csrf });
const mediaClient = createMediaClient({ csrf: props.host.media.csrf });

const isSaving = ref(false);
const errorMessage = ref('');
const noticeMessage = ref('');
const editingId = ref<string | null>(null);
const editingRevision = ref(1);
const slugTouched = ref(false);
const showAddMenu = ref(false);

const statusOptions: Array<{ value: BlogStatus; label: string }> = [
  { value: 'draft', label: 'Draft' },
  { value: 'scheduled', label: 'Scheduled' },
  { value: 'published', label: 'Published' },
  { value: 'archived', label: 'Archived' },
];

const blocks = ref<BlogBlock[]>([{ type: 'paragraph', text: '' }]);
const mediaPreviews = ref<Record<string, MediaItem>>({});

const BLOCK_FACTORIES: Record<BlogBlock['type'], () => BlogBlock> = {
  paragraph: () => ({ type: 'paragraph', text: '' }),
  heading: () => ({ type: 'heading', text: '' }),
  list: () => ({ type: 'list', items: [''] }),
  faq: () => ({ type: 'faq', question: '', answer: '' }),
  image: () => ({ type: 'image', mediaId: '', alt: '', caption: '' }),
  quote: () => ({ type: 'quote', text: '', cite: '' }),
  code: () => ({ type: 'code', code: '', language: '' }),
  table: () => ({ type: 'table', headers: ['Column'], rows: [['']] }),
  link: () => ({ type: 'link', url: 'https://', title: '' }),
  embed: () => ({ type: 'embed', url: '', title: '' }),
};
const BLOCK_KINDS = Object.keys(BLOCK_FACTORIES) as BlogBlock['type'][];
const BLOCK_LABELS: Record<BlogBlock['type'], string> = {
  paragraph: 'Paragraph',
  heading: 'Heading',
  list: 'List',
  faq: 'FAQ',
  image: 'Image',
  quote: 'Quote',
  code: 'Code',
  table: 'Table',
  link: 'Link',
  embed: 'Embed',
};

function cloneBlocks(value: readonly BlogBlock[]): BlogBlock[] {
  return JSON.parse(JSON.stringify(value)) as BlogBlock[];
}

function addBlock(kind: BlogBlock['type']): void {
  blocks.value.push(BLOCK_FACTORIES[kind]());
  showAddMenu.value = false;
}

function removeBlock(index: number): void {
  blocks.value.splice(index, 1);
}

function moveBlock(index: number, direction: -1 | 1): void {
  const target = index + direction;
  const block = blocks.value[index];
  if (!block || target < 0 || target >= blocks.value.length) return;
  blocks.value.splice(index, 1);
  blocks.value.splice(target, 0, block);
}

function setListItems(index: number, event: Event): void {
  const block = blocks.value[index];
  if (block?.type === 'list') block.items = (event.target as HTMLTextAreaElement).value.split('\n');
}

function setBlockImage(index: number, media: MediaItem): void {
  const block = blocks.value[index];
  if (block?.type !== 'image') return;
  block.mediaId = media.id;
  if (!block.alt) block.alt = media.altText;
  mediaPreviews.value = { ...mediaPreviews.value, [media.id]: media };
}

function setTableHeader(block: BlogBlock, index: number, value: string): void {
  if (block.type === 'table') block.headers[index] = value;
}

function setTableCell(block: BlogBlock, rowIndex: number, cellIndex: number, value: string): void {
  if (block.type === 'table' && block.rows[rowIndex]) block.rows[rowIndex]![cellIndex] = value;
}

function addTableRow(block: BlogBlock): void {
  if (block.type === 'table') block.rows.push(block.headers.map(() => ''));
}

async function loadMediaPreviews(list: readonly BlogBlock[]): Promise<void> {
  const ids = [...new Set(list.flatMap((block) => (block.type === 'image' && block.mediaId ? [block.mediaId] : [])))];
  for (const id of ids) {
    if (mediaPreviews.value[id]) continue;
    const response = await mediaClient.getById(id).catch(() => null);
    if (response?.success) mediaPreviews.value = { ...mediaPreviews.value, [id]: response.data.media };
  }
}

function bodyHasText(list: readonly BlogBlock[]): boolean {
  return list.some((block) => {
    if (block.type === 'paragraph' || block.type === 'heading' || block.type === 'quote') return block.text.trim() !== '';
    if (block.type === 'list') return block.items.some((item) => item.trim() !== '');
    if (block.type === 'faq') return block.answer.trim() !== '' || block.question.trim() !== '';
    if (block.type === 'code') return block.code.trim() !== '';
    if (block.type === 'table') return block.rows.some((row) => row.some((cell) => cell.trim() !== ''));
    if (block.type === 'link') return block.url.trim() !== '' && block.url.trim() !== 'https://';
    return block.type === 'embed' ? block.url.trim() !== '' : block.mediaId.trim() !== '';
  });
}

const form = reactive({
  title: '',
  slug: '',
  excerpt: '',
  status: 'draft' as BlogStatus,
  seoTitle: '',
  seoDescription: '',
  coverMediaId: null as string | null,
  scheduledAtLocal: '',
  sticky: false,
  categoryIds: [] as string[],
  tagIds: [] as string[],
});

const selectedCover = ref<MediaItem | null>(null);
const availableCategories = ref<BlogCategory[]>([]);
const availableTags = ref<BlogTag[]>([]);

const saveLabel = computed(() => {
  if (isSaving.value) return 'Saving…';
  if (form.status === 'published') return editingId.value ? 'Update' : 'Publish';
  if (form.status === 'scheduled') return 'Schedule';
  return editingId.value ? 'Save draft' : 'Save draft';
});

function onCoverSelect(media: MediaItem): void {
  selectedCover.value = media;
  form.coverMediaId = media.id;
}

function clearCover(): void {
  selectedCover.value = null;
  form.coverMediaId = null;
}

function loadCoverPreview(coverMediaId: string | null): void {
  selectedCover.value = null;
  if (!coverMediaId) return;
  void mediaClient
    .getById(coverMediaId)
    .then((response) => {
      if (response.success) selectedCover.value = response.data.media;
    })
    .catch(() => undefined);
}

function currentFields() {
  return {
    title: form.title.trim(),
    slug: form.slug.trim(),
    excerpt: form.excerpt.trim(),
    body: cloneBlocks(blocks.value).map((block) =>
      block.type === 'list' ? { ...block, items: block.items.map((item) => item.trim()).filter(Boolean) } : block,
    ),
    status: form.status,
    seoTitle: form.seoTitle.trim() || undefined,
    seoDescription: form.seoDescription.trim() || undefined,
    coverMediaId: form.coverMediaId ?? null,
    scheduledAt: form.status === 'scheduled' ? fromLocalInput(form.scheduledAtLocal) : null,
    sticky: form.sticky,
    categoryIds: [...form.categoryIds],
    tagIds: [...form.tagIds],
  };
}

async function loadTaxonomies(): Promise<void> {
  const [categoriesResponse, tagsResponse] = await Promise.all([
    client.listAdminCategories().catch(() => null),
    client.listAdminTags().catch(() => null),
  ]);
  if (categoriesResponse?.success) availableCategories.value = categoriesResponse.data.categories;
  if (tagsResponse?.success) availableTags.value = tagsResponse.data.tags;
}

function slugify(title: string): string {
  return title
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

watch(
  () => form.title,
  (title) => {
    if (!slugTouched.value && !editingId.value) form.slug = slugify(title);
  },
);

function isStale(response: BlogPostResponse): response is Extract<BlogPostResponse, { code: typeof BLOG_STALE_REVISION }> {
  return !response.success && response.code === BLOG_STALE_REVISION && 'current' in response;
}

function toLocalInput(seconds: number | null): string {
  if (!seconds) return '';
  const date = new Date(seconds * 1000);
  const pad = (part: number) => String(part).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function fromLocalInput(value: string): number | null {
  if (!value) return null;
  const millis = new Date(value).getTime();
  return Number.isFinite(millis) ? Math.floor(millis / 1000) : null;
}

function startEdit(post: BlogPost): void {
  editingId.value = post.id;
  editingRevision.value = post.revision;
  slugTouched.value = true;
  form.title = post.title;
  form.slug = post.slug;
  form.excerpt = post.excerpt;
  blocks.value = cloneBlocks(post.body);
  void loadMediaPreviews(post.body);
  form.status = post.status;
  form.seoTitle = post.seoTitle ?? '';
  form.seoDescription = post.seoDescription ?? '';
  form.coverMediaId = post.coverMediaId;
  form.scheduledAtLocal = post.status === 'scheduled' ? toLocalInput(post.publishedAt) : '';
  form.sticky = post.sticky;
  form.categoryIds = post.categories.map((category) => category.id);
  form.tagIds = post.tags.map((tag) => tag.id);
  loadCoverPreview(post.coverMediaId);
  void checkAutosave(post);
  errorMessage.value = '';
  noticeMessage.value = '';
}

function dateLabel(value: number): string {
  return new Date(value * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

async function save(): Promise<void> {
  errorMessage.value = '';
  noticeMessage.value = '';
  const fields = currentFields();
  if (!form.title.trim() || !form.slug.trim()) {
    errorMessage.value = 'Title and slug are required.';
    return;
  }
  if (!bodyHasText(fields.body)) {
    errorMessage.value = 'Body needs at least one paragraph.';
    return;
  }
  if (form.status === 'scheduled') {
    const at = fromLocalInput(form.scheduledAtLocal);
    if (!at || at <= Math.floor(Date.now() / 1000)) {
      errorMessage.value = 'Pick a future date and time for scheduled posts.';
      return;
    }
  }
  isSaving.value = true;
  try {
    const response = editingId.value
      ? await client.update(editingId.value, { ...fields, revision: editingRevision.value })
      : await client.create(fields);
    if (isStale(response)) {
      startEdit(response.current);
      errorMessage.value = 'This post changed since you opened it. Showing the latest version — review before saving.';
      return;
    }
    if (!response.success) {
      errorMessage.value = response.message;
      return;
    }
    const wasEditing = editingId.value !== null;
    autosaveBanner.value = null;
    await router.push({
      path: '/manage/blog',
      query: { notice: wasEditing ? 'Post saved' : 'Post created' },
    });
  } catch {
    errorMessage.value = 'Unable to save this post';
  } finally {
    isSaving.value = false;
  }
}

async function trashCurrent(): Promise<void> {
  if (!editingId.value || !form.title) return;
  if (!window.confirm(`Move "${form.title}" to trash?`)) return;
  const response = await client.remove(editingId.value).catch(() => null);
  if (!response?.success) {
    errorMessage.value = response?.message ?? 'Unable to trash this post';
    return;
  }
  await router.push({ path: '/manage/blog', query: { notice: 'Post moved to trash. Restore it from the Trash tab.' } });
}

const showHistory = ref(false);
const revisions = ref<BlogRevision[]>([]);

async function loadRevisions(): Promise<void> {
  if (!editingId.value) return;
  const response = await client.revisions(editingId.value).catch(() => null);
  if (response?.success && 'revisions' in response.data) revisions.value = response.data.revisions;
}

async function toggleHistory(): Promise<void> {
  showHistory.value = !showHistory.value;
  if (showHistory.value) await loadRevisions();
}

async function restoreRevisionAction(revision: BlogRevision): Promise<void> {
  if (!editingId.value) return;
  if (!window.confirm(`Restore revision ${revision.revision}? Your current version stays in the history.`)) return;
  const response = await client.restoreRevision(editingId.value, revision.id, { revision: editingRevision.value });
  if (isStale(response)) {
    startEdit(response.current);
    errorMessage.value = 'This post changed since you opened it. Showing the latest version — review before saving.';
    return;
  }
  if (!response.success) {
    errorMessage.value = response.message;
    return;
  }
  startEdit(response.data.post);
  noticeMessage.value = 'Revision restored';
  await loadRevisions();
}

const autosaveBanner = ref<BlogAutosaveRecord | null>(null);
const autosaveStatus = ref('');
let autosaveTimer: ReturnType<typeof setTimeout> | undefined;

function formatTime(seconds: number): string {
  return new Date(seconds * 1000).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
}

async function checkAutosave(post: BlogPost): Promise<void> {
  const response = await client.getAutosave(post.id).catch(() => null);
  if (response?.success && response.data.autosave && response.data.autosave.savedAt > post.updatedAt) {
    autosaveBanner.value = response.data.autosave;
  }
}

async function runAutosave(): Promise<void> {
  if (!editingId.value) return;
  const response = await client.saveAutosave(editingId.value, currentFields()).catch(() => null);
  if (response?.success && response.data.autosave) {
    autosaveStatus.value = `Autosaved ${formatTime(response.data.autosave.savedAt)}`;
  }
}

watch([form, blocks], () => {
  if (!editingId.value) return;
  clearTimeout(autosaveTimer);
  autosaveTimer = setTimeout(() => {
    void runAutosave();
  }, 3000);
});

function applyAutosave(): void {
  const record = autosaveBanner.value;
  if (!record) return;
  form.title = record.title;
  form.slug = record.slug;
  form.excerpt = record.excerpt;
  blocks.value = cloneBlocks(record.body);
  void loadMediaPreviews(record.body);
  form.status = record.status;
  form.seoTitle = record.seoTitle ?? '';
  form.seoDescription = record.seoDescription ?? '';
  form.coverMediaId = record.coverMediaId;
  form.scheduledAtLocal = toLocalInput(record.scheduledAt);
  form.sticky = record.sticky;
  form.categoryIds = [...record.categoryIds];
  form.tagIds = [...record.tagIds];
  loadCoverPreview(record.coverMediaId);
  autosaveBanner.value = null;
  noticeMessage.value = 'Autosave restored into the editor.';
}

async function discardAutosave(): Promise<void> {
  if (!editingId.value) return;
  await client.clearAutosave(editingId.value).catch(() => null);
  autosaveBanner.value = null;
  autosaveStatus.value = '';
}

onMounted(() => {
  void loadTaxonomies();
  const id = route.params.id;
  if (typeof id !== 'string' || !id) return;
  editingId.value = id;
  client
    .getById(id)
    .then((response) => {
      if (response.success) startEdit(response.data.post);
      else errorMessage.value = response.message;
    })
    .catch(() => {
      errorMessage.value = 'Unable to load this post';
    });
});
</script>

<template>
  <main class="nara-page blog-editor-page">
    <div class="nara-page-inner blog-editor-inner">
      <form @submit.prevent="save">
        <div class="blog-editor-topbar">
          <RouterLink to="/manage/blog" class="blog-back-link">
            <ArrowLeft aria-hidden="true" /> All posts
          </RouterLink>
          <span class="blog-editor-crumb">{{ editingId ? 'Edit post' : 'New post' }}</span>
          <span v-if="autosaveStatus && editingId" class="blog-editor-autosave">{{ autosaveStatus }}</span>
          <span class="blog-editor-top-actions">
            <RouterLink
              v-if="editingId && form.slug"
              class="blog-btn blog-btn--sm"
              :to="`/blog/${form.slug}`"
              target="_blank"
              rel="noopener"
            >
              Preview
            </RouterLink>
            <button type="submit" class="blog-btn blog-btn--primary" :disabled="isSaving">{{ saveLabel }}</button>
          </span>
        </div>

        <p v-if="noticeMessage" class="blog-notice">{{ noticeMessage }}</p>
        <p v-if="errorMessage" role="alert" class="blog-error">{{ errorMessage }}</p>

        <div v-if="autosaveBanner" class="blog-autosave-banner">
          <span>An autosave from {{ formatTime(autosaveBanner.savedAt) }} exists.</span>
          <button type="button" class="blog-btn blog-btn--sm" @click="applyAutosave">Restore autosave</button>
          <button type="button" class="blog-btn blog-btn--sm" @click="discardAutosave">Discard</button>
        </div>

        <div class="blog-editor-layout">
          <div class="blog-editor-main">
            <input
              v-model="form.title"
              type="text"
              maxlength="200"
              required
              placeholder="Post title"
              aria-label="Post title"
              class="blog-editor-title"
            >
            <label class="blog-editor-slugrow">
              <span>/blog/</span>
              <input
                v-model="form.slug"
                type="text"
                maxlength="80"
                required
                aria-label="Slug"
                placeholder="post-slug"
                @input="slugTouched = true"
              >
            </label>
            <textarea
              v-model="form.excerpt"
              rows="2"
              maxlength="500"
              placeholder="Excerpt — leave blank to auto-fill from the first paragraph"
              aria-label="Excerpt"
              class="blog-editor-excerpt"
            ></textarea>

            <div class="doc-blocks">
              <div v-for="(block, index) in blocks" :key="index" class="doc-block">
                <div class="doc-block-tools">
                  <button type="button" :disabled="index === 0" :aria-label="`Move ${BLOCK_LABELS[block.type]} block up`" @click="moveBlock(index, -1)">
                    <ArrowUp aria-hidden="true" />
                  </button>
                  <button type="button" :disabled="index === blocks.length - 1" :aria-label="`Move ${BLOCK_LABELS[block.type]} block down`" @click="moveBlock(index, 1)">
                    <ArrowDown aria-hidden="true" />
                  </button>
                  <button type="button" class="doc-block-delete" :disabled="blocks.length === 1" :aria-label="`Remove ${BLOCK_LABELS[block.type]} block`" @click="removeBlock(index)">
                    <Trash2 aria-hidden="true" />
                  </button>
                </div>
                <span class="doc-block-type">{{ BLOCK_LABELS[block.type] }}</span>

                <textarea v-if="block.type === 'paragraph'" v-model="block.text" rows="3" placeholder="Write a paragraph…"></textarea>
                <input v-else-if="block.type === 'heading'" v-model="block.text" type="text" placeholder="Heading" class="doc-heading-input">
                <textarea
                  v-else-if="block.type === 'list'"
                  :value="block.items.join('\n')"
                  rows="4"
                  placeholder="One item per line"
                  @input="setListItems(index, $event)"
                ></textarea>
                <template v-else-if="block.type === 'faq'">
                  <input v-model="block.question" type="text" placeholder="Question">
                  <textarea v-model="block.answer" rows="3" placeholder="Answer"></textarea>
                </template>
                <template v-else-if="block.type === 'image'">
                  <img
                    v-if="block.mediaId && mediaPreviews[block.mediaId]"
                    :src="mediaPreviews[block.mediaId]?.sizes.medium?.url ?? mediaPreviews[block.mediaId]?.url"
                    :alt="block.alt || mediaPreviews[block.mediaId]?.title"
                    class="doc-block-image-preview"
                  >
                  <component
                    :is="host.mediaPicker"
                    :host="host.media"
                    :model-value="block.mediaId || null"
                    label="Choose image"
                    @select="(media: MediaItem) => setBlockImage(index, media)"
                  />
                  <input v-model="block.alt" type="text" maxlength="500" placeholder="Alt text (required to publish)">
                  <input v-model="block.caption" type="text" maxlength="500" placeholder="Caption (optional)">
                </template>
                <template v-else-if="block.type === 'quote'">
                  <textarea v-model="block.text" rows="3" placeholder="Quote text"></textarea>
                  <input v-model="block.cite" type="text" maxlength="200" placeholder="Cite (optional)">
                </template>
                <template v-else-if="block.type === 'code'">
                  <input v-model="block.language" type="text" maxlength="30" placeholder="Language (optional, e.g. ts)">
                  <textarea v-model="block.code" rows="6" class="blog-code-input" placeholder="Code"></textarea>
                </template>
                <template v-else-if="block.type === 'table'">
                  <div class="blog-table-edit-row">
                    <input
                      v-for="(header, headerIndex) in block.headers"
                      :key="`h-${headerIndex}`"
                      :value="header"
                      type="text"
                      maxlength="200"
                      placeholder="Column"
                      @input="setTableHeader(block, headerIndex, ($event.target as HTMLInputElement).value)"
                    >
                  </div>
                  <div v-for="(row, rowIndex) in block.rows" :key="`r-${rowIndex}`" class="blog-table-edit-row">
                    <input
                      v-for="(cell, cellIndex) in row"
                      :key="cellIndex"
                      :value="cell"
                      type="text"
                      maxlength="500"
                      @input="setTableCell(block, rowIndex, cellIndex, ($event.target as HTMLInputElement).value)"
                    >
                  </div>
                  <button type="button" class="blog-btn blog-btn--sm" @click="addTableRow(block)">
                    <Plus aria-hidden="true" /> Add row
                  </button>
                </template>
                <template v-else-if="block.type === 'link'">
                  <input v-model="block.url" type="url" maxlength="500" placeholder="https://example.com">
                  <input v-model="block.title" type="text" maxlength="200" placeholder="Link title (optional)">
                </template>
                <template v-else-if="block.type === 'embed'">
                  <input v-model="block.url" type="url" maxlength="500" placeholder="YouTube or Vimeo URL">
                  <input v-model="block.title" type="text" maxlength="200" placeholder="Embed title (optional)">
                </template>
              </div>

              <div class="doc-add">
                <button type="button" class="doc-add-btn" :aria-expanded="showAddMenu" @click="showAddMenu = !showAddMenu">
                  <Plus aria-hidden="true" /> Add block
                </button>
                <div v-if="showAddMenu" class="doc-add-menu" role="group" aria-label="Add block">
                  <button v-for="kind in BLOCK_KINDS" :key="kind" type="button" class="blog-btn blog-btn--sm" @click="addBlock(kind)">
                    <Plus aria-hidden="true" /> {{ BLOCK_LABELS[kind] }}
                  </button>
                </div>
              </div>
            </div>
          </div>

          <aside class="blog-editor-side">
            <section class="blog-side-card">
              <h2>Publish</h2>
              <label>
                <span>Status</span>
                <NaraSelect v-model="form.status" :options="statusOptions" aria-label="Status" />
              </label>
              <label v-if="form.status === 'scheduled'">
                <span>Publish at</span>
                <input v-model="form.scheduledAtLocal" type="datetime-local" required>
                <small>The post goes live automatically at this time.</small>
              </label>
              <label class="blog-check">
                <input v-model="form.sticky" type="checkbox">
                Sticky — keep at the top of the blog index
              </label>
              <button
                v-if="editingId"
                type="button"
                class="blog-btn blog-btn--danger blog-side-trash"
                @click="trashCurrent"
              >
                Move to trash
              </button>
            </section>

            <section class="blog-side-card">
              <h2>Cover image</h2>
              <img
                v-if="selectedCover"
                :src="selectedCover.sizes.medium?.url ?? selectedCover.url"
                :alt="selectedCover.altText || selectedCover.title"
                class="blog-cover-preview"
              >
              <div class="blog-cover-actions">
                <component
                  :is="host.mediaPicker"
                  :host="host.media"
                  :model-value="form.coverMediaId"
                  label="Choose image"
                  @select="onCoverSelect"
                />
                <button v-if="selectedCover" type="button" class="blog-btn blog-btn--sm" @click="clearCover">Remove</button>
              </div>
              <small>Optional. Shown at the top of the article and in social previews.</small>
            </section>

            <section class="blog-side-card">
              <h2>Categories</h2>
              <p v-if="availableCategories.length === 0" class="blog-muted">No categories yet — add one from the Posts page.</p>
              <label v-for="category in availableCategories" :key="category.id" class="blog-check">
                <input v-model="form.categoryIds" type="checkbox" :value="category.id">
                {{ category.name }} <small>(/{{ category.slug }})</small>
              </label>
            </section>

            <section class="blog-side-card">
              <h2>Tags</h2>
              <p v-if="availableTags.length === 0" class="blog-muted">No tags yet — add one from the Posts page.</p>
              <label v-for="tag in availableTags" :key="tag.id" class="blog-check">
                <input v-model="form.tagIds" type="checkbox" :value="tag.id">
                {{ tag.name }} <small>(/{{ tag.slug }})</small>
              </label>
            </section>

            <section class="blog-side-card">
              <h2>SEO</h2>
              <label>
                <span>SEO title (optional)</span>
                <input v-model="form.seoTitle" type="text" maxlength="200">
              </label>
              <label>
                <span>SEO description (optional)</span>
                <input v-model="form.seoDescription" type="text" maxlength="320">
              </label>
            </section>

            <section v-if="editingId" class="blog-side-card">
              <h2>Revision history</h2>
              <button type="button" class="blog-btn blog-btn--sm" @click="toggleHistory">
                {{ showHistory ? 'Hide revisions' : 'Show revisions' }}
              </button>
              <ul v-if="showHistory" class="blog-revisions">
                <li v-for="revision in revisions" :key="revision.id">
                  <span>Revision {{ revision.revision }} · {{ dateLabel(revision.createdAt) }} · {{ revision.status }} — {{ revision.title }}</span>
                  <button type="button" class="blog-btn blog-btn--sm" @click="restoreRevisionAction(revision)">Restore</button>
                </li>
                <li v-if="revisions.length === 0" class="blog-muted">No revisions yet.</li>
              </ul>
            </section>
          </aside>
        </div>
      </form>
    </div>
  </main>
</template>

<style scoped>
.blog-editor-page { color: var(--nara-fg); }
.blog-editor-inner { max-width: 1180px; }
.blog-editor-topbar {
  position: sticky; top: 0; z-index: 5;
  display: flex; align-items: center; gap: 14px;
  padding: 10px 0; margin-bottom: 10px;
  background: var(--nara-bg); border-bottom: 1px solid var(--nara-line);
}
.blog-back-link { display: inline-flex; align-items: center; gap: 6px; color: var(--nara-muted); font-size: 13.5px; font-weight: 600; text-decoration: none; }
.blog-back-link:hover { color: var(--nara-fg); }
.blog-back-link svg { width: 15px; height: 15px; }
.blog-editor-crumb { color: var(--nara-faint); font-size: 13.5px; }
.blog-editor-autosave { color: var(--nara-faint); font-size: 12.5px; }
.blog-editor-top-actions { display: inline-flex; align-items: center; gap: 8px; margin-left: auto; }
.blog-editor-layout { display: grid; grid-template-columns: minmax(0, 1fr) 320px; gap: 28px; align-items: start; }
@media (max-width: 1023px) { .blog-editor-layout { grid-template-columns: 1fr; } }
.blog-editor-main { min-width: 0; padding-top: 10px; }
.blog-editor-title {
  width: 100%; padding: 6px 0;
  border: 0; background: transparent; color: var(--nara-fg);
  font: inherit; font-size: 34px; font-weight: 650; letter-spacing: -0.03em;
}
.blog-editor-title::placeholder { color: var(--nara-faint); }
.blog-editor-title:focus-visible { outline: none; }
.blog-editor-slugrow { display: flex; align-items: baseline; gap: 2px; color: var(--nara-faint); font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 13px; }
.blog-editor-slugrow input {
  width: 320px; max-width: 60%; padding: 2px 4px;
  border: 0; background: transparent; color: var(--nara-muted);
  font: inherit; font-size: 13px;
}
.blog-editor-slugrow input:focus-visible { outline: none; color: var(--nara-fg); }
.blog-editor-excerpt {
  width: 100%; margin-top: 8px; padding: 8px 0 14px;
  border: 0; border-bottom: 1px solid var(--nara-line); background: transparent;
  color: var(--nara-muted); font: inherit; font-size: 15px; line-height: 1.6; resize: vertical;
}
.blog-editor-excerpt::placeholder { color: var(--nara-faint); }
.blog-editor-excerpt:focus-visible { outline: none; border-bottom-color: var(--nara-fg); }
.doc-blocks { display: flex; flex-direction: column; gap: 4px; margin-top: 18px; }
.doc-block { position: relative; padding: 8px 8px 10px 48px; border-radius: 14px; }
.doc-block:hover, .doc-block:focus-within { background: var(--nara-surface-soft); }
.doc-block-tools {
  position: absolute; left: 4px; top: 14px;
  display: flex; flex-direction: column; gap: 2px;
  opacity: 0; transition: opacity 0.12s ease;
}
.doc-block:hover .doc-block-tools, .doc-block:focus-within .doc-block-tools { opacity: 1; }
@media (hover: none) { .doc-block-tools { opacity: 0.55; } }
.doc-block-tools button {
  display: inline-flex; align-items: center; justify-content: center;
  width: 28px; height: 28px; padding: 0;
  border: 1px solid transparent; border-radius: 8px;
  background: transparent; color: var(--nara-muted); cursor: pointer;
}
.doc-block-tools button:hover:not(:disabled) { border-color: var(--nara-line); background: var(--nara-surface); color: var(--nara-fg); }
.doc-block-tools button:disabled { opacity: 0.35; cursor: not-allowed; }
.doc-block-tools .doc-block-delete:hover:not(:disabled) { color: var(--nara-danger); }
.doc-block-tools svg { width: 14px; height: 14px; }
.doc-block-type { display: block; margin: 0 0 2px 10px; color: var(--nara-faint); font-size: 11px; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; }
.doc-block textarea, .doc-block input[type='text'], .doc-block input[type='url'], .doc-block input[type='datetime-local'] {
  width: 100%; padding: 8px 10px;
  border: 0; border-radius: 10px; background: transparent;
  color: var(--nara-fg); font: inherit; font-size: 16px; line-height: 1.65;
}
.doc-block textarea:focus-visible, .doc-block input:focus-visible { outline: 2px solid var(--nara-line-strong); outline-offset: 0; background: var(--nara-surface); }
.doc-heading-input { font-size: 26px !important; font-weight: 650; letter-spacing: -0.02em; }
.doc-block-image-preview { display: block; width: 100%; max-height: 320px; object-fit: cover; border-radius: 14px; border: 1px solid var(--nara-line); margin-bottom: 8px; }
.blog-code-input { font-family: ui-monospace, SFMono-Regular, Menlo, monospace !important; font-size: 13.5px !important; background: var(--nara-ink) !important; color: var(--nara-ink-fg) !important; }
.blog-table-edit-row { display: flex; flex-wrap: wrap; gap: 8px; margin: 4px 0; }
.blog-table-edit-row input { flex: 1 1 140px; min-width: 0; border: 1px solid var(--nara-line) !important; background: var(--nara-surface) !important; font-size: 14px !important; }
.doc-add { margin-top: 6px; }
.doc-add-btn {
  display: inline-flex; align-items: center; gap: 6px;
  padding: 8px 14px; border: 1px dashed var(--nara-line-strong); border-radius: 999px;
  background: transparent; color: var(--nara-muted);
  font: inherit; font-size: 13px; font-weight: 600; cursor: pointer;
}
.doc-add-btn:hover { color: var(--nara-fg); border-color: var(--nara-fg); }
.doc-add-btn svg { width: 14px; height: 14px; }
.doc-add-menu { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 10px; }
.doc-add-menu .blog-btn svg { width: 14px; height: 14px; }
.blog-editor-side { min-width: 0; }
.blog-side-card {
  margin-bottom: 14px; padding: 16px;
  border: 1px solid var(--nara-line); border-radius: 16px; background: var(--nara-surface);
}
.blog-side-card h2 { margin: 0 0 12px; color: var(--nara-muted); font-size: 12px; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; }
.blog-side-card label { display: flex; flex-direction: column; gap: 6px; margin-bottom: 12px; font-size: 13px; font-weight: 550; }
.blog-side-card label span { color: var(--nara-muted); }
.blog-side-card label small { color: var(--nara-faint); font-weight: 400; }
.blog-side-card input[type='text'], .blog-side-card input[type='datetime-local'] {
  padding: 9px 11px; border: 1px solid var(--nara-line); border-radius: 11px;
  background: var(--nara-surface-soft); color: var(--nara-fg); font: inherit; font-size: 14px;
}
.blog-side-card input:focus-visible { outline: 2px solid var(--nara-fg); outline-offset: 1px; }
.blog-side-card small { color: var(--nara-faint); }
.blog-check { display: inline-flex !important; flex-direction: row !important; align-items: center; gap: 8px; font-size: 13.5px; font-weight: 500; cursor: pointer; }
.blog-check input { width: 17px; height: 17px; accent-color: var(--nara-ink); cursor: pointer; }
.blog-check small { color: var(--nara-faint); }
.blog-side-trash { width: 100%; margin-top: 4px; }
.blog-cover-preview { width: 100%; max-height: 180px; object-fit: cover; border: 1px solid var(--nara-line); border-radius: 14px; background: var(--nara-surface-soft); margin-bottom: 10px; }
.blog-cover-actions { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin-bottom: 8px; }
.blog-revisions { display: flex; flex-direction: column; margin: 10px 0 0; padding: 0; list-style: none; }
.blog-revisions li { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 9px 0; border-top: 1px solid var(--nara-line); font-size: 13px; }
.blog-btn {
  display: inline-flex; align-items: center; justify-content: center; gap: 6px;
  padding: 8px 14px; border: 1px solid var(--nara-line-strong); border-radius: 999px;
  background: var(--nara-surface); color: var(--nara-fg);
  font: inherit; font-size: 13px; font-weight: 600; text-decoration: none; cursor: pointer;
}
.blog-btn:hover { background: var(--nara-surface-soft); }
.blog-btn:focus-visible { outline: 2px solid var(--nara-fg); outline-offset: 2px; }
.blog-btn:disabled { opacity: 0.55; cursor: not-allowed; }
.blog-btn--primary { border-color: var(--nara-ink); background: var(--nara-ink); color: var(--nara-ink-fg); }
.blog-btn--primary:hover { background: var(--nara-ink); opacity: 0.9; }
.blog-btn--sm { padding: 5px 10px; font-size: 12px; }
.blog-btn--danger:hover { border-color: var(--nara-danger); color: var(--nara-danger); }
.blog-notice { margin-top: 16px; color: var(--nara-muted); }
.blog-error { margin-top: 16px; color: var(--nara-danger); }
.blog-muted { color: var(--nara-muted); }
.blog-autosave-banner { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; margin: 14px 0; padding: 12px 16px; border: 1px solid var(--nara-line); border-radius: 16px; background: var(--nara-surface-soft); font-size: 13.5px; }
</style>
