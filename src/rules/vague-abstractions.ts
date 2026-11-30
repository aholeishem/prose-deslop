import { defineRule } from '../core/rule-helpers.js';
import type { Span } from '../core/types.js';
import { ABSTRACT_NOUNS, FUNCTION_WORDS, VAGUE_ADJECTIVES } from '../lang/en/abstractions.js';

export interface VagueAbstractionsOptions {
  /** Abstract nouns a sentence needs before it can count as vague. */
  minNouns: number;
  /** Abstract nouns plus vague adjectives a sentence needs. */
  minStack: number;
  /** Share of the sentence's content words that must be abstractions. */
  minShare: number;
  /** Never report fewer vague sentences than this. */
  minCount: number;
  /** Report when there are more than this many vague sentences per 1000 words. */
  maxPer1000Words: number;
}

const NOUNS = new Set(ABSTRACT_NOUNS);
const ADJECTIVES = new Set(VAGUE_ADJECTIVES);
const FUNCTION = new Set(FUNCTION_WORDS);
const WORD = /[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu;

export const vagueAbstractions = defineRule<VagueAbstractionsOptions>({
  meta: {
    id: 'vague-abstractions',
    category: 'phrases',
    defaultSeverity: 'warn',
    label: 'vague abstractions',
    description: 'Sentences built from abstract nouns ("growth", "impact", "innovation") with nothing concrete in them.',
    explanation:
      'Chatbots fill space with big abstract words that could describe anything; readers trust a number, a name, or a thing they can picture.',
    languages: ['en'],
    fixable: false,
    weight: 2,
    minWords: 100,
    defaultOptions: { minNouns: 2, minStack: 2, minShare: 0.2, minCount: 2, maxPer1000Words: 3 },
  },
  check(doc, ctx) {
    const o = ctx.options;
    const spans: Span[] = [];
    for (const s of doc.sentences) {
      if (/\p{N}/u.test(s.text)) continue;
      const words = [...s.text.matchAll(WORD)].map((m) => m[0]);
      // A capitalised word after the first is a name: something concrete.
      if (words.slice(1).some((w) => /^\p{Lu}/u.test(w) && w !== 'I')) continue;
      let nouns = 0;
      let adjectives = 0;
      let content = 0;
      for (const raw of words) {
        const w = raw.toLowerCase().replace(/’/g, "'");
        if (FUNCTION.has(w)) continue;
        content++;
        if (NOUNS.has(w)) nouns++;
        else if (ADJECTIVES.has(w)) adjectives++;
      }
      if (nouns < o.minNouns || nouns + adjectives < o.minStack || (nouns + adjectives) / Math.max(content, 1) < o.minShare) continue;
      spans.push({ start: s.start, end: s.end });
    }
    const words = doc.wordCount;
    if (spans.length < o.minCount || (spans.length / Math.max(words, 1)) * 1000 <= o.maxPer1000Words) return;
    const summary = `${spans.length} vague sentences in ${words} words`;
    ctx.report({
      ...spans[0]!,
      message: `${summary}. Swap some abstractions for a number, a name, or an example.`,
      summary,
      spans,
      data: { count: spans.length, words },
    });
  },
});
