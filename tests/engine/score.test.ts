import { describe, expect, it } from 'vitest';
import { lint } from '../../src/core/linter.js';
import {
  bandOf,
  LOW_CONFIDENCE_WORDS,
  score,
  SCORE_CAP,
  SCORE_MIN_WORDS,
} from '../../src/core/score.js';
import type { Span } from '../../src/core/types.js';
import { wordRule } from './fake-rules.js';

const weights = { a: 3, b: 2, c: 1 };
const hits = (ruleId: string, n: number) => Array.from({ length: n }, () => ({ ruleId }));
const aggregated = (ruleId: string, n: number) => ({
  ruleId,
  spans: Array.from({ length: n }, (_, i): Span => ({ start: i * 10, end: i * 10 + 5 })),
});
const value = (findings: { ruleId: string; spans?: Span[] }[], words: number) =>
  score(findings, words, { weights }).value;

describe('score', () => {
  it('is 0 and clean with no findings', () => {
    expect(score([], 500)).toEqual({ value: 0, band: 'clean', lowConfidence: false, byRule: {} });
  });

  it('rises with every extra finding, up to the cap', () => {
    let last = -1;
    for (let n = 1; n <= SCORE_CAP; n++) {
      const v = value(hits('c', n), 1000);
      expect(v).toBeGreaterThan(last);
      last = v;
    }
    // Past the cap a rule adds nothing more.
    expect(value(hits('c', SCORE_CAP + 5), 1000)).toBe(value(hits('c', SCORE_CAP), 1000));
    // But another rule still does.
    expect(value([...hits('c', SCORE_CAP + 5), ...hits('b', 1)], 1000)).toBeGreaterThan(last);
  });

  it('weighs rules by weight', () => {
    expect(value(hits('a', 1), 500)).toBeGreaterThan(value(hits('b', 1), 500));
    expect(value(hits('b', 1), 500)).toBeGreaterThan(value(hits('c', 1), 500));
  });

  it('saturates: increments shrink, and the top of the range is 100', () => {
    const step = (n: number) => value([...hits('a', n), ...hits('b', n)], 300);
    expect(step(2) - step(1)).toBeGreaterThan(step(8) - step(7));
    const everything = Array.from({ length: 40 }, (_, i) => hits(`r${i}`, 50)).flat();
    const max = score(everything, 100, { weights: Object.fromEntries(everything.map((f) => [f.ruleId, 3])) });
    expect(max.value).toBe(100);
    expect(max.band).toBe('sloppy');
    // Nothing goes past 100.
    const more = score([...everything, ...everything], 100, { weights: Object.fromEntries(everything.map((f) => [f.ruleId, 3])) });
    expect(more.value).toBe(100);
  });

  it('normalises by length: the same density scores the same, sparse findings in long text stay clean', () => {
    expect(value(hits('a', 2), 1000)).toBe(value(hits('a', 4), 2000));
    expect(value(hits('a', 2), 3000)).toBeLessThan(value(hits('a', 2), 300));
    // A 3,000-word essay with two isolated stock phrases is clean.
    expect(bandOf(value(hits('a', 2), 3000))).toBe('clean');
  });

  it('treats a short text as if it were SCORE_MIN_WORDS long, so it is judged but not blown up', () => {
    expect(value(hits('a', 1), 20)).toBe(value(hits('a', 1), SCORE_MIN_WORDS));
    // A 60-word chatbot reply with a filler opener and one stock phrase reads as sloppy.
    expect(bandOf(value([...hits('a', 1), ...hits('a', 1)], 60))).toBe('sloppy');
  });

  it('marks texts under 50 words as low-confidence', () => {
    expect(score(hits('a', 1), LOW_CONFIDENCE_WORDS - 1, { weights }).lowConfidence).toBe(true);
    expect(score(hits('a', 1), LOW_CONFIDENCE_WORDS, { weights }).lowConfidence).toBe(false);
    expect(score([], 0).lowConfidence).toBe(true);
  });

  it('counts an aggregated finding once per passage in its spans', () => {
    expect(value([aggregated('b', 4)], 800)).toBe(value(hits('b', 4), 800));
    expect(value([aggregated('b', 4)], 800)).toBeGreaterThan(value(hits('b', 1), 800));
    // Spans are capped like separate findings.
    expect(value([aggregated('b', 50)], 800)).toBe(value(hits('b', SCORE_CAP), 800));
    // An empty spans list still counts as one passage.
    expect(value([{ ruleId: 'b', spans: [] }], 800)).toBe(value(hits('b', 1), 800));
  });

  it('maps values to bands at 15 and 40', () => {
    expect([0, 15, 16, 40, 41, 99, 100].map(bandOf)).toEqual(['clean', 'clean', 'mixed', 'mixed', 'sloppy', 'sloppy', 'sloppy']);
  });

  it('splits the value between rules by their share of the points', () => {
    const s = score([...hits('a', 2), ...hits('c', 2)], 400, { weights });
    expect(Object.keys(s.byRule).sort()).toEqual(['a', 'c']);
    expect(s.byRule.a! / s.byRule.c!).toBeCloseTo(3, 1);
    expect(s.byRule.a! + s.byRule.c!).toBeCloseTo(s.value, 0);
  });

  it('takes weights from rule metadata, with 1 for unknown rules', () => {
    const custom = { ...wordRule, meta: { ...wordRule.meta, id: 'heavy', weight: 3 } };
    const viaMeta = score(hits('heavy', 1), 500, { rules: [custom] }).value;
    expect(viaMeta).toBe(score(hits('x', 1), 500, { weights: { x: 3 } }).value);
    expect(score(hits('unknown', 1), 500).value).toBe(score(hits('x', 1), 500, { weights: { x: 1 } }).value);
    // A built-in weight applies without options.
    expect(score(hits('stock-phrases', 1), 500).value).toBeGreaterThan(0);
  });

  it('is part of every lint result', () => {
    const text = 'Great question! Let us delve into the rich tapestry of modern work.';
    const r = lint(text);
    expect(r.score).toEqual(score(r.findings, r.wordCount));
    expect(r.score.lowConfidence).toBe(true);
    expect(r.score.value).toBeGreaterThan(40);
    expect(lint('A plain note about the train times on Sunday.').score.value).toBe(0);
  });
});
