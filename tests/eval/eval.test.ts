import { describe, expect, it } from 'vitest';
// @ts-ignore -- plain .mjs script without type declarations
import { CLEAN_MAX, confusion, distribution, isFlagged, parseArgs, passage, percentile, ratio, ruleStats, splitOf, trackedFiles } from '../../scripts/eval.mjs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { BANDS } from '../../src/core/score.js';

describe('splitOf', () => {
  it('puts numbers divisible by 3 in held-out and the rest in dev', () => {
    expect(splitOf('01-a.md')).toBe('dev');
    expect(splitOf('02-a.md')).toBe('dev');
    expect(splitOf('03-a.md')).toBe('held-out');
    expect(splitOf('12-b.md')).toBe('held-out');
    expect(splitOf('29-c.md')).toBe('dev');
    expect(splitOf('30-c.md')).toBe('held-out');
  });

  it('ignores files without a two-digit prefix', () => {
    expect(splitOf('PROMPTS.md')).toBeNull();
    expect(splitOf('1-a.md')).toBeNull();
    expect(splitOf('README.md')).toBeNull();
  });
});

describe('confusion', () => {
  it('counts slop as positive and clean as negative', () => {
    const c = confusion([true, true, true, false], [true, false, false, false, false]);
    expect(c).toMatchObject({ tp: 3, fn: 1, fp: 1, tn: 4 });
    expect(c.precision).toBeCloseTo(3 / 4);
    expect(c.recall).toBeCloseTo(3 / 4);
  });

  it('returns null for zero denominators', () => {
    expect(confusion([], [])).toEqual({ tp: 0, fp: 0, fn: 0, tn: 0, precision: null, recall: null });
    const nothingFlagged = confusion([false, false], [false]);
    expect(nothingFlagged.precision).toBeNull();
    expect(nothingFlagged.recall).toBe(0);
    const noSlop = confusion([], [true]);
    expect(noSlop.precision).toBe(0);
    expect(noSlop.recall).toBeNull();
  });

  it('ratio handles zero', () => {
    expect(ratio(0, 0)).toBeNull();
    expect(ratio(1, 4)).toBe(0.25);
  });
});

describe('isFlagged', () => {
  it('flags a document whose score is above the clean band', () => {
    expect(isFlagged({ findings: [], score: { value: 0 } })).toBe(false);
    expect(isFlagged({ findings: [{ ruleId: 'x' }], score: { value: 15 } })).toBe(false);
    expect(isFlagged({ findings: [{ ruleId: 'x' }], score: { value: 16 } })).toBe(true);
  });

  it('uses the same boundary as the score bands', () => {
    expect(CLEAN_MAX).toBe(BANDS.find((b) => b.band === 'clean')!.max);
  });
});

describe('score distribution', () => {
  it('takes nearest-rank percentiles', () => {
    expect(percentile([], 0.5)).toBeNull();
    expect(percentile([7], 0.9)).toBe(7);
    expect(percentile([1, 2, 3, 4], 0.5)).toBe(2);
    expect(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 0.9)).toBe(9);
  });

  it('summarises values and band shares', () => {
    const s = (value: number, band: string) => ({ value, band });
    const d = distribution([s(50, 'sloppy'), s(0, 'clean'), s(20, 'mixed'), s(10, 'clean')]);
    expect(d).toEqual({ docs: 4, min: 0, median: 10, p90: 50, max: 50, clean: 0.5, mixed: 0.25, sloppy: 0.25 });
    expect(distribution([])).toEqual({
      docs: 0,
      min: null,
      median: null,
      p90: null,
      max: null,
      clean: null,
      mixed: null,
      sloppy: null,
    });
  });
});

describe('ruleStats', () => {
  const docs = [
    { wordCount: 500, findings: [{ ruleId: 'a' }, { ruleId: 'a' }, { ruleId: 'b' }] },
    { wordCount: 1500, findings: [{ ruleId: 'a' }] },
    { wordCount: 2000, findings: [] },
  ];

  it('counts documents hit, share, and findings per 1,000 words', () => {
    const s = ruleStats(docs, ['a', 'b', 'c']);
    expect(s.a.docs).toBe(2);
    expect(s.a.share).toBeCloseTo(2 / 3);
    expect(s.a.per1k).toBeCloseTo(3 * 1000 / 4000);
    expect(s.b).toEqual({ docs: 1, share: 1 / 3, per1k: 0.25 });
    expect(s.c).toEqual({ docs: 0, share: 0, per1k: 0 });
  });

  it('reports n/a (null) for an empty set', () => {
    expect(ruleStats([], ['a'])).toEqual({ a: { docs: 0, share: null, per1k: null } });
  });
});

describe('passage', () => {
  it('prefers the summary', () => {
    expect(passage({ text: 'x', summary: '9 em dashes in 410 words' })).toBe('9 em dashes in 410 words');
  });

  it('collapses whitespace and cuts at 100 characters', () => {
    expect(passage({ text: 'a\n  b\tc' })).toBe('a b c');
    const long = passage({ text: 'w '.repeat(80) });
    expect(long.length).toBe(100);
    expect(long.endsWith('…')).toBe(true);
  });
});

describe('parseArgs', () => {
  it('reads every option', () => {
    expect(parseArgs([])).toEqual({ json: false, misses: false, details: undefined, trackedOnly: false, preset: 'recommended' });
    expect(parseArgs(['--tracked-only', '--preset', 'all', '--details', 'stock-phrases', '--json', '--misses'])).toEqual({
      json: true,
      misses: true,
      details: 'stock-phrases',
      trackedOnly: true,
      preset: 'all',
    });
  });

  it('refuses a missing value, an unknown preset or an unknown option', () => {
    expect(parseArgs(['--preset'])).toMatchObject({ error: '--preset needs a value' });
    expect(parseArgs(['--details', '--json'])).toMatchObject({ error: '--details needs a value' });
    expect(parseArgs(['--preset', 'loose'])).toMatchObject({ error: expect.stringContaining('unknown preset "loose"') });
    expect(parseArgs(['--trackedonly'])).toMatchObject({ error: 'unknown option "--trackedonly"' });
  });
});

describe('trackedFiles', () => {
  it('lists the files git tracks in this repository', () => {
    const root = path.resolve(import.meta.dirname, '../..');
    const tracked = trackedFiles(root, ['fixtures/slop']);
    expect(tracked).not.toBeNull();
    expect(tracked!.has(path.join(root, 'fixtures/slop/01-linkedin-first-year-pm.md'))).toBe(true);
    expect([...tracked!].every((f) => f.startsWith(path.join(root, 'fixtures/slop')))).toBe(true);
  });

  it('returns null outside a git repository', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'deslop-eval-'));
    try {
      await writeFile(path.join(dir, 'a.md'), 'x');
      expect(trackedFiles(dir, ['.'])).toBeNull();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
