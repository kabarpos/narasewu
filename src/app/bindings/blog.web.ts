import type { RouteRecordRaw } from 'vue-router';
import { BlogAdminPage, BlogIndexPage, BlogPostPage, blogAccess, type BlogWebHost } from '../../features/blog/web';
import { csrfHeaders, ensureCsrfToken } from '../../features/auth/web';

// Application-owned Auth adapter and route placement for Blog.
const access = blogAccess('blog');

const blogWebHost: BlogWebHost = {
  csrf: {
    headers: (extra) => csrfHeaders(extra),
    ensureToken: () => ensureCsrfToken(),
  },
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
    meta: { module: 'blog' },
  },
  {
    path: '/manage/blog',
    name: 'blog-admin',
    component: BlogAdminPage,
    props: { host: blogWebHost },
    meta: { requiresAuth: true, requiresAccess: access.view, module: 'blog', nav: { label: 'Blog' } },
  },
] satisfies RouteRecordRaw[];
