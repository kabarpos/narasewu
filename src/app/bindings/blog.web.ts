import type { RouteRecordRaw } from 'vue-router';
import { BlogAdminPage, BlogAuthorPage, BlogEditorPage, BlogIndexPage, BlogPostPage, blogAccess, type BlogWebHost } from '../../features/blog/web';
import { MediaPicker } from '../../features/media/web';
import { mediaWebHost } from './media.web';
import { csrfHeaders, ensureCsrfToken } from '../../features/auth/web';

// Application-owned Auth adapter and route placement for Blog.
const access = blogAccess('blog');

const blogWebHost: BlogWebHost = {
  csrf: {
    headers: (extra) => csrfHeaders(extra),
    ensureToken: () => ensureCsrfToken(),
  },
  media: mediaWebHost,
  mediaPicker: MediaPicker,
};

export default [
  {
    path: '/blog',
    name: 'blog',
    component: BlogIndexPage,
    meta: { module: 'blog' },
  },
  {
    path: '/blog/:slug',
    name: 'blog-post',
    component: BlogPostPage,
    props: { host: blogWebHost },
    meta: { module: 'blog' },
  },
  {
    path: '/blog/category/:slug',
    name: 'blog-category',
    component: BlogIndexPage,
    meta: { module: 'blog' },
  },
  {
    path: '/blog/tag/:slug',
    name: 'blog-tag',
    component: BlogIndexPage,
    meta: { module: 'blog' },
  },
  {
    path: '/authors/:authorId',
    name: 'blog-author',
    component: BlogAuthorPage,
    meta: { module: 'blog' },
  },
  {
    path: '/manage/blog',
    name: 'blog-admin',
    component: BlogAdminPage,
    props: { host: blogWebHost },
    meta: { requiresAuth: true, requiresAccess: access.view, module: 'blog', nav: { label: 'Blog' } },
  },
  {
    path: '/manage/blog/new',
    name: 'blog-admin-new',
    component: BlogEditorPage,
    props: { host: blogWebHost },
    meta: { requiresAuth: true, requiresAccess: access.view, module: 'blog' },
  },
  {
    path: '/manage/blog/:id/edit',
    name: 'blog-admin-edit',
    component: BlogEditorPage,
    props: { host: blogWebHost },
    meta: { requiresAuth: true, requiresAccess: access.view, module: 'blog' },
  },
] satisfies RouteRecordRaw[];
