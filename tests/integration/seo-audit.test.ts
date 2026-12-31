import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';

const execFileAsync = promisify(execFile);

/**
 * The SEO gate: builds production and boots it exactly like the audit script
 * does, asserting every public-route check passes on raw HTTP responses.
 * Spawned through node directly (never npm): Node >=22 on Windows refuses
 * .cmd shims without a shell, which is how the production-serving suite
 * currently fails before its first test.
 */
describe('SEO production audit', () => {
  it('passes every public-route SEO check against the production build', async () => {
    let output = '';
    try {
      const result = await execFileAsync(process.execPath, ['scripts/seo-audit.mjs', '--build'], {
        cwd: process.cwd(),
        env: { ...process.env },
        maxBuffer: 16 * 1024 * 1024,
      });
      output = `${result.stdout}\n${result.stderr}`;
    } catch (error) {
      const failure = error as { stdout?: string; stderr?: string; message?: string };
      output = `${failure.stdout ?? ''}\n${failure.stderr ?? ''}\n${failure.message ?? ''}`;
    }
    expect(output).toContain('SUMMARY pass=14 fail=0');
  }, 300_000);
});
