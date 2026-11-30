import { describe, expect, it } from 'vitest';
import { Document } from '../../src/core/document.js';

const blanked = (doc: Document, needle: string) => {
  const at = doc.text.indexOf(needle);
  expect(at).toBeGreaterThanOrEqual(0);
  return doc.masked.slice(at, at + needle.length).trim() === '';
};

describe('Document masking', () => {
  it('masks fenced code, inline code, URLs and link targets', () => {
    const doc = new Document(
      [
        'Intro with `delve()` inline.',
        '',
        '```js',
        'const landscape = 1;',
        '```',
        '',
        'See https://example.com/delve and [the guide](https://example.com/x).',
      ].join('\n'),
    );
    expect(blanked(doc, '`delve()`')).toBe(true);
    expect(blanked(doc, 'const landscape = 1;')).toBe(true);
    expect(blanked(doc, 'https://example.com/delve')).toBe(true);
    expect(blanked(doc, '(https://example.com/x)')).toBe(true);
    expect(doc.masked).toContain('the guide');
    expect(doc.masked.length).toBe(doc.text.length);
  });

  it('masks front matter', () => {
    const doc = new Document('---\ntitle: Delve deep\n---\nBody text here.');
    expect(blanked(doc, 'title: Delve deep')).toBe(true);
    expect(doc.masked).toContain('Body text here.');
  });

  it('masks blockquotes by default and keeps them when asked', () => {
    const text = 'Mine.\n\n> Quoted words here.\n';
    expect(blanked(new Document(text), 'Quoted words here.')).toBe(true);
    expect(new Document(text, { maskBlockquotes: false }).masked).toContain('Quoted words here.');
  });

  it('masks bare directive lines', () => {
    const doc = new Document('One.\ndeslop-disable-next-line stock-phrases\nTwo.');
    expect(blanked(doc, 'deslop-disable-next-line stock-phrases')).toBe(true);
  });
});

describe('Document positions', () => {
  it('maps offsets to 1-based line and column', () => {
    const doc = new Document('ab\ncd\n\nef');
    expect(doc.positionAt(0)).toEqual({ line: 1, column: 1 });
    expect(doc.positionAt(4)).toEqual({ line: 2, column: 2 });
    expect(doc.positionAt(8)).toEqual({ line: 4, column: 2 });
  });
});

describe('Document sentences', () => {
  it('joins soft-wrapped lines into one sentence', () => {
    const doc = new Document('This sentence wraps\nacross two lines. And this is another.');
    expect(doc.sentences.map((s) => s.text)).toEqual([
      'This sentence wraps across two lines.',
      'And this is another.',
    ]);
  });

  it('does not split after e.g.', () => {
    const doc = new Document('Use a tool, e.g. a linter, to check. Then ship.');
    expect(doc.sentences).toHaveLength(2);
    expect(doc.sentences[0]!.text).toBe('Use a tool, e.g. a linter, to check.');
  });

  it('counts words outside masked regions only', () => {
    expect(new Document('Two words `and code`').wordCount).toBe(2);
  });
});
