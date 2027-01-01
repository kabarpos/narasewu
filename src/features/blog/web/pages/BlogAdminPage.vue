<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { RouterLink, useRoute, useRouter } from 'vue-router';
import type {
  BlogAdminComment,
  BlogCategory,
  BlogCommentStatus,
  BlogPost,
  BlogStatus,
  BlogTag,
} from '../../contract';
import NaraSelect from '../../../../shared/ui/NaraSelect.vue';
import { createBlogClient } from '../client';
import type { BlogWebHost } from '../host';

const props = defineProps<{ host: BlogWebHost }>();
const route = useRoute();
const router = useRouter();
const client = createBlogClient({ csrf: props.host.csrf });

const posts = ref<BlogPost[]>([]);
const isLoading = ref(false);
const errorMessage = ref('');
const noticeMessage = ref('');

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
    noticeMessage.value = 'Post deleted permanently';
    await load();
  } catch {
    errorMessage.value = 'Unable to delete this post';
  }
}

const availableCategories = ref<BlogCategory[]>([]);
const availableTags = ref<BlogTag[]>([]);

async function loadTaxonomies(): Promise<void> {
  const [categoriesResponse, tagsResponse] = await Promise.all([
    client.listAdminCategories().catch(() => null),
    client.listAdminTags().catch(() => null),
  ]);
  if (categoriesResponse?.success) {
    availableCategories.value = categoriesResponse.data.categories;
    filterCategories.value = categoriesResponse.data.categories;
  }
  if (tagsResponse?.success) availableTags.value = tagsResponse.data.tags;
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
  if (taxForm.editingId === item.id) resetTaxForm();
  await loadTaxonomies();
}

onMounted(() => {
  const notice = route.query.notice;
  if (typeof notice === 'string' && notice) {
    noticeMessage.value = notice;
    void router.replace({ query: {} });
  }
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
          <p class="blog-admin-sub">{{ totalPosts }} {{ totalPosts === 1 ? 'post' : 'posts' }}</p>
        </div>
        <RouterLink to="/manage/blog/new" class="blog-btn blog-btn--primary">New post</RouterLink>
      </div>

      <p v-if="noticeMessage" class="blog-notice">{{ noticeMessage }}</p>
      <p v-if="errorMessage" role="alert" class="blog-error">{{ errorMessage }}</p>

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
                <RouterLink class="blog-btn blog-btn--sm" :to="`/manage/blog/${post.id}/edit`">Edit</RouterLink>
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
</style>
