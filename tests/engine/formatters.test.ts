import { describe, expect, it } from 'vitest';
import type { Score } from '../../src/core/score.js';
import type { Finding, LintResult } from '../../src/core/types.js';
import { formatJson, toJsonReport } from '../../src/formatters/json.js';
import { formatPretty } from '../../src/formatters/pretty.js';

function finding(overrides: Partial<Finding>): Finding {
  return {
    ruleId: 'stock-phrases',
    category: 'phrases',
    severity: 'warn',
    label: 'stock phrase',
    message: 'm',
    explanation: 'e',
    line: 1,
    column: 1,
    endLine: 1,
    endColumn: 6,
    start: 0,
    end: 5,
    text: 'delve',
    ...overrides,
  };
}

const sloppy: Score = { value: 62, band: 'sloppy', lowConfidence: false, byRule: { 'stock-phrases': 62 } };
const clean: Score = { value: 0, band: 'clean', lowConfidence: false, byRule: {} };
const short: Score = { value: 48, band: 'sloppy', lowConfidence: true, byRule: { 'stock-phrases': 48 } };

const results: LintResult[] = [
  {
    filePath: 'draft.md',
    wordCount: 400,
    sentenceCount: 20,
    score: sloppy,
    findings: [
      finding({ line: 3, column: 14 }),
      finding({
        line: 12,
        column: 1,
        severity: 'error',
        label: 'filler opener',
        text: 'This is a very long passage that\nwraps over lines and keeps going on and on.',
      }),
      finding({ label: 'em-dash density', summary: '9 em dashes in 410 words' }),
    ],
  },
  { filePath: 'clean.md', wordCount: 10, sentenceCount: 1, score: clean, findings: [] },
];

describe('formatPretty', () => {
  it('lists files with findings, aligned, and a footer', () => {
    const out = formatPretty(results, { color: false });
    expect(out).toBe(
      [
        'draft.md    slop score 62/100 (sloppy)',
        '  3:14  delve                                         stock phrase',
        '  12:1  This is a very long passage that wraps over…  filler opener',
        '  1:1   9 em dashes in 410 words                      em-dash density',
        '',
        '3 problems (1 error, 2 warnings) in 1 file',
        '',
      ].join('\n'),
    );
    expect(out).not.toContain('stock-phrases');
    expect(out).not.toContain('—');
  });

  it('labels stdin and says when nothing was found', () => {
    expect(
      formatPretty([{ findings: [finding({})], wordCount: 1, sentenceCount: 1, score: short }], { color: false }),
    ).toContain('<stdin>    slop score 48/100 (sloppy, too short to score reliably)\n');
    expect(formatPretty([results[1]!, results[1]!, results[1]!], { color: false })).toBe('No slop found in 3 files.\n');
  });

  it('shows the score of a single file even when nothing was found', () => {
    expect(formatPretty([results[1]!], { color: false })).toBe(
      'clean.md    slop score 0/100 (clean)\n\nNo slop found in 1 file.\n',
    );
  });

  it('colours only when asked', () => {
    const out = formatPretty(results, { color: true });
    expect(out).toContain('\x1b[31mfiller opener\x1b[0m');
    expect(out).toContain('\x1b[33mstock phrase\x1b[0m');
    expect(out).toContain('\x1b[2m3:14');
    expect(out).toContain('\x1b[31mslop score 62/100 (sloppy)\x1b[0m');
    expect(formatPretty(results, { color: false })).not.toContain('\x1b[');
  });
});

describe('formatJson', () => {
  it('has the documented shape', () => {
    const report = toJsonReport(results, { name: 'tool', version: '1.2.3' });
    expect(report.tool).toEqual({ name: 'tool', version: '1.2.3' });
    expect(report.files.map((f) => [f.filePath, f.wordCount, f.sentenceCount, f.findings.length])).toEqual([
      ['draft.md', 400, 20, 3],
      ['clean.md', 10, 1, 0],
    ]);
    expect(report.files.map((f) => f.score)).toEqual([sloppy, clean]);
    expect(report.summary).toEqual({ files: 2, findings: 3, errors: 1, warnings: 2 });
    expect(JSON.parse(formatJson(results, { name: 'tool', version: '1.2.3' }))).toEqual(report);
  });
});
