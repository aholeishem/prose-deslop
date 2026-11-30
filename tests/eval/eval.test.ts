import { describe, expect, it } from 'vitest';
// @ts-ignore -- plain .mjs script without type declarations
import { confusion, isFlagged, passage, ratio, ruleStats, splitOf } from '../../scripts/eval.mjs';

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
  it('flags a document with at least one finding', () => {
    expect(isFlagged({ findings: [] })).toBe(false);
    expect(isFlagged({ findings: [{ ruleId: 'x' }] })).toBe(true);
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
