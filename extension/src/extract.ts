/**
 * Turn a chatbot reply's DOM into Markdown-ish text for the linter, plus a map
 * from text offsets back to DOM text nodes, so a finding's spans become Ranges.
 *
 * Output shape: headings as "# ", bold as "**", list items as "- " or "1. ",
 * blockquotes as "> ", code blocks fenced (the linter masks them), blank lines
 * between blocks. Whitespace collapses the way a browser renders it.
 *
 * Characters that come from the DOM are mapped; characters this module makes
 * up (markers, fences, line breaks between blocks) map to nothing.
 *
 * Pure: it only reads `nodeType`, `nodeName`, `nodeValue`, `childNodes` and
 * `getAttribute`, so the tests drive it with plain objects.
 */

export interface DomNode {
  nodeType: number;
  nodeName: string;
  nodeValue: string | null;
  childNodes: ArrayLike<DomNode>;
  getAttribute?(name: string): string | null;
}

/** A run of text characters copied one to one from a single text node. */
export interface Chunk {
  /** Offset in the extracted text. */
  start: number;
  length: number;
  node: DomNode;
  /** Offset inside the text node's data. */
  offset: number;
}

export interface Extracted {
  text: string;
  /** Sorted by `start`, never overlapping. */
  chunks: Chunk[];
}

export interface ExtractOptions {
  /**
   * Per-site override. `true` skips the element and everything in it, `false`
   * keeps it even when it would be skipped by default (a button that wraps a
   * word of the sentence), `undefined` leaves the default.
   */
  skip?(element: DomNode): boolean | undefined;
}

const ELEMENT = 1;
const TEXT = 3;

/** Never part of the prose. */
const SKIP_TAGS = new Set([
  'SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'SVG', 'IMG', 'PICTURE', 'VIDEO', 'AUDIO', 'CANVAS',
  'BUTTON', 'INPUT', 'TEXTAREA', 'SELECT', 'OPTION', 'IFRAME', 'OBJECT', 'EMBED', 'MATH', 'HEAD', 'TITLE',
]);

const BLOCK_TAGS = new Set([
  'ADDRESS', 'ARTICLE', 'ASIDE', 'DETAILS', 'DIALOG', 'DD', 'DIV', 'DL', 'DT', 'FIELDSET', 'FIGCAPTION',
  'FIGURE', 'FOOTER', 'FORM', 'HEADER', 'HGROUP', 'MAIN', 'NAV', 'P', 'SECTION', 'SUMMARY', 'CAPTION',
  'THEAD', 'TBODY', 'TFOOT', 'CENTER', 'BODY', 'HTML',
]);

const BOLD_TAGS = new Set(['B', 'STRONG']);

function isSpace(code: number): boolean {
  // Space, tab, newline, carriage return, form feed: the whitespace HTML collapses.
  // Non-breaking spaces stay as they are, like a browser keeps them.
  return code === 32 || code === 9 || code === 10 || code === 13 || code === 12;
}

interface PendingSpace {
  text: string;
  node?: DomNode;
  offset?: number;
}

class Writer {
  text = '';
  chunks: Chunk[] = [];
  /** Newlines owed before the next content. */
  private pendingBreak = 0;
  private pendingSpace: PendingSpace | null = null;
  /** Opening inline markers ("**", "`") not written yet, because no content followed them so far. */
  pendingOpeners = '';
  /** A list or heading marker for the next line. */
  private marker = '';
  /** How many of `prefixes` apply on the marker's line. */
  private markerDepth = 0;
  /** Line prefixes: "> " for quotes, indentation for list item continuation lines. */
  prefixes: string[] = [];
  private atLineStart = true;
  /** Inside a list item: blocks there are separated by single line breaks (a tight list). */
  listItemDepth = 0;

  private synthetic(s: string): void {
    this.text += s;
  }

  private mapped(ch: string, node: DomNode, offset: number): void {
    const last = this.chunks[this.chunks.length - 1];
    if (last && last.node === node && last.offset + last.length === offset && last.start + last.length === this.text.length) {
      last.length += ch.length;
    } else {
      this.chunks.push({ start: this.text.length, length: ch.length, node, offset });
    }
    this.text += ch;
  }

  /** Ask for `n` newlines before whatever comes next. */
  lineBreak(n: number): void {
    const capped = this.listItemDepth > 0 ? Math.min(n, 1) : n;
    if (this.text.length > 0) this.pendingBreak = Math.max(this.pendingBreak, capped);
    this.pendingSpace = null;
  }

  setMarker(marker: string, depth: number): void {
    this.marker = marker;
    this.markerDepth = depth;
  }

  /** Make room for content: owed newlines, the line prefix, a collapsed space, open markers. */
  private beginContent(): void {
    if (this.pendingBreak > 0 && this.text.length > 0) {
      const blank = this.prefixes.join('').trimEnd();
      for (let i = 0; i < this.pendingBreak; i++) this.synthetic(i < this.pendingBreak - 1 ? `\n${blank}` : '\n');
      this.atLineStart = true;
    }
    this.pendingBreak = 0;
    if (this.atLineStart) {
      if (this.marker) {
        this.synthetic(this.prefixes.slice(0, this.markerDepth).join('') + this.marker);
        this.marker = '';
      } else {
        this.synthetic(this.prefixes.join(''));
      }
      this.atLineStart = false;
      this.pendingSpace = null;
    } else if (this.pendingSpace) {
      const s = this.pendingSpace;
      if (s.node && s.offset !== undefined) this.mapped(s.text, s.node, s.offset);
      else this.synthetic(s.text);
    }
    this.pendingSpace = null;
    if (this.pendingOpeners) {
      this.synthetic(this.pendingOpeners);
      this.pendingOpeners = '';
    }
  }

  /** Text from a text node, whitespace collapsed. */
  flowText(node: DomNode): void {
    const data = node.nodeValue ?? '';
    for (let i = 0; i < data.length; i++) {
      const code = data.charCodeAt(i);
      if (isSpace(code)) {
        if (this.atLineStart || this.pendingBreak > 0 || this.text.length === 0) continue;
        if (!this.pendingSpace) this.pendingSpace = { text: ' ', node, offset: i };
        continue;
      }
      this.beginContent();
      this.mapped(data[i]!, node, i);
    }
  }

  /** A separator between table cells, written only if more content follows on the line. */
  cellSeparator(): void {
    if (!this.atLineStart && this.pendingBreak === 0 && this.text.length > 0) this.pendingSpace = { text: ' | ' };
  }

  /** Synthetic inline text written right now (closing markers). */
  closeMarker(s: string): void {
    this.synthetic(s);
  }

  /** Start a fenced code block on its own lines. */
  openFence(): void {
    this.lineBreak(this.listItemDepth > 0 ? 1 : 2);
    this.beginContent();
    this.synthetic('```\n');
  }

  closeFence(): void {
    if (!this.text.endsWith('\n')) this.synthetic('\n');
    this.synthetic('```');
    this.atLineStart = false;
    this.lineBreak(2);
  }

  /** Code text, copied exactly. */
  rawText(node: DomNode): void {
    const data = node.nodeValue ?? '';
    for (let i = 0; i < data.length; i++) this.mapped(data[i]!, node, i);
  }

  rawNewline(): void {
    this.synthetic('\n');
  }
}

function tagOf(node: DomNode): string {
  return node.nodeName.toUpperCase();
}

function hiddenByDefault(node: DomNode): boolean {
  const attr = node.getAttribute?.bind(node);
  if (!attr) return false;
  return attr('hidden') !== null || attr('aria-hidden') === 'true';
}

function shouldSkip(node: DomNode, options: ExtractOptions): boolean {
  const verdict = options.skip?.(node);
  if (verdict !== undefined) return verdict;
  return SKIP_TAGS.has(tagOf(node)) || hiddenByDefault(node);
}

function walkRaw(node: DomNode, w: Writer, options: ExtractOptions): void {
  const children = node.childNodes;
  for (let i = 0; i < children.length; i++) {
    const child = children[i]!;
    if (child.nodeType === TEXT) w.rawText(child);
    else if (child.nodeType === ELEMENT) {
      if (shouldSkip(child, options)) continue;
      if (tagOf(child) === 'BR') w.rawNewline();
      else walkRaw(child, w, options);
    }
  }
}

function walkChildren(node: DomNode, w: Writer, options: ExtractOptions): void {
  const children = node.childNodes;
  for (let i = 0; i < children.length; i++) walk(children[i]!, w, options);
}

function walkInlineWrapped(node: DomNode, w: Writer, options: ExtractOptions, marker: string): void {
  const before = w.pendingOpeners.length;
  w.pendingOpeners += marker;
  walkChildren(node, w, options);
  if (w.pendingOpeners.length > before) w.pendingOpeners = w.pendingOpeners.slice(0, before);
  else w.closeMarker(marker);
}

function walkList(node: DomNode, w: Writer, options: ExtractOptions, ordered: boolean): void {
  w.lineBreak(w.listItemDepth > 0 ? 1 : 2);
  const startAttr = Number(node.getAttribute?.('start') ?? '1');
  let n = Number.isFinite(startAttr) ? startAttr : 1;
  const children = node.childNodes;
  for (let i = 0; i < children.length; i++) {
    const child = children[i]!;
    if (child.nodeType === ELEMENT && tagOf(child) === 'LI') {
      if (shouldSkip(child, options)) continue;
      walkListItem(child, w, options, ordered ? `${n++}. ` : '- ');
    } else {
      walk(child, w, options);
    }
  }
  w.lineBreak(w.listItemDepth > 0 ? 1 : 2);
}

function walkListItem(node: DomNode, w: Writer, options: ExtractOptions, marker: string): void {
  w.lineBreak(1);
  w.setMarker(marker, w.prefixes.length);
  w.prefixes.push(' '.repeat(marker.length));
  w.listItemDepth++;
  walkChildren(node, w, options);
  w.listItemDepth--;
  w.prefixes.pop();
  w.lineBreak(1);
}

function walkTable(node: DomNode, w: Writer, options: ExtractOptions): void {
  w.lineBreak(2);
  const visit = (n: DomNode) => {
    const children = n.childNodes;
    for (let i = 0; i < children.length; i++) {
      const child = children[i]!;
      if (child.nodeType !== ELEMENT) continue;
      if (shouldSkip(child, options)) continue;
      const tag = tagOf(child);
      if (tag === 'TR') {
        w.lineBreak(1);
        const cells = child.childNodes;
        let first = true;
        for (let j = 0; j < cells.length; j++) {
          const cell = cells[j]!;
          if (cell.nodeType !== ELEMENT || shouldSkip(cell, options)) continue;
          if (!first) w.cellSeparator();
          first = false;
          walkChildren(cell, w, options);
        }
        w.lineBreak(1);
      } else {
        visit(child);
      }
    }
  };
  visit(node);
  w.lineBreak(2);
}

function walk(node: DomNode, w: Writer, options: ExtractOptions): void {
  if (node.nodeType === TEXT) {
    w.flowText(node);
    return;
  }
  if (node.nodeType !== ELEMENT && node.nodeType !== 11 /* fragment */ && node.nodeType !== 9 /* document */) return;
  if (node.nodeType === ELEMENT && shouldSkip(node, options)) return;
  const tag = tagOf(node);

  if (/^H[1-6]$/.test(tag)) {
    w.lineBreak(2);
    w.setMarker(`${'#'.repeat(Number(tag[1]))} `, w.prefixes.length);
    walkChildren(node, w, options);
    w.setMarker('', 0);
    w.lineBreak(2);
    return;
  }
  switch (tag) {
    case 'BR':
      w.lineBreak(1);
      return;
    case 'HR':
      w.lineBreak(2);
      return;
    case 'PRE':
      w.openFence();
      walkRaw(node, w, options);
      w.closeFence();
      return;
    case 'CODE':
      walkInlineWrapped(node, w, options, '`');
      return;
    case 'UL':
      walkList(node, w, options, false);
      return;
    case 'OL':
      walkList(node, w, options, true);
      return;
    case 'LI':
      // A list item outside a list: treat it as an unordered one.
      walkListItem(node, w, options, '- ');
      return;
    case 'TABLE':
      walkTable(node, w, options);
      return;
    case 'BLOCKQUOTE':
      w.lineBreak(2);
      w.prefixes.push('> ');
      walkChildren(node, w, options);
      w.prefixes.pop();
      w.lineBreak(2);
      return;
  }
  if (BOLD_TAGS.has(tag)) {
    walkInlineWrapped(node, w, options, '**');
    return;
  }
  if (BLOCK_TAGS.has(tag)) {
    w.lineBreak(2);
    walkChildren(node, w, options);
    w.lineBreak(2);
    return;
  }
  walkChildren(node, w, options);
}

/** Extract the text of `root` (its own tag is ignored; only its contents count). */
export function extract(root: DomNode, options: ExtractOptions = {}): Extracted {
  const w = new Writer();
  walkChildren(root, w, options);
  return { text: w.text, chunks: w.chunks };
}

export interface Boundary {
  node: DomNode;
  offset: number;
}

export interface Boundaries {
  start: Boundary;
  end: Boundary;
}

/** Index of the first chunk that ends after `offset`. */
function firstEndingAfter(chunks: readonly Chunk[], offset: number): number {
  let lo = 0;
  let hi = chunks.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    const c = chunks[mid]!;
    if (c.start + c.length <= offset) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * The DOM boundaries of text[start, end). Synthetic characters at the edges
 * are skipped; a span made only of synthetic characters gives null.
 */
export function spanToBoundaries(extracted: Extracted, start: number, end: number): Boundaries | null {
  const { chunks } = extracted;
  if (end <= start || chunks.length === 0) return null;
  const i = firstEndingAfter(chunks, start);
  const first = chunks[i];
  if (!first) return null;
  const from = Math.max(start, first.start);
  if (from >= end) return null;
  // The last chunk that starts before `end`.
  let j = firstEndingAfter(chunks, end);
  if (j >= chunks.length || chunks[j]!.start >= end) j--;
  const last = chunks[j];
  if (!last || j < i) return null;
  const to = Math.min(end, last.start + last.length);
  return {
    start: { node: first.node, offset: first.offset + (from - first.start) },
    end: { node: last.node, offset: last.offset + (to - last.start) },
  };
}

/** True when every text node the map points at is still in `isLive`'s document (used to spot re-renders). */
export function mapIsLive(extracted: Extracted, isLive: (node: DomNode) => boolean): boolean {
  let previous: DomNode | null = null;
  for (const c of extracted.chunks) {
    if (c.node === previous) continue;
    previous = c.node;
    if (!isLive(c.node)) return false;
  }
  return true;
}
