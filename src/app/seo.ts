/**
 * Server-side <head> generation for public routes (Fase 3).
 *
 * The SPA shell carries only interim static defaults; every public URL gets
 * its real title, description, canonical, Open Graph tags, and JSON-LD here,
 * injected into the HTML response before any JavaScript runs.
 */

export interface SeoHeadInput {
  title: string;
  description: string;
  /** Absolute canonical URL; omitted for noindex/error pages. */
  canonical?: string;
  /** Values from the public settings (e.g. `id`, `en`). */
  lang: string;
  robots?: string;
  ogType?: 'website' | 'article';
  /** Site-relative (`/og.png`) or absolute; absolutized against `baseUrl`. */
  ogImage?: string;
  /** Epoch seconds; rendered as article:published_time for blog posts. */
  publishedAt?: number | null;
  jsonLd?: unknown[];
}

function escapeText(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function escapeAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function absoluteUrl(baseUrl: string, value: string): string {
  if (/^https?:\/\//i.test(value)) return value;
  const base = baseUrl.replace(/\/+$/, '');
  return value.startsWith('/') ? `${base}${value}` : `${base}/${value}`;
}

export function buildHeadTags(input: SeoHeadInput, baseUrl: string): string {
  const lines: string[] = [
    `<title>${escapeText(input.title)}</title>`,
    `<meta name="description" content="${escapeAttr(input.description)}">`,
  ];
  if (input.canonical) lines.push(`<link rel="canonical" href="${escapeAttr(input.canonical)}">`);
  if (input.robots) lines.push(`<meta name="robots" content="${escapeAttr(input.robots)}">`);
  lines.push(`<meta property="og:title" content="${escapeAttr(input.title)}">`);
  lines.push(`<meta property="og:description" content="${escapeAttr(input.description)}">`);
  lines.push(`<meta property="og:type" content="${escapeAttr(input.ogType ?? 'website')}">`);
  if (input.canonical) lines.push(`<meta property="og:url" content="${escapeAttr(input.canonical)}">`);
  if (input.ogImage) {
    lines.push(`<meta property="og:image" content="${escapeAttr(absoluteUrl(baseUrl, input.ogImage))}">`);
  }
  lines.push(`<meta name="twitter:card" content="${input.ogImage ? 'summary_large_image' : 'summary'}">`);
  if (input.ogType === 'article' && input.publishedAt) {
    lines.push(`<meta property="article:published_time" content="${new Date(input.publishedAt * 1000).toISOString()}">`);
  }
  for (const block of input.jsonLd ?? []) {
    // `\u003c` keeps post text from closing the script element early.
    lines.push(`<script type="application/ld+json">${JSON.stringify(block).replace(/</g, '\\u003c')}</script>`);
  }
  return lines.join('\n    ');
}

export function websiteJsonLd(name: string, url: string, lang: string): unknown {
  return {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    name,
    url,
    inLanguage: lang,
  };
}

export function breadcrumbJsonLd(items: Array<{ name: string; url: string }>): unknown {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map((item, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: item.name,
      item: item.url,
    })),
  };
}

export function blogPostingJsonLd(input: {
  headline: string;
  description: string;
  canonical: string;
  publisherName: string;
  inLanguage: string;
  datePublished: string | null;
  dateModified: string;
  authorName?: string | null;
  authorUrl?: string | null;
}): unknown {
  return {
    '@context': 'https://schema.org',
    '@type': 'BlogPosting',
    headline: input.headline,
    description: input.description,
    mainEntityOfPage: { '@type': 'WebPage', '@id': input.canonical },
    publisher: { '@type': 'Organization', name: input.publisherName },
    ...(input.authorName
      ? { author: { '@type': 'Person', name: input.authorName, ...(input.authorUrl ? { url: input.authorUrl } : {}) } }
      : {}),
    inLanguage: input.inLanguage,
    ...(input.datePublished ? { datePublished: input.datePublished } : {}),
    dateModified: input.dateModified,
  };
}

export function faqJsonLd(faqs: Array<{ question: string; answer: string }>): unknown {
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: faqs.map((faq) => ({
      '@type': 'Question',
      name: faq.question,
      acceptedAnswer: { '@type': 'Answer', text: faq.answer },
    })),
  };
}
