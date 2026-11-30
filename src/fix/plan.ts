import { Document } from '../core/document.js';
import type { BlockType } from '../core/document.js';
import type { Finding, Span } from '../core/types.js';

/** One flagged passage inside a unit: the finding and the span of it that falls here. */
export interface UnitPassage {
  finding: Finding;
  span: Span;
  /** The passage as written. */
  text: string;
}

/** A stretch of text sent to the model as one rewrite. Units never overlap. */
export interface RewriteUnit extends Span {
  /** 1-based, stable within one plan. */
  id: number;
  /** The text being rewritten, exactly as in the document. */
  text: string;
  /** "sentences" for prose, the block type for headings, list items and tables, "document" for --full. */
  kind: 'sentences' | 'document' | Exclude<BlockType, 'paragraph'>;
  /** 1-based line the unit starts on. */
  line: number;
  /** The surrounding paragraph or block, read-only, for the model's understanding. */
  context: Span & { text: string };
  /** Each flagged passage in the unit. */
  passages: UnitPassage[];
  /** Distinct findings touching the unit. */
  findings: Finding[];
}

export interface PlanOptions {
  lang?: string;
  maskBlockquotes?: boolean;
}

/** Every passage a finding covers. */
export function findingSpans(finding: Finding): Span[] {
  return finding.spans && finding.spans.length > 0 ? finding.spans : [{ start: finding.start, end: finding.end }];
}

const isSpace = (ch: string | undefined) => ch === undefined || /\s/.test(ch);

interface Draft extends Span {
  block: number;
  kind: RewriteUnit['kind'];
  passages: UnitPassage[];
}

/**
 * Group findings into rewrite units.
 *
 * Prose: the sentence or run of adjacent sentences holding flagged passages.
 * Headings, list items and table rows: the whole block (its content, after the
 * "## " or "- " marker). Units in the same block that touch are merged, so no
 * two units overlap. Passages outside any block (code, front matter) are left alone.
 */
export function planUnits(text: string, findings: readonly Finding[], options: PlanOptions = {}): RewriteUnit[] {
  const doc = new Document(text, { lang: options.lang, maskBlockquotes: options.maskBlockquotes });
  const drafts: Draft[] = [];
  const blockAt = (offset: number) =>
    doc.blocks.findIndex((b) => offset >= b.start && offset < Math.max(b.end, b.contentStart + 1));

  for (const finding of findings) {
    for (const span of findingSpans(finding)) {
      if (span.end <= span.start) continue;
      const blockIndex = blockAt(span.start);
      if (blockIndex === -1) continue;
      const block = doc.blocks[blockIndex]!;
      // A passage that runs across blocks cannot be rewritten in place.
      if (span.end > block.end) continue;
      const passage: UnitPassage = { finding, span, text: text.slice(span.start, span.end) };

      let start: number;
      let end: number;
      let kind: RewriteUnit['kind'];
      if (block.type === 'paragraph') {
        const hit = doc.sentences.filter((s) => s.block === blockIndex && s.start < span.end && s.end > span.start);
        start = Math.min(span.start, ...hit.map((s) => s.start));
        end = Math.max(span.end, ...hit.map((s) => s.end));
        kind = 'sentences';
        // Sentence bounds come from the prose view, which blanks markup; take the
        // "**", "`code`" or link syntax touching the edges along, so no rewrite cuts through it.
        while (start > block.contentStart && !isSpace(text[start - 1])) start--;
        while (end < block.end && !isSpace(text[end])) end++;
      } else {
        start = block.contentStart;
        end = block.end;
        kind = block.type;
      }
      drafts.push({ start, end, block: blockIndex, kind, passages: [passage] });
    }
  }

  drafts.sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: Draft[] = [];
  for (const d of drafts) {
    const last = merged[merged.length - 1];
    const touches =
      last !== undefined &&
      last.block === d.block &&
      (d.start <= last.end || text.slice(last.end, d.start).trim() === '');
    if (last && touches) {
      last.end = Math.max(last.end, d.end);
      last.passages.push(...d.passages);
    } else {
      merged.push({ ...d, passages: [...d.passages] });
    }
  }

  return merged.map((d, i) => {
    const block = doc.blocks[d.block]!;
    return finishUnit(text, doc, i + 1, d, { start: block.start, end: block.end });
  });
}

/** `--full`: the whole document is one unit, with every finding attached. */
export function planFull(text: string, findings: readonly Finding[]): RewriteUnit[] {
  const doc = new Document(text);
  const passages = findings.flatMap((finding) =>
    findingSpans(finding).map((span) => ({ finding, span, text: text.slice(span.start, span.end) })),
  );
  const draft: Draft = { start: 0, end: text.length, block: -1, kind: 'document', passages };
  return [finishUnit(text, doc, 1, draft, { start: 0, end: 0 })];
}

function finishUnit(text: string, doc: Document, id: number, d: Draft, context: Span): RewriteUnit {
  const findings: Finding[] = [];
  for (const p of d.passages) if (!findings.includes(p.finding)) findings.push(p.finding);
  d.passages.sort((a, b) => a.span.start - b.span.start);
  return {
    id,
    start: d.start,
    end: d.end,
    text: text.slice(d.start, d.end),
    kind: d.kind,
    line: doc.positionAt(d.start).line,
    context: { ...context, text: text.slice(context.start, context.end) },
    passages: d.passages,
    findings,
  };
}
