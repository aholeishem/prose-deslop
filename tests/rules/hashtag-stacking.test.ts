import { describe, expect, it } from 'vitest';
import { hashtagStacking } from '../../src/rules/index.js';
import { passages, run } from './harness.js';

const valid = [
  // Markdown headings
  '# Release notes\n\n## Fixes\n\n### Known issues',
  // issue numbers
  'Fixed in #123, #124 and #125 after the review.',
  // hex colours
  'Use #a1b2c3, #00ff00 and #123abc for the palette, with #f0f as the accent.',
  // URL fragments and links
  'See https://example.com/docs#install#setup#usage and [the guide](https://x.dev/#a#b#c).',
  // language names
  'She writes C#, F# and J# at work.',
  // one or two hashtags in a post
  'Loved the show tonight! #theatre #london',
  // code is ignored
  '```\n#include <stdio.h>\n#define MAX 10\n#ifdef DEBUG\n```',
  // C directives left in plain text without fences
  '#include <algorithm>\n#include <ctime>\n#include <iostream>',
  // hashtags in separate paragraphs are not a pile
  'Day one #travel\n\nDay two #food\n\nDay three #rest',
];

const invalid: [string, string[]][] = [
  ['Lessons from year one.\n\n#ProductManagement #ProductManager #CareerLessons', ['#ProductManagement #ProductManager #CareerLessons']],
  ['#startup #seedround #fundraising #founders', ['#startup #seedround #fundraising #founders']],
  ['Great day #sun #sea #sand at the beach.', ['#sun #sea #sand']],
  ['Tags: #a1, #b2, #c3', ['#a1, #b2, #c3']],
  ['Summer in Lyon #café #été #plage', ['#café #été #plage']],
  ['#one #two\n#three #four', ['#one #two\n#three #four']],
  ['#ai #ml #data\n\nMore below.\n\n#cloud #devops #sre', ['#ai #ml #data', '#cloud #devops #sre']],
  ['Shipped! #PM · #CareerGrowth · #ProductStrategy · #TechCareers', ['#PM · #CareerGrowth · #ProductStrategy · #TechCareers']],
];

describe('hashtag-stacking', () => {
  it.each(valid)('passes: %s', (text) => {
    expect(run(hashtagStacking, text)).toEqual([]);
  });

  it.each(invalid)('flags: %s', (text, expected) => {
    expect(passages(hashtagStacking, text)).toEqual(expected);
  });

  it('counts the pile', () => {
    const r = run(hashtagStacking, '#a #b #c #d #e')[0]!;
    expect(r.summary).toBe('5 hashtags in a row');
    expect(r.spans).toHaveLength(5);
  });

  it('respects options', () => {
    expect(run(hashtagStacking, '#sun #sea #sand', { minRun: 4 })).toEqual([]);
    expect(passages(hashtagStacking, 'Nice #sun #sea', { minRun: 2 })).toEqual(['#sun #sea']);
  });
});
