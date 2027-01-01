<script setup lang="ts">
import { computed, onMounted, ref, useSSRContext, watch } from 'vue';
import { RouterLink, useRoute, useRouter } from 'vue-router';
import { Search } from '@lucide/vue';
import type { BlogCategory, BlogPost } from '../../contract';
import { createBlogClient } from '../client';
import { readingMinutes } from '../reading-time';
import { initialBlogState } from '../ssr';

const route = useRoute();
const router = useRouter();
const client = createBlogClient();
const ssrState = initialBlogState(useSSRContext());
const posts = ref<BlogPost[]>(ssrState.posts ?? []);
const fromServer = ssrState.posts !== undefined;
const categories = ref<BlogCategory[]>(ssrState.categories ?? []);
const archiveTitle = ref(ssrState.archiveTitle ?? '');
const currentPage = ref(Number(route.query.page) || ssrState.page || 1);
const totalPages = ref(ssrState.totalPages ?? 1);
const isLoading = ref(false);
const errorMessage = ref('');

const LIMIT = 12;

const mode = computed<'index' | 'category' | 'tag'>(() => {
  if (route.name === 'blog-category') return 'category';
  if (route.name === 'blog-tag') return 'tag';
  return 'index';
});
const archiveSlug = computed(() => String(route.params.slug ?? ''));
const searchQuery = computed(() => {
  const q = route.query.q;
  return typeof q === 'string' ? q.trim() : '';
});
const searchText = ref(searchQuery.value);
watch(searchQuery, (value) => {
  searchText.value = value;
});

function submitSearch(): void {
  void router.replace({
    query: { ...route.query, q: searchText.value.trim() || undefined, page: undefined },
  });
}

const heading = computed(() => {
  if (mode.value === 'index' && searchQuery.value) return `Results for "${searchQuery.value}"`;
  return mode.value === 'index' ? 'Blog' : archiveTitle.value || archiveSlug.value;
});
const emptyText = computed(() =>
  mode.value === 'index' && searchQuery.value ? 'No posts match your search.' : 'No posts published yet.',
);

function dateLabel(post: BlogPost): string {
  const value = post.publishedAt ?? post.updatedAt;
  return new Date(value * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
}

async function load(): Promise<void> {
  isLoading.value = true;
  errorMessage.value = '';
  try {
    const page = Number(route.query.page) || 1;
    currentPage.value = page;
    const response =
      mode.value === 'category'
        ? await client.listByCategory(archiveSlug.value, { page, limit: LIMIT })
        : mode.value === 'tag'
          ? await client.listByTag(archiveSlug.value, { page, limit: LIMIT })
          : await client.list({ page, limit: LIMIT, status: 'published', q: searchQuery.value || undefined });
    if (!response.success) {
      errorMessage.value = response.message;
      return;
    }
    posts.value = response.data.posts;
    totalPages.value = Math.max(1, Math.ceil(response.data.total / LIMIT));
  } catch {
    errorMessage.value = 'Unable to load posts';
  } finally {
    isLoading.value = false;
  }
}

async function loadArchiveTitle(): Promise<void> {
  try {
    if (mode.value === 'category') {
      const response = await client.listCategories();
      if (response.success) {
        archiveTitle.value = response.data.categories.find((item) => item.slug === archiveSlug.value)?.name ?? archiveSlug.value;
      }
      return;
    }
    const response = await client.listTags();
    if (response.success) {
      archiveTitle.value = response.data.tags.find((item) => item.slug === archiveSlug.value)?.name ?? archiveSlug.value;
    }
  } catch {
    archiveTitle.value = archiveSlug.value;
  }
}

async function loadCategories(): Promise<void> {
  try {
    const response = await client.listCategories();
    if (response.success) categories.value = response.data.categories;
  } catch {
    // Chips are navigation enhancement; the post list still loads.
  }
}

watch(
  () => route.fullPath,
  () => {
    void load();
    if (mode.value !== 'index') void loadArchiveTitle();
  },
);

onMounted(() => {
  if (!fromServer) void load();
  if (mode.value === 'index' && ssrState.categories === undefined) void loadCategories();
  if (mode.value !== 'index' && ssrState.archiveTitle === undefined) void loadArchiveTitle();
});
</script>

<template>
  <main class="blog-public">
    <div class="blog-public-inner">
      <header class="blog-public-head">
        <RouterLink to="/" class="blog-brand">nara<span class="blog-brand-dot">.</span></RouterLink>
        <nav class="blog-public-nav" aria-label="Blog">
          <RouterLink to="/blog">Blog</RouterLink>
        </nav>
      </header>

      <h1 class="blog-index-title">{{ heading }}</h1>

      <form v-if="mode === 'index'" class="blog-search" role="search" @submit.prevent="submitSearch">
        <label class="blog-search-field">
          <Search aria-hidden="true" />
          <input v-model="searchText" type="search" placeholder="Search posts…" aria-label="Search posts">
        </label>
        <button type="submit" class="blog-search-btn">Search</button>
      </form>

      <nav v-if="mode === 'index' && categories.length > 0" class="blog-chips" aria-label="Categories">
        <RouterLink to="/blog" class="blog-chip blog-chip--active">All posts</RouterLink>
        <RouterLink
          v-for="category in categories"
          :key="category.id"
          :to="`/blog/category/${category.slug}`"
          class="blog-chip"
        >
          {{ category.name }}
        </RouterLink>
      </nav>
      <p v-else-if="mode !== 'index'" class="blog-back">
        <RouterLink to="/blog">← All posts</RouterLink>
      </p>

      <p v-if="isLoading" class="blog-muted">Loading posts…</p>
      <p v-else-if="errorMessage" role="alert" class="blog-error">{{ errorMessage }}</p>
      <p v-else-if="posts.length === 0" class="blog-muted">{{ emptyText }}</p>
      <div v-else class="blog-index-list">
        <article v-for="post in posts" :key="post.id" class="blog-index-item">
          <RouterLink :to="`/blog/${post.slug}`" class="blog-index-link">
            <img
              v-if="post.coverUrl"
              :src="post.coverUrl"
              :alt="post.coverAlt || post.title"
              loading="lazy"
              class="blog-card-cover"
            >
            <h2>{{ post.title }}</h2>
            <p v-if="post.showExcerpt && post.excerpt">{{ post.excerpt }}</p>
          </RouterLink>
          <p class="blog-card-meta">
            <time>{{ dateLabel(post) }}</time>
            <span>· {{ readingMinutes(post.body) }} min read</span>
            <span v-if="post.categories.length" class="blog-card-cats">
              <RouterLink
                v-for="category in post.categories"
                :key="category.id"
                :to="`/blog/category/${category.slug}`"
              >{{ category.name }}</RouterLink>
            </span>
          </p>
        </article>
      </div>

      <nav v-if="totalPages > 1" class="blog-pager" aria-label="Blog pages">
        <RouterLink
          v-if="currentPage > 1"
          :to="{ path: route.path, query: { page: currentPage - 1 } }"
          class="blog-pager-btn"
        >← Newer</RouterLink>
        <span v-else class="blog-pager-btn blog-pager-btn--disabled">← Newer</span>
        <span>Page {{ currentPage }} of {{ totalPages }}</span>
        <RouterLink
          v-if="currentPage < totalPages"
          :to="{ path: route.path, query: { page: currentPage + 1 } }"
          class="blog-pager-btn"
        >Older →</RouterLink>
        <span v-else class="blog-pager-btn blog-pager-btn--disabled">Older →</span>
      </nav>
    </div>
  </main>
</template>

<style scoped>
.blog-public {
  min-height: 100dvh;
  background: var(--nara-bg);
  color: var(--nara-fg);
  font-family: 'Geist', system-ui, sans-serif;
  -webkit-font-smoothing: antialiased;
}
.blog-public-inner { max-width: 760px; margin: 0 auto; padding: 24px 20px 80px; }
.blog-public-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-bottom: 20px;
  border-bottom: 1px solid var(--nara-line);
}
.blog-brand { color: var(--nara-fg); font-size: 20px; font-weight: 600; letter-spacing: -0.045em; text-decoration: none; }
.blog-brand-dot { color: var(--nara-faint); }
.blog-public-nav a { color: var(--nara-muted); font-size: 14px; font-weight: 600; text-decoration: none; }
.blog-public-nav a:hover { color: var(--nara-fg); }
.blog-index-title { margin: 36px 0 8px; font-size: 38px; font-weight: 600; letter-spacing: -0.04em; overflow-wrap: anywhere; }
.blog-search { display: flex; gap: 8px; margin-bottom: 30px; }
.blog-search-field { display: flex; flex: 1; align-items: center; gap: 8px; min-width: 0; padding: 0 12px; border: 1px solid var(--nara-line-strong); border-radius: 999px; background: var(--nara-surface); }
.blog-search-field svg { width: 16px; height: 16px; flex: none; color: var(--nara-faint); }
.blog-search-field input { width: 100%; min-width: 0; border: 0; background: transparent; color: var(--nara-fg); font: inherit; font-size: 14px; padding: 10px 0; outline: none; }
.blog-search-btn { padding: 8px 16px; border: 1px solid var(--nara-ink); border-radius: 999px; background: var(--nara-ink); color: var(--nara-ink-fg); font: inherit; font-size: 13.5px; font-weight: 600; cursor: pointer; }
.blog-search-btn:hover { opacity: 0.88; }
.blog-chips { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 14px; }
.blog-chip {
  padding: 6px 13px; border: 1px solid var(--nara-line-strong); border-radius: 999px;
  color: var(--nara-muted); font-size: 13px; font-weight: 600; text-decoration: none;
}
.blog-chip:hover { color: var(--nara-fg); border-color: var(--nara-fg); }
.blog-chip--active { background: var(--nara-ink); border-color: var(--nara-ink); color: var(--nara-ink-fg); }
.blog-back { margin-top: 14px; }
.blog-back a { color: var(--nara-muted); font-size: 14px; font-weight: 600; text-decoration: none; }
.blog-back a:hover { color: var(--nara-fg); }
.blog-index-list { margin-top: 16px; }
.blog-index-item { padding: 24px 0; border-top: 1px solid var(--nara-line); }
.blog-index-link { display: block; color: var(--nara-fg); text-decoration: none; }
.blog-card-cover { display: block; width: 100%; aspect-ratio: 16 / 9; object-fit: cover; border-radius: 18px; border: 1px solid var(--nara-line); margin-bottom: 16px; background: var(--nara-surface-soft); }
.blog-index-link h2 { margin: 0 0 8px; font-size: 22px; font-weight: 600; letter-spacing: -0.025em; }
.blog-index-link:hover h2 { text-decoration: underline; text-underline-offset: 3px; }
.blog-index-link p { margin: 0; color: var(--nara-muted); font-size: 15px; line-height: 1.55; }
.blog-card-meta { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; margin-top: 10px; color: var(--nara-faint); font-size: 13px; }
.blog-card-cats { display: inline-flex; flex-wrap: wrap; gap: 6px; }
.blog-card-cats a {
  padding: 2px 9px; border: 1px solid var(--nara-line-strong); border-radius: 999px;
  color: var(--nara-muted); font-size: 11.5px; font-weight: 600; text-decoration: none;
}
.blog-card-cats a:hover { color: var(--nara-fg); border-color: var(--nara-fg); }
.blog-pager { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-top: 28px; border-top: 1px solid var(--nara-line); padding-top: 20px; color: var(--nara-muted); font-size: 14px; }
.blog-pager-btn { display: inline-flex; align-items: center; min-height: 38px; padding: 7px 14px; border: 1px solid var(--nara-line-strong); border-radius: 999px; color: var(--nara-fg); font-weight: 600; text-decoration: none; }
.blog-pager-btn:hover { background: var(--nara-surface-soft); }
.blog-pager-btn--disabled { color: var(--nara-faint); border-color: var(--nara-line); pointer-events: none; }
.blog-muted { color: var(--nara-muted); }
.blog-error { color: var(--nara-danger); }
</style>
