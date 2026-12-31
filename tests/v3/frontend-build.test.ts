import path from 'node:path';
import { build } from 'vite';
import { describe, expect, it } from 'vitest';

describe('Vue frontend production build', () => {
  it('includes utility styles used by Feature-owned pages', async () => {
    const result = await build({
      configFile: path.resolve(process.cwd(), 'vite.config.mjs'),
      mode: 'production',
      build: { write: false },
    });
    const outputs = Array.isArray(result) ? result.flatMap((environment) => environment.output) : result.output;
    const stylesheets = outputs.filter(
      (output) => output.type === 'asset' && output.fileName.endsWith('.css'),
    );

    expect(stylesheets.length).toBeGreaterThan(0);

    // Lazy pages ship their own CSS chunks; utilities may live in any of them.
    const css = stylesheets
      .map((stylesheet) =>
        typeof stylesheet.source === 'string'
          ? stylesheet.source
          : new TextDecoder().decode(stylesheet.source),
      )
      .join('\n');
    // Utilities that only Feature pages use prove Tailwind scans src/features.
    expect(css).toContain('.gap-3\\.5');
    expect(css).toContain('.text-\\[13px\\]');
    expect(css).toContain('--nara-bg:#f5f5f5');
  }, 30_000); // A real Vite build can exceed the 5s default while the suite runs in parallel.
});
