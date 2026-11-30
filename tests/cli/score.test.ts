import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { run } from '../../src/cli/main.js';

// Fake rules (weight 1) so the numbers here do not move when built-in weights are tuned.
vi.mock('../../src/rules/index.js', async () => {
  const fake = await import('../engine/fake-rules.js');
  return { builtinRules: [fake.wordRule, fake.errorRule] };
});

let dir: string;
const long = (extra: string) => `${'Plain words about the weather and the trains. '.repeat(10)}${extra}\n`;

beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'deslop-score-'));
  await mkdir(path.join(dir, 'docs'));
  await writeFile(path.join(dir, 'clean.md'), long(''));
  await writeFile(path.join(dir, 'warn.md'), long('We delve. And delve again.'));
  await writeFile(path.join(dir, 'short.md'), 'We delve.\n');
  await writeFile(path.join(dir, 'docs', 'error.md'), long('The landscape.'));
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

const io = (extra = {}) => ({ cwd: dir, isTTY: true, env: {}, ...extra });

describe('score in the report', () => {
  it('puts the score on the file line, and marks short texts', async () => {
    const r = await run(['warn.md'], io());
    expect(r.stdout.split('\n')[0]).toMatch(/^warn\.md {4}slop score \d+\/100 \((clean|mixed|sloppy)\)$/);
    const short = await run(['short.md'], io());
    expect(short.stdout.split('\n')[0]).toMatch(/^short\.md {4}slop score \d+\/100 \(\w+, too short to score reliably\)$/);
    expect(r.stdout + short.stdout).not.toContain('—');
  });

  it('shows the score of a single clean file, but not of clean files in a batch', async () => {
    expect((await run(['clean.md'], io())).stdout).toBe('clean.md    slop score 0/100 (clean)\n\nNo slop found in 1 file.\n');
    const batch = await run(['clean.md', 'warn.md'], io());
    expect(batch.stdout).not.toContain('clean.md');
    expect(batch.stdout).toContain('warn.md    slop score');
  });

  it('adds the score to each file in JSON', async () => {
    const report = JSON.parse((await run(['--json', 'clean.md', 'warn.md'], io())).stdout);
    expect(report.files[0].score).toEqual({ value: 0, band: 'clean', lowConfidence: false, byRule: {} });
    expect(report.files[1].score.value).toBeGreaterThan(0);
    expect(report.files[1].score.byRule).toHaveProperty('fake-word');
  });
});

describe('--max-score', () => {
  it('exits 1 when a file scores above n and 0 at or below it', async () => {
    const value = Number((await run(['score', 'warn.md'], io())).stdout.split('\t')[0]);
    expect(value).toBeGreaterThan(0);
    expect((await run(['warn.md', '--max-score', String(value)], io())).code).toBe(0);
    expect((await run(['warn.md', '--max-score', String(value - 1)], io())).code).toBe(1);
    expect((await run(['clean.md', 'warn.md', '--max-score', String(value - 1)], io())).code).toBe(1);
    expect((await run(['clean.md', '--max-score', '0'], io())).code).toBe(0);
  });

  it('still exits 1 on error-level findings under the gate', async () => {
    expect((await run(['docs/error.md', '--max-score', '99'], io())).code).toBe(1);
  });

  it('rejects values that are not whole numbers from 0 to 100', async () => {
    for (const bad of ['x', '-1', '101', '2.5', '']) {
      const r = await run(['warn.md', '--max-score', bad], io());
      expect(r.code).toBe(2);
      expect(r.stderr).toContain('--max-score');
      expect(r.stderr.trim().split('\n')).toHaveLength(1);
    }
  });

  it('is listed in --help', async () => {
    const help = (await run(['--help'], io())).stdout;
    expect(help).toContain('--max-score <n>');
    expect(help).toContain('score');
  });
});

describe('score alias', () => {
  it('prints "<score>\\t<file>" lines only', async () => {
    const r = await run(['score', 'warn.md', 'clean.md'], io());
    expect(r.code).toBe(0);
    expect(r.stderr).toBe('');
    expect(r.stdout).toMatch(/^0\tclean\.md\n[1-9]\d*\twarn\.md\n$/);
  });

  it('prints the number alone for stdin', async () => {
    const piped = await run(['score'], io({ isTTY: false, stdin: 'We delve here.' }));
    expect(piped.stdout).toMatch(/^[1-9]\d*\n$/);
    const dash = await run(['score', '-'], io({ readStdin: async () => 'Nothing to see.' }));
    expect(dash.stdout).toBe('0\n');
    const mixed = await run(['score', '-', 'clean.md'], io({ readStdin: async () => 'Nothing.' }));
    expect(mixed.stdout).toBe('0\t-\n0\tclean.md\n');
  });

  it('exits on the score gate only, and honours --max-score', async () => {
    expect((await run(['score', 'docs/error.md'], io())).code).toBe(0);
    expect((await run(['score', 'docs/error.md', '--max-score', '0'], io())).code).toBe(1);
    expect((await run(['score', 'docs/error.md', '--max-score', '99'], io())).code).toBe(0);
  });

  it('is a file name when a file called "score" exists', async () => {
    await writeFile(path.join(dir, 'score'), 'delve');
    try {
      const r = await run(['score'], io());
      expect(r.stdout).toContain('score    slop score');
    } finally {
      await rm(path.join(dir, 'score'));
    }
  });
});
