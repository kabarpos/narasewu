<script setup lang="ts">
import { computed, onMounted, reactive, ref, useSSRContext, watch } from 'vue';
import { RouterLink, useRoute } from 'vue-router';
import type { BlogPost, BlogPublicComment } from '../../contract';
import { createBlogClient } from '../client';
import type { BlogWebHost } from '../host';
import { readingMinutes } from '../reading-time';
import { renderInlineMarkdown } from '../markdown';
import { initialBlogState, type BlogPostNavRef } from '../ssr';

const props = defineProps<{ host?: BlogWebHost }>();
const route = useRoute();
const client = createBlogClient({ csrf: props.host?.csrf });
const ssrState = initialBlogState(useSSRContext());
const post = ref<BlogPost | null>(ssrState.post ?? null);
const isLoading = ref(false);
const errorMessage = ref(ssrState.postError ?? '');
const comments = ref<BlogPublicComment[]>(ssrState.comments ?? []);
const commentForm = reactive({ name: '', email: '', body: '', website: '' });
const replyParentId = ref<string | null>(null);
const replyAuthorName = ref('');
const commentNotice = ref('');
const commentError = ref('');
const isSubmittingComment = ref(false);

function commentDate(seconds: number): string {
  return new Date(seconds * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
}

function startReply(comment: BlogPublicComment): void {
  replyParentId.value = comment.id;
  replyAuthorName.value = comment.authorName;
  commentNotice.value = '';
  commentError.value = '';
}

function cancelReply(): void {
  replyParentId.value = null;
  replyAuthorName.value = '';
}

async function submitComment(): Promise<void> {
  if (isSubmittingComment.value) return;
  isSubmittingComment.value = true;
  commentNotice.value = '';
  commentError.value = '';
  try {
    const response = await client.submitComment(String(route.params.slug ?? ''), {
      name: commentForm.name,
      email: commentForm.email.trim() || undefined,
      body: commentForm.body,
      parentId: replyParentId.value,
      website: commentForm.website || undefined,
    });
    if (!response.success) {
      commentError.value = response.message;
      return;
    }
    commentNotice.value = 'Thanks — your comment is awaiting moderation.';
    commentForm.body = '';
    commentForm.website = '';
    cancelReply();
  } catch {
    commentError.value = 'Unable to post your comment';
  } finally {
    isSubmittingComment.value = false;
  }
}

const relatedPosts = ref<BlogPost[]>(ssrState.related ?? []);
const previousPost = ref<BlogPostNavRef | null>(ssrState.previousPost ?? null);
const nextPost = ref<BlogPostNavRef | null>(ssrState.nextPost ?? null);
const linkCopied = ref(false);

function headingSlug(text: string): string {
  const slug = text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'section';
}

function embedSrc(url: string): string {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.replace(/^www\./, '');
    const lastSegment = parsed.pathname.split('/').filter(Boolean).pop() ?? '';
    if (host === 'youtu.be') return `https://www.youtube-nocookie.com/embed/${lastSegment}`;
    if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
      const id = parsed.searchParams.get('v') ?? lastSegment;
      return `https://www.youtube-nocookie.com/embed/${id}`;
    }
    if (host === 'vimeo.com') return `https://player.vimeo.com/video/${lastSegment}`;
    return url;
  } catch {
    return url;
  }
}

const tocEntries = computed<Array<{ id: string; text: string }>>(() => {
  const current = post.value;
  if (!current) return [];
  const entries: Array<{ id: string; text: string }> = [];
  let index = 0;
  for (const block of current.body) {
    if (block.type === 'heading') {
      entries.push({ id: `${headingSlug(block.text)}-${index}`, text: block.text });
      index += 1;
    }
  }
  return entries;
});

const headingIds = computed(() => {
  const ids = new Map<number, string>();
  let index = 0;
  for (const [blockIndex, block] of (post.value?.body ?? []).entries()) {
    if (block.type === 'heading') {
      ids.set(blockIndex, `${headingSlug(block.text)}-${index}`);
      index += 1;
    }
  }
  return ids;
});

const shareUrl = computed(() => {
  const path = route.fullPath;
  return typeof window !== 'undefined' ? `${window.location.origin}${path}` : path;
});
const shareLinks = computed<Array<{ label: string; href: string }>>(() => {
  const title = encodeURIComponent(post.value?.title ?? '');
  const url = encodeURIComponent(shareUrl.value);
  return [
    { label: 'X', href: `https://twitter.com/intent/tweet?text=${title}&url=${url}` },
    { label: 'WhatsApp', href: `https://wa.me/?text=${title}%20${url}` },
    { label: 'Telegram', href: `https://t.me/share/url?url=${url}&text=${title}` },
  ];
});

async function copyPostLink(): Promise<void> {
  try {
    await navigator.clipboard.writeText(shareUrl.value);
    linkCopied.value = true;
  } catch {
    linkCopied.value = false;
  }
}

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
  comments.value = [];
  relatedPosts.value = [];
  previousPost.value = null;
  nextPost.value = null;
  linkCopied.value = false;
  try {
    const response = await client.getBySlug(slug);
    if (!response.success) {
      errorMessage.value = response.message;
      return;
    }
    post.value = response.data.post;
    const loaded = response.data.post;
    const commentsResponse = await client.comments(loaded.slug).catch(() => null);
    if (commentsResponse?.success) comments.value = commentsResponse.data?.comments ?? [];
    const listResponse = await client.list({ status: 'published', page: 1, limit: 100 }).catch(() => null);
    if (listResponse?.success) {
      const all = listResponse.data.posts;
      const categoryIds = new Set(loaded.categories.map((category) => category.id));
      const tagIds = new Set(loaded.tags.map((tag) => tag.id));
      relatedPosts.value = all
        .filter(
          (candidate) =>
            candidate.id !== loaded.id &&
            (candidate.categories.some((category) => categoryIds.has(category.id)) ||
              candidate.tags.some((tag) => tagIds.has(tag.id))),
        )
        .slice(0, 3);
      const chronological = [...all].sort(
        (a, b) => (a.publishedAt ?? a.updatedAt) - (b.publishedAt ?? b.updatedAt),
      );
      const position = chronological.findIndex((candidate) => candidate.id === loaded.id);
      if (position >= 0) {
        const previous = chronological[position - 1];
        const next = chronological[position + 1];
        previousPost.value = previous ? { slug: previous.slug, title: previous.title } : null;
        nextPost.value = next ? { slug: next.slug, title: next.title } : null;
      }
    }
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
          <RouterLink v-if="post.authorName" :to="`/authors/${post.authorId}`" class="blog-author-link">By {{ post.authorName }}</RouterLink>
          <span v-if="post.authorName"> · </span>
          <time :datetime="new Date(post.updatedAt * 1000).toISOString()">{{ dateLabel(post) }}</time>
          <span> · {{ readingMinutes(post.body) }} min read</span>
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
        <div class="blog-share">
          <span>Share:</span>
          <a v-for="link in shareLinks" :key="link.label" :href="link.href" target="_blank" rel="noopener noreferrer">{{ link.label }}</a>
          <button type="button" @click="copyPostLink">{{ linkCopied ? 'Copied' : 'Copy link' }}</button>
        </div>

        <nav v-if="tocEntries.length >= 2" class="blog-toc" aria-label="Table of contents">
          <h2>Table of contents</h2>
          <ol>
            <li v-for="entry in tocEntries" :key="entry.id">
              <a :href="`#${entry.id}`">{{ entry.text }}</a>
            </li>
          </ol>
        </nav>

        <div class="blog-body">
          <template v-for="(block, index) in post.body" :key="index">
            <h2 v-if="block.type === 'heading'" :id="headingIds.get(index)" v-html="renderInlineMarkdown(block.text)"></h2>
            <ul v-else-if="block.type === 'list'">
              <li v-for="(item, itemIndex) in block.items" :key="itemIndex" v-html="renderInlineMarkdown(item)"></li>
            </ul>
            <section v-else-if="block.type === 'faq'" class="blog-faq">
              <h2 v-html="renderInlineMarkdown(block.question)"></h2>
              <p v-html="renderInlineMarkdown(block.answer)"></p>
            </section>
            <figure v-else-if="block.type === 'image'" class="blog-image">
              <img :src="`/api/media/${block.mediaId}/medium`" :alt="block.alt" loading="lazy">
              <figcaption v-if="block.caption">{{ block.caption }}</figcaption>
            </figure>
            <blockquote v-else-if="block.type === 'quote'" class="blog-quote">
              <p v-html="renderInlineMarkdown(block.text)"></p>
              <cite v-if="block.cite">{{ block.cite }}</cite>
            </blockquote>
            <pre v-else-if="block.type === 'code'" class="blog-code" :data-language="block.language"><code>{{ block.code }}</code></pre>
            <div v-else-if="block.type === 'table'" class="blog-table-wrap">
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
            <figure v-else-if="block.type === 'embed'" class="blog-embed">
              <iframe
                :src="embedSrc(block.url)"
                :title="block.title || 'Embedded video'"
                loading="lazy"
                allowfullscreen
                referrerpolicy="strict-origin-when-cross-origin"
              ></iframe>
              <figcaption v-if="block.title">{{ block.title }}</figcaption>
            </figure>
            <a
              v-else-if="block.type === 'link'"
              :href="block.url"
              target="_blank"
              rel="noopener noreferrer"
              class="blog-link-card"
            >
              <span class="blog-link-title">{{ block.title || block.url }}</span>
              <span class="blog-link-url">{{ block.url }}</span>
            </a>
            <p v-else v-html="renderInlineMarkdown(block.text)"></p>
          </template>
        </div>
        <section v-if="relatedPosts.length > 0" class="blog-related">
          <h2>Related posts</h2>
          <ul>
            <li v-for="related in relatedPosts" :key="related.id">
              <RouterLink :to="`/blog/${related.slug}`">{{ related.title }}</RouterLink>
              <small>{{ dateLabel(related) }}</small>
            </li>
          </ul>
        </section>

        <nav v-if="previousPost || nextPost" class="blog-postnav" aria-label="More posts">
          <RouterLink v-if="previousPost" :to="`/blog/${previousPost.slug}`" class="blog-postnav-link">
            <span>← Older post</span>
            <strong>{{ previousPost.title }}</strong>
          </RouterLink>
          <span v-else></span>
          <RouterLink v-if="nextPost" :to="`/blog/${nextPost.slug}`" class="blog-postnav-link blog-postnav-link--next">
            <span>Newer post →</span>
            <strong>{{ nextPost.title }}</strong>
          </RouterLink>
          <span v-else></span>
        </nav>

        <section class="blog-comments" aria-label="Comments">
          <h2>Comments <span v-if="comments.length > 0">({{ comments.reduce((count, comment) => count + 1 + comment.replies.length, 0) }})</span></h2>

          <p v-if="comments.length === 0" class="blog-muted">No comments yet. Be the first to share your thoughts.</p>
          <ul v-else class="blog-comment-list">
            <li v-for="comment in comments" :key="comment.id" class="blog-comment">
              <p class="blog-comment-meta">
                <strong>{{ comment.authorName }}</strong>
                <time>{{ commentDate(comment.createdAt) }}</time>
              </p>
              <p class="blog-comment-body">{{ comment.body }}</p>
              <button type="button" class="blog-comment-reply" @click="startReply(comment)">Reply</button>
              <ul v-if="comment.replies.length > 0" class="blog-comment-replies">
                <li v-for="reply in comment.replies" :key="reply.id">
                  <p class="blog-comment-meta">
                    <strong>{{ reply.authorName }}</strong>
                    <time>{{ commentDate(reply.createdAt) }}</time>
                  </p>
                  <p class="blog-comment-body">{{ reply.body }}</p>
                </li>
              </ul>
            </li>
          </ul>

          <form class="blog-comment-form" @submit.prevent="submitComment">
            <h3>{{ replyParentId ? `Reply to ${replyAuthorName}` : 'Leave a comment' }}</h3>
            <p v-if="replyParentId">
              <button type="button" class="blog-comment-reply" @click="cancelReply">Cancel reply</button>
            </p>
            <label>
              <span>Name</span>
              <input v-model="commentForm.name" type="text" required maxlength="80">
            </label>
            <label>
              <span>Email (never published)</span>
              <input v-model="commentForm.email" type="email" maxlength="254">
            </label>
            <label>
              <span>Comment</span>
              <textarea v-model="commentForm.body" rows="4" required maxlength="1000"></textarea>
            </label>
            <input v-model="commentForm.website" type="text" tabindex="-1" autocomplete="off" aria-hidden="true" class="blog-honeypot">
            <p v-if="commentNotice" class="blog-comment-notice">{{ commentNotice }}</p>
            <p v-if="commentError" role="alert" class="blog-error">{{ commentError }}</p>
            <button type="submit" class="blog-comment-submit" :disabled="isSubmittingComment">
              {{ isSubmittingComment ? 'Sending…' : 'Post comment' }}
            </button>
            <small>Comments are moderated before they appear.</small>
          </form>
        </section>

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
.blog-image { margin: 22px 0; }
.blog-image img { display: block; width: 100%; border: 1px solid var(--nara-line); border-radius: 18px; }
.blog-image figcaption { margin-top: 8px; color: var(--nara-muted); font-size: 13.5px; text-align: center; }
.blog-quote { margin: 22px 0; padding: 6px 0 6px 20px; border-left: 3px solid var(--nara-ink); }
.blog-quote p { margin: 0; font-size: 20px; line-height: 1.5; }
.blog-quote cite { display: block; margin-top: 8px; color: var(--nara-muted); font-size: 13.5px; font-style: normal; }
.blog-code { margin: 18px 0; padding: 18px; overflow-x: auto; border-radius: 16px; background: var(--nara-ink); color: var(--nara-ink-fg); font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 13.5px; line-height: 1.6; }
.blog-table-wrap { margin: 18px 0; overflow-x: auto; border: 1px solid var(--nara-line); border-radius: 16px; }
.blog-table-wrap table { width: 100%; min-width: 520px; border-collapse: collapse; font-size: 14px; }
.blog-table-wrap th { padding: 10px 14px; border-bottom: 1px solid var(--nara-line); background: var(--nara-surface-soft); text-align: left; font-weight: 600; }
.blog-table-wrap td { padding: 10px 14px; border-bottom: 1px solid var(--nara-line); vertical-align: top; }
.blog-table-wrap tbody tr:last-child td { border-bottom: 0; }
.blog-link-card { display: flex; flex-direction: column; gap: 4px; margin: 18px 0; padding: 16px 18px; border: 1px solid var(--nara-line-strong); border-radius: 16px; color: var(--nara-fg); text-decoration: none; }
.blog-link-card:hover { border-color: var(--nara-fg); }
.blog-link-title { font-weight: 650; overflow-wrap: anywhere; }
.blog-link-url { color: var(--nara-muted); font-size: 13px; overflow-wrap: anywhere; }
.blog-author-link { color: inherit; font-weight: 600; text-decoration: none; }
.blog-author-link:hover { text-decoration: underline; text-underline-offset: 3px; }
.blog-share { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-top: 20px; color: var(--nara-muted); font-size: 13px; font-weight: 600; }
.blog-share a, .blog-share button {
  padding: 5px 12px; border: 1px solid var(--nara-line-strong); border-radius: 999px;
  background: transparent; color: var(--nara-fg); font: inherit; font-size: 12.5px; font-weight: 600; text-decoration: none; cursor: pointer;
}
.blog-share a:hover, .blog-share button:hover { border-color: var(--nara-fg); }
.blog-toc { margin-top: 28px; padding: 16px 20px; border: 1px solid var(--nara-line); border-radius: 16px; background: var(--nara-surface-soft); }
.blog-toc h2 { margin: 0 0 10px; font-size: 14px; letter-spacing: 0.02em; }
.blog-toc ol { margin: 0; padding-left: 20px; }
.blog-toc li { margin: 5px 0; }
.blog-toc a { color: var(--nara-muted); font-size: 14px; text-decoration: none; }
.blog-toc a:hover { color: var(--nara-fg); text-decoration: underline; text-underline-offset: 3px; }
.blog-related { margin-top: 36px; border-top: 1px solid var(--nara-line); padding-top: 20px; }
.blog-related h2 { margin: 0 0 12px; font-size: 20px; letter-spacing: -0.02em; }
.blog-related ul { display: flex; flex-direction: column; gap: 10px; margin: 0; padding: 0; list-style: none; }
.blog-related li { display: flex; flex-wrap: wrap; align-items: baseline; gap: 8px; }
.blog-related a { color: var(--nara-fg); font-weight: 600; text-decoration: none; }
.blog-related a:hover { text-decoration: underline; text-underline-offset: 3px; }
.blog-related small { color: var(--nara-faint); }
.blog-postnav { display: flex; justify-content: space-between; gap: 16px; margin-top: 32px; border-top: 1px solid var(--nara-line); padding-top: 20px; }
.blog-postnav-link { display: flex; min-width: 0; flex-direction: column; gap: 3px; color: var(--nara-fg); text-decoration: none; }
.blog-postnav-link span { color: var(--nara-faint); font-size: 12px; font-weight: 600; }
.blog-postnav-link strong { overflow-wrap: anywhere; }
.blog-postnav-link--next { margin-left: auto; text-align: right; }
.blog-comments { margin-top: 40px; border-top: 1px solid var(--nara-line); padding-top: 24px; }
.blog-comments > h2 { margin: 0 0 18px; font-size: 20px; letter-spacing: -0.02em; }
.blog-comment-list { display: flex; flex-direction: column; gap: 22px; margin: 0; padding: 0; list-style: none; }
.blog-comment-meta { display: flex; flex-wrap: wrap; align-items: baseline; gap: 8px; margin: 0 0 6px; font-size: 13.5px; }
.blog-comment-meta time { color: var(--nara-faint); font-size: 12.5px; }
.blog-comment-body { margin: 0; color: var(--nara-muted); line-height: 1.6; overflow-wrap: anywhere; white-space: pre-wrap; }
.blog-comment-reply { margin-top: 8px; padding: 0; border: 0; background: none; color: var(--nara-muted); font: inherit; font-size: 13px; font-weight: 600; cursor: pointer; }
.blog-comment-reply:hover { color: var(--nara-fg); text-decoration: underline; text-underline-offset: 3px; }
.blog-comment-replies { margin-top: 14px; padding: 12px 0 0 18px; border-left: 2px solid var(--nara-line); list-style: none; }
.blog-comment-replies li + li { margin-top: 14px; }
.blog-comment-form { display: flex; flex-direction: column; gap: 12px; margin-top: 28px; max-width: 560px; }
.blog-comment-form h3 { margin: 0; font-size: 16px; }
.blog-comment-form label { display: flex; flex-direction: column; gap: 6px; font-size: 13px; font-weight: 550; }
.blog-comment-form label span { color: var(--nara-muted); }
.blog-comment-form input, .blog-comment-form textarea {
  padding: 10px 12px; border: 1px solid var(--nara-line); border-radius: 12px;
  background: var(--nara-surface); color: var(--nara-fg); font: inherit; font-size: 14px;
}
.blog-comment-form small { color: var(--nara-faint); }
.blog-honeypot { position: absolute; left: -9999px; width: 1px; height: 1px; opacity: 0; }
.blog-comment-notice { margin: 0; color: var(--nara-success, var(--nara-fg)); font-weight: 600; }
.blog-comment-submit {
  align-self: flex-start; padding: 9px 18px; border: 1px solid var(--nara-ink); border-radius: 999px;
  background: var(--nara-ink); color: var(--nara-ink-fg); font: inherit; font-size: 14px; font-weight: 600; cursor: pointer;
}
.blog-comment-submit:disabled { opacity: 0.6; cursor: wait; }
.blog-embed { margin: 22px 0; }
.blog-embed iframe { display: block; width: 100%; aspect-ratio: 16 / 9; border: 0; border-radius: 18px; background: #000; }
.blog-embed figcaption { margin-top: 8px; color: var(--nara-muted); font-size: 13.5px; text-align: center; }
.blog-breadcrumb { margin-top: 32px; }
.blog-breadcrumb ol { display: flex; flex-wrap: wrap; gap: 6px; margin: 0; padding: 0; list-style: none; color: var(--nara-faint); font-size: 13px; }
.blog-breadcrumb li + li::before { content: '/'; margin-right: 6px; }
.blog-breadcrumb a { color: var(--nara-muted); font-weight: 550; text-decoration: none; }
.blog-breadcrumb a:hover { color: var(--nara-fg); }
.blog-faq { margin-top: 28px; }
.blog-muted { color: var(--nara-muted); }
.blog-error { color: var(--nara-danger); }
</style>
