import { describe, expect, it } from 'vitest';
import { segmentText, spansOf } from '../../src/browser/segments.js';
import { lint } from '../../src/core/linter.js';
import { finding, findingAt } from './helpers.js';

const shape = (segments: ReturnType<typeof segmentText>) =>
  segments.map((s) => [s.text, s.findings.map((f) => f.ruleId)] as const);

describe('segmentText', () => {
  it('returns nothing for empty text', () => {
    expect(segmentText('', [])).toEqual([]);
    expect(segmentText('', [finding('abc', 0, 2)])).toEqual([]);
  });

  it('returns one plain run when there are no findings', () => {
    expect(shape(segmentText('hello\nworld', []))).toEqual([['hello\nworld', []]]);
  });

  it('splits around a single finding', () => {
    const text = 'We delve into it.';
    const f = findingAt(text, 'delve into');
    const segments = segmentText(text, [f]);
    expect(shape(segments)).toEqual([
      ['We ', []],
      ['delve into', ['stock-phrases']],
      [' it.', []],
    ]);
    expect(segments[1]!.findings[0]).toBe(f);
  });

  it('handles findings at the very start and end', () => {
    const text = 'abcdef';
    const segments = segmentText(text, [finding(text, 0, 2), finding(text, 4, 6, { ruleId: 'b' })]);
    expect(shape(segments)).toEqual([
      ['ab', ['stock-phrases']],
      ['cd', []],
      ['ef', ['b']],
    ]);
  });

  it('keeps two different findings that touch as separate runs', () => {
    const text = 'aaabbb';
    const segments = segmentText(text, [finding(text, 0, 3, { ruleId: 'a' }), finding(text, 3, 6, { ruleId: 'b' })]);
    expect(shape(segments)).toEqual([
      ['aaa', ['a']],
      ['bbb', ['b']],
    ]);
  });

  it('splits overlapping findings into the shared and unshared parts', () => {
    const text = '0123456789';
    const a = finding(text, 1, 6, { ruleId: 'a' });
    const b = finding(text, 4, 9, { ruleId: 'b' });
    expect(shape(segmentText(text, [a, b]))).toEqual([
      ['0', []],
      ['123', ['a']],
      ['45', ['a', 'b']],
      ['678', ['b']],
      ['9', []],
    ]);
  });

  it('handles one finding nested inside another', () => {
    const text = '0123456789';
    const outer = finding(text, 1, 9, { ruleId: 'outer' });
    const inner = finding(text, 3, 5, { ruleId: 'inner' });
    expect(shape(segmentText(text, [outer, inner]))).toEqual([
      ['0', []],
      ['12', ['outer']],
      ['34', ['outer', 'inner']],
      ['5678', ['outer']],
      ['9', []],
    ]);
  });

  it('lists covering findings in the order given, without duplicates', () => {
    const text = 'abcdef';
    const a = finding(text, 0, 6, { ruleId: 'a' });
    const b = finding(text, 0, 6, { ruleId: 'b' });
    const segments = segmentText(text, [b, a]);
    expect(segments).toHaveLength(1);
    expect(segments[0]!.findings).toEqual([b, a]);
  });

  it('uses every span of an aggregated finding', () => {
    const text = 'one — two — three — four';
    const dashes = [...text.matchAll(/—/g)].map((m) => ({ start: m.index, end: m.index + 1 }));
    const f = finding(text, dashes[0]!.start, dashes[0]!.end, { ruleId: 'em-dash-density', spans: dashes });
    expect(spansOf(f)).toEqual(dashes);
    const segments = segmentText(text, [f]);
    expect(segments.filter((s) => s.findings.length > 0).map((s) => s.text)).toEqual(['—', '—', '—']);
    expect(segments.map((s) => s.text).join('')).toBe(text);
  });

  it('merges adjacent spans of the same finding into one run', () => {
    const text = 'aabbcc';
    const f = finding(text, 0, 2, { spans: [{ start: 0, end: 2 }, { start: 2, end: 4 }] });
    expect(shape(segmentText(text, [f]))).toEqual([
      ['aabb', ['stock-phrases']],
      ['cc', []],
    ]);
  });

  it('clips spans outside the text and ignores empty ones', () => {
    const text = 'abc';
    const segments = segmentText(text, [
      finding(text, 2, 10, { ruleId: 'past-end' }),
      finding(text, 1, 1, { ruleId: 'empty' }),
      finding(text, -5, 1, { ruleId: 'before-start' }),
    ]);
    expect(shape(segments)).toEqual([
      ['a', ['before-start']],
      ['b', []],
      ['c', ['past-end']],
    ]);
  });

  it('keeps line breaks and characters outside the basic plane intact', () => {
    const text = '✅ first\n✅ second\n\n🚀 done';
    const f = findingAt(text, 'second\n\n🚀');
    const segments = segmentText(text, [f]);
    expect(segments.map((s) => s.text).join('')).toBe(text);
    expect(segments[1]!.text).toBe('second\n\n🚀');
  });

  it('round-trips real lint output', () => {
    const text =
      "In today's fast-paced world, it's not about the tools — it's about the people.\n\n✅ Trust\n✅ Speed\n✅ Care\n\n#a #b #c #d #e";
    const { findings } = lint(text);
    expect(findings.length).toBeGreaterThan(0);
    const segments = segmentText(text, findings);
    expect(segments.map((s) => s.text).join('')).toBe(text);
    for (const s of segments) expect(s.text.length).toBeGreaterThan(0);
    // No two neighbouring runs carry the same set of findings.
    for (let i = 1; i < segments.length; i++) {
      expect(segments[i]!.findings).not.toEqual(segments[i - 1]!.findings);
    }
  });
});
