import { countWords, type Document, type Sentence } from '../core/document.js';
import { defineRule } from '../core/rule-helpers.js';
import type { Span } from '../core/types.js';
import { CALENDAR_WORDS, CLAUSE_OPENER_WORDS, INTRO_WORDS, LIST_CONJUNCTIONS, NOT_PROPER, SUBJECT_PRONOUNS } from '../lang/en/triads.js';

export interface RuleOfThreeOptions {
  /** Longest list item, in words, that still counts as a short item. */
  maxItemWords: number;
  /** Longest sentence, in words, that counts as a fragment in "Plan. Track. Deliver.". */
  maxFragmentWords: number;
  /** Never report fewer triads than this. */
  minCount: number;
  /** Report when there are more than this many triads per 1000 words. */
  maxPer1000Words: number;
}

interface Segment extends Span {
  text: string;
  words: number;
  /** The character that separates this segment from the one before, or '' at the start of the sentence. */
  sep: string;
}

const SEPARATOR = /[,;:()—–]|\s-\s/g;
const CONJ = new RegExp(`^(?:${LIST_CONJUNCTIONS.join('|')})\\s+`, 'iu');
const INNER_CONJ = new RegExp(`\\s(?:${LIST_CONJUNCTIONS.join('|')})\\s+`, 'iu');
const PRONOUNS = new Set(SUBJECT_PRONOUNS);
const CALENDAR = new Set(CALENDAR_WORDS);
const CLAUSE_OPENERS = new Set(CLAUSE_OPENER_WORDS);
const INTRO = new Set(INTRO_WORDS);
const NOT_PROPER_WORDS = new Set(NOT_PROPER);
const WORD = /[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu;
const QUOTE_START = /^["“”'‘’(]/;

function segments(doc: Document, s: Sentence): Segment[] {
  const text = doc.prose.slice(s.start, s.end);
  const out: Segment[] = [];
  let from = 0;
  let sep = '';
  const push = (to: number, nextSep: string) => {
    const raw = text.slice(from, to);
    const lead = raw.length - raw.trimStart().length;
    const body = raw.trim().replace(/[.!?]+$/, '');
    out.push({ start: s.start + from + lead, end: s.start + from + lead + body.length, text: body, words: countWords(body), sep });
    sep = nextSep;
  };
  for (const m of text.matchAll(SEPARATOR)) {
    push(m.index, m[0].trim());
    from = m.index + m[0].length;
  }
  push(text.length, '');
  return out;
}

function firstWord(text: string): string {
  WORD.lastIndex = 0;
  return WORD.exec(text)?.[0] ?? '';
}

/**
 * The first item of a list, taken from the segment before the second item.
 * That segment often carries the lead-in too ("Our service is fast"), so when
 * it is much longer than the second item only its last words are the item.
 * An introductory phrase at the start of a sentence ("In a changing world,")
 * is not an item at all.
 */
function firstItem(
  a: Segment,
  bWords: number,
  maxWords: number,
  oxford: boolean,
): { text: string; start: number; atStart: boolean } | null {
  const k = Math.min(Math.max(bWords, 1), maxWords);
  if (a.words <= Math.min(2 * k + 1, maxWords)) return { text: a.text, start: a.start, atStart: a.sep === '' };
  // Without the serial comma, "In a changing world, knowledge and skills fade" looks like a list.
  if (!oxford && a.sep === '' && INTRO.has(firstWord(a.text).toLowerCase())) return null;
  const words = [...a.text.matchAll(WORD)];
  if (words.length <= k) return { text: a.text, start: a.start, atStart: a.sep === '' };
  const from = words[words.length - k]!.index;
  return { text: a.text.slice(from), start: a.start + from, atStart: false };
}

/** Whether three item texts read as a rhetorical triad rather than a list of names, numbers or dates. */
function isTriad(input: string[], sentenceStart: boolean[], maxWords: number, maxLast: number): boolean {
  const items = [...input];
  // "We plan, build, and ship": the subject belongs to the sentence, not to the first item.
  const leads = items.map((t) => firstWord(t).toLowerCase());
  if (PRONOUNS.has(leads[0]!) && !PRONOUNS.has(leads[1]!) && !PRONOUNS.has(leads[2]!)) {
    items[0] = items[0]!.slice(items[0]!.indexOf(firstWord(items[0]!)) + firstWord(items[0]!).length).trim();
    sentenceStart = [false, false, false];
  }
  const counts = items.map(countWords);
  if (counts.some((c) => c === 0) || counts[0]! > maxWords || counts[1]! > maxWords || counts[2]! > maxLast) return false;
  const firsts = items.map(firstWord);
  const lower = firsts.map((w) => w.toLowerCase());
  if (items.filter((t) => /\p{N}/u.test(t)).length >= 2) return false;
  if (items.some((t) => (t.match(WORD) ?? []).some((w) => CALENDAR.has(w.toLowerCase())))) return false;
  const proper = items.filter((t, i) =>
    (t.match(WORD) ?? []).some((w, k) => /^\p{Lu}/u.test(w) && !NOT_PROPER_WORDS.has(w.toLowerCase()) && !(k === 0 && sentenceStart[i])),
  ).length;
  if (proper >= 2) return false;
  if (lower.some((w) => PRONOUNS.has(w)) && !lower.every((w) => w === lower[0])) return false;
  if (lower.some((w) => CLAUSE_OPENERS.has(w))) return false;
  // The first two items are whole; their lengths should roughly match.
  const [a, b] = [counts[0]!, counts[1]!];
  if (Math.max(a, b) > 2 * Math.min(a, b) + 1) return false;
  return true;
}

function commaTriads(doc: Document, s: Sentence, o: RuleOfThreeOptions): Span[] {
  const segs = segments(doc, s);
  const found: Span[] = [];
  const maxLast = o.maxItemWords + 2;
  const enumerationBefore = (a: number) => {
    const prev = segs[a - 1];
    return segs[a]!.sep === ',' && prev !== undefined && prev.words > 0 && prev.words <= o.maxItemWords;
  };
  for (let j = 1; j < segs.length; j++) {
    const c = segs[j]!;
    if (c.sep !== ',') continue;
    const next = segs[j + 1];
    const oxford = CONJ.exec(c.text);
    if (oxford && j >= 2 && segs[j - 1]!.sep === ',') {
      // "A, B, and C"
      const a = segs[j - 2]!;
      const b = segs[j - 1]!;
      if (enumerationBefore(j - 2)) continue;
      const first = firstItem(a, b.words, o.maxItemWords, true);
      if (first && isTriad([first.text, b.text, c.text.slice(oxford[0].length)], [first.atStart, false, false], o.maxItemWords, maxLast)) {
        found.push({ start: first.start, end: c.end });
      }
      continue;
    }
    if (oxford) continue;
    const inner = INNER_CONJ.exec(c.text);
    if (!inner || (next && next.sep === ',' && CONJ.test(next.text))) continue;
    // "A, B and C"
    const a = segs[j - 1]!;
    if (enumerationBefore(j - 1)) continue;
    const bText = c.text.slice(0, inner.index);
    const cText = c.text.slice(inner.index + inner[0].length);
    const first = firstItem(a, countWords(bText), o.maxItemWords, false);
    if (first && isTriad([first.text, bText, cText], [first.atStart, false, false], o.maxItemWords, maxLast)) {
      found.push({ start: first.start, end: c.end });
    }
  }
  // "Three things matter: clarity, speed, focus."
  const n = segs.length;
  if (n >= 4) {
    const [a, b, c] = [segs[n - 3]!, segs[n - 2]!, segs[n - 1]!];
    if (a.sep === ':' && b.sep === ',' && c.sep === ',' && ![a, b, c].some((x) => CONJ.test(x.text))) {
      if (isTriad([a.text, b.text, c.text], [false, false, false], o.maxItemWords, o.maxItemWords)) {
        found.push({ start: a.start, end: c.end });
      }
    }
  }
  return found;
}

/** "Plan. Track. Deliver.": exactly three short sentences in a row. */
function fragmentTriads(doc: Document, o: RuleOfThreeOptions): Span[] {
  const found: Span[] = [];
  const ss = doc.sentences;
  const short = (s: Sentence | undefined, block: number) =>
    s !== undefined && s.block === block && s.words <= o.maxFragmentWords && /[.!]$/.test(s.text) && !QUOTE_START.test(s.text);
  for (let i = 0; i + 2 < ss.length; i++) {
    const first = ss[i]!;
    const b = first.block;
    if (!short(first, b) || !short(ss[i + 1], b) || !short(ss[i + 2], b)) continue;
    if (short(ss[i - 1], b) || short(ss[i + 3], b)) continue;
    found.push({ start: first.start, end: ss[i + 2]!.end });
    i += 2;
  }
  return found;
}

export const ruleOfThree = defineRule<RuleOfThreeOptions>({
  meta: {
    id: 'rule-of-three',
    category: 'structure',
    defaultSeverity: 'warn',
    label: 'lists of three',
    description: 'Lists of exactly three short items ("fast, simple, and reliable"), again and again.',
    explanation:
      'Chatbots group almost everything in threes because it sounds balanced, so a page full of triplets reads as generated rather than thought through.',
    languages: ['en'],
    fixable: false,
    weight: 2,
    minWords: 150,
    defaultOptions: { maxItemWords: 5, maxFragmentWords: 3, minCount: 3, maxPer1000Words: 10 },
  },
  check(doc, ctx) {
    const o = ctx.options;
    const spans: Span[] = [...doc.sentences.flatMap((s) => commaTriads(doc, s, o)), ...fragmentTriads(doc, o)].sort(
      (x, y) => x.start - y.start,
    );
    const words = doc.wordCount;
    if (spans.length < o.minCount || (spans.length / Math.max(words, 1)) * 1000 <= o.maxPer1000Words) return;
    const summary = `${spans.length} lists of three in ${words} words`;
    ctx.report({
      ...spans[0]!,
      message: `${summary}. Keep the one that matters and vary the rest: two items, four, or a plain sentence.`,
      summary,
      spans,
      data: { count: spans.length, words },
    });
  },
});
