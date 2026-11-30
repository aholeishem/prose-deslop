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

/** What each form does and what to write instead, so two different framings never get the same note. */
const FORM_ADVICE: Record<string, string> = {
  dash: 'Denies a claim nobody made, then reveals the "real" one after a dash. Drop the denial and say what it is.',
  'full-stop': 'Plays the first idea down ("not just X") so the next sentence sounds bigger. Start with the second sentence.',
  fragments: 'Slogan fragments ("No X. No Y. Just Z."). Say it in a full sentence.',
  'less-more': 'A "less X, more Y" seesaw. Say the one thing you mean.',
  'not-only-but-also': '"Not only... but also" dresses up a plain "and". Use "and".',
  'not-just-but': '"Not just X but Y" turns a plain list into a reveal. Name both things plainly.',
  comma: '"It\'s not X, it\'s Y" corrects a claim nobody made. Say what it is.',
  'two-sentences': 'Denies X in one sentence, then restates it as Y in the next. Keep only the second sentence.',
  'not-x-but-x': '"Not that X, but that Y" sets up a contrast nobody asked for. Say Y directly.',
  'comma-not': 'Tacks ", not X" on the end to sound decisive. Cut the tail unless someone really thinks X.',
  'verb-restart': '"They don\'t X. They X Y." Repeats the verb for a twist. Say Y directly.',
  elliptical: 'A slogan-style pair ("Plans change. Purpose doesn\'t."). Write it as one plain sentence.',
  'more-than-just': '"More than just a..." is a sales line. Say what it is.',
};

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

    let nth = 0;
    for (const hit of hits) {
      nth++;
      const advice = FORM_ADVICE[hit.form] ?? 'Sets up a claim nobody made, then corrects it. Say what it is.';
      if (hit.tier === 'reveal') {
        ctx.report({ start: hit.start, end: hit.end, message: advice, data: { form: hit.form } });
      } else if (repeated) {
        ctx.report({
          start: hit.start,
          end: hit.end,
          message: `${advice} (${nth} of ${hits.length} contrast framings in ${words} words; ${allowance} would do.)`,
          data: { form: hit.form, count: hits.length, allowance },
        });
      }
    }
  },
});
