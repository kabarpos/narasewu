<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { RouterLink } from 'vue-router';
import { ArrowDown, ArrowUp, Plus, Trash2 } from '@lucide/vue';
import {
  BLOG_STALE_REVISION,
  type BlogAdminComment,
  type BlogAutosaveRecord,
  type BlogCommentStatus,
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
const client = createBlogClient({ csrf: props.host.csrf });
const mediaClient = createMediaClient({ csrf: props.host.media.csrf });

const posts = ref<BlogPost[]>([]);
const isLoading = ref(false);
const isSaving = ref(false);
const errorMessage = ref('');
const noticeMessage = ref('');
const editingId = ref<string | null>(null);
const editingRevision = ref(1);
const slugTouched = ref(false);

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

function resetForm(): void {
  showHistory.value = false;
  revisions.value = [];
  autosaveBanner.value = null;
  autosaveStatus.value = '';
  editingId.value = null;
  editingRevision.value = 1;
  slugTouched.value = false;
  form.title = '';
  form.slug = '';
  form.excerpt = '';
  blocks.value = [{ type: 'paragraph', text: '' }];
  mediaPreviews.value = {};
  form.status = 'draft';
  form.seoTitle = '';
  form.seoDescription = '';
  form.coverMediaId = null;
  form.scheduledAtLocal = '';
  form.sticky = false;
  form.categoryIds = [];
  form.tagIds = [];
  selectedCover.value = null;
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

const FILTER_TABS: Array<{ key: 'all' | BlogStatus; label: string }> = [
  { key: 'all', label: 'All' },
  { key: 'draft', label: 'Drafts' },
  { key: 'scheduled', label: 'Scheduled' },
  { key: 'published', label: 'Published' },
  { key: 'archived', label: 'Archived' },
  { key: 'trashed', label: 'Trash' },
];
const statusFilter = ref<'all' | BlogStatus>('all');
const tabCounts = ref<Partial<Record<BlogStatus, number>>>({});
const totalPosts = ref(0);
const adminSearch = ref('');
const adminCategory = ref('');
const filterCategories = ref<BlogCategory[]>([]);
const selectedBulkIds = ref<ReadonlySet<string>>(new Set());

const categoryFilterOptions = computed(() => [
  { value: '', label: 'All categories' },
  ...filterCategories.value.map((category) => ({ value: category.slug, label: category.name })),
]);

let adminSearchTimer: ReturnType<typeof setTimeout> | undefined;
watch(adminSearch, () => {
  clearTimeout(adminSearchTimer);
  adminSearchTimer = setTimeout(() => {
    void load();
  }, 300);
});
watch(adminCategory, () => {
  void load();
});

function toggleBulkSelection(id: string): void {
  const next = new Set(selectedBulkIds.value);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  selectedBulkIds.value = next;
}

async function clonePostAction(post: BlogPost): Promise<void> {
  const response = await client.clone(post.id).catch(() => null);
  noticeMessage.value = response?.success ? `Cloned as "${response.data.post.slug}"` : response?.message ?? 'Unable to clone post';
  void load();
}

async function bulkAction(action: 'publish' | 'archive' | 'trash'): Promise<void> {
  const response = await client.bulk([...selectedBulkIds.value], action).catch(() => null);
  noticeMessage.value = response?.success ? response.message : response?.message ?? 'Bulk action failed';
  selectedBulkIds.value = new Set();
  void load();
}

const commentStatusFilter = ref<BlogCommentStatus>('pending');
const adminComments = ref<BlogAdminComment[]>([]);
const commentCounts = ref<Record<BlogCommentStatus, number>>({ pending: 0, approved: 0, spam: 0 });
const commentsLoaded = ref(false);

const COMMENT_TABS: Array<{ key: BlogCommentStatus; label: string }> = [
  { key: 'pending', label: 'Pending' },
  { key: 'approved', label: 'Approved' },
  { key: 'spam', label: 'Spam' },
];

async function loadAdminComments(): Promise<void> {
  const response = await client.adminComments({ status: commentStatusFilter.value, limit: 50 }).catch(() => null);
  if (response?.success && response.data) {
    adminComments.value = response.data.comments;
    commentCounts.value = response.data.counts;
    commentsLoaded.value = true;
  }
}

function setCommentFilter(status: BlogCommentStatus): void {
  commentStatusFilter.value = status;
  void loadAdminComments();
}

async function moderateCommentAction(comment: BlogAdminComment, status: BlogCommentStatus): Promise<void> {
  const response = await client.moderateComment(comment.id, status).catch(() => null);
  noticeMessage.value = response?.success ? 'Comment updated' : response?.message ?? 'Unable to update comment';
  void loadAdminComments();
}

async function deleteCommentAction(comment: BlogAdminComment): Promise<void> {
  const response = await client.deleteComment(comment.id).catch(() => null);
  noticeMessage.value = response?.success ? 'Comment deleted' : response?.message ?? 'Unable to delete comment';
  void loadAdminComments();
}

async function loadCounts(): Promise<void> {
  const statuses: BlogStatus[] = ['draft', 'scheduled', 'published', 'archived', 'trashed'];
  const results = await Promise.all(statuses.map((status) => client.list({ status, page: 1, limit: 1 }).catch(() => null)));
  const categoryResponse = await client.listAdminCategories().catch(() => null);
  if (categoryResponse?.success) filterCategories.value = categoryResponse.data.categories;
  void loadAdminComments();
  const counts: Partial<Record<BlogStatus, number>> = {};
  results.forEach((response, index) => {
    if (response?.success) counts[statuses[index] as BlogStatus] = response.data.total;
  });
  tabCounts.value = counts;
}

function setFilter(filter: 'all' | BlogStatus): void {
  statusFilter.value = filter;
  selectedBulkIds.value = new Set();
  void load();
}

async function load(): Promise<void> {
  isLoading.value = true;
  errorMessage.value = '';
  try {
    const response = await client.list({
      page: 1,
      limit: 100,
      status: statusFilter.value === 'all' ? undefined : statusFilter.value,
      q: adminSearch.value.trim() || undefined,
      categorySlug: adminCategory.value || undefined,
    });
    if (!response.success) {
      errorMessage.value = response.message;
      return;
    }
    posts.value = response.data.posts;
    selectedBulkIds.value = new Set([...selectedBulkIds.value].filter((id) => posts.value.some((post) => post.id === id)));
    totalPosts.value = response.data.total;
    void loadCounts();
  } catch {
    errorMessage.value = 'Unable to load posts';
  } finally {
    isLoading.value = false;
  }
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
      await load();
      return;
    }
    if (!response.success) {
      errorMessage.value = response.message;
      return;
    }
    const wasEditing = editingId.value !== null;
    autosaveBanner.value = null;
    startEdit(response.data.post);
    await load();
    noticeMessage.value = wasEditing ? 'Post saved' : 'Post created';
  } catch {
    errorMessage.value = 'Unable to save this post';
  } finally {
    isSaving.value = false;
  }
}

async function trashPost(post: BlogPost): Promise<void> {
  if (!window.confirm(`Move "${post.title}" to trash?`)) return;
  errorMessage.value = '';
  noticeMessage.value = '';
  try {
    const response = await client.remove(post.id);
    if (!response.success) {
      errorMessage.value = response.message;
      return;
    }
    if (editingId.value === post.id) resetForm();
    noticeMessage.value = 'Post moved to trash. Restore it from the Trash tab.';
    await load();
  } catch {
    errorMessage.value = 'Unable to trash this post';
  }
}

async function restorePostAction(post: BlogPost): Promise<void> {
  errorMessage.value = '';
  noticeMessage.value = '';
  try {
    const response = await client.restore(post.id);
    if (!response.success) {
      errorMessage.value = response.message;
      return;
    }
    if (editingId.value === post.id) startEdit(response.data.post);
    noticeMessage.value = 'Post restored';
    await load();
  } catch {
    errorMessage.value = 'Unable to restore this post';
  }
}

async function removePermanent(post: BlogPost): Promise<void> {
  if (!window.confirm(`Delete "${post.title}" permanently? This cannot be undone.`)) return;
  errorMessage.value = '';
  noticeMessage.value = '';
  try {
    const response = await client.removePermanent(post.id);
    if (!response.success) {
      errorMessage.value = response.message;
      return;
    }
    if (editingId.value === post.id) resetForm();
    noticeMessage.value = 'Post deleted permanently';
    await load();
  } catch {
    errorMessage.value = 'Unable to delete this post';
  }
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
    await load();
    return;
  }
  if (!response.success) {
    errorMessage.value = response.message;
    return;
  }
  startEdit(response.data.post);
  noticeMessage.value = 'Revision restored';
  await loadRevisions();
  await load();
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

const taxKindOptions: Array<{ value: 'category' | 'tag'; label: string }> = [
  { value: 'category', label: 'Category' },
  { value: 'tag', label: 'Tag' },
];
const taxForm = reactive({
  kind: 'category' as 'category' | 'tag',
  name: '',
  slug: '',
  description: '',
  editingId: null as string | null,
  revision: 1,
});
const taxError = ref('');

function resetTaxForm(): void {
  taxForm.name = '';
  taxForm.slug = '';
  taxForm.description = '';
  taxForm.editingId = null;
  taxForm.revision = 1;
  taxError.value = '';
}

function startTaxEdit(kind: 'category' | 'tag', item: BlogCategory | BlogTag): void {
  taxForm.kind = kind;
  taxForm.name = item.name;
  taxForm.slug = item.slug;
  taxForm.description = item.description;
  taxForm.editingId = item.id;
  taxForm.revision = item.revision;
  taxError.value = '';
}

async function saveTaxonomy(): Promise<void> {
  taxError.value = '';
  if (!taxForm.name.trim()) {
    taxError.value = 'Name is required.';
    return;
  }
  const input = {
    name: taxForm.name.trim(),
    slug: taxForm.slug.trim() || undefined,
    description: taxForm.description.trim(),
  };
  const response =
    taxForm.kind === 'category'
      ? taxForm.editingId
        ? await client.updateCategory(taxForm.editingId, { ...input, revision: taxForm.revision })
        : await client.createCategory(input)
      : taxForm.editingId
        ? await client.updateTag(taxForm.editingId, { ...input, revision: taxForm.revision })
        : await client.createTag(input);
  if (!response.success) {
    if ('current' in response) {
      taxError.value = 'This entry changed since you opened it. Reloaded the latest values.';
      await loadTaxonomies();
      const fresh = (taxForm.kind === 'category' ? availableCategories.value : availableTags.value).find(
        (entry) => entry.id === taxForm.editingId,
      );
      if (fresh) startTaxEdit(taxForm.kind, fresh);
    } else {
      taxError.value = response.message;
    }
    return;
  }
  resetTaxForm();
  await loadTaxonomies();
}

async function deleteTaxonomy(kind: 'category' | 'tag', item: BlogCategory | BlogTag): Promise<void> {
  if (!window.confirm(`Delete "${item.name}"? Posts keep their content, only the link is removed.`)) return;
  const response = kind === 'category' ? await client.deleteCategory(item.id) : await client.deleteTag(item.id);
  if (!response.success) {
    taxError.value = response.message;
    return;
  }
  if (kind === 'category') form.categoryIds = form.categoryIds.filter((id) => id !== item.id);
  else form.tagIds = form.tagIds.filter((id) => id !== item.id);
  if (taxForm.editingId === item.id) resetTaxForm();
  await loadTaxonomies();
}

onMounted(() => {
  void load();
  void loadTaxonomies();
});
</script>

<template>
  <main class="nara-page blog-admin">
    <div class="nara-page-inner">
      <div class="blog-admin-head">
        <div>
          <h1 class="nara-title">Blog</h1>
          <p class="blog-admin-sub">{{ posts.length }} {{ posts.length === 1 ? 'post' : 'posts' }}</p>
        </div>
        <button type="button" class="blog-btn blog-btn--primary" @click="resetForm">New post</button>
      </div>

      <p v-if="noticeMessage" class="blog-notice">{{ noticeMessage }}</p>
      <p v-if="errorMessage" role="alert" class="blog-error">{{ errorMessage }}</p>

      <section class="blog-panel" aria-label="Post editor">
        <h2>{{ editingId ? 'Edit post' : 'Create post' }}</h2>
        <div v-if="autosaveBanner" class="blog-autosave-banner">
          <span>An autosave from {{ formatTime(autosaveBanner.savedAt) }} exists.</span>
          <button type="button" class="blog-btn blog-btn--sm" @click="applyAutosave">Restore autosave</button>
          <button type="button" class="blog-btn blog-btn--sm" @click="discardAutosave">Discard</button>
        </div>
        <form class="blog-form" @submit.prevent="save">
          <label>
            <span>Title</span>
            <input v-model="form.title" type="text" maxlength="200" required>
          </label>
          <div class="blog-form-row">
            <label>
              <span>Slug</span>
              <input
                v-model="form.slug"
                type="text"
                maxlength="80"
                required
                @input="slugTouched = true"
              >
            </label>
            <label>
              <span>Status</span>
              <NaraSelect v-model="form.status" :options="statusOptions" aria-label="Status" />
            </label>
          </div>
          <label v-if="form.status === 'scheduled'">
            <span>Publish at</span>
            <input v-model="form.scheduledAtLocal" type="datetime-local" required>
            <small>The post goes live automatically at this time.</small>
          </label>
          <label>
            <span>Excerpt</span>
            <textarea v-model="form.excerpt" rows="3" maxlength="500"></textarea>
            <small>Leave blank to auto-fill from the first paragraph.</small>
          </label>
          <div class="blog-blocks">
            <span class="blog-field-label">Body</span>
            <div v-for="(block, index) in blocks" :key="index" class="blog-block">
              <div class="blog-block-head">
                <span>{{ BLOCK_LABELS[block.type] }}</span>
                <span class="blog-block-tools">
                  <button type="button" class="blog-btn blog-btn--sm" :disabled="index === 0" :aria-label="`Move ${BLOCK_LABELS[block.type]} block up`" @click="moveBlock(index, -1)">
                    <ArrowUp aria-hidden="true" />
                  </button>
                  <button type="button" class="blog-btn blog-btn--sm" :disabled="index === blocks.length - 1" :aria-label="`Move ${BLOCK_LABELS[block.type]} block down`" @click="moveBlock(index, 1)">
                    <ArrowDown aria-hidden="true" />
                  </button>
                  <button type="button" class="blog-btn blog-btn--sm blog-btn--danger" :disabled="blocks.length === 1" :aria-label="`Remove ${BLOCK_LABELS[block.type]} block`" @click="removeBlock(index)">
                    <Trash2 aria-hidden="true" />
                  </button>
                </span>
              </div>

              <textarea v-if="block.type === 'paragraph'" v-model="block.text" rows="4" placeholder="Paragraph text"></textarea>
              <input v-else-if="block.type === 'heading'" v-model="block.text" type="text" placeholder="Heading">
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
                  class="blog-block-image-preview"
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

            <div class="blog-block-add" role="group" aria-label="Add block">
              <span>Add block:</span>
              <button v-for="kind in BLOCK_KINDS" :key="kind" type="button" class="blog-btn blog-btn--sm" @click="addBlock(kind)">
                <Plus aria-hidden="true" /> {{ BLOCK_LABELS[kind] }}
              </button>
            </div>
          </div>
          <div class="blog-form-row">
            <label>
              <span>SEO title (optional)</span>
              <input v-model="form.seoTitle" type="text" maxlength="200">
            </label>
            <label>
              <span>SEO description (optional)</span>
              <input v-model="form.seoDescription" type="text" maxlength="320">
            </label>
          </div>
          <div class="blog-cover">
            <span class="blog-field-label">Cover image</span>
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
            <small>Optional. Shown at the top of the article and in social previews. Images come from your media library.</small>
          </div>
          <fieldset class="blog-tax">
            <legend>Categories</legend>
            <p v-if="availableCategories.length === 0" class="blog-muted">No categories yet — add one in Categories &amp; tags below.</p>
            <label v-for="category in availableCategories" :key="category.id" class="blog-check">
              <input v-model="form.categoryIds" type="checkbox" :value="category.id">
              {{ category.name }} <small>(/{{ category.slug }})</small>
            </label>
          </fieldset>
          <fieldset class="blog-tax">
            <legend>Tags</legend>
            <p v-if="availableTags.length === 0" class="blog-muted">No tags yet — add one in Categories &amp; tags below.</p>
            <label v-for="tag in availableTags" :key="tag.id" class="blog-check">
              <input v-model="form.tagIds" type="checkbox" :value="tag.id">
              {{ tag.name }} <small>(/{{ tag.slug }})</small>
            </label>
          </fieldset>
          <label class="blog-check">
            <input v-model="form.sticky" type="checkbox">
            Sticky — keep at the top of the blog index
          </label>
          <div class="blog-form-actions">
            <button type="submit" class="blog-btn blog-btn--primary" :disabled="isSaving">
              {{ isSaving ? 'Saving…' : editingId ? 'Save changes' : 'Create post' }}
            </button>
            <button v-if="editingId" type="button" class="blog-btn" @click="resetForm">Cancel edit</button>
            <span v-if="autosaveStatus && editingId" class="blog-muted">{{ autosaveStatus }}</span>
          </div>
          <div v-if="editingId" class="blog-history">
            <button type="button" class="blog-btn blog-btn--sm" @click="toggleHistory">
              {{ showHistory ? 'Hide revision history' : 'Revision history' }}
            </button>
            <ul v-if="showHistory" class="blog-revisions">
              <li v-for="revision in revisions" :key="revision.id">
                <span>Revision {{ revision.revision }} · {{ dateLabel(revision.createdAt) }} · {{ revision.status }} — {{ revision.title }}</span>
                <button type="button" class="blog-btn blog-btn--sm" @click="restoreRevisionAction(revision)">Restore</button>
              </li>
              <li v-if="revisions.length === 0" class="blog-muted">No revisions yet.</li>
            </ul>
          </div>
        </form>
      </section>

      <section class="blog-panel" aria-label="Categories and tags">
        <h2>Categories &amp; tags</h2>
        <p v-if="taxError" role="alert" class="blog-error">{{ taxError }}</p>
        <form class="blog-form" @submit.prevent="saveTaxonomy">
          <div class="blog-form-row">
            <label>
              <span>Type</span>
              <NaraSelect v-model="taxForm.kind" :options="taxKindOptions" aria-label="Taxonomy type" />
            </label>
            <label>
              <span>Name</span>
              <input v-model="taxForm.name" type="text" maxlength="80" required>
            </label>
          </div>
          <div class="blog-form-row">
            <label>
              <span>Slug (optional)</span>
              <input v-model="taxForm.slug" type="text" maxlength="80" placeholder="Auto from name">
            </label>
            <label>
              <span>Description (optional)</span>
              <input v-model="taxForm.description" type="text" maxlength="500">
            </label>
          </div>
          <div class="blog-form-actions">
            <button type="submit" class="blog-btn blog-btn--primary">
              {{ taxForm.editingId ? 'Save changes' : taxForm.kind === 'category' ? 'Create category' : 'Create tag' }}
            </button>
            <button v-if="taxForm.editingId" type="button" class="blog-btn" @click="resetTaxForm">Cancel edit</button>
          </div>
        </form>

        <div class="blog-tax-lists">
          <div>
            <h3>Categories</h3>
            <p v-if="availableCategories.length === 0" class="blog-muted">None yet.</p>
            <ul v-else class="blog-tax-list">
              <li v-for="category in availableCategories" :key="category.id">
                <span><strong>{{ category.name }}</strong> <small>/{{ category.slug }} · {{ category.postCount }} post{{ category.postCount === 1 ? '' : 's' }}</small></span>
                <span class="blog-list-actions">
                  <button type="button" class="blog-btn blog-btn--sm" @click="startTaxEdit('category', category)">Edit</button>
                  <button type="button" class="blog-btn blog-btn--sm blog-btn--danger" @click="deleteTaxonomy('category', category)">Delete</button>
                </span>
              </li>
            </ul>
          </div>
          <div>
            <h3>Tags</h3>
            <p v-if="availableTags.length === 0" class="blog-muted">None yet.</p>
            <ul v-else class="blog-tax-list">
              <li v-for="tag in availableTags" :key="tag.id">
                <span><strong>{{ tag.name }}</strong> <small>/{{ tag.slug }} · {{ tag.postCount }} post{{ tag.postCount === 1 ? '' : 's' }}</small></span>
                <span class="blog-list-actions">
                  <button type="button" class="blog-btn blog-btn--sm" @click="startTaxEdit('tag', tag)">Edit</button>
                  <button type="button" class="blog-btn blog-btn--sm blog-btn--danger" @click="deleteTaxonomy('tag', tag)">Delete</button>
                </span>
              </li>
            </ul>
          </div>
        </div>
      </section>

      <div class="blog-list-tools">
        <label class="blog-list-search">
          <span>Search posts</span>
          <input v-model="adminSearch" type="search" placeholder="Search title, slug, or body…">
        </label>
        <label class="blog-list-category">
          <span>Category</span>
          <NaraSelect v-model="adminCategory" :options="categoryFilterOptions" aria-label="Filter by category" />
        </label>
      </div>

      <div v-if="selectedBulkIds.size > 0 && statusFilter !== 'trashed'" class="blog-bulkbar">
        <span>{{ selectedBulkIds.size }} selected</span>
        <button type="button" class="blog-btn blog-btn--sm" @click="bulkAction('publish')">Publish</button>
        <button type="button" class="blog-btn blog-btn--sm" @click="bulkAction('archive')">Archive</button>
        <button type="button" class="blog-btn blog-btn--sm blog-btn--danger" @click="bulkAction('trash')">Trash</button>
        <button type="button" class="blog-btn blog-btn--sm" @click="selectedBulkIds = new Set()">Clear</button>
      </div>

      <div class="blog-tabs" role="group" aria-label="Filter posts by status">
        <button
          v-for="tab in FILTER_TABS"
          :key="tab.key"
          type="button"
          class="blog-tab"
          :class="{ 'blog-tab--active': statusFilter === tab.key }"
          :aria-pressed="statusFilter === tab.key"
          @click="setFilter(tab.key)"
        >
          {{ tab.label }} <small>({{ tab.key === 'all' ? totalPosts : (tabCounts[tab.key as BlogStatus] ?? 0) }})</small>
        </button>
      </div>

      <p v-if="isLoading" class="blog-muted">Loading posts…</p>
      <section v-else class="blog-panel" aria-label="Posts">
        <h2>All posts</h2>
        <p v-if="posts.length === 0" class="blog-muted">No posts yet.</p>
        <ul v-else class="blog-list">
          <li v-for="post in posts" :key="post.id" class="blog-list-item">
            <div class="blog-list-main">
              <input
                v-if="post.status !== 'trashed'"
                type="checkbox"
                class="blog-row-check"
                :checked="selectedBulkIds.has(post.id)"
                :aria-label="`Select ${post.title}`"
                @change="toggleBulkSelection(post.id)"
              >
              <strong>{{ post.title }}</strong>
              <span class="blog-list-meta">/{{ post.slug }} · {{ dateLabel(post.updatedAt) }}</span>
            </div>
            <span v-if="post.sticky" class="blog-badge">Pinned</span>
            <span class="blog-badge" :data-status="post.status">{{ post.status }}</span>
            <div class="blog-list-actions">
              <template v-if="post.status === 'trashed'">
                <button type="button" class="blog-btn blog-btn--sm" @click="restorePostAction(post)">Restore</button>
                <button type="button" class="blog-btn blog-btn--sm blog-btn--danger" @click="removePermanent(post)">Delete permanently</button>
              </template>
              <template v-else>
                <button type="button" class="blog-btn blog-btn--sm" @click="startEdit(post)">Edit</button>
                <RouterLink class="blog-btn blog-btn--sm" :to="`/blog/${post.slug}`" target="_blank" rel="noopener">
                  Preview
                </RouterLink>
                <button type="button" class="blog-btn blog-btn--sm" @click="clonePostAction(post)">Clone</button>
                <button type="button" class="blog-btn blog-btn--sm blog-btn--danger" @click="trashPost(post)">Trash</button>
              </template>
            </div>
          </li>
        </ul>
      </section>

      <section v-if="commentsLoaded" class="blog-panel" aria-label="Comment moderation">
        <h2>Comment moderation</h2>
        <div class="blog-tabs" role="group" aria-label="Filter comments by status">
          <button
            v-for="tab in COMMENT_TABS"
            :key="tab.key"
            type="button"
            class="blog-tab"
            :class="{ 'blog-tab--active': commentStatusFilter === tab.key }"
            :aria-pressed="commentStatusFilter === tab.key"
            @click="setCommentFilter(tab.key)"
          >
            {{ tab.label }} <small>({{ commentCounts[tab.key] }})</small>
          </button>
        </div>
        <p v-if="adminComments.length === 0" class="blog-muted">No {{ commentStatusFilter }} comments.</p>
        <ul v-else class="blog-list">
          <li v-for="comment in adminComments" :key="comment.id" class="blog-list-item">
            <div class="blog-list-main">
              <strong>
                {{ comment.authorName }}
                <span v-if="comment.authorEmail" class="blog-comment-email">&lt;{{ comment.authorEmail }}&gt;</span>
              </strong>
              <span class="blog-list-meta">
                <RouterLink :to="`/blog/${comment.postSlug}`" target="_blank" rel="noopener">{{ comment.postTitle }}</RouterLink>
                · {{ dateLabel(comment.createdAt) }}
              </span>
              <p class="blog-comment-excerpt">{{ comment.body }}</p>
            </div>
            <span class="blog-badge" :data-status="comment.status">{{ comment.status }}</span>
            <div class="blog-list-actions">
              <button v-if="comment.status !== 'approved'" type="button" class="blog-btn blog-btn--sm" @click="moderateCommentAction(comment, 'approved')">Approve</button>
              <button v-if="comment.status !== 'pending'" type="button" class="blog-btn blog-btn--sm" @click="moderateCommentAction(comment, 'pending')">Pending</button>
              <button v-if="comment.status !== 'spam'" type="button" class="blog-btn blog-btn--sm" @click="moderateCommentAction(comment, 'spam')">Spam</button>
              <button type="button" class="blog-btn blog-btn--sm blog-btn--danger" @click="deleteCommentAction(comment)">Delete</button>
            </div>
          </li>
        </ul>
      </section>
    </div>
  </main>
</template>

<style scoped>
.blog-admin { color: var(--nara-fg); }
.blog-admin-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; }
.blog-admin-sub { margin: 6px 0 0; color: var(--nara-muted); }
.blog-panel {
  margin-top: 20px;
  padding: 20px;
  border: 1px solid var(--nara-line);
  border-radius: 18px;
  background: var(--nara-surface);
}
.blog-panel h2 { margin: 0 0 16px; font-size: 16px; font-weight: 600; letter-spacing: -0.01em; }
.blog-form { display: flex; flex-direction: column; gap: 14px; }
.blog-form label { display: flex; flex-direction: column; gap: 6px; font-size: 13px; font-weight: 550; }
.blog-form label span { color: var(--nara-muted); }
.blog-form label small { color: var(--nara-faint); font-weight: 400; }
.blog-form input,
.blog-form textarea {
  padding: 10px 12px;
  border: 1px solid var(--nara-line);
  border-radius: 12px;
  background: var(--nara-surface-soft);
  color: var(--nara-fg);
  font: inherit;
  font-size: 14px;
}
.blog-form input:focus-visible,
.blog-form textarea:focus-visible { outline: 2px solid var(--nara-fg); outline-offset: 1px; }
.blog-form-row { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; }
@media (max-width: 640px) { .blog-form-row { grid-template-columns: 1fr; } }
.blog-form-actions { display: flex; gap: 8px; }
.blog-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 8px 14px;
  border: 1px solid var(--nara-line-strong);
  border-radius: 999px;
  background: var(--nara-surface);
  color: var(--nara-fg);
  font: inherit;
  font-size: 13px;
  font-weight: 600;
  text-decoration: none;
  cursor: pointer;
}
.blog-btn:hover { background: var(--nara-surface-soft); }
.blog-btn:focus-visible { outline: 2px solid var(--nara-fg); outline-offset: 2px; }
.blog-btn:disabled { opacity: 0.55; cursor: not-allowed; }
.blog-btn--primary { border-color: var(--nara-ink); background: var(--nara-ink); color: var(--nara-ink-fg); }
.blog-btn--primary:hover { background: var(--nara-ink); opacity: 0.9; }
.blog-btn--sm { padding: 5px 10px; font-size: 12px; }
.blog-btn--danger:hover { border-color: var(--nara-danger); color: var(--nara-danger); }
.blog-list { display: flex; flex-direction: column; margin: 0; padding: 0; list-style: none; }
.blog-list-item {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 12px 0;
  border-top: 1px solid var(--nara-line);
}
.blog-list-main { display: flex; min-width: 0; flex: 1; flex-direction: column; gap: 2px; }
.blog-list-main strong { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 14px; }
.blog-list-meta { color: var(--nara-faint); font-size: 12px; }
.blog-badge {
  flex: none;
  padding: 2px 9px;
  border: 1px solid var(--nara-line-strong);
  border-radius: 999px;
  color: var(--nara-muted);
  font-size: 11px;
  font-weight: 600;
  text-transform: capitalize;
}
.blog-badge[data-status='published'] { border-color: var(--nara-ink); background: var(--nara-ink); color: var(--nara-ink-fg); }
.blog-list-actions { display: flex; flex: none; gap: 6px; }
@media (max-width: 640px) { .blog-list-item { flex-wrap: wrap; } }
.blog-notice { margin-top: 16px; color: var(--nara-muted); }
.blog-error { margin-top: 16px; color: var(--nara-danger); }
.blog-muted { color: var(--nara-muted); }
.blog-cover { display: flex; flex-direction: column; gap: 10px; }
.blog-field-label { color: var(--nara-muted); font-size: 13px; font-weight: 550; }
.blog-cover-preview { width: 100%; max-height: 220px; object-fit: cover; border: 1px solid var(--nara-line); border-radius: 16px; background: var(--nara-surface-soft); }
.blog-cover-actions { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.blog-cover small, .blog-tax small { color: var(--nara-faint); }
.blog-tax { display: flex; flex-wrap: wrap; gap: 8px 18px; margin: 0; padding: 14px 16px; border: 1px solid var(--nara-line); border-radius: 16px; }
.blog-tax legend { padding: 0 6px; color: var(--nara-muted); font-size: 13px; font-weight: 600; }
.blog-check { display: inline-flex; align-items: center; gap: 8px; font-size: 13.5px; font-weight: 500; cursor: pointer; }
.blog-check input { width: 17px; height: 17px; accent-color: var(--nara-ink); cursor: pointer; }
.blog-tax-lists { display: grid; grid-template-columns: 1fr 1fr; gap: 20px; margin-top: 18px; }
@media (max-width: 720px) { .blog-tax-lists { grid-template-columns: 1fr; } }
.blog-tax-lists h3 { margin: 0 0 8px; font-size: 14px; }
.blog-tax-list { display: flex; flex-direction: column; margin: 0; padding: 0; list-style: none; }
.blog-tax-list li { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 9px 0; border-top: 1px solid var(--nara-line); font-size: 13.5px; }
.blog-tax-list small { color: var(--nara-faint); }
.blog-tabs { display: flex; flex-wrap: wrap; gap: 8px; margin: 20px 0 4px; }
.blog-tab { display: inline-flex; align-items: center; gap: 6px; min-height: 36px; padding: 6px 14px; border: 1px solid var(--nara-line-strong); border-radius: 999px; background: var(--nara-surface); color: var(--nara-muted); font: inherit; font-size: 13px; font-weight: 600; cursor: pointer; }
.blog-tab small { color: var(--nara-faint); }
.blog-tab--active { border-color: var(--nara-ink); background: var(--nara-ink); color: var(--nara-ink-fg); }
.blog-tab--active small { color: var(--nara-ink-fg); opacity: 0.75; }
.blog-autosave-banner { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; margin-bottom: 16px; padding: 12px 16px; border: 1px solid var(--nara-line); border-radius: 16px; background: var(--nara-surface-soft); font-size: 13.5px; }
.blog-history { display: flex; flex-direction: column; gap: 10px; }
.blog-comment-email { color: var(--nara-faint); font-weight: 400; }
.blog-comment-excerpt { margin: 4px 0 0; color: var(--nara-muted); overflow-wrap: anywhere; white-space: pre-wrap; }
.blog-list-tools { display: flex; flex-wrap: wrap; gap: 12px; align-items: end; margin-top: 18px; }
.blog-list-search { display: flex; flex: 1 1 260px; flex-direction: column; gap: 6px; font-size: 13px; font-weight: 550; }
.blog-list-search span, .blog-list-category span { color: var(--nara-muted); }
.blog-list-search input {
  width: 100%; padding: 10px 12px; border: 1px solid var(--nara-line); border-radius: 12px;
  background: var(--nara-surface); color: var(--nara-fg); font: inherit; font-size: 14px;
}
.blog-list-category { display: flex; flex-direction: column; gap: 6px; font-size: 13px; font-weight: 550; }
.blog-bulkbar {
  display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-top: 14px; padding: 10px 14px;
  border: 1px solid var(--nara-line); border-radius: 14px; background: var(--nara-surface-soft); font-size: 13.5px; font-weight: 550;
}
.blog-row-check { width: 16px; height: 16px; flex: none; accent-color: var(--nara-ink); cursor: pointer; }
.blog-revisions { display: flex; flex-direction: column; margin: 0; padding: 0; list-style: none; }
.blog-revisions li { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 9px 0; border-top: 1px solid var(--nara-line); font-size: 13.5px; }
.blog-blocks { display: flex; flex-direction: column; gap: 12px; }
.blog-block { display: flex; flex-direction: column; gap: 10px; padding: 14px; border: 1px solid var(--nara-line); border-radius: 16px; background: var(--nara-surface-soft); }
.blog-block-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; color: var(--nara-muted); font-size: 12px; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; }
.blog-block-tools { display: inline-flex; gap: 6px; }
.blog-block-tools .blog-btn svg { width: 14px; height: 14px; }
.blog-block textarea, .blog-block input[type='text'], .blog-block input[type='url'] {
  width: 100%; padding: 10px 12px; border: 1px solid var(--nara-line); border-radius: 12px;
  background: var(--nara-surface); color: var(--nara-fg); font: inherit; font-size: 14px;
}
.blog-block-image-preview { width: 100%; max-height: 200px; object-fit: cover; border-radius: 12px; border: 1px solid var(--nara-line); }
.blog-code-input { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 13px; }
.blog-table-edit-row { display: flex; flex-wrap: wrap; gap: 8px; }
.blog-table-edit-row input { flex: 1 1 140px; min-width: 0; }
.blog-block-add { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; color: var(--nara-muted); font-size: 13px; font-weight: 550; }
.blog-block-add .blog-btn svg { width: 14px; height: 14px; }
</style>
