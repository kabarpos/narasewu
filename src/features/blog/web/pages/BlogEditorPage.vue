<script setup lang="ts">
import { computed, nextTick, onMounted, reactive, ref, watch } from 'vue';
import { RouterLink, useRoute, useRouter } from 'vue-router';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Bold,
  CircleHelp,
  CodeXml,
  Copy,
  Heading1,
  Image as ImageIcon,
  Italic,
  Link2,
  List,
  MonitorPlay,
  Pilcrow,
  Plus,
  Quote,
  Table,
  Trash2,
  Underline,
  type LucideIcon,
} from '@lucide/vue';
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
import { blocksToMarkdown, markdownToBlocks, renderInlineMarkdown } from '../markdown';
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
const editorMode = ref<'visual' | 'markdown'>('visual');
const markdownText = ref('');

function setEditorMode(mode: 'visual' | 'markdown'): void {
  if (mode === editorMode.value) return;
  if (mode === 'markdown') {
    markdownText.value = blocksToMarkdown(blocks.value);
  } else {
    blocks.value = markdownToBlocks(markdownText.value);
    void loadMediaPreviews(blocks.value);
  }
  editorMode.value = mode;
}

const markdownPreviewBlocks = computed(() =>
  editorMode.value === 'markdown' ? markdownToBlocks(markdownText.value) : [],
);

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

const BLOCK_ICONS: Record<BlogBlock['type'], LucideIcon> = {
  paragraph: Pilcrow,
  heading: Heading1,
  list: List,
  faq: CircleHelp,
  image: ImageIcon,
  quote: Quote,
  code: CodeXml,
  table: Table,
  link: Link2,
  embed: MonitorPlay,
};
const BLOCK_DESCRIPTIONS: Record<BlogBlock['type'], string> = {
  paragraph: 'Plain text paragraph',
  heading: 'Section heading',
  list: 'Bulleted list, one item per line',
  faq: 'Question and answer pair',
  image: 'Picture from the media library',
  quote: 'Pull quote with optional cite',
  code: 'Code snippet with optional language',
  table: 'Table with header row',
  link: 'External link card',
  embed: 'YouTube or Vimeo video',
};

const focusedBlockIndex = ref(0);
const slashHighlight = ref(0);

async function focusBlock(index: number, cursor: 'start' | 'end' = 'start'): Promise<void> {
  await nextTick();
  const control = document.querySelectorAll('.doc-block')[index]?.querySelector('textarea, input');
  if (!(control instanceof HTMLTextAreaElement) && !(control instanceof HTMLInputElement)) return;
  control.focus();
  try {
    const position = cursor === 'end' ? control.value.length : 0;
    control.setSelectionRange(position, position);
  } catch {
    // Some input types reject selection ranges; focus alone still lands correctly.
  }
}

function insertBlock(kind: BlogBlock['type']): void {
  const at = Math.min(focusedBlockIndex.value + 1, blocks.value.length);
  blocks.value.splice(at, 0, BLOCK_FACTORIES[kind]());
  void focusBlock(at);
}

function duplicateBlock(index: number): void {
  const block = blocks.value[index];
  if (!block) return;
  blocks.value.splice(index + 1, 0, cloneBlocks([block])[0]!);
  void focusBlock(index + 1);
}

function slashQueryFor(index: number): string | null {
  const block = blocks.value[index];
  if (!block || block.type !== 'paragraph') return null;
  if (!block.text.startsWith('/') || block.text.includes(' ') || block.text.includes('\n')) return null;
  return block.text.slice(1);
}

function slashFilteredKinds(query: string): BlogBlock['type'][] {
  const needle = query.toLowerCase();
  return BLOCK_KINDS.filter((kind) => BLOCK_LABELS[kind].toLowerCase().includes(needle));
}

function selectSlashBlock(index: number, kind: BlogBlock['type']): void {
  blocks.value.splice(index, 1, BLOCK_FACTORIES[kind]());
  slashHighlight.value = 0;
  void focusBlock(index);
}

function onParagraphKeydown(event: KeyboardEvent, index: number): void {
  const block = blocks.value[index];
  if (!block || block.type !== 'paragraph') return;
  const query = slashQueryFor(index);
  const filtered = query === null ? [] : slashFilteredKinds(query);
  if (query !== null && filtered.length > 0) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const delta = event.key === 'ArrowDown' ? 1 : -1;
      slashHighlight.value = (slashHighlight.value + delta + filtered.length) % filtered.length;
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      selectSlashBlock(index, filtered[slashHighlight.value] ?? filtered[0]!);
      return;
    }
    if (event.key === 'Escape') {
      block.text = '';
      slashHighlight.value = 0;
      return;
    }
  }
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault();
    const target = event.target as HTMLTextAreaElement;
    const start = target.selectionStart ?? block.text.length;
    const after = block.text.slice(start);
    block.text = block.text.slice(0, start);
    blocks.value.splice(index + 1, 0, { type: 'paragraph', text: after });
    void focusBlock(index + 1);
  }
}

const formatTarget = ref<HTMLTextAreaElement | HTMLInputElement | null>(null);

function onEditorFocusIn(event: FocusEvent): void {
  const target = event.target;
  if (target instanceof HTMLTextAreaElement) {
    formatTarget.value = target;
  } else if (
    target instanceof HTMLInputElement &&
    ['text', 'search', 'url', 'email', ''].includes(target.type)
  ) {
    formatTarget.value = target;
  }
}

function wrapSelection(left: string, right: string, fallback: string): void {
  const el = formatTarget.value;
  if (!el || el.selectionStart === null || el.selectionEnd === null) return;
  const start = el.selectionStart;
  const end = el.selectionEnd;
  const selected = el.value.slice(start, end) || fallback;
  const nextValue = el.value.slice(0, start) + left + selected + right + el.value.slice(end);
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')?.set;
  if (setter) setter.call(el, nextValue);
  else el.value = nextValue;
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.focus();
  try {
    el.setSelectionRange(start + left.length, start + left.length + selected.length);
  } catch {
    // Selection ranges are unavailable on some input types; the text is still applied.
  }
}

function applyFormat(kind: 'bold' | 'italic' | 'underline' | 'code'): void {
  if (kind === 'bold') wrapSelection('**', '**', 'bold text');
  else if (kind === 'italic') wrapSelection('*', '*', 'italic text');
  else if (kind === 'underline') wrapSelection('++', '++', 'underlined text');
  else wrapSelection('`', '`', 'code');
}

function applyLink(): void {
  const el = formatTarget.value;
  if (!el || el.selectionStart === null || el.selectionEnd === null) return;
  const url = window.prompt('Link URL', 'https://');
  if (!url) return;
  const start = el.selectionStart;
  const selected = el.value.slice(start, el.selectionEnd) || 'link text';
  const replacement = `[${selected}](${url})`;
  const nextValue = el.value.slice(0, start) + replacement + el.value.slice(el.selectionEnd);
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')?.set;
  if (setter) setter.call(el, nextValue);
  else el.value = nextValue;
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.focus();
  try {
    el.setSelectionRange(start + 1, start + 1 + selected.length);
  } catch {
    // See wrapSelection.
  }
}

function onEditorKeydown(event: KeyboardEvent): void {
  if (!event.ctrlKey && !event.metaKey) return;
  const key = event.key.toLowerCase();
  if (key === 'b') {
    event.preventDefault();
    applyFormat('bold');
  } else if (key === 'i') {
    event.preventDefault();
    applyFormat('italic');
  } else if (key === 'u') {
    event.preventDefault();
    applyFormat('underline');
  }
}

function onHeadingKeydown(event: KeyboardEvent, index: number): void {
  if (event.key !== 'Enter' || event.shiftKey) return;
  event.preventDefault();
  blocks.value.splice(index + 1, 0, { type: 'paragraph', text: '' });
  void focusBlock(index + 1);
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
  showExcerpt: true,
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
    showExcerpt: form.showExcerpt,
    body: cloneBlocks(
      editorMode.value === 'markdown' ? markdownToBlocks(markdownText.value) : blocks.value,
    ).map((block) =>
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
  form.showExcerpt = post.showExcerpt;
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

watch([form, blocks, markdownText], () => {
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
  form.showExcerpt = record.showExcerpt;
  blocks.value = cloneBlocks(record.body);
  if (editorMode.value === 'markdown') markdownText.value = blocksToMarkdown(blocks.value);
  void loadMediaPreviews(blocks.value);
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

        <div class="blog-editor-toolbar">
          <div class="blog-fmt-group" role="toolbar" aria-label="Text formatting">
            <button type="button" class="blog-fmt-btn" aria-label="Bold" title="Bold (Ctrl+B)" @click="applyFormat('bold')">
              <Bold aria-hidden="true" />
            </button>
            <button type="button" class="blog-fmt-btn" aria-label="Italic" title="Italic (Ctrl+I)" @click="applyFormat('italic')">
              <Italic aria-hidden="true" />
            </button>
            <button type="button" class="blog-fmt-btn" aria-label="Underline" title="Underline (Ctrl+U)" @click="applyFormat('underline')">
              <Underline aria-hidden="true" />
            </button>
            <button type="button" class="blog-fmt-btn" aria-label="Inline code" title="Inline code" @click="applyFormat('code')">
              <CodeXml aria-hidden="true" />
            </button>
            <button type="button" class="blog-fmt-btn" aria-label="Insert link" title="Insert link" @click="applyLink">
              <Link2 aria-hidden="true" />
            </button>
          </div>

          <template v-if="editorMode === 'visual'">
            <span class="blog-toolbar-divider" aria-hidden="true"></span>
            <div class="blog-insertbar" role="toolbar" aria-label="Insert block">
              <button
                v-for="kind in BLOCK_KINDS"
                :key="kind"
                type="button"
                class="blog-btn blog-btn--sm"
                :aria-label="`Insert ${BLOCK_LABELS[kind]} after current block`"
                :title="BLOCK_LABELS[kind]"
                @click="insertBlock(kind)"
              >
                <component :is="BLOCK_ICONS[kind]" aria-hidden="true" />
              </button>
            </div>
            <span class="blog-toolbar-divider" aria-hidden="true"></span>
          </template>

          <div class="blog-editor-mode" role="group" aria-label="Editor mode">
            <button
              type="button"
              :aria-pressed="editorMode === 'visual'"
              :class="{ 'blog-editor-mode-btn--active': editorMode === 'visual' }"
              @click="setEditorMode('visual')"
            >
              Visual
            </button>
            <button
              type="button"
              :aria-pressed="editorMode === 'markdown'"
              :class="{ 'blog-editor-mode-btn--active': editorMode === 'markdown' }"
              @click="setEditorMode('markdown')"
            >
              Markdown
            </button>
          </div>
        </div>

        <div class="blog-editor-layout">
          <div class="blog-editor-main" @focusin="onEditorFocusIn" @keydown="onEditorKeydown">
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
              :disabled="!form.showExcerpt"
              placeholder="Short summary for blog cards and search results — leave blank to auto-fill from the first paragraph"
              aria-label="Excerpt"
              class="blog-editor-excerpt"
            ></textarea>
            <div class="blog-excerpt-row">
              <label class="blog-check">
                <input v-model="form.showExcerpt" type="checkbox">
                Show excerpt publicly
              </label>
              <span class="blog-excerpt-hint">
                {{ form.showExcerpt ? 'Leave blank to auto-generate from the first paragraph on save.' : 'Hidden from public pages, blog cards, search results, feeds, and the public API.' }}
              </span>
            </div>

            <div v-if="editorMode === 'markdown'" class="doc-md">
              <textarea
                v-model="markdownText"
                rows="16"
                class="doc-md-input"
                aria-label="Markdown content"
                placeholder="Write in Markdown…"
              ></textarea>
              <p class="doc-md-hint">
                Supports ## headings · ### + paragraph FAQ · - lists · &gt; quotes · ``` code · | tables | · ![alt](/api/media/ID/medium) images · lone link lines · lone YouTube/Vimeo URLs. Inline: **bold**, *italic*, `code`, [links](https://…).
              </p>
              <div class="doc-md-preview">
                <span class="doc-md-preview-label">Preview</span>
                <template v-for="(block, index) in markdownPreviewBlocks" :key="index">
                  <h3 v-if="block.type === 'heading'" v-html="renderInlineMarkdown(block.text)"></h3>
                  <ul v-else-if="block.type === 'list'">
                    <li v-for="(item, itemIndex) in block.items" :key="itemIndex" v-html="renderInlineMarkdown(item)"></li>
                  </ul>
                  <div v-else-if="block.type === 'faq'" class="doc-md-faq">
                    <h4 v-html="renderInlineMarkdown(block.question)"></h4>
                    <p v-html="renderInlineMarkdown(block.answer)"></p>
                  </div>
                  <img
                    v-else-if="block.type === 'image'"
                    :src="`/api/media/${block.mediaId}/medium`"
                    :alt="block.alt"
                    class="doc-md-preview-image"
                  >
                  <blockquote v-else-if="block.type === 'quote'" class="doc-md-quote">
                    <p v-html="renderInlineMarkdown(block.text)"></p>
                    <cite v-if="block.cite">{{ block.cite }}</cite>
                  </blockquote>
                  <pre v-else-if="block.type === 'code'" class="doc-md-code"><code>{{ block.code }}</code></pre>
                  <div v-else-if="block.type === 'table'" class="doc-md-tablewrap">
                    <table>
                      <thead>
                        <tr><th v-for="(header, headerIndex) in block.headers" :key="headerIndex">{{ header }}</th></tr>
                      </thead>
                      <tbody>
                        <tr v-for="(row, rowIndex) in block.rows" :key="rowIndex">
                          <td v-for="(cell, cellIndex) in row" :key="cellIndex">{{ cell }}</td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                  <a v-else-if="block.type === 'link'" :href="block.url" target="_blank" rel="noopener noreferrer" class="doc-md-link">
                    {{ block.title || block.url }}
                  </a>
                  <a v-else-if="block.type === 'embed'" :href="block.url" target="_blank" rel="noopener noreferrer" class="doc-md-link">
                    {{ block.title || block.url }}
                  </a>
                  <p v-else v-html="renderInlineMarkdown(block.text)"></p>
                </template>
              </div>
            </div>

            <div v-else class="doc-blocks">
              <p class="blog-insert-hint">
                Tips: Enter starts a new paragraph · type <code>/</code> in an empty paragraph for the block menu · Tab moves between blocks
              </p>
              <div v-for="(block, index) in blocks" :key="index" class="doc-block" @focusin="focusedBlockIndex = index">
                <div class="doc-block-tools">
                  <button type="button" :aria-label="`Duplicate ${BLOCK_LABELS[block.type]} block`" @click="duplicateBlock(index)">
                    <Copy aria-hidden="true" />
                  </button>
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

                <textarea
                  v-if="block.type === 'paragraph'"
                  v-model="block.text"
                  rows="3"
                  placeholder="Write a paragraph… or type / for blocks"
                  @keydown="onParagraphKeydown($event, index)"
                ></textarea>
                <div
                  v-if="block.type === 'paragraph' && slashQueryFor(index) !== null"
                  class="doc-slash-menu"
                  role="menu"
                  aria-label="Insert block"
                >
                  <button
                    v-for="(kind, kindIndex) in slashFilteredKinds(slashQueryFor(index) ?? '')"
                    :key="kind"
                    type="button"
                    role="menuitem"
                    class="doc-slash-item"
                    :class="{ 'doc-slash-item--active': kindIndex === slashHighlight }"
                    @mousedown.prevent="selectSlashBlock(index, kind)"
                    @mouseenter="slashHighlight = kindIndex"
                  >
                    <component :is="BLOCK_ICONS[kind]" aria-hidden="true" />
                    <span class="doc-slash-text">
                      <strong>{{ BLOCK_LABELS[kind] }}</strong>
                      <small>{{ BLOCK_DESCRIPTIONS[kind] }}</small>
                    </span>
                  </button>
                  <p v-if="slashFilteredKinds(slashQueryFor(index) ?? '').length === 0" class="doc-slash-empty">No matching block</p>
                </div>
                <input v-else-if="block.type === 'heading'" v-model="block.text" type="text" placeholder="Heading" class="doc-heading-input" @keydown="onHeadingKeydown($event, index)">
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
              <p v-if="availableCategories.length === 0" class="blog-muted">No categories yet — add one from Blog → Categories.</p>
              <label v-for="category in availableCategories" :key="category.id" class="blog-check">
                <input v-model="form.categoryIds" type="checkbox" :value="category.id">
                {{ category.name }} <small>(/{{ category.slug }})</small>
              </label>
            </section>

            <section class="blog-side-card">
              <h2>Tags</h2>
              <p v-if="availableTags.length === 0" class="blog-muted">No tags yet — add one from Blog → Tags.</p>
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
.blog-editor-page { color: var(--nara-fg); overflow-x: clip; overflow-y: visible; }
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
.blog-editor-excerpt:disabled { opacity: 0.55; }
.blog-excerpt-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 14px; margin-top: 8px; }
.blog-excerpt-hint { color: var(--nara-faint); font-size: 12.5px; }
.blog-editor-toolbar {
  position: sticky; top: 57px; z-index: 4;
  display: flex; flex-wrap: nowrap; align-items: center; gap: 8px 10px;
  margin-top: 14px; padding: 10px 0;
  border-bottom: 1px solid var(--nara-line);
  background: var(--nara-bg);
}
@media (max-width: 760px) { .blog-editor-toolbar { flex-wrap: wrap; } }
.blog-insertbar .blog-btn { width: 34px; height: 34px; padding: 0; border-radius: 10px; }
.blog-fmt-group { display: inline-flex; align-items: center; gap: 6px; }
.blog-toolbar-divider { width: 1px; align-self: stretch; margin: 2px 2px; background: var(--nara-line); }
.blog-insertbar { display: inline-flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.blog-fmt-btn {
  display: inline-flex; align-items: center; justify-content: center;
  width: 34px; height: 34px; padding: 0;
  border: 1px solid var(--nara-line-strong); border-radius: 11px;
  background: var(--nara-surface); color: var(--nara-fg); cursor: pointer;
}
.blog-fmt-btn:hover { background: var(--nara-surface-soft); border-color: var(--nara-fg); }
.blog-fmt-btn svg { width: 16px; height: 16px; }
.blog-editor-mode {
  display: inline-flex; gap: 2px; margin-left: auto; padding: 3px;
  border: 1px solid var(--nara-line); border-radius: 999px; background: var(--nara-surface-soft);
}
.blog-editor-mode button {
  padding: 6px 16px; border: 0; border-radius: 999px;
  background: transparent; color: var(--nara-muted);
  font: inherit; font-size: 13px; font-weight: 600; cursor: pointer;
}
.blog-editor-mode button:hover { color: var(--nara-fg); }
.blog-editor-mode-btn--active { background: var(--nara-fg) !important; color: var(--nara-bg) !important; }
.doc-md { margin-top: 14px; }
.doc-md-input {
  width: 100%; padding: 16px;
  border: 1px solid var(--nara-line); border-radius: 16px;
  background: var(--nara-surface-soft); color: var(--nara-fg);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 13.5px; line-height: 1.7;
}
.doc-md-input:focus-visible { outline: 2px solid var(--nara-fg); outline-offset: 1px; }
.doc-md-hint { margin: 8px 0 0; color: var(--nara-faint); font-size: 12.5px; line-height: 1.6; }
.doc-md-preview { margin-top: 16px; padding: 18px; border: 1px solid var(--nara-line); border-radius: 16px; background: var(--nara-surface); }
.doc-md-preview-label { display: block; margin-bottom: 10px; color: var(--nara-faint); font-size: 11px; font-weight: 700; letter-spacing: 0.07em; text-transform: uppercase; }
.doc-md-preview p { margin: 0 0 10px; line-height: 1.65; }
.doc-md-preview h3 { margin: 16px 0 8px; font-size: 21px; }
.doc-md-preview h4 { margin: 0 0 4px; font-size: 15px; }
.doc-md-faq p { margin-bottom: 14px; }
.doc-md-preview-image { display: block; width: 100%; max-height: 260px; object-fit: cover; border-radius: 12px; margin-bottom: 12px; }
.doc-md-quote { margin: 0 0 12px; padding-left: 16px; border-left: 3px solid var(--nara-line-strong); }
.doc-md-quote cite { display: block; color: var(--nara-muted); font-size: 13px; font-style: normal; }
.doc-md-code { margin: 0 0 12px; padding: 14px; overflow-x: auto; border-radius: 12px; background: var(--nara-ink); color: var(--nara-ink-fg); font-size: 13px; }
.doc-md-tablewrap { overflow-x: auto; margin-bottom: 12px; }
.doc-md-tablewrap table { border-collapse: collapse; min-width: 420px; width: 100%; font-size: 13.5px; }
.doc-md-tablewrap th, .doc-md-tablewrap td { padding: 8px 12px; border: 1px solid var(--nara-line); text-align: left; }
.doc-md-link { display: block; margin-bottom: 10px; font-weight: 600; overflow-wrap: anywhere; }
.blog-insertbar .blog-btn svg { width: 14px; height: 14px; }
.blog-insert-hint { margin: 2px 0 0; color: var(--nara-faint); font-size: 12.5px; }
.doc-slash-menu {
  position: absolute; left: 48px; top: calc(100% - 4px); z-index: 40;
  display: flex; flex-direction: column; min-width: 264px; padding: 6px;
  border: 1px solid var(--nara-line-strong); border-radius: 14px;
  background: var(--nara-surface); box-shadow: 0 18px 44px rgb(0 0 0 / 0.28);
}
.doc-slash-item {
  display: flex; align-items: center; gap: 10px;
  padding: 8px 10px; border: 0; border-radius: 9px;
  background: transparent; color: var(--nara-fg);
  font: inherit; text-align: left; cursor: pointer;
}
.doc-slash-item:hover, .doc-slash-item--active { background: var(--nara-surface-soft); }
.doc-slash-item svg { width: 16px; height: 16px; flex: none; color: var(--nara-muted); }
.doc-slash-text { display: flex; flex-direction: column; }
.doc-slash-text strong { font-size: 13.5px; font-weight: 600; }
.doc-slash-text small { color: var(--nara-muted); font-size: 12px; }
.doc-slash-empty { margin: 6px 8px; color: var(--nara-muted); font-size: 13px; }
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
.blog-btn--primary { border-color: var(--nara-fg); background: var(--nara-fg); color: var(--nara-bg); }
.blog-btn--primary:hover { opacity: 0.88; }
.blog-btn--sm { padding: 5px 10px; font-size: 12px; }
.blog-btn--danger:hover { border-color: var(--nara-danger); color: var(--nara-danger); }
.blog-notice { margin-top: 16px; color: var(--nara-muted); }
.blog-error { margin-top: 16px; color: var(--nara-danger); }
.blog-muted { color: var(--nara-muted); }
.blog-autosave-banner { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; margin: 14px 0; padding: 12px 16px; border: 1px solid var(--nara-line); border-radius: 16px; background: var(--nara-surface-soft); font-size: 13.5px; }
</style>
