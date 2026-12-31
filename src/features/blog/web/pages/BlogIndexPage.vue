<script setup lang="ts">
import { onMounted, ref, useSSRContext } from 'vue';
import { RouterLink } from 'vue-router';
import type { BlogPost } from '../../contract';
import { createBlogClient } from '../client';
import { initialBlogState } from '../ssr';

const client = createBlogClient();
const ssrState = initialBlogState(useSSRContext());
const posts = ref<BlogPost[]>(ssrState.posts ?? []);
const fromServer = ssrState.posts !== undefined;
const isLoading = ref(false);
const errorMessage = ref('');

function dateLabel(post: BlogPost): string {
  const value = post.publishedAt ?? post.updatedAt;
  return new Date(value * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
}

async function load(): Promise<void> {
  isLoading.value = true;
  errorMessage.value = '';
  try {
    const response = await client.list({ page: 1, limit: 50, status: 'published' });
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

onMounted(() => {
  if (!fromServer) void load();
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

      <h1 class="blog-index-title">Blog</h1>
      <p v-if="isLoading" class="blog-muted">Loading posts…</p>
      <p v-else-if="errorMessage" role="alert" class="blog-error">{{ errorMessage }}</p>
      <p v-else-if="posts.length === 0" class="blog-muted">No posts published yet.</p>
      <div v-else class="blog-index-list">
        <article v-for="post in posts" :key="post.id" class="blog-index-item">
          <RouterLink :to="`/blog/${post.slug}`" class="blog-index-link">
            <h2>{{ post.title }}</h2>
            <p>{{ post.excerpt }}</p>
          </RouterLink>
          <time class="blog-meta">{{ dateLabel(post) }}</time>
        </article>
      </div>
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
.blog-index-title { margin: 36px 0 8px; font-size: 38px; font-weight: 600; letter-spacing: -0.04em; }
.blog-index-list { margin-top: 16px; }
.blog-index-item { padding: 24px 0; border-top: 1px solid var(--nara-line); }
.blog-index-link { display: block; color: var(--nara-fg); text-decoration: none; }
.blog-index-link h2 { margin: 0 0 8px; font-size: 22px; font-weight: 600; letter-spacing: -0.025em; }
.blog-index-link:hover h2 { text-decoration: underline; text-underline-offset: 3px; }
.blog-index-link p { margin: 0; color: var(--nara-muted); font-size: 15px; line-height: 1.55; }
.blog-meta { display: block; margin-top: 10px; color: var(--nara-faint); font-size: 13px; }
.blog-muted { color: var(--nara-muted); }
.blog-error { color: var(--nara-danger); }
</style>
