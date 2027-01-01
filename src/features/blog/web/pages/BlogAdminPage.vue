<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { RouterLink, useRoute, useRouter } from 'vue-router';
import { ChevronDown, Copy, Eye, Pencil, RotateCcw, Trash2 } from '@lucide/vue';
import type { BlogCategory, BlogPost, BlogStatus } from '../../contract';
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

const PAGE_SIZE = 10;
const page = ref(1);
const totalPages = computed(() => Math.max(1, Math.ceil(totalPosts.value / PAGE_SIZE)));
const rangeLabel = computed(() => {
  if (totalPosts.value === 0) return '';
  const from = (page.value - 1) * PAGE_SIZE + 1;
  const to = Math.min(totalPosts.value, page.value * PAGE_SIZE);
  return `Showing ${from}–${to} of ${totalPosts.value} posts`;
});
const pageItems = computed<Array<number | 'ellipsis'>>(() => {
  const total = totalPages.value;
  const current = page.value;
  if (total <= 7) return Array.from({ length: total }, (_, index) => index + 1);
  const pages = [...new Set([1, 2, current - 1, current, current + 1, total - 1, total].filter((n) => n >= 1 && n <= total))].sort(
    (a, b) => a - b,
  );
  const items: Array<number | 'ellipsis'> = [];
  pages.forEach((n, index) => {
    if (index > 0 && n - pages[index - 1]! > 1) items.push('ellipsis');
    items.push(n);
  });
  return items;
});

function goToPage(nextPage: number): void {
  const target = Math.min(Math.max(1, nextPage), totalPages.value);
  if (target === page.value) return;
  page.value = target;
  void load();
}

let adminSearchTimer: ReturnType<typeof setTimeout> | undefined;
watch(adminSearch, () => {
  clearTimeout(adminSearchTimer);
  adminSearchTimer = setTimeout(() => {
    page.value = 1;
    void load();
  }, 300);
});
watch(adminCategory, () => {
  page.value = 1;
  void load();
});

const openActionsFor = ref<string | null>(null);
const openDirection = ref<'down' | 'up'>('down');

function toggleActions(id: string, event: MouseEvent): void {
  if (openActionsFor.value === id) {
    openActionsFor.value = null;
    return;
  }
  const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
  openDirection.value = window.innerHeight - rect.bottom < 248 ? 'up' : 'down';
  openActionsFor.value = id;
}

function closeActions(): void {
  openActionsFor.value = null;
}

function onDocumentClick(event: MouseEvent): void {
  if (!(event.target instanceof HTMLElement)) return;
  if (!event.target.closest('.blog-post-actions')) closeActions();
}

function onDocumentKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') closeActions();
}

const visibleSelectablePosts = computed(() => posts.value.filter((post) => post.status !== 'trashed'));
const allVisibleSelected = computed(
  () =>
    visibleSelectablePosts.value.length > 0 &&
    visibleSelectablePosts.value.every((post) => selectedBulkIds.value.has(post.id)),
);
const someVisibleSelected = computed(() =>
  visibleSelectablePosts.value.some((post) => selectedBulkIds.value.has(post.id)),
);

function toggleSelectAll(event: Event): void {
  const checked = (event.target as HTMLInputElement).checked;
  const next = new Set(selectedBulkIds.value);
  for (const post of visibleSelectablePosts.value) {
    if (checked) next.add(post.id);
    else next.delete(post.id);
  }
  selectedBulkIds.value = next;
}

function setSelectAllIndeterminate(el: unknown): void {
  if (el instanceof HTMLInputElement) el.indeterminate = someVisibleSelected.value && !allVisibleSelected.value;
}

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

async function loadCounts(): Promise<void> {
  const statuses: BlogStatus[] = ['draft', 'scheduled', 'published', 'archived', 'trashed'];
  const results = await Promise.all(statuses.map((status) => client.list({ status, page: 1, limit: 1 }).catch(() => null)));
  const categoryResponse = await client.listAdminCategories().catch(() => null);
  if (categoryResponse?.success) filterCategories.value = categoryResponse.data.categories;
  const counts: Partial<Record<BlogStatus, number>> = {};
  results.forEach((response, index) => {
    if (response?.success) counts[statuses[index] as BlogStatus] = response.data.total;
  });
  tabCounts.value = counts;
}

function setFilter(filter: 'all' | BlogStatus): void {
  statusFilter.value = filter;
  selectedBulkIds.value = new Set();
  page.value = 1;
  void load();
}

async function load(): Promise<void> {
  isLoading.value = true;
  errorMessage.value = '';
  try {
    const response = await client.list({
      page: page.value,
      limit: PAGE_SIZE,
      status: statusFilter.value === 'all' ? undefined : statusFilter.value,
      q: adminSearch.value.trim() || undefined,
      categorySlug: adminCategory.value || undefined,
    });
    if (!response.success) {
      errorMessage.value = response.message;
      return;
    }
    posts.value = response.data.posts;
    if (posts.value.length === 0 && page.value > 1 && response.data.total > 0) {
      page.value -= 1;
      return load();
    }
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

onMounted(() => {
  document.addEventListener('click', onDocumentClick);
  document.addEventListener('keydown', onDocumentKeydown);
  const notice = route.query.notice;
  if (typeof notice === 'string' && notice) {
    noticeMessage.value = notice;
    void router.replace({ query: {} });
  }
  void load();
});

onUnmounted(() => {
  document.removeEventListener('click', onDocumentClick);
  document.removeEventListener('keydown', onDocumentKeydown);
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
      <section v-else class="blog-posts-card" aria-label="Posts">
        <div class="blog-posts-headrow">
          <span v-if="statusFilter === 'trashed'"></span>
          <input
            v-else
            type="checkbox"
            class="blog-head-check"
            :checked="allVisibleSelected"
            :ref="setSelectAllIndeterminate"
            aria-label="Select all posts on this page"
            @change="toggleSelectAll"
          >
          <span>Title</span><span>Status</span><span>Updated</span><span class="blog-posts-head-action">Action</span>
        </div>
        <p v-if="posts.length === 0" class="blog-posts-empty">No posts yet. <RouterLink to="/manage/blog/new">Write your first post</RouterLink></p>
        <ul v-else class="blog-posts-table">
          <li v-for="post in posts" :key="post.id" class="blog-post-row">
            <input
              v-if="post.status !== 'trashed'"
              type="checkbox"
              class="blog-row-check"
              :checked="selectedBulkIds.has(post.id)"
              :aria-label="`Select ${post.title}`"
              @change="toggleBulkSelection(post.id)"
            >
            <span v-else></span>
            <div class="blog-post-titlecell">
              <RouterLink v-if="post.status !== 'trashed'" class="blog-post-titlelink" :to="`/manage/blog/${post.id}/edit`">
                {{ post.title }}
              </RouterLink>
              <strong v-else>{{ post.title }}</strong>
              <span class="blog-post-meta">
                <span v-if="post.sticky" class="blog-post-pinned">Pinned · </span>/{{ post.slug }}
              </span>
              <span class="blog-post-meta-mobile">{{ post.status }} · {{ dateLabel(post.updatedAt) }}</span>
            </div>
            <span class="blog-badge" :data-status="post.status">{{ post.status }}</span>
            <time class="blog-post-date">{{ dateLabel(post.updatedAt) }}</time>
            <div class="blog-post-actions">
              <button
                type="button"
                class="blog-btn blog-btn--sm blog-actions-btn"
                :aria-expanded="openActionsFor === post.id"
                aria-haspopup="menu"
                :aria-label="`Actions for ${post.title}`"
                @click="toggleActions(post.id, $event)"
              >
                Action <ChevronDown aria-hidden="true" />
              </button>
              <div
                v-if="openActionsFor === post.id"
                class="blog-actions-menu"
                :class="{ 'blog-actions-menu--up': openDirection === 'up' }"
                role="menu"
              >
                <template v-if="post.status === 'trashed'">
                  <button type="button" role="menuitem" class="blog-actions-item" @click="closeActions(); restorePostAction(post)">
                    <RotateCcw aria-hidden="true" /> Restore
                  </button>
                  <button type="button" role="menuitem" class="blog-actions-item blog-actions-item--danger" @click="closeActions(); removePermanent(post)">
                    <Trash2 aria-hidden="true" /> Delete permanently
                  </button>
                </template>
                <template v-else>
                  <RouterLink role="menuitem" class="blog-actions-item" :to="`/manage/blog/${post.id}/edit`" @click="closeActions">
                    <Pencil aria-hidden="true" /> Edit
                  </RouterLink>
                  <RouterLink role="menuitem" class="blog-actions-item" :to="`/blog/${post.slug}`" target="_blank" rel="noopener" @click="closeActions">
                    <Eye aria-hidden="true" /> Preview
                  </RouterLink>
                  <button type="button" role="menuitem" class="blog-actions-item" @click="closeActions(); clonePostAction(post)">
                    <Copy aria-hidden="true" /> Clone
                  </button>
                  <button type="button" role="menuitem" class="blog-actions-item blog-actions-item--danger" @click="closeActions(); trashPost(post)">
                    <Trash2 aria-hidden="true" /> Trash
                  </button>
                </template>
              </div>
            </div>
          </li>
        </ul>
      </section>

      <nav v-if="totalPosts > 0" class="blog-pagination" aria-label="Posts pages">
        <span class="blog-pagination-range">{{ rangeLabel }}</span>
        <span v-if="totalPages > 1" class="blog-pagination-controls">
          <button type="button" class="blog-page-btn" :disabled="page <= 1" aria-label="Previous page" @click="goToPage(page - 1)">
            ← Prev
          </button>
          <template v-for="(item, index) in pageItems" :key="`${item}-${index}`">
            <button
              v-if="typeof item === 'number'"
              type="button"
              class="blog-page-btn"
              :class="{ 'blog-page-btn--active': item === page }"
              :aria-current="item === page ? 'page' : undefined"
              @click="goToPage(item)"
            >
              {{ item }}
            </button>
            <span v-else class="blog-page-ellipsis" aria-hidden="true">…</span>
          </template>
          <button type="button" class="blog-page-btn" :disabled="page >= totalPages" aria-label="Next page" @click="goToPage(page + 1)">
            Next →
          </button>
        </span>
      </nav>

    </div>
  </main>
</template>

<style scoped>
.blog-admin { color: var(--nara-fg); }
.blog-admin .nara-title { font-size: 30px; font-weight: 650; letter-spacing: -0.025em; line-height: 1.15; }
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
.blog-btn--primary { border-color: var(--nara-fg); background: var(--nara-fg); color: var(--nara-bg); }
.blog-btn--primary:hover { opacity: 0.88; }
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
.blog-tabs { display: flex; flex-wrap: wrap; gap: 2px; margin-top: 22px; border-bottom: 1px solid var(--nara-line); }
.blog-tab {
  display: inline-flex; align-items: center; gap: 6px; padding: 8px 12px 10px;
  border: 0; background: transparent; color: var(--nara-muted);
  font: inherit; font-size: 13.5px; font-weight: 600; cursor: pointer;
}
.blog-tab:hover { color: var(--nara-fg); }
.blog-tab small { color: var(--nara-faint); font-weight: 500; }
.blog-tab--active { color: var(--nara-fg); box-shadow: inset 0 -2px 0 var(--nara-ink); }
.blog-posts-card {
  margin-top: 16px;
  border: 1px solid var(--nara-line); border-radius: 18px; background: var(--nara-surface);
}
.blog-posts-headrow, .blog-post-row {
  display: grid; align-items: center; gap: 12px;
  grid-template-columns: 28px minmax(0, 1fr) 132px 118px 92px;
  padding: 0 18px;
}
.blog-posts-headrow {
  min-height: 38px;
  border-radius: 17px 17px 0 0;
  background: var(--nara-surface-soft); border-bottom: 1px solid var(--nara-line);
  color: var(--nara-faint); font-size: 11px; font-weight: 700; letter-spacing: 0.07em; text-transform: uppercase;
}
.blog-posts-head-action { justify-self: end; }
.blog-badge { justify-self: start; }
.blog-posts-table { margin: 0; padding: 0; list-style: none; }
.blog-post-row { min-height: 62px; padding-top: 10px; padding-bottom: 10px; }
.blog-post-row + .blog-post-row { border-top: 1px solid var(--nara-line); }
.blog-post-row:hover { background: var(--nara-surface-soft); }
.blog-posts-empty { margin: 0; padding: 34px 18px; color: var(--nara-muted); text-align: center; }
.blog-post-titlecell { display: flex; min-width: 0; flex-direction: column; gap: 1px; }
.blog-post-titlelink {
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  color: var(--nara-fg); font-size: 15px; font-weight: 600; letter-spacing: -0.01em; text-decoration: none;
}
.blog-post-titlelink:hover { text-decoration: underline; text-underline-offset: 3px; }
.blog-post-titlecell strong { font-size: 15px; font-weight: 600; }
.blog-post-meta { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--nara-faint); font-size: 12.5px; }
.blog-post-meta-mobile { display: none; color: var(--nara-faint); font-size: 12.5px; text-transform: capitalize; }
.blog-post-pinned { color: var(--nara-muted); font-weight: 600; }
.blog-post-date { color: var(--nara-muted); font-size: 13px; white-space: nowrap; }
.blog-post-actions { position: relative; display: flex; justify-self: end; }
.blog-actions-btn { width: 92px; }
.blog-actions-btn svg { width: 14px; height: 14px; transition: transform 0.15s ease; }
.blog-actions-btn[aria-expanded='true'] svg { transform: rotate(180deg); }
.blog-actions-menu {
  position: absolute; right: 0; top: calc(100% + 6px); z-index: 40;
  display: flex; flex-direction: column; min-width: 176px; padding: 6px;
  border: 1px solid var(--nara-line-strong); border-radius: 14px;
  background: var(--nara-surface); box-shadow: 0 18px 44px rgb(0 0 0 / 0.28);
}
.blog-actions-item {
  display: flex; align-items: center; gap: 9px;
  padding: 8px 10px; border: 0; border-radius: 9px;
  background: transparent; color: var(--nara-fg);
  font: inherit; font-size: 13.5px; font-weight: 550; text-align: left;
  text-decoration: none; cursor: pointer;
}
.blog-actions-item:hover { background: var(--nara-surface-soft); }
.blog-actions-item svg { width: 15px; height: 15px; flex: none; color: var(--nara-muted); }
.blog-actions-item--danger { color: var(--nara-danger); }
.blog-actions-item--danger svg { color: var(--nara-danger); }
.blog-actions-menu--up { top: auto; bottom: calc(100% + 6px); }
.blog-pagination {
  display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px;
  margin-top: 14px;
}
.blog-pagination-range { color: var(--nara-muted); font-size: 13px; }
.blog-pagination-controls { display: inline-flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.blog-page-btn {
  min-width: 36px; height: 36px; padding: 0 11px;
  border: 1px solid var(--nara-line-strong); border-radius: 11px;
  background: var(--nara-surface); color: var(--nara-muted);
  font: inherit; font-size: 13.5px; font-weight: 600; cursor: pointer;
}
.blog-page-btn:hover:not(:disabled) { color: var(--nara-fg); border-color: var(--nara-fg); }
.blog-page-btn:disabled { opacity: 0.4; cursor: not-allowed; }
.blog-page-btn--active { border-color: var(--nara-fg); background: var(--nara-fg); color: var(--nara-bg); }
.blog-page-btn--active:hover { color: var(--nara-bg); }
.blog-page-ellipsis { padding: 0 2px; color: var(--nara-faint); }
@media (max-width: 760px) {
  .blog-posts-headrow { display: none; }
  .blog-post-row {
    grid-template-columns: 28px minmax(0, 1fr);
    grid-template-areas: 'check title' '. actions';
    row-gap: 4px;
  }
  .blog-post-row .blog-row-check { grid-area: check; align-self: center; }
  .blog-post-titlecell { grid-area: title; }
  .blog-post-row .blog-badge, .blog-post-date { display: none; }
  .blog-post-meta-mobile { display: block; }
  .blog-post-actions { grid-area: actions; flex-wrap: wrap; padding-top: 2px; }
}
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
.blog-row-check { width: 16px; height: 16px; flex: none; justify-self: center; accent-color: var(--nara-ink); cursor: pointer; }
.blog-head-check { width: 16px; height: 16px; justify-self: center; accent-color: var(--nara-ink); cursor: pointer; }
</style>
