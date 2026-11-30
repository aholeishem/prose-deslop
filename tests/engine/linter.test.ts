import { describe, expect, it, vi } from 'vitest';
import { applyFixes, lint, type LintOptions } from '../../src/core/linter.js';
import type { Finding } from '../../src/core/types.js';
import { allFakeRules, englishRule, errorRule, longRule, wordRule } from './fake-rules.js';

// Keep these tests independent of the built-in rule set.
vi.mock('../../src/rules/index.js', () => ({ builtinRules: [] }));

const run = (text: string, options: LintOptions = {}) => lint(text, { rules: [wordRule], ...options });
const starts = (findings: Finding[]) => findings.map((f) => f.start);

describe('lint', () => {
  it('builds findings with positions, text and rule metadata', () => {
    const text = 'First line.\nWe delve\ninto it.';
    const result = run(text, { filePath: 'a.md' });
    expect(result.filePath).toBe('a.md');
    expect(result.wordCount).toBe(6);
    expect(result.sentenceCount).toBe(2);
    expect(result.findings).toHaveLength(1);
    const f = result.findings[0]!;
    expect(f).toMatchObject({
      ruleId: 'fake-word',
      category: 'phrases',
      severity: 'warn',
      label: 'fake word',
      explanation: 'Explains fake-word.',
      message: '"delve"',
      text: 'delve',
      start: 15,
      end: 20,
      line: 2,
      column: 4,
      endLine: 2,
      endColumn: 9,
      fix: { start: 15, end: 20, text: 'dig' },
    });
  });

  it('ignores matches inside masked code', () => {
    expect(run('Use `delve` here.').findings).toEqual([]);
  });

  it('carries summary and skips rules below minWords', () => {
    const config = { extends: 'strict' as const };
    expect(lint('Too short to judge.', { rules: [longRule], config }).findings).toEqual([]);
    const long = lint('one two three four five six seven eight nine ten.', { rules: [longRule], config });
    expect(long.findings[0]!.summary).toBe('10 words');
  });

  it('skips rules for other languages and uses the base language', () => {
    expect(lint('Hello there.', { rules: [englishRule], lang: 'en-US' }).findings).toHaveLength(1);
    expect(lint('Hello there.', { rules: [englishRule], lang: 'de' }).findings).toHaveLength(0);
    expect(lint('Hello there.', { rules: [englishRule], config: { lang: 'fr' } }).findings).toHaveLength(0);
  });

  it('ignores reports with invalid ranges', () => {
    expect(lint('Some text here.', { rules: allFakeRules.filter((r) => r.meta.id === 'fake-broken') }).findings).toEqual(
      [],
    );
  });

  it('sorts by start, then end, then rule id', () => {
    const text = 'landscape delve landscape';
    const result = lint(text, { rules: [errorRule, wordRule, englishRule] });
    expect(result.findings.map((f) => `${f.start}-${f.end}:${f.ruleId}`)).toEqual([
      '0-1:fake-english',
      '0-9:fake-error',
      '10-15:fake-word',
      '16-25:fake-error',
    ]);
  });

  it('respects config severity and options', () => {
    const result = run('A tapestry.', { config: { rules: { 'fake-word': ['error', { word: 'tapestry' }] } } });
    expect(result.findings[0]).toMatchObject({ severity: 'error', text: 'tapestry' });
  });
});

describe('inline directives', () => {
  it('disable and enable a region for all rules', () => {
    const text = 'delve\n<!-- deslop-disable -->\ndelve\n<!-- deslop-enable -->\ndelve';
    expect(run(text).findings).toHaveLength(2);
    expect(starts(run(text).findings)).toEqual([0, text.lastIndexOf('delve')]);
  });

  it('disable only the named rules', () => {
    const text = '<!-- deslop-disable fake-error -->\ndelve landscape';
    const ids = lint(text, { rules: [wordRule, errorRule] }).findings.map((f) => f.ruleId);
    expect(ids).toEqual(['fake-word']);
  });

  it('enable with ids re-enables only those rules', () => {
    const text = '<!-- deslop-disable -->\ndelve landscape\n<!-- deslop-enable fake-word -->\ndelve landscape';
    const found = lint(text, { rules: [wordRule, errorRule] }).findings;
    expect(found.map((f) => `${f.ruleId}@${f.line}`)).toEqual(['fake-word@4']);
  });

  it('disable-next-line covers the whole following line only', () => {
    const text = '<!-- deslop-disable-next-line fake-word -->\ndelve and delve\ndelve';
    expect(run(text).findings.map((f) => f.line)).toEqual([3]);
    const other = '<!-- deslop-disable-next-line fake-error -->\ndelve';
    expect(run(other).findings).toHaveLength(1);
  });

  it('disable-file applies wherever it appears', () => {
    expect(run('delve\n\n<!-- deslop-disable-file -->').findings).toEqual([]);
    expect(run('delve\n<!-- deslop-disable-file fake-word, fake-error -->').findings).toEqual([]);
    expect(run('delve\n<!-- deslop-disable-file fake-error -->').findings).toHaveLength(1);
  });

  it('works as a bare line in plain text', () => {
    expect(run('deslop-disable-next-line fake-word\ndelve\ndelve').findings.map((f) => f.line)).toEqual([3]);
    expect(run('delve\ndeslop-disable\ndelve\ndeslop-enable\ndelve').findings.map((f) => f.line)).toEqual([1, 5]);
    expect(run('delve\ndeslop-disable-file').findings).toEqual([]);
  });
});

describe('applyFixes', () => {
  it('applies fixes and skips overlapping ones', () => {
    const text = 'delve and delve';
    const findings = run(text).findings;
    const overlapping = { ...findings[0]!, fix: { start: 2, end: 8, text: 'X' } };
    expect(applyFixes(text, [...findings, overlapping])).toEqual({ text: 'dig and dig', applied: 2 });
  });

  it('takes the earliest fix when two overlap', () => {
    const base = run('delve').findings[0]!;
    const a = { ...base, fix: { start: 0, end: 3, text: 'A' } };
    const b = { ...base, fix: { start: 1, end: 5, text: 'B' } };
    expect(applyFixes('delve', [b, a])).toEqual({ text: 'Ave', applied: 1 });
  });

  it('returns the text unchanged without fixes', () => {
    expect(applyFixes('plain', [])).toEqual({ text: 'plain', applied: 0 });
  });
});
