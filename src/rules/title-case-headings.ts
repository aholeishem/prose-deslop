import type { Document } from '../core/document.js';
import { defineRule, oneLine } from '../core/rule-helpers.js';
import type { Span } from '../core/types.js';
import { ALWAYS_CAPITALISED, MINOR_WORDS } from '../lang/en/title-case.js';

export interface TitleCaseHeadingsOptions {
  /** Judge only documents with at least this many headings that can be judged. */
  minHeadings: number;
  /** Report when more than this share of those headings are in Title Case. */
  maxShare: number;
}

const WORD = /[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu;

type Style = 'title' | 'sentence' | 'unknown';

/**
 * Words written with a capital in the middle of a body sentence are names
 * ("Paris", "Kubernetes"), so a heading that capitalises them says nothing.
 */
function properNouns(doc: Document): Set<string> {
  const names = new Set<string>();
  for (const s of doc.sentences) {
    let first = true;
    for (const m of s.text.matchAll(WORD)) {
      if (!first && /^\p{Lu}/u.test(m[0])) names.add(m[0].replace(/['’]s$/u, ''));
      first = false;
    }
  }
  return names;
}

/** Classify a heading by its content words after the first word. */
export function headingStyle(heading: string, names: ReadonlySet<string> = new Set()): Style {
  // The first word, and the first word after a colon or dash ("Part 2: What we learned"), say nothing.
  const words = heading.split(/[:—–]|\s-\s/).flatMap((part) => [...part.matchAll(WORD)].map((m) => m[0]).slice(1));
  let upper = 0;
  let lower = 0;
  for (const w of words) {
    const bare = w.replace(/['’]s$/u, '');
    if (MINOR_WORDS.has(w.toLowerCase())) continue;
    if (/\p{N}/u.test(w)) continue; // "2024", "3D"
    if (w.length > 1 && w === w.toUpperCase()) continue; // acronyms: "API", "NASA"
    if (/^\p{Ll}+\p{Lu}/u.test(w) || /^\p{Lu}[\p{Ll}]+\p{Lu}/u.test(w)) continue; // "iPhone", "GitHub"
    if (ALWAYS_CAPITALISED.has(bare) || names.has(bare)) continue;
    if (/^\p{Lu}/u.test(w)) upper++;
    else if (/^\p{Ll}/u.test(w)) lower++;
  }
  if (upper + lower < 2) return 'unknown';
  if (lower === 0) return 'title';
  if (upper === 0) return 'sentence';
  return upper / (upper + lower) >= 0.75 ? 'title' : 'sentence';
}

export const titleCaseHeadings = defineRule<TitleCaseHeadingsOptions>({
  meta: {
    id: 'title-case-headings',
    category: 'formatting',
    defaultSeverity: 'off',
    label: 'Title Case headings',
    description: 'Headings With Every Word Capitalised, where most modern writing uses sentence case.',
    explanation:
      'Chatbots capitalise every word of a heading out of habit, while most style guides for the web ask for sentence case.',
    languages: ['en'],
    fixable: false,
    weight: 1,
    defaultOptions: { minHeadings: 3, maxShare: 0.5 },
  },
  check(doc, ctx) {
    const { minHeadings, maxShare } = ctx.options;
    const names = properNouns(doc);
    const judged: { span: Span; style: Style; text: string }[] = [];
    for (const b of doc.blocks) {
      if (b.type !== 'heading') continue;
      const text = oneLine(doc.prose.slice(b.contentStart, b.end).replace(/[#]+\s*$/, ''));
      const style = headingStyle(text, names);
      if (style !== 'unknown') judged.push({ span: { start: b.contentStart, end: b.end }, style, text });
    }
    if (judged.length < minHeadings) return;
    const title = judged.filter((h) => h.style === 'title');
    if (title.length / judged.length <= maxShare) return;

    const summary = `${title.length} of ${judged.length} headings in Title Case`;
    ctx.report({
      ...title[0]!.span,
      message: `${summary}, such as "${title[0]!.text}". Use sentence case: capitalise only the first word and names.`,
      summary,
      spans: title.map((h) => h.span),
    });
  },
});
