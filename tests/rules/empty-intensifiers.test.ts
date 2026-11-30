import { describe, expect, it } from 'vitest';
import { emptyIntensifiers } from '../../src/rules/index.js';
import { passages, run } from './harness.js';

/** n words of plain filler. */
const words = (n: number) => Array.from({ length: n }, () => 'word').join(' ');
const long = (text: string) => `${text} ${words(160)}`;

const valid = [
  // ordinary uses in an email
  long('Thanks, that was very helpful. I really appreciate the quick turnaround on the invoice.'),
  // a review with a couple of intensifiers
  long('The pen is very light and the nib is really smooth, though the cap is loose.'),
  // "the very" and "not really" are not intensifiers
  long('This very room is where it started. On the very first day, the plan was not really a plan.'),
  // praise adjectives without an intensifier
  long('The results were remarkable, and the team was proud of a powerful launch.'),
  // an intensifier with a plain adjective
  long('It was a deeply cold winter and an extremely long drive home.'),
  // technical doc
  long('Highly available clusters need at least three nodes. Very large files should be chunked.'),
  // news
  long('Officials said the bridge was in extremely poor condition and would close on Monday.'),
  // a reviewer's honest enthusiasm, once
  long('The ending is truly moving, and the score is really good.'),
  // fiction
  long('She was really tired, so tired that the very air felt heavy.'),
];

const invalid: [string, string[]][] = [
  [long('Our customers are truly remarkable.'), ['truly remarkable']],
  [long('The new app is incredibly powerful.'), ['incredibly powerful']],
  [long('It was a deeply meaningful experience.'), ['deeply meaningful']],
  [long('Meditation offers profoundly transformative benefits.'), ['profoundly transformative']],
  [long('Our support is genuinely exceptional.'), ['genuinely exceptional']],
  [long('This is an absolutely essential read.'), ['absolutely essential']],
  [long('The view was utterly unforgettable.'), ['utterly unforgettable']],
  [long('A remarkably innovative and undeniably life-changing tool.'), ['remarkably innovative', 'undeniably life-changing']],
];

describe('empty-intensifiers', () => {
  it('is off by default', () => {
    expect(emptyIntensifiers.meta.defaultSeverity).toBe('off');
  });

  it('does not judge short texts', () => {
    expect(emptyIntensifiers.meta.minWords).toBe(150);
  });

  it.each(valid)('passes case %#', (text) => {
    expect(run(emptyIntensifiers, text)).toEqual([]);
  });

  it.each(invalid)('flags: %s', (text, expected) => {
    expect(passages(emptyIntensifiers, text)).toEqual(expected);
  });

  it('reports the density of intensifiers once', () => {
    const text = `${'It was very good and really nice and truly fun and extremely loud. '.repeat(3)}${words(100)}`;
    const reports = run(emptyIntensifiers, text, { praisePairs: false });
    expect(reports).toHaveLength(1);
    expect(reports[0]?.summary).toBe('12 intensifiers in 139 words');
    expect(reports[0]?.spans).toHaveLength(12);
  });

  it('respects options', () => {
    expect(run(emptyIntensifiers, long('Our customers are truly remarkable.'), { praisePairs: false })).toEqual([]);
  });
});
