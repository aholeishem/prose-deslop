import { defineRule } from '../core/rule-helpers.js';

export interface EmDashDensityOptions {
  /** Never report fewer dashes than this, however short the text. */
  minCount: number;
  /** Report when the rate is above this many per 1000 words. */
  maxPer1000Words: number;
}

// An en dash with spaces on both sides is used as an em dash.
const DASH = /—|(?<=\s)–(?=\s)/g;

export const emDashDensity = defineRule<EmDashDensityOptions>({
  meta: {
    id: 'em-dash-density',
    category: 'formatting',
    defaultSeverity: 'warn',
    label: 'too many em dashes',
    description: 'More em dashes than people usually write.',
    explanation: 'Chatbots use em dashes far more often than most writers, so a page full of them reads as generated.',
    languages: ['en'],
    fixable: false,
    weight: 2,
    defaultOptions: { minCount: 3, maxPer1000Words: 5 },
  },
  check(doc, ctx) {
    const { minCount, maxPer1000Words } = ctx.options;
    const spans = [...doc.masked.matchAll(DASH)].map((m) => ({ start: m.index, end: m.index + m[0].length }));
    const words = doc.wordCount;
    if (spans.length < minCount || (spans.length / Math.max(words, 1)) * 1000 <= maxPer1000Words) return;

    const summary = `${spans.length} em dashes in ${words} words`;
    ctx.report({
      ...spans[0]!,
      message: `${summary}. Swap most of them for commas, colons, or full stops.`,
      summary,
      spans,
      data: { count: spans.length, words },
    });
  },
});
