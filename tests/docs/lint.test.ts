import { describe, expect, it } from 'vitest';
import { lint } from '../../src/core/linter.js';
import { BANDS } from '../../src/core/score.js';
import { OWN_DOCS, proseOnly, readDoc } from './helpers.js';

const CLEAN_MAX = BANDS.find((b) => b.band === 'clean')!.max;

// Bad examples are quoted on purpose inside code blocks and blockquotes, so those are stripped first.
describe('the docs pass their own linter', () => {
  it.each(OWN_DOCS)('%s scores in the clean band', (file) => {
    const result = lint(proseOnly(readDoc(file)), { filePath: file });
    const found = result.findings.map((f) => `${file}:${f.line} ${f.label}: ${f.text.slice(0, 60)}`);
    expect(result.score.value, found.join('\n')).toBeLessThanOrEqual(CLEAN_MAX);
  });

  it.each(OWN_DOCS)('%s has no error-level findings', (file) => {
    const errors = lint(proseOnly(readDoc(file)), { filePath: file }).findings.filter((f) => f.severity === 'error');
    expect(errors.map((f) => `${file}:${f.line} ${f.label}: ${f.text}`)).toEqual([]);
  });

  it.each(OWN_DOCS)('%s has no em dashes outside quoted examples', (file) => {
    const lines = proseOnly(readDoc(file))
      .split('\n')
      .flatMap((line, i) => (line.includes('—') ? [`${file}:${i + 1}`] : []));
    expect(lines).toEqual([]);
  });
});
