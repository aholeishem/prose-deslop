import type { Document } from '../core/document.js';
import { defineRule, dropOverlaps } from '../core/rule-helpers.js';
import type { Span } from '../core/types.js';
import { CLAUSE_BREAK, CONTRAST_PATTERNS, type ContrastPattern } from '../lang/en/contrast.js';

export interface ContrastConstructionOptions {
  /** Contrast framings allowed per 500 words before plain forms are reported (at least one is always allowed). */
  maxPer500Words: number;
}

interface Hit extends Span {
  form: string;
  tier: ContrastPattern['tier'];
}

/** Start of the clause that holds `offset`: after the last comma, colon or dash in its sentence. */
function clauseStart(doc: Document, offset: number): number {
  const sentence = doc.sentenceAt(offset);
  const base = sentence ? sentence.start : doc.prose.lastIndexOf('\n', offset - 1) + 1;
  let start = base;
  for (let i = offset - 1; i >= base; i--) {
    if (CLAUSE_BREAK.test(doc.prose[i]!)) {
      start = i + 1;
      break;
    }
  }
  while (start < offset && /\s/.test(doc.prose[start]!)) start++;
  return start;
}

/** End of the sentence that holds the last matched character, or of the line outside sentences (headings). */
function sentenceEnd(doc: Document, end: number): number {
  const sentence = doc.sentenceAt(end - 1);
  if (sentence) return Math.max(sentence.end, end);
  const nl = doc.prose.indexOf('\n', end);
  return end + doc.prose.slice(end, nl === -1 ? undefined : nl).trimEnd().length;
}

export const contrastConstruction = defineRule<ContrastConstructionOptions>({
  meta: {
    id: 'contrast-construction',
    category: 'structure',
    defaultSeverity: 'warn',
    label: 'contrast framing',
    description: '"It\'s not X, it\'s Y" and "not only X but also Y", when they show up as a habit.',
    explanation: 'Chatbots knock down a claim nobody made to make the real one sound like a reveal, and they do it again and again.',
    languages: ['en'],
    fixable: false,
    weight: 2,
    defaultOptions: { maxPer500Words: 1 },
  },
  check(doc, ctx) {
    const raw: Hit[] = [];
    // Reveal patterns come first so they win when a plain pattern covers the same words.
    for (const { form, tier, re } of CONTRAST_PATTERNS) {
      for (const m of doc.prose.matchAll(re)) {
        const end = m.index + m[0].length;
        raw.push({ start: clauseStart(doc, m.index), end: sentenceEnd(doc, end), form, tier });
      }
    }
    const hits = dropOverlaps(raw);
    const words = doc.wordCount;
    const allowance = Math.max(1, Math.round((words / 500) * ctx.options.maxPer500Words));
    const repeated = hits.length > allowance;

    for (const hit of hits) {
      if (hit.tier === 'reveal') {
        ctx.report({
          start: hit.start,
          end: hit.end,
          message:
            hit.form === 'fragments'
              ? 'Slogan fragments ("No X. No Y. Just Z."). Say it in a full sentence.'
              : 'Knocks down a claim nobody made. Say what it is.',
          data: { form: hit.form },
        });
      } else if (repeated) {
        ctx.report({
          start: hit.start,
          end: hit.end,
          message: `Contrast framing again: ${hits.length} in ${words} words, where ${allowance} would do.`,
          data: { form: hit.form, count: hits.length, allowance },
        });
      }
    }
  },
});
