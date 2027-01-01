/**
 * Public-route SSR entry (built to build/ssr.js by scripts/build.mjs).
 *
 * Renders only public routes (home, blog index/post, and the catch-all 404).
 * App/auth routes answer `{ ssr: false }` and the server falls back to the
 * SPA bundle, so authenticated UI stays client-only exactly as before.
 */
import { createSSRApp } from 'vue';
import { renderToString } from 'vue/server-renderer';
import App from './App.vue';
import { createAppRouter } from './router';
import {
  blogPostingJsonLd,
  breadcrumbJsonLd,
  buildHeadTags,
  faqJsonLd,
  websiteJsonLd,
  type SeoHeadInput,
} from './seo';
import { env } from '../shared/config';
import type { BlogBlock, BlogCategory, BlogPost, BlogPublicComment } from '../features/blog';
import type { BlogSsrState } from '../features/blog/web';

/**
 * Data for one public route, loaded by the server process. The loader is
 * injected (not imported) because the SSR bundle must not open its own
 * database connection: the server bundle owns the shared SQLite handle and
 * the in-process cache invalidation built on it.
 */
export interface PostNavRef {
  slug: string;
  title: string;
}

export interface PublicRouteData {
  settings: Record<string, unknown>;
  posts?: BlogPost[];
  post?: BlogPost | null;
  page?: number;
  totalPages?: number;
  archiveTitle?: string;
  categories?: BlogCategory[];
  related?: BlogPost[];
  previousPost?: PostNavRef | null;
  nextPost?: PostNavRef | null;
  comments?: BlogPublicComment[];
}

export interface PublicRouteQuery {
  page: number;
  categorySlug?: string;
  tagSlug?: string;
  q?: string;
}

export type PublicDataLoader = (routeName: string, slug?: string, query?: PublicRouteQuery) => PublicRouteData;

export interface PublicRenderResult {
  ssr: boolean;
  status: number;
  html: string;
  head: string;
  lang: string;
  state: BlogSsrState;
  route: string;
}

const baseUrl = env.APP_URL.replace(/\/+$/, '');

function textSetting(settings: Record<string, unknown>, key: string, fallback: string): string {
  const value = settings[key];
  return typeof value === 'string' && value.trim() ? value : fallback;
}

export async function renderPublicRoute(url: string, loadData: PublicDataLoader): Promise<PublicRenderResult> {
  const router = createAppRouter(true);
  const app = createSSRApp(App);
  app.use(router);
  const resolved = router.resolve(url);
  if (resolved.meta.requiresAuth || resolved.meta.guestOnly || resolved.meta.standaloneAuth) {
    return { ssr: false, status: 200, html: '', head: '', lang: 'id', state: {}, route: '' };
  }
  await router.push(url);
  await router.isReady();

  const route = router.currentRoute.value;
  if (route.meta.requiresAuth || route.meta.guestOnly || route.meta.standaloneAuth) {
    return { ssr: false, status: 200, html: '', head: '', lang: 'id', state: {}, route: '' };
  }

  const pageParam = Number(route.query.page);
  const page = Number.isInteger(pageParam) && pageParam > 0 ? pageParam : 1;
  const slugForLoader =
    route.name === 'blog-post' ||
    route.name === 'blog-category' ||
    route.name === 'blog-tag' ||
    route.name === 'blog-author'
      ? String(route.params.slug ?? route.params.authorId ?? '')
      : undefined;
  const searchQuery = typeof route.query.q === 'string' && route.query.q.trim() ? route.query.q.trim() : '';
  const data = loadData(String(route.name ?? ''), slugForLoader, {
    page,
    categorySlug: route.name === 'blog-category' ? slugForLoader : undefined,
    tagSlug: route.name === 'blog-tag' ? slugForLoader : undefined,
    q: searchQuery || undefined,
  });
  const settings = data.settings;
  const siteName = textSetting(settings, 'site.name', 'Nara');
  const seoDescription = textSetting(settings, 'seo.description', '');
  const ogImage = textSetting(settings, 'seo.og_image', '');
  const language = textSetting(settings, 'site.language', 'id');
  const lang = language === 'en' || language === 'id' ? language : 'id';
  const state: BlogSsrState = {};
  let status = 200;
  let head: SeoHeadInput;

  if (route.name === 'blog') {
    state.posts = data.posts ?? [];
    state.page = data.page ?? page;
    state.totalPages = data.totalPages ?? 1;
    state.categories = data.categories ?? [];
    head = {
      title: page > 1 ? `${siteName} Blog — Page ${page}` : `${siteName} Blog`,
      description: seoDescription,
      canonical: page > 1 ? `${baseUrl}/blog?page=${page}` : `${baseUrl}/blog`,
      robots: searchQuery ? 'noindex' : undefined,
      lang,
      ogImage: ogImage || undefined,
      jsonLd: [
        websiteJsonLd(siteName, `${baseUrl}/`, lang),
        breadcrumbJsonLd([
          { name: siteName, url: `${baseUrl}/` },
          { name: 'Blog', url: `${baseUrl}/blog` },
        ]),
      ],
    };
  } else if (route.name === 'blog-category' || route.name === 'blog-tag') {
    const isCategory = route.name === 'blog-category';
    if (!data.archiveTitle) {
      status = 404;
      head = {
        title: `Page not found — ${siteName}`,
        description: seoDescription,
        lang,
        robots: 'noindex',
      };
    } else {
      state.posts = data.posts ?? [];
      state.archiveTitle = data.archiveTitle;
      state.page = data.page ?? page;
      state.totalPages = data.totalPages ?? 1;
      const archiveBase = isCategory
        ? `${baseUrl}/blog/category/${slugForLoader}`
        : `${baseUrl}/blog/tag/${slugForLoader}`;
      head = {
        title: `${data.archiveTitle} — ${siteName} Blog${page > 1 ? ` — Page ${page}` : ''}`,
        description: seoDescription,
        canonical: page > 1 ? `${archiveBase}?page=${page}` : archiveBase,
        lang,
        ogImage: ogImage || undefined,
        jsonLd: [
          websiteJsonLd(siteName, `${baseUrl}/`, lang),
          breadcrumbJsonLd([
            { name: siteName, url: `${baseUrl}/` },
            { name: 'Blog', url: `${baseUrl}/blog` },
            { name: data.archiveTitle, url: archiveBase },
          ]),
        ],
      };
    }
  } else if (route.name === 'blog-author') {
    if (!data.archiveTitle) {
      status = 404;
      head = {
        title: `Page not found — ${siteName}`,
        description: seoDescription,
        lang,
        robots: 'noindex',
      };
    } else {
      state.posts = data.posts ?? [];
      state.archiveTitle = data.archiveTitle;
      state.page = data.page ?? page;
      state.totalPages = data.totalPages ?? 1;
      const authorBase = `${baseUrl}/authors/${slugForLoader}`;
      head = {
        title: `${data.archiveTitle} — ${siteName} Blog${page > 1 ? ` — Page ${page}` : ''}`,
        description: seoDescription,
        canonical: page > 1 ? `${authorBase}?page=${page}` : authorBase,
        lang,
        ogImage: ogImage || undefined,
        jsonLd: [
          websiteJsonLd(siteName, `${baseUrl}/`, lang),
          breadcrumbJsonLd([
            { name: siteName, url: `${baseUrl}/` },
            { name: 'Blog', url: `${baseUrl}/blog` },
            { name: data.archiveTitle, url: authorBase },
          ]),
        ],
      };
    }
  } else if (route.name === 'blog-post') {
    const post = data.post ?? undefined;
    if (post && post.status === 'published') {
      state.post = post;
      state.related = data.related ?? [];
      state.previousPost = data.previousPost ?? null;
      state.nextPost = data.nextPost ?? null;
      state.comments = data.comments ?? [];
      const faqs = post.body.filter((block): block is Extract<BlogBlock, { type: 'faq' }> => block.type === 'faq');
      const canonical = `${baseUrl}/blog/${post.slug}`;
      head = {
        title: post.seoTitle ?? post.title,
        description: post.seoDescription || post.excerpt || seoDescription,
        canonical,
        lang,
        ogType: 'article',
        ogImage: post.coverUrl ?? (ogImage || undefined),
        publishedAt: post.publishedAt,
        jsonLd: [
          blogPostingJsonLd({
            headline: post.title,
            description: post.seoDescription || post.excerpt || seoDescription,
            canonical,
            publisherName: siteName,
            inLanguage: lang,
            datePublished: post.publishedAt ? new Date(post.publishedAt * 1000).toISOString() : null,
            dateModified: new Date(post.updatedAt * 1000).toISOString(),
            authorName: post.authorName,
            authorUrl: `${baseUrl}/authors/${post.authorId}`,
          }),
          ...(faqs.length > 0 ? [faqJsonLd(faqs)] : []),
          breadcrumbJsonLd([
            { name: siteName, url: `${baseUrl}/` },
            { name: 'Blog', url: `${baseUrl}/blog` },
            { name: post.title, url: canonical },
          ]),
        ],
      };
    } else {
      state.postError = 'Post not found';
      status = 404;
      head = {
        title: `Post not found — ${siteName}`,
        description: seoDescription,
        lang,
        robots: 'noindex',
      };
    }
  } else if (route.name === 'home') {
    head = {
      title: textSetting(settings, 'seo.title', siteName),
      description: seoDescription,
      canonical: `${baseUrl}/`,
      lang,
      ogImage: ogImage || undefined,
      jsonLd: [websiteJsonLd(siteName, `${baseUrl}/`, lang)],
    };
  } else {
    status = 404;
    head = {
      title: `Page not found — ${siteName}`,
      description: seoDescription,
      lang,
      robots: 'noindex',
    };
  }

  const html = await renderToString(app, state);
  return { ssr: true, status, html, head: buildHeadTags(head, baseUrl), lang, state, route: String(route.name ?? '') };
}
