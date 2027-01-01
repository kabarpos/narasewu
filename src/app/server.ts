import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Context } from 'hono';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { compress } from 'hono/compress';
import { Hono } from 'hono';
import { MAINTENANCE, env } from '../shared/config';
import {
  apiBodyLimit,
  assertApiRoutesDeclareAccess,
  createRateLimiter,
  csrfProtection,
  declareRoutePolicies,
  routePolicyFor,
  securityHeaders,
} from '../shared/security';
import { Logger } from '../shared/logging';
import { closeEventStreams, createEventStream, EVENTS_PATH } from '../shared/realtime';
import { handleError } from './error-handler';
import { requestId, requestLifecycleLog } from './observability';
import {
  AUTH_ACTIVITY,
  AUTH_MAINTENANCE,
  AUTH_ROUTE_POLICIES,
  createAuthRoutes,
  createAccessRoutes,
  findAccountById,
  isAllowed,
  liveListener,
  passwordChangeGate,
  resetLoginThrottle,
  ROLES_ACTIVITY,
  syncDeclaredPermissions,
  syncDeclaredRoles,
} from '../features/auth';
import {
  declareMaintenance,
  discoverMigrations,
  getDatabase,
  getDatabasePath,
  migrate,
  optimizeDatabase,
  outstandingMigrations,
  scheduledBackupTask,
  startMaintenance,
  type MaintenanceHandle,
  type MigrationFile,
} from '../shared/database';
import composeUsersServer from './bindings/users.server';
import composeActivityServer, { createActivityRecorder } from './bindings/activity.server';
import composeSettingsServer from './bindings/settings.server';
import composeBlogServer from './bindings/blog.server';
import composeMediaServer from './bindings/media.server';
import { healthRoutes } from '../features/health';
import { publicPageCache } from './public-cache';
import type { PublicDataLoader, PublicRenderResult, renderPublicRoute } from './entry-server';
import { adjacentPosts, getPostBySlug, listApprovedCommentThreads, listCategories, listPosts, listRelatedPosts, listTags } from '../features/blog';
import { listPublicSettings } from '../features/settings';

const frontendBuildDirectory = resolve(process.cwd(), 'build', 'client');
const frontendIndex = join(frontendBuildDirectory, 'index.html');
const frontendBuildAvailable = existsSync(frontendIndex);

interface RequestPath {
  pathname: string;
  unsafe: boolean;
}

function requestPath(context: { req: { url: string } }): RequestPath {
  const rawPathname = new URL(context.req.url).pathname;
  try {
    const pathname = decodeURIComponent(rawPathname);
    return {
      pathname,
      unsafe:
        pathname.includes('\u0000') ||
        pathname.includes('\\') ||
        pathname.includes('//') ||
        /(?:^|\/)\.{1,2}(?:\/|$)/.test(pathname),
    };
  } catch {
    return { pathname: rawPathname, unsafe: true };
  }
}

function isReservedPath(pathname: string): boolean {
  return ['/api', '/health', '/ready'].some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

function isStaticRequest(pathname: string): boolean {
  if (
    pathname === '/assets' ||
    pathname.startsWith('/assets/') ||
    pathname === '/landing' ||
    pathname.startsWith('/landing/') ||
    pathname === '/nara.png'
  ) {
    return true;
  }

  const filename = pathname.slice(pathname.lastIndexOf('/') + 1);
  return filename.includes('.');
}

function cacheControl(pathname: string): string {
  if (pathname === '/' || pathname === '/index.html') return 'no-cache';
  if (pathname.startsWith('/assets/')) return 'public, max-age=31536000, immutable';
  return 'public, max-age=3600';
}

const staticHandler = frontendBuildAvailable
  ? serveStatic({ root: frontendBuildDirectory })
  : undefined;
const spaHandler = frontendBuildAvailable
  ? serveStatic({ root: frontendBuildDirectory, path: 'index.html' })
  : undefined;

const ssrPath = join(process.cwd(), 'build', 'ssr.js');
let ssrRenderPromise: Promise<typeof renderPublicRoute> | undefined;
let frontendTemplateCache: string | undefined;
let assetsCache: string[] | undefined;

// Public pages are lazy client chunks; their CSS ships separately and the
// server links it into the SSR HTML so first paint is styled, not FOUC.
const ROUTE_CSS_PREFIX: Record<string, string> = {
  home: 'HomePage-',
  blog: 'BlogIndexPage-',
  'blog-category': 'BlogIndexPage-',
  'blog-tag': 'BlogIndexPage-',
  'blog-author': 'BlogAuthorPage-',
  'blog-post': 'BlogPostPage-',
  'not-found': 'NotFoundPage-',
};

const maskHiddenExcerpt = <T extends { showExcerpt: boolean; excerpt: string }>(post: T): T =>
  post.showExcerpt ? post : { ...post, excerpt: '' };

const loadPublicData: PublicDataLoader = (routeName, slug, query) => {
  const settings = listPublicSettings() as Record<string, unknown>;
  const page = query?.page ?? 1;
  if (routeName === 'blog') {
    const result = listPosts({ page, limit: 12, status: 'published', q: query?.q || undefined });
    return {
      settings,
      posts: result.posts.map(maskHiddenExcerpt),
      page,
      totalPages: Math.max(1, Math.ceil(result.total / 12)),
      categories: listCategories(true),
    };
  }
  if (routeName === 'blog-category' && query?.categorySlug) {
    const category = listCategories(false).find((entry) => entry.slug === query.categorySlug);
    if (!category) return { settings, posts: [], page, totalPages: 1 };
    const result = listPosts({ page, limit: 12, status: 'published', categorySlug: query.categorySlug });
    return {
      settings,
      posts: result.posts.map(maskHiddenExcerpt),
      page,
      totalPages: Math.max(1, Math.ceil(result.total / 12)),
      archiveTitle: category.name,
    };
  }
  if (routeName === 'blog-tag' && query?.tagSlug) {
    const tag = listTags(false).find((entry) => entry.slug === query.tagSlug);
    if (!tag) return { settings, posts: [], page, totalPages: 1 };
    const result = listPosts({ page, limit: 12, status: 'published', tagSlug: query.tagSlug });
    return {
      settings,
      posts: result.posts.map(maskHiddenExcerpt),
      page,
      totalPages: Math.max(1, Math.ceil(result.total / 12)),
      archiveTitle: tag.name,
    };
  }
  if (routeName === 'blog-author' && slug) {
    const author = findAccountById(slug);
    if (!author) return { settings, posts: [], page, totalPages: 1 };
    const result = listPosts({ page, limit: 12, status: 'published', authorId: slug });
    return {
      settings,
      posts: result.posts.map(maskHiddenExcerpt),
      page,
      totalPages: Math.max(1, Math.ceil(result.total / 12)),
      archiveTitle: author.name,
    };
  }
  if (routeName === 'blog-post' && slug) {
    const post = getPostBySlug(slug);
    if (!post) return { settings, post: null };
    const enriched = { ...maskHiddenExcerpt(post), authorName: findAccountById(post.authorId)?.name ?? null };
    if (post.status !== 'published') return { settings, post: enriched };
    const adjacent = adjacentPosts(post);
    return {
      settings,
      post: enriched,
      comments: listApprovedCommentThreads(post.id),
      related: listRelatedPosts(post),
      previousPost: adjacent.previous ? { slug: adjacent.previous.slug, title: adjacent.previous.title } : null,
      nextPost: adjacent.next ? { slug: adjacent.next.slug, title: adjacent.next.title } : null,
    };
  }
  return { settings };
};

async function publicPageResponse(context: Context, pathname: string, url: string): Promise<Response | undefined> {
  if (!existsSync(ssrPath)) return undefined;
  const cached = publicPageCache.get(pathname);
  if (cached) {
    if (context.req.header('if-none-match') === cached.etag) {
      return context.body(null, 304, { ETag: cached.etag });
    }
    return context.body(cached.body, cached.status as 200 | 404, {
      ETag: cached.etag,
      'Cache-Control': 'public, max-age=60',
      'Content-Type': 'text/html; charset=utf-8',
    });
  }
  let rendered: PublicRenderResult;
  try {
    ssrRenderPromise ??= import(/* @vite-ignore */ pathToFileURL(ssrPath).href).then((module) => module.renderPublicRoute);
    const requestUrl = new URL(url);
    const blogPath = requestUrl.pathname === '/blog' || requestUrl.pathname.startsWith('/blog/');
    const blogDisabled = blogPath && listPublicSettings()['modules.blog_enabled'] === false;
    const pathToRender = blogDisabled ? '/__nara-module-disabled__' : `${requestUrl.pathname}${requestUrl.search}`;
    rendered = await (await ssrRenderPromise)(pathToRender, loadPublicData);
  } catch (error) {
    Logger.error('Public SSR render failed; falling back to the SPA shell', { err: error });
    return undefined;
  }
  if (!rendered.ssr) return undefined;
  frontendTemplateCache ??= readFileSync(frontendIndex, 'utf8');
  const stateScript =
    Object.keys(rendered.state).length > 0
      ? `<script>window.__NARA_SSR__=${JSON.stringify(rendered.state).replace(/</g, '\\u003c')}</script>`
      : '';
  let body = frontendTemplateCache.replace(/<title[^>]*>[\s\S]*?<\/title>/i, '');
  body = body.replace(/<html[^>]*\blang="[^"]*"/, () => `<html lang="${rendered.lang}"`);
  body = body.replace('<!--app-head-->', () => `${rendered.head}\n    ${stateScript}`);
  body = body.replace('<div id="app"></div>', () => `<div id="app" data-server-rendered="true">${rendered.html}</div>`);
  const cssPrefix = ROUTE_CSS_PREFIX[rendered.route];
  if (cssPrefix) {
    assetsCache ??= readdirSync(join(frontendBuildDirectory, 'assets'));
    const cssFile = assetsCache.find((name) => name.startsWith(cssPrefix) && name.endsWith('.css'));
    if (cssFile) {
      body = body.replace('</head>', () => `  <link rel="stylesheet" href="/assets/${cssFile}">\n</head>`);
    }
  }
  const etag = `"${createHash('sha256').update(body).digest('hex').slice(0, 16)}"`;
  if (rendered.status === 200) {
    publicPageCache.set(pathname, { body, status: rendered.status, etag });
  }
  if (context.req.header('if-none-match') === etag) {
    return context.body(null, 304, { ETag: etag });
  }
  return context.body(body, rendered.status as 200 | 404, {
    ETag: etag,
    'Cache-Control': rendered.status === 200 ? 'public, max-age=60' : 'no-store',
    'Content-Type': 'text/html; charset=utf-8',
  });
}

export const app = new Hono();
// Feature routers declare their sensitive routes and body budgets where they
// are mounted; the middleware below reads those declarations per request.
const routePolicy = routePolicyFor(app);

const isProductionServer = env.NODE_ENV === 'production';

// The decoded path Hono routes on: /%61pi/... reaches the same handlers.
function isApiRequest(context: { req: { path: string } }): boolean {
  return context.req.path.startsWith('/api/');
}

// Auth-specific lockout lives inside the Auth Feature; everything here applies
// uniformly. Cheap request rejection runs before any body streaming so rate-limited or CSRF-invalid
// callers cannot make the server inspect up to the full request-body budget.
const globalRateLimiter = createRateLimiter({
  maxRequests: env.RATE_LIMIT_MAX,
  windowMs: env.RATE_LIMIT_WINDOW_MS,
  name: 'global',
  skip: (context) => !isApiRequest(context),
});

// One shared bucket for every route a Feature declares sensitive.
const sensitiveRateLimiter = createRateLimiter({
  maxRequests: env.AUTH_RATE_LIMIT_MAX,
  windowMs: env.AUTH_RATE_LIMIT_WINDOW_MS,
  name: 'sensitive',
  skip: (context) => !routePolicy.isSensitive(context),
});

/** Deterministic test reset: clears limiter buckets and login lockout state. */
export function resetSecurityState(): void {
  globalRateLimiter.reset();
  sensitiveRateLimiter.reset();
  resetLoginThrottle();
}

app.onError(handleError);

// Request lifecycle runs outermost so the request ID is stashed before any
// security middleware can reject (401/403/404/413/429 all carry it) and the
// completion event covers the full pipeline. Health/readiness
// keep IDs but stay out of normal logs. Compression follows: it only touches
// compressible types above its threshold and never alters security headers.
app.use('*', requestId());
app.use('*', requestLifecycleLog());
app.use('*', securityHeaders({ isProduction: isProductionServer }));

// App/auth surfaces stay out of indexes even when a URL is linked publicly.
// Keep this list in sync with the requiresAuth/guestOnly routes in router.ts;
// the server bundle cannot import the router UI graph to read them.
const APP_ONLY_PATHS = [
  '/dashboard',
  '/profile',
  '/users',
  '/roles',
  '/activity',
  '/settings',
  '/security',
  '/manage',
  '/change-password',
  '/login',
  '/register',
];
app.use('*', async (context, next) => {
  const path = context.req.path;
  if (APP_ONLY_PATHS.some((prefix) => path === prefix || path.startsWith(`${prefix}/`))) {
    context.header('X-Robots-Tag', 'noindex');
  }
  await next();
});
app.use('*', compress());

// A reverse proxy makes every request arrive from the proxy's own address.
// Until the operator says the proxy can be trusted, all visitors then spend
// one rate limit and trip one sign-in lockout, which is easy to miss: say so
// the first time a forwarded request shows up.
let warnedOfUntrustedProxy = false;
app.use('*', async (context, next) => {
  if (!warnedOfUntrustedProxy && env.TRUST_PROXY !== 'true' && context.req.header('x-forwarded-for')) {
    warnedOfUntrustedProxy = true;
    Logger.warn(
      'Requests arrive through a reverse proxy, but TRUST_PROXY is not "true": every visitor shares one rate limit and one sign-in lockout. If the application is reachable only through the proxy, set TRUST_PROXY=true.',
    );
  }
  await next();
});

app.use('*', globalRateLimiter.middleware);
app.use('*', sensitiveRateLimiter.middleware);
app.use('*', csrfProtection({ isProduction: isProductionServer }));
// Auth decides which of its own routes stay reachable; the prefix matches its mount below.
app.use('/api/*', passwordChangeGate('/api/auth'));
// Every state-changing /api/* request is bounded by MAX_JSON_BODY_BYTES
// regardless of declared Content-Type, unless its route declared a budget.
app.use('*', apiBodyLimit({ jsonMaxBytes: env.MAX_JSON_BODY_BYTES, routeBudget: routePolicy.bodyBudget }));

app.route('/health', healthRoutes);
// Feature migration files do not change while the process runs, so they are
// discovered once; each probe is then a single read-only ledger query.
let expectedMigrations: MigrationFile[] | undefined;
let lastReadinessProblem: string | undefined;

function reportReadiness(problem: string | undefined, data?: Record<string, unknown>): void {
  // Probes repeat every few seconds; log only when the reason changes.
  if (problem !== undefined && problem !== lastReadinessProblem) Logger.warn('Database not ready', data);
  lastReadinessProblem = problem;
}

/**
 * Ready when every Feature's migrations are recorded with matching checksums.
 * A connection-level SELECT 1 can succeed on an unmigrated database; the
 * expected set comes from the Feature migration directories, so a new Feature
 * or migration is covered without editing this file.
 */
export function databaseReady(database: ReturnType<typeof getDatabase> = getDatabase()): boolean {
  try {
    expectedMigrations ??= discoverMigrations();
    const outstanding = outstandingMigrations(database, expectedMigrations).map((migration) => ({
      feature: migration.feature,
      migration: migration.name,
    }));
    if (outstanding.length === 0) {
      reportReadiness(undefined);
      return true;
    }
    reportReadiness(JSON.stringify(outstanding), { outstanding });
    return false;
  } catch (error) {
    const err = error instanceof Error ? error : new Error(String(error));
    reportReadiness(`error:${err.message}`, { err });
    return false;
  }
}

app.get('/ready', (context) => {
  return databaseReady()
    ? context.json({ status: 'ok' })
    : context.json({ status: 'error' }, 503);
});

const publicBaseUrl = env.APP_URL.replace(/\/+$/, '');

app.get('/robots.txt', (context) => {
  const body = [
    'User-agent: *',
    'Allow: /',
    'Disallow: /api/',
    'Disallow: /dashboard',
    'Disallow: /profile',
    'Disallow: /roles',
    'Disallow: /security',
    'Disallow: /change-password',
    `Sitemap: ${publicBaseUrl}/sitemap.xml`,
    '',
  ].join('\n');
  return context.text(body);
});

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

app.get('/sitemap.xml', (context) => {
  const blogEnabled = listPublicSettings()['modules.blog_enabled'] !== false;
  const posts = blogEnabled ? listPosts({ page: 1, limit: 1000, status: 'published' }).posts : [];
  const urls = [
    `  <url><loc>${escapeXml(`${publicBaseUrl}/`)}</loc></url>`,
    ...(blogEnabled ? [`  <url><loc>${escapeXml(`${publicBaseUrl}/blog`)}</loc></url>`] : []),
    ...posts.map(
      (post) =>
        `  <url><loc>${escapeXml(`${publicBaseUrl}/blog/${post.slug}`)}</loc><lastmod>${new Date(post.updatedAt * 1000).toISOString()}</lastmod></url>`,
    ),
    ...(blogEnabled
      ? [
          ...listCategories(true).map((category) => `  <url><loc>${escapeXml(`${publicBaseUrl}/blog/category/${category.slug}`)}</loc></url>`),
          ...listTags(true).map((tag) => `  <url><loc>${escapeXml(`${publicBaseUrl}/blog/tag/${tag.slug}`)}</loc></url>`),
        ]
      : []),
  ];
  const body = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`;
  return context.text(body, 200, { 'Content-Type': 'application/xml; charset=utf-8' });
});

app.get('/feed.xml', (context) => {
  const settings = listPublicSettings() as Record<string, unknown>;
  const siteName = typeof settings['site.name'] === 'string' ? settings['site.name'] : 'Nara';
  const description = typeof settings['seo.description'] === 'string' ? settings['seo.description'] : '';
  const language = typeof settings['site.language'] === 'string' ? settings['site.language'] : 'id';
  const posts =
    listPublicSettings()['modules.blog_enabled'] === false
      ? []
      : listPosts({ page: 1, limit: 20, status: 'published' }).posts;
  const items = posts
    .map((post) => {
      const link = `${publicBaseUrl}/blog/${post.slug}`;
      const published = new Date((post.publishedAt ?? post.updatedAt) * 1000).toUTCString();
      return [
        '    <item>',
        `      <title>${escapeXml(post.title)}</title>`,
        `      <link>${escapeXml(link)}</link>`,
        `      <guid isPermaLink="true">${escapeXml(link)}</guid>`,
        `      <pubDate>${published}</pubDate>`,
        `      <description>${escapeXml(post.showExcerpt ? post.excerpt : description)}</description>`,
        ...post.categories.map((category) => `      <category>${escapeXml(category.name)}</category>`),
        '    </item>',
      ].join('\n');
    })
    .join('\n');
  const body = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0">',
    '  <channel>',
    `    <title>${escapeXml(siteName)} Blog</title>`,
    `    <link>${escapeXml(`${publicBaseUrl}/blog`)}</link>`,
    `    <description>${escapeXml(description)}</description>`,
    `    <language>${escapeXml(language)}</language>`,
    items,
    '  </channel>',
    '</rss>',
    '',
  ].join('\n');
  return context.text(body, 200, { 'Content-Type': 'application/rss+xml; charset=utf-8' });
});

app.get('/llms.txt', (context) => {
  const settings = listPublicSettings() as Record<string, unknown>;
  const siteName = typeof settings['site.name'] === 'string' ? settings['site.name'] : 'Nara';
  const description = typeof settings['seo.description'] === 'string' ? settings['seo.description'] : '';
  const blogEnabled = listPublicSettings()['modules.blog_enabled'] !== false;
  const posts = blogEnabled ? listPosts({ page: 1, limit: 50, status: 'published' }).posts : [];
  const lines = [
    `# ${siteName}`,
    '',
    `> ${description}`,
    '',
    ...(blogEnabled ? ['## Blog', '', ...posts.map((post) => `- [${post.title}](${publicBaseUrl}/blog/${post.slug}): ${post.excerpt}`)] : []),
    '',
  ];
  return context.text(lines.join('\n'));
});

if (staticHandler) {
  app.use('*', async (context, next) => {
    const requested = requestPath(context);
    if (requested.unsafe) {
      context.header('Cache-Control', 'no-store');
      return context.notFound();
    }
    if (isReservedPath(requested.pathname)) return next();
    // Public pages render on the server before the static shell can claim
    // index.html; app routes answer ssr:false here and fall through to it.
    if (context.req.method === 'GET' && !isStaticRequest(requested.pathname)) {
      const page = await publicPageResponse(context, requested.pathname, context.req.url);
      if (page) return page;
    }
    context.header('Cache-Control', cacheControl(requested.pathname));
    return staticHandler(context, next);
  });
}

declareRoutePolicies(app, '/api/auth', AUTH_ROUTE_POLICIES);
declareMaintenance('auth', AUTH_MAINTENANCE);
// Auth and Users declare what they report; Activity records it best-effort.
const activity = createActivityRecorder((error) => {
  Logger.error('Failed to record application activity', error);
});
app.route('/api/auth', createAuthRoutes(activity.declare('auth', AUTH_ACTIVITY)));
// While the blog module is off, its permission group leaves the Roles
// catalog too (the routes already answer MODULE_DISABLED); toggling the
// setting back on restores the group on the next request.
const rolesApp = new Hono();
rolesApp.use('*', async (context, next) => {
  await next();
  if (context.req.path !== '/api/roles/permissions' || listPublicSettings()['modules.blog_enabled'] !== false || context.res.status !== 200) {
    return;
  }
  const payload = (await context.res.clone().json().catch(() => null)) as {
    success?: boolean;
    data?: Record<string, unknown>;
  } | null;
  if (!payload?.success || !payload.data || typeof payload.data !== 'object') return;
  const { blog: _blog, ...rest } = payload.data;
  context.res = context.json({ ...payload, data: rest });
});
rolesApp.route('/', createAccessRoutes(activity.declare('roles', ROLES_ACTIVITY)));
app.route('/api/roles', rolesApp);
composeUsersServer(app, { activity });
composeActivityServer(app);
composeSettingsServer(app);
composeBlogServer(app, activity);
composeMediaServer(app, activity);
// Live updates for signed-in browsers; Auth decides who is listening and
// whether they meet a topic's rule, as it does for every guarded route.
app.get(
  EVENTS_PATH,
  createEventStream({ resolve: liveListener, allows: (listener, rule) => isAllowed(listener.userId, rule) }),
);

app.get('*', async (context, next) => {
  const requested = requestPath(context);
  if (requested.unsafe || isReservedPath(requested.pathname)) {
    context.header('Cache-Control', 'no-store');
    return context.notFound();
  }
  if (isStaticRequest(requested.pathname)) {
    context.header('Cache-Control', 'no-store');
    return context.notFound();
  }
  if (!spaHandler) {
    return context.text(
      'Production frontend build is unavailable. Run npm run build before npm start.',
      503,
    );
  }
  if (frontendBuildAvailable) {
    const page = await publicPageResponse(context, requested.pathname, context.req.url);
    if (page) return page;
  }
  context.header('Cache-Control', 'no-cache');
  return spaHandler(context, next);
});

function ensureProductionFrontend(): void {
  if (env.NODE_ENV === 'production' && !existsSync(frontendIndex)) {
    throw new Error(
      `Production frontend build is missing at ${frontendIndex}. Run npm run build before npm start.`,
    );
  }
}

export interface RuntimeHandle {
  stop: () => void;
}

// The application's own upkeep: SQLite refreshes its query planner statistics,
// and a database kept in a file is backed up on the configured interval.
const backsUpDatabase = env.DB_BACKUP_INTERVAL_HOURS > 0 && getDatabasePath() !== ':memory:';
declareMaintenance('database', [
  {
    name: 'optimize',
    everyMs: MAINTENANCE.INTERVAL_MS,
    run: () => {
      optimizeDatabase();
    },
  },
  ...(backsUpDatabase
    ? [
        scheduledBackupTask({
          connection: getDatabase,
          directory: resolve(process.cwd(), env.DB_BACKUP_DIR),
          everyMs: env.DB_BACKUP_INTERVAL_HOURS * 60 * 60 * 1000,
          keep: env.DB_BACKUP_KEEP,
        }),
      ]
    : []),
]);

let maintenance: MaintenanceHandle | undefined;

/**
 * Runs the maintenance Features declared while the app was composed: once
 * now, then on each task's interval. A failing task is logged and retried
 * on its next run; it never stops the server. Timers never keep the process
 * alive, and none exist until this is called.
 */
export function startApplicationMaintenance(options?: { intervalMs?: number; now?: number }): RuntimeHandle {
  stopApplicationMaintenance();
  maintenance = startMaintenance({
    ...options,
    onResult: ({ feature, task, details }) => Logger.info('Maintenance ran', { feature, task, ...details }),
    onFailure: ({ feature, task, error }) => Logger.error('Maintenance failed', { err: error, feature, task }),
  });
  return { stop: stopApplicationMaintenance };
}

export function stopApplicationMaintenance(): void {
  maintenance?.stop();
  maintenance = undefined;
}

export function stopApplicationRuntime(): void {
  stopApplicationMaintenance();
  closeEventStreams();
}

export function initializeApplicationRuntime(): RuntimeHandle {
  // An API route that forgot its guard would answer anyone; refuse to start instead.
  assertApiRoutesDeclareAccess(app);
  const migrationResult = migrate();
  Logger.info('Database migrations ready', {
    applied: migrationResult.applied,
    skipped: migrationResult.skipped,
  });
  // Feature bindings declared their permissions while composing the app above.
  const permissions = syncDeclaredPermissions();
  Logger.info('Permissions ready', { inserted: permissions.inserted, updated: permissions.updated });
  // Roles declared with declareRoles may name any of those permissions.
  const roles = syncDeclaredRoles();
  Logger.info('Roles ready', { created: roles.created });
  startApplicationMaintenance();
  return { stop: stopApplicationRuntime };
}

export function startServer(port = env.PORT, hostname = env.HOST) {
  try {
    ensureProductionFrontend();
    initializeApplicationRuntime();
    const server = serve(
      {
        fetch: app.fetch,
        port,
        // Without a hostname Node listens on every address of the machine.
        ...(hostname ? { hostname } : {}),
      },
      (info) => {
        Logger.info(`Browser/API: ${env.APP_URL}`, {
          appUrl: env.APP_URL,
          browserUrl: env.APP_URL,
          port: info.port,
        });
      },
    );

    server.on('error', (error: Error) => {
      stopApplicationRuntime();
      Logger.fatal('Nara server error', error);
    });
    server.on('close', () => {
      stopApplicationRuntime();
    });

    return server;
  } catch (error) {
    Logger.error(
      'Nara failed to start',
      error instanceof Error ? error : { error: String(error) },
    );
    throw error;
  }
}
