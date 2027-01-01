import { defineAsyncComponent } from 'vue';

export { BLOG_PERMISSIONS, blogAccess } from '../contract';
export type { BlogAccess } from '../contract';
export { createBlogClient, type BlogClient, type BlogClientOptions } from './client';
export type { BlogWebCsrf, BlogWebHost } from './host';
export { initialBlogState, type BlogSsrState } from './ssr';
export const BlogAuthorPage = defineAsyncComponent(() => import('./pages/BlogAuthorPage.vue'));
export const BlogIndexPage = defineAsyncComponent(() => import('./pages/BlogIndexPage.vue'));
export const BlogPostPage = defineAsyncComponent(() => import('./pages/BlogPostPage.vue'));
export const BlogAdminPage = defineAsyncComponent(() => import('./pages/BlogAdminPage.vue'));
export const BlogEditorPage = defineAsyncComponent(() => import('./pages/BlogEditorPage.vue'));
export const BlogTaxonomyPage = defineAsyncComponent(() => import('./pages/BlogTaxonomyPage.vue'));
export const BlogCommentsPage = defineAsyncComponent(() => import('./pages/BlogCommentsPage.vue'));
