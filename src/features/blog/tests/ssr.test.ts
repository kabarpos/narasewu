import { describe, expect, it } from 'vitest';
import { renderPublicRoute, type PublicDataLoader } from '../../../app/entry-server';
import type { BlogPost } from '../contract';

const post: BlogPost = {
  id: 'post-1',
  slug: 'hello-ssr',
  title: 'Hello SSR',
  excerpt: 'Rendered on the server',
  showExcerpt: true,
  body: [
    { type: 'paragraph', text: 'Server paragraph body.' },
    { type: 'heading', text: 'Section One' },
    { type: 'list', items: ['Alpha', 'Beta'] },
    { type: 'faq', question: 'What is SSR?', answer: 'Server-rendered HTML.' },
    { type: 'heading', text: 'Section Two' },
    { type: 'embed', url: 'https://www.youtube.com/watch?v=abc123XYZ', title: 'Demo video' },
  ],
  status: 'published',
  seoTitle: null,
  seoDescription: null,
  authorId: 'author-1',
  authorName: 'Jane Doe',
  coverMediaId: 'media-cover-1',
  coverUrl: '/api/media/media-cover-1/medium',
  coverAlt: 'Blue rectangle',
  sticky: false,
  categories: [{ id: 'cat-1', name: 'Tech', slug: 'tech' }],
  tags: [],
  revision: 1,
  publishedAt: 1_700_000_000,
  createdAt: 1_700_000_000,
  updatedAt: 1_700_000_000,
};

const relatedPost: BlogPost = {
  ...post,
  id: 'post-2',
  slug: 'related-ssr',
  title: 'Related SSR Post',
};

const settings: Record<string, unknown> = {
  'site.name': 'Nara Test',
  'seo.title': 'Nara Test — Home',
  'seo.description': 'Home description for tests',
  'site.language': 'id',
  'seo.og_image': '',
};

const loadData: PublicDataLoader = (routeName, slug, query) => {
  if (routeName === 'blog') {
    return { settings, posts: [post], page: query?.page ?? 1, totalPages: 2, categories: [] };
  }
  if (routeName === 'blog-category') {
    return slug === 'tech'
      ? { settings, posts: [post], page: query?.page ?? 1, totalPages: 1, archiveTitle: 'Tech' }
      : { settings, posts: [], page: query?.page ?? 1, totalPages: 1 };
  }
  if (routeName === 'blog-author') {
    return slug === 'author-1'
      ? { settings, posts: [post], page: query?.page ?? 1, totalPages: 1, archiveTitle: 'Jane Doe' }
      : { settings, posts: [], page: query?.page ?? 1, totalPages: 1 };
  }
  if (routeName === 'blog-post') {
    return slug === post.slug
      ? {
          settings,
          post,
          related: [relatedPost],
          comments: [
            {
              id: 'comment-1',
              parentId: null,
              authorName: 'Reader One',
              body: 'SSR comment body',
              createdAt: 1_700_000_100,
              replies: [],
            },
          ],
          previousPost: null,
          nextPost: { slug: relatedPost.slug, title: relatedPost.title },
        }
      : { settings, post: null };
  }
  return { settings };
};

describe('public SSR rendering', () => {
  it('renders the home page content and head on the server', async () => {
    const rendered = await renderPublicRoute('/', loadData);
    expect(rendered.ssr).toBe(true);
    expect(rendered.status).toBe(200);
    expect(rendered.html).toContain('<h1');
    expect(rendered.head).toContain('<title>Nara Test — Home</title>');
    expect(rendered.head).toContain('rel="canonical"');
    expect(rendered.head).toContain('application/ld+json');
    expect(rendered.lang).toBe('id');
  });

  it('renders a published post with article metadata and structured data', async () => {
    const rendered = await renderPublicRoute('/blog/hello-ssr', loadData);
    expect(rendered.ssr).toBe(true);
    expect(rendered.status).toBe(200);
    expect(rendered.html).toContain('Hello SSR');
    expect(rendered.html).toContain('Server paragraph body.');
    expect(rendered.html).toContain('>Section One</h2>');
    expect(rendered.html).toContain('By Jane Doe');
    expect(rendered.html).toContain('aria-label="Breadcrumb"');
    expect(rendered.html).toContain('What is SSR?');
    expect(rendered.head).toContain('<title>Hello SSR</title>');
    expect(rendered.head).toContain('/blog/hello-ssr"');
    expect(rendered.head).toContain('article:published_time');
    expect(rendered.head).toContain('BlogPosting');
    expect(rendered.head).toContain('FAQPage');
    expect(rendered.head).toContain('Jane Doe');
    expect(rendered.state.post?.slug).toBe('hello-ssr');
  });

  it('renders the blog index from prefetched posts', async () => {
    const rendered = await renderPublicRoute('/blog', loadData);
    expect(rendered.status).toBe(200);
    expect(rendered.html).toContain('Hello SSR');
    expect(rendered.state.posts).toHaveLength(1);
  });

  it('answers 404 with noindex for unknown posts and unknown paths', async () => {
    const missingPost = await renderPublicRoute('/blog/no-such-post', loadData);
    expect(missingPost.status).toBe(404);
    expect(missingPost.head).toContain('noindex');

    const missingPath = await renderPublicRoute('/definitely-not-here', loadData);
    expect(missingPath.status).toBe(404);
    expect(missingPath.html).toContain('Page');
  });

  it('renders category archives and paginated canonical URLs', async () => {
    const archive = await renderPublicRoute('/blog/category/tech', loadData);
    expect(archive.status).toBe(200);
    expect(archive.head).toContain('<title>Tech —');
    expect(archive.head).toContain('/blog/category/tech');
    expect(archive.state.archiveTitle).toBe('Tech');

    const missing = await renderPublicRoute('/blog/category/nope', loadData);
    expect(missing.status).toBe(404);

    const pageTwo = await renderPublicRoute('/blog?page=2', loadData);
    expect(pageTwo.head).toContain('/blog?page=2');
    expect(pageTwo.head).toContain('Page 2');
    expect(pageTwo.state.page).toBe(2);
  });

  it('renders table of contents, related posts, share links, and author schema on a post', async () => {
    const rendered = await renderPublicRoute('/blog/hello-ssr', loadData);
    expect(rendered.status).toBe(200);
    expect(rendered.html).toContain('Table of contents');
    expect(rendered.html).toContain('id="section-one-0"');
    expect(rendered.html).toContain('Related posts');
    expect(rendered.html).toContain('Related SSR Post');
    expect(rendered.html).toContain('Newer post');
    expect(rendered.html).toContain('WhatsApp');
    expect(rendered.html).toContain('youtube-nocookie.com/embed/abc123XYZ');
    expect(rendered.html).toContain('SSR comment body');
    expect(rendered.html).toContain('Leave a comment');
    expect(rendered.html).toContain('/authors/author-1');
    expect(rendered.head).toContain('/authors/author-1');
    expect(rendered.state.related?.[0]?.slug).toBe('related-ssr');
    expect(rendered.state.nextPost?.slug).toBe('related-ssr');
  });

  it('renders an author archive and answers 404 for unknown authors', async () => {
    const rendered = await renderPublicRoute('/authors/author-1', loadData);
    expect(rendered.status).toBe(200);
    expect(rendered.head).toContain('<title>Jane Doe —');
    expect(rendered.head).toContain('/authors/author-1');
    expect(rendered.html).toContain('Hello SSR');
    expect(rendered.state.archiveTitle).toBe('Jane Doe');

    const missing = await renderPublicRoute('/authors/nobody', loadData);
    expect(missing.status).toBe(404);
  });

  it('leaves authenticated routes to the SPA bundle', async () => {
    const rendered = await renderPublicRoute('/dashboard', loadData);
    expect(rendered.ssr).toBe(false);
  });
});
