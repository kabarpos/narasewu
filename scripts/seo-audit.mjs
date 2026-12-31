/**
 * Nara SEO audit (Fase 0 baseline gate).
 *
 * Boots the production server (node build/server.js, in-memory DB) on a free
 * port — or audits an external server with --base-url — then asserts the
 * 12-point SEO spec from docs/seo plan against raw HTTP responses. Every
 * check reads the HTML exactly as a non-JS crawler sees it: no rendering,
 * no browser. Exit 1 while any check fails, 0 when all pass, 2 on setup error.
 *
 * Usage:
 *   npm run build && node scripts/seo-audit.mjs
 *   node scripts/seo-audit.mjs --build            # rebuild first
 *   node scripts/seo-audit.mjs --base-url http://127.0.0.1:5555
 */
import { execFile, spawn } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import path from 'node:path';
import { promisify } from 'node:util';
import { gzipSync } from 'node:zlib';

const execFileAsync = promisify(execFile);
const projectRoot = process.cwd();
const STARTUP_TIMEOUT_MS = 60_000;
const EXPECTED_LANG = 'id';
const MIN_VISIBLE_TEXT = 200;
const MIN_TITLE_LENGTH = 10;
const MIN_DESCRIPTION_LENGTH = 30;

const args = process.argv.slice(2);
const baseUrlArg = args.includes('--base-url') ? args[args.indexOf('--base-url') + 1] : undefined;
const wantBuild = args.includes('--build');

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function findFreePort() {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address();
      if (!address || typeof address === 'string') {
        probe.close(() => reject(new Error('Could not determine a free port')));
        return;
      }
      probe.close((error) => (error ? reject(error) : resolve(address.port)));
    });
  });
}

let serverChild;
let serverOutput = '';

async function startProductionServer() {
  const port = await findFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  serverChild = spawn('node', ['build/server.js'], {
    cwd: projectRoot,
    env: {
      ...process.env,
      NODE_ENV: 'production',
      PORT: String(port),
      APP_URL: baseUrl,
      DB_FILE: ':memory:',
      LOG_LEVEL: 'warn',
      LOG_PRETTY: 'false',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  serverChild.stdout?.setEncoding('utf8');
  serverChild.stderr?.setEncoding('utf8');
  const collect = (chunk) => {
    serverOutput = (serverOutput + chunk).slice(-8192);
  };
  serverChild.stdout?.on('data', collect);
  serverChild.stderr?.on('data', collect);

  const deadline = Date.now() + STARTUP_TIMEOUT_MS;
  for (;;) {
    if (serverChild.exitCode !== null) {
      throw new Error(`Production server exited with code ${serverChild.exitCode}.\n${serverOutput}`);
    }
    try {
      const response = await fetch(`${baseUrl}/health`);
      if (response.status === 200) return baseUrl;
    } catch {
      // Still binding.
    }
    if (Date.now() > deadline) throw new Error(`Server did not answer /health within ${STARTUP_TIMEOUT_MS}ms.\n${serverOutput}`);
    await delay(50);
  }
}

async function stopProductionServer() {
  if (!serverChild || serverChild.exitCode !== null) return;
  const exited = new Promise((resolve) => serverChild.once('exit', resolve));
  serverChild.kill();
  const force = setTimeout(() => {
    try {
      serverChild.kill('SIGKILL');
    } catch {
      // Already gone.
    }
  }, 5000);
  force.unref();
  await exited;
  clearTimeout(force);
}

// --- HTML extraction helpers (regex only; server responses are Vue templates) ---

function tagStrings(html, tag) {
  return [...html.matchAll(new RegExp(`<${tag}\\b[^>]*>`, 'gi'))].map((match) => match[0]);
}

function attr(tag, name) {
  const match = new RegExp(`\\b${name}\\s*=\\s*["']([^"']*)["']`, 'i').exec(tag);
  return match?.[1] ?? '';
}

function metaContent(html, attrName, key) {
  for (const tag of tagStrings(html, 'meta')) {
    if (attr(tag, attrName).toLowerCase() === key.toLowerCase()) return attr(tag, 'content');
  }
  return '';
}

function canonicalHref(html) {
  for (const tag of tagStrings(html, 'link')) {
    if (attr(tag, 'rel').toLowerCase() === 'canonical') return attr(tag, 'href');
  }
  return '';
}

function pageTitle(html) {
  return /<title[^>]*>([^<]*)<\/title>/i.exec(html)?.[1]?.trim() ?? '';
}

function pageLang(html) {
  return /<html\b[^>]*\blang\s*=\s*["']([^"']*)["']/i.exec(html)?.[1] ?? '';
}

function visibleTextLength(html) {
  const text = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
  return text.length;
}

function jsonLdBlocks(html) {
  return [...html.matchAll(/<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)].map(
    (match) => match[1],
  );
}

function countMatches(html, pattern) {
  return [...html.matchAll(pattern)].length;
}

// --- Audit ---

const results = [];
function check(id, pass, detail) {
  results.push({ id, pass, detail });
}
function info(label, detail) {
  results.push({ id: label, pass: null, detail });
}

async function audit(baseUrl) {
  console.log(`SEO AUDIT base=${baseUrl} lang-expected=${EXPECTED_LANG}`);

  async function get(pathname) {
    const started = performance.now();
    const response = await fetch(`${baseUrl}${pathname}`);
    const body = await response.text();
    return {
      status: response.status,
      contentType: response.headers.get('content-type') ?? '',
      robotsTag: response.headers.get('x-robots-tag') ?? '',
      body,
      ms: Math.round(performance.now() - started),
    };
  }

  const home = await get('/');
  const unknownPath = await get('/path-yang-tidak-ada-xyz');
  const unknownSlug = await get('/blog/post-yang-tidak-ada-xyz');
  const robots = await get('/robots.txt');
  const sitemap = await get('/sitemap.xml');
  const dashboard = await get('/dashboard');

  const title = pageTitle(home.body);
  const description = metaContent(home.body, 'name', 'description');
  const ogTitle = metaContent(home.body, 'property', 'og:title');
  const ogDescription = metaContent(home.body, 'property', 'og:description');
  const canonical = canonicalHref(home.body);
  const lang = pageLang(home.body);
  const h1Count = countMatches(home.body, /<h1\b/gi);
  const anchors = countMatches(home.body, /<a\s/gi);
  const textLength = visibleTextLength(home.body);
  const ldBlocks = jsonLdBlocks(home.body);
  const ldValid = ldBlocks.filter((block) => {
    try {
      JSON.parse(block);
      return true;
    } catch {
      return false;
    }
  }).length;

  check('home-200-html', home.status === 200 && home.contentType.includes('text/html'),
    `status=${home.status} type=${home.contentType} bytes=${Buffer.byteLength(home.body)} ms=${home.ms}`);
  check('home-raw-content', h1Count >= 1 && textLength >= MIN_VISIBLE_TEXT && anchors >= 1,
    `h1=${h1Count} visibleTextChars=${textLength} anchors=${anchors} (need h1>=1, text>=${MIN_VISIBLE_TEXT}, anchors>=1 in raw HTML)`);
  check('home-title-specific', title.length >= MIN_TITLE_LENGTH,
    `title="${title}" length=${title.length} (need >=${MIN_TITLE_LENGTH}; generic shell title fails)`);
  check('meta-description', description.length >= MIN_DESCRIPTION_LENGTH,
    `description length=${description.length} (need >=${MIN_DESCRIPTION_LENGTH})`);
  check('og-title-description', ogTitle.length > 0 && ogDescription.length > 0,
    `og:title="${ogTitle}" og:description length=${ogDescription.length}`);
  check('canonical-absolute', /^https?:\/\//i.test(canonical),
    `canonical="${canonical}"`);
  check('lang-expected', lang.toLowerCase() === EXPECTED_LANG,
    `lang="${lang}" expected="${EXPECTED_LANG}"`);
  check('jsonld-valid', ldBlocks.length >= 1 && ldValid === ldBlocks.length,
    `blocks=${ldBlocks.length} validJson=${ldValid}`);

  const titles = new Map([
    ['/', title],
    ['/blog/post-yang-tidak-ada-xyz', pageTitle(unknownSlug.body)],
    ['/path-yang-tidak-ada-xyz', pageTitle(unknownPath.body)],
  ]);
  const unique = new Set(titles.values()).size === titles.size && [...titles.values()].every((value) => value.length > 0);
  check('unique-title-per-url', unique,
    [...titles.entries()].map(([url, value]) => `${url}="${value}"`).join(' '));

  check('unknown-path-404', unknownPath.status === 404,
    `GET /path-yang-tidak-ada-xyz status=${unknownPath.status} (soft-404 if 200)`);
  check('unknown-blog-slug-404', unknownSlug.status === 404,
    `GET /blog/post-yang-tidak-ada-xyz status=${unknownSlug.status}`);

  const robotsBody = robots.body.trim();
  check('robots-txt', robots.status === 200 && robots.contentType.includes('text/plain')
    && !robotsBody.startsWith('<') && /sitemap\s*:/i.test(robots.body),
    `status=${robots.status} type=${robots.contentType} hasSitemapLine=${/sitemap\s*:/i.test(robots.body)} startsHtml=${robotsBody.startsWith('<')}`);

  const sitemapBody = sitemap.body.trim();
  const locMatches = countMatches(sitemapBody, /<loc>\s*https?:\/\//gi);
  check('sitemap-xml', sitemap.status === 200 && sitemap.contentType.includes('xml')
    && (sitemapBody.startsWith('<?xml') || sitemapBody.startsWith('<urlset'))
    && locMatches >= 1,
    `status=${sitemap.status} type=${sitemap.contentType} absoluteLocs=${locMatches} startsXml=${sitemapBody.startsWith('<?xml') || sitemapBody.startsWith('<urlset')}`);

  check('app-area-noindex', /noindex/i.test(dashboard.robotsTag),
    `GET /dashboard x-robots-tag="${dashboard.robotsTag}" status=${dashboard.status}`);

  // Baseline metrics (informational; Fase 5 is measured against these).
  info('metric-home-response', `bytes=${Buffer.byteLength(home.body)} ms=${home.ms} (localhost, boot-warm)`);
  const assetsDir = path.join(projectRoot, 'build', 'client', 'assets');
  if (existsSync(assetsDir)) {
    const files = readdirSync(assetsDir)
      .filter((name) => /\.(js|css)$/.test(name))
      .map((name) => {
        const buffer = readFileSync(path.join(assetsDir, name));
        return { name, bytes: buffer.length, gzipBytes: gzipSync(buffer).length };
      })
      .sort((a, b) => b.bytes - a.bytes);
    const js = files.filter((file) => file.name.endsWith('.js'));
    const css = files.filter((file) => file.name.endsWith('.css'));
    const sum = (list, key) => list.reduce((total, file) => total + file[key], 0);
    info('metric-assets-js', `files=${js.length} bytes=${sum(js, 'bytes')} gzip=${sum(js, 'gzipBytes')} largest=${js[0] ? `${js[0].name}:${js[0].bytes}` : 'none'}`);
    info('metric-assets-css', `files=${css.length} bytes=${sum(css, 'bytes')} gzip=${sum(css, 'gzipBytes')} largest=${css[0] ? `${css[0].name}:${css[0].bytes}` : 'none'}`);
    const indexHtml = readFileSync(path.join(projectRoot, 'build', 'client', 'index.html'), 'utf8');
    const referenced = [...new Set([...indexHtml.matchAll(/(?:src|href)="\/assets\/([^"]+)"/g)].map((match) => match[1]))];
    const byName = new Map(files.map((file) => [file.name, file]));
    const initial = referenced
      .map((name) => byName.get(name))
      .filter((file) => file !== undefined);
    info(
      'metric-initial-assets',
      `refs=${referenced.length} jsBytes=${sum(initial.filter((f) => f.name.endsWith('.js')), 'bytes')} jsGzip=${sum(initial.filter((f) => f.name.endsWith('.js')), 'gzipBytes')} cssBytes=${sum(initial.filter((f) => f.name.endsWith('.css')), 'bytes')} cssGzip=${sum(initial.filter((f) => f.name.endsWith('.css')), 'gzipBytes')} (${initial.map((f) => f.name).join(', ')})`,
    );
  } else {
    info('metric-assets', 'build/client/assets not found — run npm run build');
  }
  info('metric-probe-statuses', `/=${home.status} unknown=${unknownPath.status} slug=${unknownSlug.status} robots=${robots.status} sitemap=${sitemap.status} dashboard=${dashboard.status}`);
}

async function main() {
  if (wantBuild) {
    // Spawn node directly, never npm.cmd: Node >=22 on Windows refuses to
    // spawn .cmd shims without a shell (EINVAL), which breaks this gate.
    console.log('Building production bundle…');
    await execFileAsync(process.execPath, ['--import', 'tsx', 'scripts/clean-build.ts'], {
      cwd: projectRoot,
      env: { ...process.env },
      maxBuffer: 16 * 1024 * 1024,
      stdio: 'inherit',
    });
    await execFileAsync(process.execPath, ['scripts/build.mjs'], {
      cwd: projectRoot,
      env: { ...process.env },
      maxBuffer: 16 * 1024 * 1024,
      stdio: 'inherit',
    });
  }
  if (!existsSync(path.join(projectRoot, 'build', 'server.js'))
    || !existsSync(path.join(projectRoot, 'build', 'client', 'index.html'))) {
    console.error('Production build missing (build/server.js or build/client/index.html). Run: npm run build');
    process.exit(2);
  }

  let baseUrl = baseUrlArg;
  try {
    if (!baseUrl) baseUrl = await startProductionServer();
    await audit(baseUrl);
  } finally {
    await stopProductionServer();
  }

  let failures = 0;
  for (const result of results) {
    if (result.pass === null) {
      console.log(`INFO ${result.id} — ${result.detail}`);
    } else {
      if (!result.pass) failures += 1;
      console.log(`${result.pass ? 'PASS' : 'FAIL'} ${result.id} — ${result.detail}`);
    }
  }
  const passes = results.filter((result) => result.pass === true).length;
  const counted = results.filter((result) => result.pass !== null).length;
  console.log(`SUMMARY pass=${passes} fail=${failures} of ${counted} checks`);
  process.exit(failures > 0 ? 1 : 0);
}

main().catch((error) => {
  console.error(`SEO audit setup failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(2);
});
