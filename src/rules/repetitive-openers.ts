import type { Document, Sentence } from '../core/document.js';
import { defineRule } from '../core/rule-helpers.js';
import type { Span } from '../core/types.js';
import { IGNORED_OPENERS, PRONOUN_OPENERS, WEAK_OPENERS } from '../lang/en/openers-repeat.js';

export interface RepetitiveOpenersOptions {
  /** How many sentences must share an opening before it is reported. */
  minRepeats: number;
  /** How many other sentences may sit between two that share an opening. */
  maxGap: number;
  /** A paragraph up to this many words is short, so a run can continue into the next one. */
  maxShortParagraphWords: number;
}

interface Unit extends Span {
  key: string | null;
  /** The opening as written, for the message. */
  shown: string;
  pronoun: boolean;
}

const WEAK = new Set(WEAK_OPENERS);
const IGNORED = new Set(IGNORED_OPENERS);
const PRONOUNS = new Set(PRONOUN_OPENERS);
const WORD = /\p{L}[\p{L}\p{N}]*(?:['’-][\p{L}\p{N}]+)*/gu;

function unitOf(s: Sentence): Unit {
  const lead = /^[^\p{L}]*/u.exec(s.text)![0];
  const rest = s.text.slice(lead.length);
  const words = [...rest.slice(0, 80).matchAll(WORD)].slice(0, 2).map((m) => m[0]);
  const base = { start: s.start, end: s.end, shown: '', pronoun: false };
  // A sentence must start with its first word, not with a number or a stray letter after one.
  // Runs of questions are a normal way to lay out a problem, so questions never count.
  if (words.length === 0 || !rest.startsWith(words[0]!) || /\?$/.test(s.text)) return { ...base, key: null };
  const first = words[0]!.toLowerCase().replace(/’/g, "'");
  if (IGNORED.has(first)) return { ...base, key: null };
  if (WEAK.has(first)) {
    if (words.length < 2) return { ...base, key: null };
    return { ...base, key: `${first} ${words[1]!.toLowerCase().replace(/’/g, "'")}`, shown: `${words[0]} ${words[1]}` };
  }
  return { ...base, key: first, shown: words[0]!, pronoun: PRONOUNS.has(first) };
}

/** Runs of sentences that can be read as one passage: a paragraph, a list, or a stack of short paragraphs. */
function chains(doc: Document, o: RepetitiveOpenersOptions): Unit[][] {
  const byBlock = new Map<number, Sentence[]>();
  for (const s of doc.sentences) {
    const list = byBlock.get(s.block);
    if (list) list.push(s);
    else byBlock.set(s.block, [s]);
  }
  const out: Unit[][] = [];
  let current: Unit[] = [];
  let prev: { index: number; kind: 'list' | 'short' | 'long' } | null = null;
  doc.blocks.forEach((block, index) => {
    const sentences = byBlock.get(index);
    if (!sentences) {
      if (current.length) out.push(current);
      current = [];
      prev = null;
      return;
    }
    const words = sentences.reduce((n, s) => n + s.words, 0);
    const kind = block.type === 'list-item' ? 'list' : words <= o.maxShortParagraphWords ? 'short' : 'long';
    const continues = prev !== null && prev.index === index - 1 && prev.kind === kind && kind !== 'long';
    if (!continues && current.length) {
      out.push(current);
      current = [];
    }
    // In a list, what matters is how each item opens.
    const units = kind === 'list' ? [unitOf(sentences[0]!)] : sentences.map(unitOf);
    current.push(...units);
    if (kind === 'long') {
      out.push(current);
      current = [];
    }
    prev = { index, kind };
  });
  if (current.length) out.push(current);
  return out;
}

export const repetitiveOpeners = defineRule<RepetitiveOpenersOptions>({
  meta: {
    id: 'repetitive-openers',
    category: 'rhythm',
    defaultSeverity: 'off',
    label: 'repeated sentence openings',
    description: 'Several sentences close together that start with the same word or two.',
    explanation:
      'Chatbots build paragraphs by starting sentence after sentence the same way, which makes the text sound like a chant instead of a person talking.',
    languages: ['en'],
    fixable: false,
    weight: 1,
    defaultOptions: { minRepeats: 3, maxGap: 0, maxShortParagraphWords: 40 },
  },
  check(doc, ctx) {
    const o = ctx.options;
    for (const units of chains(doc, o)) {
      const used = new Set<number>();
      for (let i = 0; i < units.length; i++) {
        const head = units[i]!;
        if (!head.key || used.has(i)) continue;
        const gap = head.pronoun ? 0 : o.maxGap;
        const run = [i];
        let last = i;
        for (let j = i + 1; j < units.length && j - last - 1 <= gap; j++) {
          if (units[j]!.key === head.key) {
            run.push(j);
            last = j;
          }
        }
        if (run.length < o.minRepeats) continue;
        for (const k of run) used.add(k);
        const spans = run.map((k) => ({ start: units[k]!.start, end: units[k]!.end }));
        ctx.report({
          start: spans[0]!.start,
          end: spans[spans.length - 1]!.end,
          message: `${run.length} sentences close together start with "${head.shown}". Vary how they open, or merge them.`,
          spans,
          data: { opener: head.key, count: run.length },
        });
      }
    }
  },
});
