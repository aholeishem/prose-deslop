import { describe, expect, it } from 'vitest';
import { capitalize, summarizeFindings, timesText } from '../../src/browser/summary.js';
import { lint } from '../../src/core/linter.js';
import { finding } from './helpers.js';

const TEXT = 'x'.repeat(200);

describe('summarizeFindings', () => {
  it('returns an empty list for no findings', () => {
    expect(summarizeFindings([])).toEqual([]);
  });

  it('groups by label and counts passages, including every span of an aggregated finding', () => {
    const tells = summarizeFindings([
      finding(TEXT, 0, 5),
      finding(TEXT, 10, 15),
      finding(TEXT, 20, 21, {
        ruleId: 'em-dash-density',
        label: 'too many em dashes',
        explanation: 'Dashes.',
        summary: '3 em dashes in 40 words',
        spans: [
          { start: 20, end: 21 },
          { start: 30, end: 31 },
          { start: 40, end: 41 },
        ],
      }),
    ]);
    expect(tells.map((t) => [t.label, t.count, t.notes])).toEqual([
      ['stock phrase', 2, []],
      ['too many em dashes', 3, ['3 em dashes in 40 words']],
    ]);
    expect(tells[0]!.explanation).toBe('Why it reads as machine-made.');
  });

  it('orders by share of the score, not by count', () => {
    // Four passages of a weight-1 rule against two of a weight-3 rule.
    const tells = summarizeFindings([
      ...[0, 10, 20, 30].map((s) => finding(TEXT, s, s + 1, { ruleId: 'em-dash-density', label: 'too many em dashes' })),
      finding(TEXT, 50, 55, { ruleId: 'filler-closers', label: 'filler closer' }),
      finding(TEXT, 60, 65, { ruleId: 'filler-closers', label: 'filler closer' }),
    ]);
    expect(tells.map((t) => t.label)).toEqual(['filler closer', 'too many em dashes']);
    expect(tells[0]!.points).toBeGreaterThan(tells[1]!.points);
  });

  it('uses the byRule shares it is given', () => {
    const findings = [
      finding(TEXT, 0, 5, { ruleId: 'a', label: 'first' }),
      finding(TEXT, 10, 15, { ruleId: 'b', label: 'second' }),
    ];
    const tells = summarizeFindings(findings, { a: 5, b: 20 });
    expect(tells.map((t) => [t.label, t.points])).toEqual([
      ['second', 20],
      ['first', 5],
    ]);
  });

  it('keeps first-appearance order on ties and takes the worst severity', () => {
    const tells = summarizeFindings(
      [
        finding(TEXT, 0, 5, { ruleId: 'a', label: 'alpha' }),
        finding(TEXT, 10, 15, { ruleId: 'b', label: 'beta', severity: 'warn' }),
        finding(TEXT, 20, 25, { ruleId: 'b', label: 'beta', severity: 'error' }),
      ],
      { a: 3, b: 3 },
    );
    expect(tells.map((t) => t.label)).toEqual(['beta', 'alpha']);
    expect(tells[0]!.severity).toBe('error');
    expect(tells[1]!.severity).toBe('warn');
    const tied = summarizeFindings(
      [finding(TEXT, 0, 5, { ruleId: 'a', label: 'alpha' }), finding(TEXT, 10, 15, { ruleId: 'b', label: 'beta' })],
      { a: 3, b: 3 },
    );
    expect(tied.map((t) => t.label)).toEqual(['alpha', 'beta']);
  });

  it('never shows a rule id, only plain labels', () => {
    const text = "In today's fast-paced world, let's delve into it. Hope this helps!\n\n#a #b #c #d #e";
    const result = lint(text);
    const tells = summarizeFindings(result.findings, result.score.byRule);
    expect(tells.length).toBeGreaterThan(0);
    const ids = new Set(result.findings.map((f) => f.ruleId));
    for (const t of tells) expect(ids.has(t.label)).toBe(false);
    const total = tells.reduce((sum, t) => sum + t.points, 0);
    expect(Math.abs(total - result.score.value)).toBeLessThanOrEqual(1);
  });
});

describe('wording helpers', () => {
  it('capitalizes the first letter only', () => {
    expect(capitalize('stock phrase')).toBe('Stock phrase');
    expect(capitalize('Title Case headings')).toBe('Title Case headings');
    expect(capitalize('')).toBe('');
  });

  it('says once or N times', () => {
    expect(timesText(1)).toBe('once');
    expect(timesText(3)).toBe('3 times');
  });
});
