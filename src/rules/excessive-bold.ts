import { countWords, type Block, type Document } from '../core/document.js';
import { defineRule } from '../core/rule-helpers.js';
import type { Span } from '../core/types.js';

export interface ExcessiveBoldOptions {
  /** Report when bold spans outside headings are above this many per 1000 words... */
  maxPer1000Words: number;
  /** ...and there are at least this many of them. */
  minCount: number;
  /** Report a paragraph with more bold phrases (two words or more) than this. Single bold words such as key names do not count here. */
  maxPerParagraph: number;
  /** Report this many list items or paragraphs or more that open with a bold label ("- **Speed:** ..."). */
  minLeadIns: number;
}

// **bold** or __bold__, on one line, not touching inner spaces. Underscores must not touch letters (snake_case).
const BOLD = /\*\*(?=[^\s*])([^\n]*?[^\s*])\*\*|(?<![\p{L}\p{N}_])__(?=[^\s_])([^\n]*?[^\s_])__(?![\p{L}\p{N}_])/gu;

// A bold label that opens a list item or paragraph and is followed by more text:
// "**Speed:** text", "**Speed**: text", "**Speed** - text", "**It lowers stress.** Regular practice..."
const LEAD_IN = /^(?:\*\*([^\n*]+?)\*\*|__([^\n_]+?)__)(\s*[:—–-]\s|\s)?[\s\S]*?[\p{L}\p{N}]/u;

/** The label of a block's bold lead-in, or undefined if it has none. */
function leadInLabel(content: string): string | undefined {
  const m = LEAD_IN.exec(content);
  if (!m) return undefined;
  const label = (m[1] ?? m[2])!.trim();
  if (!/\p{L}/u.test(label)) return undefined;
  return /[:.!?]$/.test(label) || (m[3] !== undefined && /[:—–-]/.test(m[3])) ? label : undefined;
}

/** Headings over lists where bold labels are the point: glossaries, option and parameter references. */
const REFERENCE_HEADING =
  /\b(?:glossary|terms|terminology|definitions|vocabulary|options|parameters|arguments|flags|fields|properties|attributes|settings|commands|api|reference|abbreviations|acronyms|legend|key)\b/iu;

interface Bold extends Span {
  block: number;
  words: number;
  /** Opens its block as a label, or ends in a colon: "**Speed:**". */
  label: boolean;
}

function blockIndexAt(blocks: readonly Block[], offset: number): number {
  return blocks.findIndex((b) => offset >= b.start && offset < b.end);
}

interface Run {
  /** Indexes into doc.blocks. */
  items: number[];
  /** How many different labels: an interview repeats "Q:" and "A:", a chatbot list never repeats. */
  distinct: number;
  glossary: boolean;
}

/**
 * Runs of list items and paragraphs that open with a bold label. A heading, or a
 * paragraph without a label, ends a run. A run whose labels are in alphabetical
 * order, or that sits under a reference heading, is a glossary and is left alone.
 */
function leadInRuns(doc: Document): Run[] {
  const runs: Run[] = [];
  let current: { block: number; label: string }[] = [];
  let heading = '';
  const flush = () => {
    if (current.length === 0) return;
    const labels = current.map((c) => c.label.toLowerCase());
    // Numbered labels ("**1. Ship small.**") are always in order, so they say nothing about a glossary.
    const sorted =
      labels.length >= 4 &&
      labels.every((l) => /^\p{L}/u.test(l)) &&
      labels.every((l, k) => k === 0 || labels[k - 1]!.localeCompare(l) <= 0);
    runs.push({
      items: current.map((c) => c.block),
      distinct: new Set(labels).size,
      glossary: sorted || REFERENCE_HEADING.test(heading),
    });
    current = [];
  };
  doc.blocks.forEach((b, i) => {
    if (b.type === 'heading') {
      flush();
      heading = doc.prose.slice(b.contentStart, b.end);
      return;
    }
    if (b.type !== 'list-item' && b.type !== 'paragraph') return;
    const label = leadInLabel(doc.masked.slice(b.contentStart, b.end));
    if (label !== undefined) current.push({ block: i, label });
    else if (b.type === 'paragraph') flush();
  });
  flush();
  return runs;
}

export const excessiveBold = defineRule<ExcessiveBoldOptions>({
  meta: {
    id: 'excessive-bold',
    category: 'formatting',
    defaultSeverity: 'warn',
    label: 'too much bold',
    description: 'Bold used as decoration instead of for the one thing a reader must not miss.',
    explanation:
      'Chatbots bold a phrase in every line and open every bullet with a bold label, so nothing stands out and the page looks generated.',
    languages: '*',
    fixable: false,
    weight: 2,
    defaultOptions: { maxPer1000Words: 15, minCount: 5, maxPerParagraph: 3, minLeadIns: 3 },
  },
  check(doc, ctx) {
    const { maxPer1000Words, minCount, maxPerParagraph, minLeadIns } = ctx.options;

    const runs = leadInRuns(doc);
    const glossaryBlocks = new Set(runs.filter((r) => r.glossary).flatMap((r) => r.items));
    const labelBlocks = new Set(runs.flatMap((r) => r.items));

    const bolds: Bold[] = [];
    for (const m of doc.masked.matchAll(BOLD)) {
      const inner = m[1] ?? m[2] ?? '';
      // Bold around inline code or a link target is blank once masked.
      if (!/[\p{L}\p{N}]/u.test(inner)) continue;
      const block = blockIndexAt(doc.blocks, m.index);
      const type = doc.blocks[block]?.type;
      if (type === undefined || type === 'heading' || type === 'table') continue;
      if (glossaryBlocks.has(block) && m.index === doc.blocks[block]!.contentStart) continue;
      const opensBlock = m.index === doc.blocks[block]!.contentStart;
      bolds.push({
        start: m.index,
        end: m.index + m[0].length,
        block,
        words: countWords(inner),
        label: /:\s*$/.test(inner) || (labelBlocks.has(block) && opensBlock),
      });
    }
    if (bolds.length === 0) return;

    const words = doc.wordCount;
    const reasons: string[] = [];

    const leadIns = runs.filter((r) => !r.glossary).reduce((n, r) => n + r.distinct, 0);
    if (leadIns >= minLeadIns) reasons.push(`${leadIns} items open with a bold label`);

    const perBlock = new Map<number, number>();
    for (const b of bolds) if (b.words >= 2) perBlock.set(b.block, (perBlock.get(b.block) ?? 0) + 1);
    const busiest = Math.max(0, ...perBlock.values());
    if (busiest > maxPerParagraph) reasons.push(`${busiest} bold phrases in one paragraph`);

    // Single bold words (key names, a defined term) are how careful writers use bold; phrases and labels are decoration.
    // Repeated labels ("**Q:**", a speaker's name) count once.
    const phrases = new Set(
      bolds.filter((b) => b.words >= 2 || b.label).map((b) => doc.masked.slice(b.start, b.end).toLowerCase()),
    ).size;
    if (phrases >= minCount && (phrases / Math.max(words, 1)) * 1000 > maxPer1000Words) {
      reasons.unshift(`${phrases} bold phrases in ${words} words`);
    }
    if (reasons.length === 0) return;

    const summary = reasons[0]!;
    const spans = bolds.map(({ start, end }) => ({ start, end }));
    ctx.report({
      ...spans[0]!,
      message: `${reasons.join('; ')}. Keep bold for the one or two things a reader must not miss.`,
      summary,
      spans,
      data: { bold: bolds.length, words, leadIns, busiestParagraph: busiest },
    });
  },
});
