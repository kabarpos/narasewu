<script setup lang="ts">
import { onMounted, ref, useSSRContext, watch } from 'vue';
import { RouterLink, useRoute } from 'vue-router';
import type { BlogPost } from '../../contract';
import { createBlogClient } from '../client';
import { initialBlogState } from '../ssr';

const route = useRoute();
const client = createBlogClient();
const ssrState = initialBlogState(useSSRContext());
const post = ref<BlogPost | null>(ssrState.post ?? null);
const isLoading = ref(false);
const errorMessage = ref(ssrState.postError ?? '');

function dateLabel(value: BlogPost): string {
  return new Date(value.updatedAt * 1000).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

async function load(slug: string): Promise<void> {
  isLoading.value = true;
  errorMessage.value = '';
  post.value = null;
  try {
    const response = await client.getBySlug(slug);
    if (!response.success) {
      errorMessage.value = response.message;
      return;
    }
    post.value = response.data.post;
  } catch {
    errorMessage.value = 'Unable to load this post';
  } finally {
    isLoading.value = false;
  }
}

watch(
  () => String(route.params.slug ?? ''),
  (slug, previous) => {
    if (slug && slug !== previous) void load(slug);
  },
);
onMounted(() => {
  if (!post.value && !errorMessage.value) void load(String(route.params.slug ?? ''));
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

      <p v-if="isLoading" class="blog-muted">Loading post…</p>
      <p v-else-if="errorMessage || !post" role="alert" class="blog-error">{{ errorMessage || 'Post not found' }}</p>
      <article v-else-if="post" class="blog-article">
        <nav class="blog-breadcrumb" aria-label="Breadcrumb">
          <ol>
            <li><RouterLink to="/">Home</RouterLink></li>
            <li><RouterLink to="/blog">Blog</RouterLink></li>
            <li aria-current="page">{{ post.title }}</li>
          </ol>
        </nav>
        <p class="blog-kicker">
          {{ post.status === 'published' ? 'Blog' : `Preview · ${post.status}` }}
        </p>
        <h1>{{ post.title }}</h1>
        <p class="blog-lede">{{ post.excerpt }}</p>
        <p class="blog-meta">
          <span v-if="post.authorName">By {{ post.authorName }} · </span>
          <time :datetime="new Date(post.updatedAt * 1000).toISOString()">{{ dateLabel(post) }}</time>
        </p>
        <figure v-if="post.coverUrl" class="blog-hero">
          <img :src="post.coverUrl" :alt="post.coverAlt || post.title" fetchpriority="high" class="blog-hero-img">
        </figure>
        <p v-if="post.categories.length || post.tags.length" class="blog-taxlinks">
          <RouterLink
            v-for="category in post.categories"
            :key="category.id"
            :to="`/blog/category/${category.slug}`"
            class="blog-taxlink"
          >{{ category.name }}</RouterLink>
          <RouterLink
            v-for="tag in post.tags"
            :key="tag.id"
            :to="`/blog/tag/${tag.slug}`"
            class="blog-taxlink"
          >#{{ tag.name }}</RouterLink>
        </p>
        <div class="blog-body">
          <template v-for="(block, index) in post.body" :key="index">
            <h2 v-if="block.type === 'heading'">{{ block.text }}</h2>
            <ul v-else-if="block.type === 'list'">
              <li v-for="(item, itemIndex) in block.items" :key="itemIndex">{{ item }}</li>
            </ul>
            <section v-else-if="block.type === 'faq'" class="blog-faq">
              <h2>{{ block.question }}</h2>
              <p>{{ block.answer }}</p>
            </section>
            <p v-else>{{ block.text }}</p>
          </template>
        </div>
        <footer class="blog-article-foot">
          <RouterLink to="/blog">← All posts</RouterLink>
        </footer>
      </article>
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
.blog-article h1 { margin: 14px 0 12px; font-size: 38px; font-weight: 600; line-height: 1.15; letter-spacing: -0.04em; overflow-wrap: anywhere; }
.blog-kicker { margin: 36px 0 0; color: var(--nara-faint); font-size: 13px; font-weight: 600; letter-spacing: 0.04em; text-transform: uppercase; }
.blog-lede { margin: 0; color: var(--nara-muted); font-size: 18px; line-height: 1.6; }
.blog-meta { margin: 16px 0 0; color: var(--nara-faint); font-size: 13px; }
.blog-body { margin-top: 28px; border-top: 1px solid var(--nara-line); padding-top: 8px; }
.blog-body h2 { margin: 32px 0 10px; font-size: 24px; font-weight: 600; letter-spacing: -0.025em; }
.blog-body p { margin: 14px 0; font-size: 16px; line-height: 1.75; overflow-wrap: anywhere; }
.blog-body ul { margin: 14px 0; padding-left: 22px; font-size: 16px; line-height: 1.7; }
.blog-article-foot { margin-top: 40px; border-top: 1px solid var(--nara-line); padding-top: 20px; }
.blog-article-foot a { color: var(--nara-muted); font-size: 14px; font-weight: 600; text-decoration: none; }
.blog-article-foot a:hover { color: var(--nara-fg); }
.blog-hero { margin: 24px 0 0; }
.blog-hero-img { display: block; width: 100%; border: 1px solid var(--nara-line); border-radius: 20px; }
.blog-taxlinks { display: flex; flex-wrap: wrap; gap: 8px; margin: 18px 0 0; }
.blog-taxlink {
  padding: 4px 11px; border: 1px solid var(--nara-line-strong); border-radius: 999px;
  color: var(--nara-muted); font-size: 12.5px; font-weight: 600; text-decoration: none;
}
.blog-taxlink:hover { color: var(--nara-fg); border-color: var(--nara-fg); }
.blog-breadcrumb { margin-top: 32px; }
.blog-breadcrumb ol { display: flex; flex-wrap: wrap; gap: 6px; margin: 0; padding: 0; list-style: none; color: var(--nara-faint); font-size: 13px; }
.blog-breadcrumb li + li::before { content: '/'; margin-right: 6px; }
.blog-breadcrumb a { color: var(--nara-muted); font-weight: 550; text-decoration: none; }
.blog-breadcrumb a:hover { color: var(--nara-fg); }
.blog-faq { margin-top: 28px; }
.blog-muted { color: var(--nara-muted); }
.blog-error { color: var(--nara-danger); }
</style>
