import type { BlogBlock } from '../contract';

/** Estimated reading minutes at roughly 200 words per minute, minimum one. */
export function readingMinutes(blocks: readonly BlogBlock[]): number {
  let words = 0;
  const count = (text: string): void => {
    const trimmed = text.trim();
    if (trimmed) words += trimmed.split(/\s+/).length;
  };
  for (const block of blocks) {
    if (block.type === 'paragraph' || block.type === 'heading' || block.type === 'quote') {
      count(block.text);
    } else if (block.type === 'list') {
      for (const item of block.items) count(item);
    } else if (block.type === 'faq') {
      count(block.question);
      count(block.answer);
    } else if (block.type === 'code') {
      count(block.code);
    } else if (block.type === 'table') {
      for (const header of block.headers) count(header);
      for (const row of block.rows) for (const cell of row) count(cell);
    } else if (block.type === 'link' || block.type === 'embed') {
      count(block.title ?? '');
    }
  }
  return Math.max(1, Math.ceil(words / 200));
}
