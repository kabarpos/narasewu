<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { RouterLink } from 'vue-router';
import type { BlogAdminComment, BlogCommentStatus } from '../../contract';
import { createBlogClient } from '../client';
import type { BlogWebHost } from '../host';

const props = defineProps<{ host: BlogWebHost }>();
const client = createBlogClient({ csrf: props.host.csrf });

const noticeMessage = ref('');
const errorMessage = ref('');
const commentStatusFilter = ref<BlogCommentStatus>('pending');
const adminComments = ref<BlogAdminComment[]>([]);
const commentCounts = ref<Record<BlogCommentStatus, number>>({ pending: 0, approved: 0, spam: 0 });
const isLoading = ref(false);

const COMMENT_TABS: Array<{ key: BlogCommentStatus; label: string }> = [
  { key: 'pending', label: 'Pending' },
  { key: 'approved', label: 'Approved' },
  { key: 'spam', label: 'Spam' },
];

function dateLabel(value: number): string {
  return new Date(value * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

async function loadAdminComments(): Promise<void> {
  isLoading.value = true;
  errorMessage.value = '';
  try {
    const response = await client.adminComments({ status: commentStatusFilter.value, limit: 50 }).catch(() => null);
    if (!response?.success || !response.data) {
      errorMessage.value = response?.message ?? 'Unable to load comments';
      return;
    }
    adminComments.value = response.data.comments;
    commentCounts.value = response.data.counts;
  } catch {
    errorMessage.value = 'Unable to load comments';
  } finally {
    isLoading.value = false;
  }
}

function setCommentFilter(status: BlogCommentStatus): void {
  commentStatusFilter.value = status;
  void loadAdminComments();
}

async function moderateCommentAction(comment: BlogAdminComment, status: BlogCommentStatus): Promise<void> {
  noticeMessage.value = '';
  errorMessage.value = '';
  const response = await client.moderateComment(comment.id, status).catch(() => null);
  if (!response?.success) {
    errorMessage.value = response?.message ?? 'Unable to update comment';
    return;
  }
  noticeMessage.value = 'Comment updated';
  void loadAdminComments();
}

async function deleteCommentAction(comment: BlogAdminComment): Promise<void> {
  noticeMessage.value = '';
  errorMessage.value = '';
  const response = await client.deleteComment(comment.id).catch(() => null);
  if (!response?.success) {
    errorMessage.value = response?.message ?? 'Unable to delete comment';
    return;
  }
  noticeMessage.value = 'Comment deleted';
  void loadAdminComments();
}

onMounted(() => {
  void loadAdminComments();
});
</script>

<template>
  <main class="nara-page blog-comments-page">
    <div class="nara-page-inner">
      <div class="blog-admin-head">
        <div>
          <h1 class="nara-title">Comments</h1>
          <p class="blog-admin-sub">
            {{ commentCounts.pending }} pending · {{ commentCounts.approved }} approved · {{ commentCounts.spam }} spam
          </p>
        </div>
      </div>

      <p v-if="noticeMessage" class="blog-notice">{{ noticeMessage }}</p>
      <p v-if="errorMessage" role="alert" class="blog-error">{{ errorMessage }}</p>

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

      <p v-if="isLoading" class="blog-muted">Loading comments…</p>
      <section v-else class="blog-panel" aria-label="Comments">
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
.blog-comments-page { color: var(--nara-fg); }
.blog-comments-page .nara-title { font-size: 30px; font-weight: 650; letter-spacing: -0.025em; line-height: 1.15; }
.blog-admin-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; }
.blog-admin-sub { margin: 6px 0 0; color: var(--nara-muted); }
.blog-panel {
  margin-top: 16px; padding: 20px;
  border: 1px solid var(--nara-line); border-radius: 18px; background: var(--nara-surface);
}
.blog-panel p.blog-muted { margin: 0; }
.blog-btn {
  display: inline-flex; align-items: center; justify-content: center;
  padding: 8px 14px; border: 1px solid var(--nara-line-strong); border-radius: 999px;
  background: var(--nara-surface); color: var(--nara-fg);
  font: inherit; font-size: 13px; font-weight: 600; text-decoration: none; cursor: pointer;
}
.blog-btn:hover { background: var(--nara-surface-soft); }
.blog-btn:focus-visible { outline: 2px solid var(--nara-fg); outline-offset: 2px; }
.blog-btn--sm { padding: 5px 10px; font-size: 12px; }
.blog-btn--danger:hover { border-color: var(--nara-danger); color: var(--nara-danger); }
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
.blog-list { display: flex; flex-direction: column; margin: 0; padding: 0; list-style: none; }
.blog-list-item {
  display: flex; align-items: center; gap: 14px;
  padding: 12px 0; border-top: 1px solid var(--nara-line);
}
.blog-list-item:first-child { border-top: 0; padding-top: 0; }
.blog-list-main { display: flex; min-width: 0; flex: 1; flex-direction: column; gap: 2px; }
.blog-list-main strong { font-size: 14px; }
.blog-list-meta { color: var(--nara-faint); font-size: 12px; }
.blog-list-meta a { color: var(--nara-muted); }
.blog-comment-email { color: var(--nara-faint); font-weight: 400; }
.blog-comment-excerpt { margin: 4px 0 0; color: var(--nara-muted); overflow-wrap: anywhere; white-space: pre-wrap; }
.blog-badge {
  flex: none; padding: 2px 9px;
  border: 1px solid var(--nara-line-strong); border-radius: 999px;
  color: var(--nara-muted); font-size: 11px; font-weight: 600; text-transform: capitalize;
}
.blog-badge[data-status='approved'] { border-color: var(--nara-ink); background: var(--nara-ink); color: var(--nara-ink-fg); }
.blog-list-actions { display: flex; flex: none; gap: 6px; }
@media (max-width: 640px) { .blog-list-item { flex-wrap: wrap; } }
</style>
