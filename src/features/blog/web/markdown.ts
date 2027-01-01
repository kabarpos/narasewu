import type { BlogBlock } from '../contract';

/**
 * Minimal, safe Markdown subset for the blog editor. Everything is escaped
 * first, so raw HTML in source text can never become live markup. Inline
 * syntax supported: **bold**, *italic*, `code`, and [label](safe-url).
 * Block syntax: ## headings, ### + paragraph FAQ, - lists, > quotes,
 * fenced code, pipe tables, image syntax, lone-link lines (link cards),
 * and lone YouTube/Vimeo URLs (embeds).
 */

const SAFE_PROTOCOL = /^(https?:|mailto:)/i;

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Renders the inline subset to HTML. Input is always escaped first. */
export function renderInlineMarkdown(text: string): string {
  const codeSpans: string[] = [];
  let html = escapeHtml(text).replace(/`([^`]+)`/g, (_match, code: string) => {
    codeSpans.push(code);
    return `\u0000${codeSpans.length - 1}\u0000`;
  });
  html = html
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\++([^+\n]+)\++/g, '<u>$1</u>')
    .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>')
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (match, label: string, url: string) => {
      const href = url.replace(/&amp;/g, '&');
      return SAFE_PROTOCOL.test(href) ? `<a href="${url}" rel="noopener noreferrer">${label}</a>` : match;
    });
  return html.replace(/\u0000(\d+)\u0000/g, (_match, index: string) => `<code>${codeSpans[Number(index)] ?? ''}</code>`);
}

/** Removes inline markers for plain-text contexts such as excerpts. */
export function stripInlineMarkdown(text: string): string {
  return text
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\++([^+\n]+)\++/g, '$1')
    .replace(/[*_`]/g, '')
    .trim();
}

function isEmbedUrl(text: string): boolean {
  try {
    const host = new URL(text).hostname.replace(/^www\./, '');
    return host === 'youtube.com' || host === 'youtube-nocookie.com' || host === 'youtu.be' || host === 'vimeo.com' || host === 'player.vimeo.com';
  } catch {
    return false;
  }
}

const IMAGE_LINE = /^!\[([^\]]*)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)$/;
const LINK_LINE = /^\[([^\]]+)\]\(([^)\s]+)\)$/;
const MEDIA_URL = /\/api\/media\/([A-Za-z0-9-]+)\//;

export function blocksToMarkdown(blocks: readonly BlogBlock[]): string {
  return blocks
    .map((block) => {
      switch (block.type) {
        case 'paragraph':
          return block.text;
        case 'heading':
          return `## ${block.text}`;
        case 'list':
          return block.items.map((item) => `- ${item}`).join('\n');
        case 'faq':
          return `### ${block.question}\n\n${block.answer}`;
        case 'image':
          return `![${block.alt}](/api/media/${block.mediaId}/medium${block.caption ? ` "${block.caption}"` : ''})`;
        case 'quote':
          return [
            ...block.text.split('\n').map((line) => `> ${line}`),
            ...(block.cite ? [`> — ${block.cite}`] : []),
          ].join('\n');
        case 'code':
          return `\`\`\`${block.language ?? ''}\n${block.code}\n\`\`\``;
        case 'table':
          return [
            `| ${block.headers.join(' | ')} |`,
            `| ${block.headers.map(() => '---').join(' | ')} |`,
            ...block.rows.map((row) => `| ${row.join(' | ')} |`),
          ].join('\n');
        case 'link':
          return `[${block.title ?? block.url}](${block.url})`;
        case 'embed':
          return block.url;
      }
    })
    .join('\n\n');
}

function splitTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return trimmed.split('|').map((cell) => cell.trim());
}

export function markdownToBlocks(markdown: string): BlogBlock[] {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const blocks: BlogBlock[] = [];
  let index = 0;

  const nextNonEmpty = (from: number): number => {
    let cursor = from;
    while (cursor < lines.length && (lines[cursor] ?? '').trim() === '') cursor += 1;
    return cursor;
  };

  while (index < lines.length) {
    const line = lines[index] ?? '';
    const trimmed = line.trim();
    if (trimmed === '') {
      index += 1;
      continue;
    }

    if (trimmed.startsWith('```')) {
      const language = trimmed.slice(3).trim() || undefined;
      const codeLines: string[] = [];
      index += 1;
      while (index < lines.length && !(lines[index] ?? '').trim().startsWith('```')) {
        codeLines.push(lines[index] ?? '');
        index += 1;
      }
      index += 1;
      blocks.push({ type: 'code', code: codeLines.join('\n'), ...(language ? { language } : {}) });
      continue;
    }

    if (trimmed.startsWith('### ')) {
      const question = trimmed.slice(4).trim();
      const answerStart = nextNonEmpty(index + 1);
      const answerLine = lines[answerStart] ?? '';
      if (question && answerLine.trim() && !answerLine.trim().startsWith('#')) {
        const answerLines: string[] = [];
        let cursor = answerStart;
        while (cursor < lines.length && (lines[cursor] ?? '').trim() !== '') {
          answerLines.push((lines[cursor] ?? '').trim());
          cursor += 1;
        }
        blocks.push({ type: 'faq', question, answer: answerLines.join('\n') });
        index = cursor;
      } else {
        if (question) blocks.push({ type: 'heading', text: question });
        index += 1;
      }
      continue;
    }

    if (trimmed.startsWith('## ')) {
      blocks.push({ type: 'heading', text: trimmed.slice(3).trim() });
      index += 1;
      continue;
    }

    if (trimmed.startsWith('# ')) {
      blocks.push({ type: 'heading', text: trimmed.slice(2).trim() });
      index += 1;
      continue;
    }

    if (trimmed.startsWith('>')) {
      const quoteLines: string[] = [];
      while (index < lines.length && (lines[index] ?? '').trim().startsWith('>')) {
        quoteLines.push(((lines[index] ?? '').trim().replace(/^>\s?/, '')));
        index += 1;
      }
      let cite: string | undefined;
      const last = quoteLines[quoteLines.length - 1];
      if (last?.startsWith('— ')) {
        cite = last.slice(2).trim() || undefined;
        quoteLines.pop();
      }
      blocks.push({ type: 'quote', text: quoteLines.join('\n'), ...(cite ? { cite } : {}) });
      continue;
    }

    if (trimmed.startsWith('|') && (lines[index + 1] ?? '').trim().startsWith('|')) {
      const headers = splitTableRow(trimmed);
      index += 1;
      if (/^\|[\s:|-]+\|$/.test((lines[index] ?? '').trim())) index += 1;
      const rows: string[][] = [];
      while (index < lines.length && (lines[index] ?? '').trim().startsWith('|')) {
        rows.push(splitTableRow(lines[index] ?? ''));
        index += 1;
      }
      if (headers.length > 0) blocks.push({ type: 'table', headers, rows });
      continue;
    }

    if (/^[-*]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (index < lines.length && /^[-*]\s+/.test((lines[index] ?? '').trim())) {
        items.push(((lines[index] ?? '').trim().replace(/^[-*]\s+/, '')));
        index += 1;
      }
      blocks.push({ type: 'list', items });
      continue;
    }

    const imageMatch = IMAGE_LINE.exec(trimmed);
    if (imageMatch) {
      const mediaId = MEDIA_URL.exec(imageMatch[2] ?? '')?.[1];
      if (mediaId) {
        blocks.push({
          type: 'image',
          mediaId,
          alt: imageMatch[1] ?? '',
          ...(imageMatch[3] ? { caption: imageMatch[3] } : {}),
        });
        index += 1;
        continue;
      }
    }

    if (isEmbedUrl(trimmed)) {
      blocks.push({ type: 'embed', url: trimmed });
      index += 1;
      continue;
    }

    const linkMatch = LINK_LINE.exec(trimmed);
    if (linkMatch && SAFE_PROTOCOL.test(linkMatch[2] ?? '')) {
      blocks.push({ type: 'link', url: linkMatch[2] ?? '', title: linkMatch[1] });
      index += 1;
      continue;
    }

    const paragraphLines: string[] = [];
    while (index < lines.length && (lines[index] ?? '').trim() !== '') {
      paragraphLines.push(lines[index] ?? '');
      index += 1;
      const next = (lines[index] ?? '').trim();
      if (
        next.startsWith('#') ||
        next.startsWith('```') ||
        next.startsWith('>') ||
        next.startsWith('|') ||
        /^[-*]\s+/.test(next)
      ) {
        break;
      }
    }
    const text = paragraphLines.join('\n').trim();
    if (text) blocks.push({ type: 'paragraph', text });
  }

  return blocks;
}
