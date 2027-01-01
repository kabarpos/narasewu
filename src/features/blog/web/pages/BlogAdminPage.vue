<script setup lang="ts">
import { onMounted, reactive, ref, watch } from 'vue';
import { RouterLink } from 'vue-router';
import {
  BLOG_STALE_REVISION,
  type BlogBlock,
  type BlogCategory,
  type BlogPost,
  type BlogPostResponse,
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
  { value: 'published', label: 'Published' },
  { value: 'archived', label: 'Archived' },
];

const form = reactive({
  title: '',
  slug: '',
  excerpt: '',
  bodyText: '',
  status: 'draft' as BlogStatus,
  seoTitle: '',
  seoDescription: '',
  coverMediaId: null as string | null,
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

function serializeBlocks(blocks: BlogBlock[]): string {
  return blocks
    .map((block) => {
      if (block.type === 'heading') return `## ${block.text}`;
      if (block.type === 'list') return block.items.map((item) => `- ${item}`).join('\n');
      if (block.type === 'faq') return `? ${block.question}\n${block.answer}`;
      return block.text;
    })
    .join('\n\n');
}

function parseBody(text: string): BlogBlock[] {
  const blocks: BlogBlock[] = [];
  let paragraph: string[] = [];
  let list: string[] = [];
  let faqQuestion: string | null = null;
  let faqAnswer: string[] = [];

  const flushParagraph = () => {
    const value = paragraph.join(' ').trim();
    if (value) blocks.push({ type: 'paragraph', text: value });
    paragraph = [];
  };
  const flushList = () => {
    if (list.length > 0) blocks.push({ type: 'list', items: [...list] });
    list = [];
  };
  const flushFaq = () => {
    if (faqQuestion) blocks.push({ type: 'faq', question: faqQuestion, answer: faqAnswer.join(' ').trim() });
    faqQuestion = null;
    faqAnswer = [];
  };

  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim();
    if (!line) {
      flushParagraph();
      flushList();
      flushFaq();
    } else if (line.startsWith('## ')) {
      flushParagraph();
      flushList();
      flushFaq();
      blocks.push({ type: 'heading', text: line.slice(3).trim() });
    } else if (line.startsWith('? ')) {
      flushParagraph();
      flushList();
      flushFaq();
      faqQuestion = line.slice(2).trim();
    } else if (line.startsWith('- ')) {
      flushParagraph();
      flushFaq();
      list.push(line.slice(2).trim());
    } else if (faqQuestion) {
      faqAnswer.push(line);
    } else {
      flushList();
      paragraph.push(line);
    }
  }
  flushParagraph();
  flushList();
  flushFaq();
  return blocks.filter((block) => block.type !== 'faq' || block.answer.length > 0);
}

function isStale(response: BlogPostResponse): response is Extract<BlogPostResponse, { code: typeof BLOG_STALE_REVISION }> {
  return !response.success && response.code === BLOG_STALE_REVISION && 'current' in response;
}

function resetForm(): void {
  editingId.value = null;
  editingRevision.value = 1;
  slugTouched.value = false;
  form.title = '';
  form.slug = '';
  form.excerpt = '';
  form.bodyText = '';
  form.status = 'draft';
  form.seoTitle = '';
  form.seoDescription = '';
  form.coverMediaId = null;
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
  form.bodyText = serializeBlocks(post.body);
  form.status = post.status;
  form.seoTitle = post.seoTitle ?? '';
  form.seoDescription = post.seoDescription ?? '';
  form.coverMediaId = post.coverMediaId;
  form.sticky = post.sticky;
  form.categoryIds = post.categories.map((category) => category.id);
  form.tagIds = post.tags.map((tag) => tag.id);
  selectedCover.value = null;
  if (post.coverMediaId) {
    void mediaClient
      .getById(post.coverMediaId)
      .then((response) => {
        if (response.success) selectedCover.value = response.data.media;
      })
      .catch(() => undefined);
  }
  errorMessage.value = '';
  noticeMessage.value = '';
}

function dateLabel(value: number): string {
  return new Date(value * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

async function load(): Promise<void> {
  isLoading.value = true;
  errorMessage.value = '';
  try {
    const response = await client.list({ page: 1, limit: 100 });
    if (!response.success) {
      errorMessage.value = response.message;
      return;
    }
    posts.value = response.data.posts;
  } catch {
    errorMessage.value = 'Unable to load posts';
  } finally {
    isLoading.value = false;
  }
}

async function save(): Promise<void> {
  errorMessage.value = '';
  noticeMessage.value = '';
  const body = parseBody(form.bodyText);
  if (!form.title.trim() || !form.slug.trim()) {
    errorMessage.value = 'Title and slug are required.';
    return;
  }
  if (body.length === 0) {
    errorMessage.value = 'Body needs at least one paragraph.';
    return;
  }
  const fields = {
    title: form.title.trim(),
    slug: form.slug.trim(),
    excerpt: form.excerpt.trim(),
    body,
    status: form.status,
    seoTitle: form.seoTitle.trim() || undefined,
    seoDescription: form.seoDescription.trim() || undefined,
    coverMediaId: form.coverMediaId ?? null,
    sticky: form.sticky,
    categoryIds: [...form.categoryIds],
    tagIds: [...form.tagIds],
  };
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
    startEdit(response.data.post);
    await load();
    noticeMessage.value = wasEditing ? 'Post saved' : 'Post created';
  } catch {
    errorMessage.value = 'Unable to save this post';
  } finally {
    isSaving.value = false;
  }
}

async function remove(post: BlogPost): Promise<void> {
  if (!window.confirm(`Delete "${post.title}" permanently?`)) return;
  errorMessage.value = '';
  noticeMessage.value = '';
  try {
    const response = await client.remove(post.id);
    if (!response.success) {
      errorMessage.value = response.message;
      return;
    }
    if (editingId.value === post.id) resetForm();
    noticeMessage.value = 'Post deleted';
    await load();
  } catch {
    errorMessage.value = 'Unable to delete this post';
  }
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
          <label>
            <span>Excerpt</span>
            <textarea v-model="form.excerpt" rows="3" maxlength="500"></textarea>
            <small>Leave blank to auto-fill from the first paragraph.</small>
          </label>
          <label>
            <span>Body</span>
            <textarea v-model="form.bodyText" rows="12" required></textarea>
            <small>Blank line = new paragraph. Start a line with ## for a heading, - for a list item, ? for a FAQ question (the following lines are its answer).</small>
          </label>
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

      <p v-if="isLoading" class="blog-muted">Loading posts…</p>
      <section v-else class="blog-panel" aria-label="Posts">
        <h2>All posts</h2>
        <p v-if="posts.length === 0" class="blog-muted">No posts yet.</p>
        <ul v-else class="blog-list">
          <li v-for="post in posts" :key="post.id" class="blog-list-item">
            <div class="blog-list-main">
              <strong>{{ post.title }}</strong>
              <span class="blog-list-meta">/{{ post.slug }} · {{ dateLabel(post.updatedAt) }}</span>
            </div>
            <span v-if="post.sticky" class="blog-badge">Pinned</span>
            <span class="blog-badge" :data-status="post.status">{{ post.status }}</span>
            <div class="blog-list-actions">
              <button type="button" class="blog-btn blog-btn--sm" @click="startEdit(post)">Edit</button>
              <RouterLink class="blog-btn blog-btn--sm" :to="`/blog/${post.slug}`" target="_blank" rel="noopener">
                Preview
              </RouterLink>
              <button type="button" class="blog-btn blog-btn--sm blog-btn--danger" @click="remove(post)">Delete</button>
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
</style>
