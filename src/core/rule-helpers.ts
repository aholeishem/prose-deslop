import type { Rule, Span } from './types.js';

/** Identity helper that gives rule authors type checking on options. */
export function defineRule<O>(rule: Rule<O>): Rule<O> {
  return rule;
}

export function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const NOT_WORD_BEFORE = '(?<![\\p{L}\\p{N}])';
const NOT_WORD_AFTER = '(?![\\p{L}\\p{N}])';

/**
 * Compile a phrase pattern into a whole-word, case-insensitive matcher.
 *
 * The source is a regular expression in which a space means "any whitespace"
 * (so phrases survive line wraps) and a straight apostrophe also matches a
 * curly one. Word edges use Unicode classes so the same helper works for
 * non-Latin scripts.
 */
export function phraseRegExp(source: string): RegExp {
  const flexible = source.replace(/ /g, '\\s+').replace(/'/g, "['’]");
  return new RegExp(`${NOT_WORD_BEFORE}(?:${flexible})${NOT_WORD_AFTER}`, 'giu');
}

/** Compile a user-supplied literal phrase (no regex syntax). */
export function literalPhraseRegExp(phrase: string): RegExp {
  return phraseRegExp(escapeRegExp(phrase.trim()));
}

export interface Hit extends Span {
  text: string;
}

export function findAll(re: RegExp, text: string): Hit[] {
  const hits: Hit[] = [];
  for (const m of text.matchAll(re)) {
    if (m[0].length === 0) continue;
    hits.push({ start: m.index, end: m.index + m[0].length, text: m[0] });
  }
  return hits;
}

/** Keep the earliest, longest hit wherever hits overlap. Input order breaks ties. */
export function dropOverlaps<T extends Span>(hits: T[]): T[] {
  const sorted = hits
    .map((hit, order) => ({ hit, order }))
    .sort((a, b) => a.hit.start - b.hit.start || b.hit.end - a.hit.end || a.order - b.order);
  const kept: T[] = [];
  let lastEnd = -1;
  for (const { hit } of sorted) {
    if (hit.start < lastEnd) continue;
    kept.push(hit);
    lastEnd = hit.end;
  }
  return kept;
}

/** Collapse whitespace so a passage fits on one line of a message. */
export function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}
