import { defineRule, findAll, oneLine, phraseRegExp } from '../core/rule-helpers.js';
import type { Span } from '../core/types.js';
import { INTENSIFIERS, NOT_INTENSIFIER, PRAISE_ADJECTIVES, PRAISE_INTENSIFIERS } from '../lang/en/intensifiers.js';

export interface EmptyIntensifiersOptions {
  /** Report the density when there are more intensifiers than this per 1000 words. */
  maxPer1000Words: number;
  /** Never report a density finding for fewer intensifiers than this. */
  minCount: number;
  /** Also report each praise word propped up by an intensifier ("truly remarkable"). */
  praisePairs: boolean;
}

const INTENSIFIER = phraseRegExp(`(?:${INTENSIFIERS.join('|')})`);
const NOT = phraseRegExp(NOT_INTENSIFIER);
const PAIR = phraseRegExp(`${PRAISE_INTENSIFIERS} ${PRAISE_ADJECTIVES}`);

export const emptyIntensifiers = defineRule<EmptyIntensifiersOptions>({
  meta: {
    id: 'empty-intensifiers',
    category: 'phrases',
    defaultSeverity: 'off',
    label: 'empty intensifiers',
    description: 'Words like "truly", "incredibly" and "deeply" piled onto a text.',
    explanation:
      'Words such as "truly" and "incredibly" add volume without meaning, and a strong word reads stronger without them.',
    languages: ['en'],
    fixable: false,
    weight: 1,
    minWords: 150,
    defaultOptions: { maxPer1000Words: 8, minCount: 4, praisePairs: true },
  },
  check(doc, ctx) {
    const { maxPer1000Words, minCount, praisePairs } = ctx.options;

    if (praisePairs) {
      for (const hit of findAll(PAIR, doc.prose)) {
        ctx.report({
          start: hit.start,
          end: hit.end,
          message: `"${oneLine(hit.text)}": the adjective is strong enough on its own.`,
        });
      }
    }

    const excluded = findAll(NOT, doc.prose);
    const spans: Span[] = findAll(INTENSIFIER, doc.prose)
      .filter((h) => !excluded.some((x) => h.start >= x.start && h.end <= x.end))
      .map(({ start, end }) => ({ start, end }));
    const words = doc.wordCount;
    if (spans.length < minCount || (spans.length / Math.max(words, 1)) * 1000 <= maxPer1000Words) return;
    const summary = `${spans.length} intensifiers in ${words} words`;
    ctx.report({
      ...spans[0]!,
      message: `${summary}. Cut most of them; the sentences will read stronger.`,
      summary,
      spans,
      data: { count: spans.length, words },
    });
  },
});
