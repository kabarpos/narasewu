import { describe, expect, it } from 'vitest';
import type { BlogBlock } from '../contract';
import { blocksToMarkdown, markdownToBlocks, renderInlineMarkdown, stripInlineMarkdown } from '../web/markdown';

describe('markdown subset conversion', () => {
  it('round-trips the block types the editor supports', () => {
    const blocks: BlogBlock[] = [
      { type: 'paragraph', text: 'Halo **dunia** yang indah.' },
      { type: 'heading', text: 'Bagian Satu' },
      { type: 'list', items: ['Satu', 'Dua'] },
      { type: 'faq', question: 'Apa itu RAG?', answer: 'Jawaban singkat.' },
      { type: 'quote', text: 'Kutip ini.', cite: 'Tim narasewu' },
      { type: 'code', code: 'const x = 1;', language: 'ts' },
      { type: 'table', headers: ['A', 'B'], rows: [['1', '2'], ['3', '4']] },
      { type: 'link', url: 'https://example.com', title: 'Contoh' },
      { type: 'embed', url: 'https://www.youtube.com/watch?v=abc123' },
      { type: 'image', mediaId: 'media-1', alt: 'Alt teks', caption: 'Caption' },
    ];

    expect(markdownToBlocks(blocksToMarkdown(blocks))).toEqual(blocks);
  });

  it('parses FAQ, embeds, images, and tables from hand-written markdown', () => {
    const markdown = [
      '### Bagaimana cara memulai?',
      '',
      'Mulai dari prompt sederhana.',
      '',
      'https://youtu.be/xyz789',
      '',
      '![Foto kucing](/api/media/media-9/medium "Kucing oren")',
      '',
      '| Nama | Harga |',
      '| --- | --- |',
      '| Buku | 10 |',
    ].join('\n');

    expect(markdownToBlocks(markdown)).toEqual([
      { type: 'faq', question: 'Bagaimana cara memulai?', answer: 'Mulai dari prompt sederhana.' },
      { type: 'embed', url: 'https://youtu.be/xyz789' },
      { type: 'image', mediaId: 'media-9', alt: 'Foto kucing', caption: 'Kucing oren' },
      { type: 'table', headers: ['Nama', 'Harga'], rows: [['Buku', '10']] },
    ]);
  });

  it('renders inline markdown safely', () => {
    expect(renderInlineMarkdown('Halo **dunia**')).toBe('Halo <strong>dunia</strong>');
    expect(renderInlineMarkdown('pakai `kode` di sini')).toBe('pakai <code>kode</code> di sini');
    expect(renderInlineMarkdown('[situs](https://example.com)')).toBe(
      '<a href="https://example.com" rel="noopener noreferrer">situs</a>',
    );
    expect(renderInlineMarkdown('<script>alert(1)</script>')).toBe('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(renderInlineMarkdown('[jahat](javascript:alert)')).not.toContain('href="javascript:');
    expect(renderInlineMarkdown('aman ++garis bawah++')).toBe('aman <u>garis bawah</u>');
  });

  it('strips inline syntax for plain-text contexts', () => {
    expect(stripInlineMarkdown('Halo **dunia** dari [situs](https://example.com) `kode`')).toBe(
      'Halo dunia dari situs kode',
    );
    expect(stripInlineMarkdown('teks ++bawah++ polos')).toBe('teks bawah polos');
  });
});
