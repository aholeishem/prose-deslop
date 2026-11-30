import { SHORT } from './name.js';
import type { Span } from './types.js';

export type BlockType = 'heading' | 'paragraph' | 'list-item' | 'table';

export interface Block extends Span {
  type: BlockType;
  /** Where the prose starts, after any "## " or "- " marker. */
  contentStart: number;
  depth?: number;
  marker?: string;
}

export interface Sentence extends Span {
  text: string;
  words: number;
  /** Index into Document.blocks. */
  block: number;
}

export interface DocumentOptions {
  lang?: string;
  /** Quoted text is usually someone else's words, so it is skipped by default. */
  maskBlockquotes?: boolean;
}

const WORD = /[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu;

/** Abbreviations the sentence segmenter wrongly treats as sentence ends. */
const ABBREVIATION_END = /(?:^|[\s(])(?:e\.g|i\.e|etc|vs|cf|mr|mrs|ms|dr|prof|st|no|fig|approx|inc|ltd|jr|sr)\.$/i;

const BARE_DIRECTIVE = new RegExp(`^[ \\t]*${SHORT}-(?:disable-next-line|disable-file|disable|enable)\\b[^\\n]*$`);

export function countWords(text: string): number {
  let n = 0;
  for (const _ of text.matchAll(WORD)) n++;
  return n;
}

/**
 * A text plus everything rules need to know about it. Built once per input.
 *
 * Three views share the same offsets, so a match in any of them maps straight
 * back to the original:
 *   text    the input, untouched
 *   masked  code, URLs, HTML and quotes blanked to spaces
 *   prose   masked, with Markdown markup (**, #, -, [ ]) blanked too
 */
export class Document {
  readonly text: string;
  readonly masked: string;
  readonly prose: string;
  readonly lang: string;
  readonly blocks: Block[] = [];
  readonly sentences: Sentence[] = [];
  readonly wordStarts: number[] = [];
  private readonly lineStarts: number[] = [0];

  constructor(text: string, options: DocumentOptions = {}) {
    this.text = text;
    this.lang = options.lang ?? 'en';
    const masks: Span[] = [];
    this.scanBlocks(masks, options.maskBlockquotes ?? true);
    this.scanInline(masks);
    this.masked = applyMasks(text, masks);
    this.prose = this.blankMarkup(this.masked);
    for (const m of this.prose.matchAll(WORD)) this.wordStarts.push(m.index);
    this.segmentSentences();
  }

  get wordCount(): number {
    return this.wordStarts.length;
  }

  /** 1-based line and column (UTF-16 units) for an offset. */
  positionAt(offset: number): { line: number; column: number } {
    const starts = this.lineStarts;
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid]! <= offset) lo = mid;
      else hi = mid - 1;
    }
    return { line: lo + 1, column: offset - starts[lo]! + 1 };
  }

  /** How many words start before this offset. */
  wordIndexAt(offset: number): number {
    const starts = this.wordStarts;
    let lo = 0;
    let hi = starts.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (starts[mid]! < offset) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  /** The sentence that contains an offset, if any. */
  sentenceAt(offset: number): Sentence | undefined {
    return this.sentences.find((s) => offset >= s.start && offset < s.end);
  }

  private scanBlocks(masks: Span[], maskBlockquotes: boolean): void {
    const text = this.text;
    const n = text.length;
    let frontMatterEnd = 0;
    if (/^---[ \t]*\r?\n/.test(text)) {
      const close = /\n(?:---|\.\.\.)[ \t]*\r?(?:\n|$)/.exec(text);
      if (close) {
        frontMatterEnd = close.index + close[0].length;
        masks.push({ start: 0, end: frontMatterEnd });
      }
    }

    let fence: { char: string; len: number; start: number } | null = null;
    let open: Block | null = null;
    let contentEnd = 0;
    const close = () => {
      if (open) {
        open.end = contentEnd;
        this.blocks.push(open);
        open = null;
      }
    };

    let pos = 0;
    while (pos <= n) {
      const nl = text.indexOf('\n', pos);
      const lineEnd = nl === -1 ? n : nl;
      const lineStart = pos;
      if (lineStart > 0) this.lineStarts.push(lineStart);
      pos = lineEnd + 1;
      if (lineStart < frontMatterEnd) continue;

      let line = text.slice(lineStart, lineEnd);
      if (line.endsWith('\r')) line = line.slice(0, -1);
      const trimmedEnd = lineStart + line.trimEnd().length;

      if (fence) {
        const m = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line);
        if (m && m[1]![0] === fence.char && m[1]!.length >= fence.len) {
          masks.push({ start: fence.start, end: lineEnd });
          fence = null;
        }
        continue;
      }
      const fenceOpen = /^ {0,3}(`{3,}|~{3,})/.exec(line);
      if (fenceOpen) {
        close();
        fence = { char: fenceOpen[1]![0]!, len: fenceOpen[1]!.length, start: lineStart };
        continue;
      }
      if (line.trim() === '') {
        close();
        continue;
      }
      if (BARE_DIRECTIVE.test(line)) {
        close();
        masks.push({ start: lineStart, end: lineEnd });
        continue;
      }

      let offset = 0;
      const quote = /^ {0,3}(?:>[ \t]?)+/.exec(line);
      if (quote) {
        if (maskBlockquotes) {
          close();
          masks.push({ start: lineStart, end: lineEnd });
          continue;
        }
        masks.push({ start: lineStart, end: lineStart + quote[0].length });
        offset = quote[0].length;
        line = line.slice(offset);
        if (line.trim() === '') {
          close();
          continue;
        }
      }
      const at = lineStart + offset;

      const heading = /^ {0,3}(#{1,6})[ \t]+/.exec(line);
      if (heading) {
        close();
        this.blocks.push({
          type: 'heading',
          start: at,
          contentStart: at + heading[0].length,
          end: trimmedEnd,
          depth: heading[1]!.length,
        });
        continue;
      }
      if (/^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/.test(line)) {
        close();
        masks.push({ start: lineStart, end: lineEnd });
        continue;
      }
      if (/^\s*\|/.test(line)) {
        close();
        this.blocks.push({ type: 'table', start: at, contentStart: at, end: trimmedEnd });
        continue;
      }
      const item = /^(\s*)([-*+•]|\d{1,3}[.)])[ \t]+/.exec(line);
      if (item) {
        close();
        open = {
          type: 'list-item',
          start: at + item[1]!.length,
          contentStart: at + item[0].length,
          end: trimmedEnd,
          marker: item[2]!,
        };
        contentEnd = trimmedEnd;
        continue;
      }
      if (!open) {
        const lead = line.length - line.trimStart().length;
        open = { type: 'paragraph', start: at + lead, contentStart: at + lead, end: trimmedEnd };
      }
      contentEnd = trimmedEnd;
    }
    close();
    if (fence) masks.push({ start: fence.start, end: n });
  }

  private scanInline(masks: Span[]): void {
    const text = this.text;
    const whole = [
      /<!--[\s\S]*?-->/g, // HTML comments, including directives
      /`+[^`\n]+`+/g, // inline code
      /^[ \t]*\[[^\]\n]+\]:[ \t]+\S.*$/gm, // link reference definitions
      /\bhttps?:\/\/[^\s<>\])]+/g,
      /\bwww\.[^\s<>\])]+/g,
      /<\/?[a-zA-Z][^>\n]*>/g, // HTML tags and autolinks
      /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, // email addresses
    ];
    for (const re of whole) {
      for (const m of text.matchAll(re)) masks.push({ start: m.index, end: m.index + m[0].length });
    }
    // Link and image targets: keep the visible label, hide "(target)".
    for (const m of text.matchAll(/\]\((?:[^()\n]|\([^()\n]*\))*\)/g)) {
      masks.push({ start: m.index + 1, end: m.index + m[0].length });
    }
  }

  private blankMarkup(masked: string): string {
    const blank = (m: string) => ' '.repeat(m.length);
    let out = masked
      .replace(/\*+|~~+/g, blank)
      .replace(/(?<![\p{L}\p{N}])_+|_+(?![\p{L}\p{N}])/gu, blank)
      .replace(/!?\[|\]|\|/g, blank);
    for (const b of this.blocks) {
      if (b.contentStart > b.start) {
        out = out.slice(0, b.start) + ' '.repeat(b.contentStart - b.start) + out.slice(b.contentStart);
      }
    }
    return out;
  }

  private segmentSentences(): void {
    let segmenter: Intl.Segmenter;
    try {
      segmenter = new Intl.Segmenter(this.lang, { granularity: 'sentence' });
    } catch {
      segmenter = new Intl.Segmenter('en', { granularity: 'sentence' });
    }
    this.blocks.forEach((block, index) => {
      if (block.type !== 'paragraph' && block.type !== 'list-item') return;
      // A newline inside a paragraph is a soft wrap, not a sentence end.
      const chunk = this.prose.slice(block.contentStart, block.end).replace(/[\r\n]/g, ' ');
      let pending: Sentence | null = null;
      for (const part of segmenter.segment(chunk)) {
        const raw = part.segment;
        const trimmed = raw.trim();
        if (!trimmed) continue;
        const start = block.contentStart + part.index + (raw.length - raw.trimStart().length);
        const end = start + trimmed.length;
        if (pending && ABBREVIATION_END.test(pending.text)) {
          pending.end = end;
          pending.text = this.prose.slice(pending.start, end).replace(/[\r\n]/g, ' ');
          continue;
        }
        if (pending) this.pushSentence(pending);
        pending = { start, end, text: trimmed, words: 0, block: index };
      }
      if (pending) this.pushSentence(pending);
    });
  }

  private pushSentence(sentence: Sentence): void {
    sentence.words = countWords(sentence.text);
    if (sentence.words > 0) this.sentences.push(sentence);
  }
}

function applyMasks(text: string, masks: Span[]): string {
  if (masks.length === 0) return text;
  masks.sort((a, b) => a.start - b.start);
  let out = '';
  let pos = 0;
  for (const m of masks) {
    if (m.end <= pos) continue;
    const start = Math.max(m.start, pos);
    out += text.slice(pos, start) + text.slice(start, m.end).replace(/[^\n\r]/g, ' ');
    pos = m.end;
  }
  return out + text.slice(pos);
}
