import { defineRule, dropOverlaps, findAll, literalPhraseRegExp, oneLine, phraseRegExp } from '../core/rule-helpers.js';
import type { Span } from '../core/types.js';
import { PHRASES, STRONG_WORDS, WEAK_WORDS, type PhraseEntry } from '../lang/en/stock-phrases.js';

export interface StockPhrasesOptions {
  /** Extra literal phrases to always flag. */
  ban: string[];
  /** Entry keys or exact matched texts to never flag. */
  allow: string[];
  /** Weak buzzwords are reported only when there are at least this many... */
  weakMinCount: number;
  /** ...and at least this many per 100 words. */
  weakPer100Words: number;
}

interface Compiled extends PhraseEntry {
  re: RegExp;
}

const compile = (entries: readonly PhraseEntry[]): Compiled[] =>
  entries.map((e) => ({ ...e, re: phraseRegExp(e.pattern) }));

const ALWAYS = [...compile(PHRASES), ...compile(STRONG_WORDS)];
const WEAK = compile(WEAK_WORDS);

interface Hit extends Span {
  text: string;
  entry: Compiled;
}

function search(entries: Compiled[], prose: string, allow: Set<string>): Hit[] {
  const hits: Hit[] = [];
  for (const entry of entries) {
    if (allow.has(entry.key.toLowerCase())) continue;
    for (const h of findAll(entry.re, prose)) {
      const text = oneLine(h.text);
      if (!allow.has(text.toLowerCase())) hits.push({ ...h, text, entry });
    }
  }
  return hits;
}

export const stockPhrases = defineRule<StockPhrasesOptions>({
  meta: {
    id: 'stock-phrases',
    category: 'phrases',
    // A warning, not an error: on the eval samples it separates current chatbots from people only weakly.
    // It stays on because text pasted from older and cheaper chatbots is full of these phrases.
    defaultSeverity: 'warn',
    label: 'stock phrase',
    description: 'Clichés and buzzwords that chatbots overuse.',
    explanation: 'Chatbots reach for the same handful of phrases, so readers now take them as a sign nobody wrote the text.',
    languages: ['en'],
    fixable: false,
    weight: 3,
    defaultOptions: { ban: [], allow: [], weakMinCount: 3, weakPer100Words: 1 },
  },
  check(doc, ctx) {
    const { ban, allow, weakMinCount, weakPer100Words } = ctx.options;
    const allowed = new Set(allow.map((a) => oneLine(a).toLowerCase()));
    const banned = ban
      .filter((b) => b.trim())
      .map((b): Compiled => ({ key: b.trim(), pattern: b, re: literalPhraseRegExp(b) }));

    const strong = dropOverlaps(search([...ALWAYS, ...banned], doc.prose, allowed));
    for (const hit of strong) {
      ctx.report({
        start: hit.start,
        end: hit.end,
        message: hit.entry.residue ? `Leftover chatbot text: "${hit.text}".` : `Stock phrase: "${hit.text}".`,
        data: { key: hit.entry.key, tier: hit.entry.residue ? 'residue' : 'phrase' },
      });
    }

    // A weak word inside a reported phrase ("seamlessly integrate") is already covered.
    const weak = dropOverlaps(search(WEAK, doc.prose, allowed)).filter(
      (w) => !strong.some((s) => w.start < s.end && s.start < w.end),
    );
    const words = doc.wordCount;
    if (weak.length < weakMinCount || (weak.length / Math.max(words, 1)) * 100 < weakPer100Words) return;

    const first = weak[0]!;
    const names = [...new Set(weak.map((w) => w.text.toLowerCase()))];
    const listed = names.length > 3 ? `${names.slice(0, 3).join(', ')}, and ${names.length - 3} more` : names.join(', ');
    const summary = `${weak.length} buzzwords in ${words} words`;
    ctx.report({
      start: first.start,
      end: first.end,
      message: `Buzzwords pile up (${summary}): ${listed}.`,
      summary,
      spans: weak.map(({ start, end }) => ({ start, end })),
      data: { tier: 'weak', count: weak.length, words, keys: [...new Set(weak.map((w) => w.entry.key))] },
    });
  },
});
