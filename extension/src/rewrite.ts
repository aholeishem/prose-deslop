/**
 * The message shapes between the content script and the background worker,
 * and the pure step that puts a rewrite into a copy of the reply's DOM.
 */

import type { ScoreBand } from '../../src/core/score.js';
import { extract, spanToBoundaries, type DomNode, type ExtractOptions } from './extract.js';

export const REWRITE_MESSAGE = 'deslop:rewrite';

export interface RewriteRequest {
  type: typeof REWRITE_MESSAGE;
  text: string;
}

/** What the API returns (src/server/rewrite.ts, RewriteResponse). */
export interface RewriteResult {
  text: string;
  replacements: { start: number; end: number; text: string }[];
  before: { score: number; band: ScoreBand };
  after: { score: number; band: ScoreBand };
  rewritten: number;
  kept: number;
}

export type RewriteReply = { ok: true; result: RewriteResult } | { ok: false; message: string };

export function isRewriteRequest(m: unknown): m is RewriteRequest {
  return typeof m === 'object' && m !== null && (m as RewriteRequest).type === REWRITE_MESSAGE && typeof (m as RewriteRequest).text === 'string';
}

export function rewriteEndpoint(base: string): string {
  return `${base.replace(/\/+$/, '')}/v1/rewrite`;
}

/** Markdown markers the extracted text carries but the page shows as formatting, never as characters. */
function plain(text: string): string {
  return text.replace(/\*\*|__/g, '');
}

/**
 * Apply `replacements` (offsets into the text `extract` gives for `root`) to
 * the DOM under `root`, in place. Each replacement's text goes into the text
 * node where it starts; anything else it covered is removed. Returns how many
 * were applied; one whose ends fall on made-up characters only is skipped.
 *
 * Call it on a copy of the reply, never on the page's own nodes.
 */
export function applyToDom(root: Node, replacements: RewriteResult['replacements'], options: ExtractOptions = {}): number {
  const extracted = extract(root as unknown as DomNode, options);
  const doc = root.ownerDocument ?? (root as Document);
  let applied = 0;
  // Back to front, so earlier offsets stay valid.
  for (const r of [...replacements].sort((a, b) => b.start - a.start)) {
    const insert = plain(r.text);
    if (r.end > r.start) {
      const b = spanToBoundaries(extracted, r.start, r.end);
      if (!b) continue;
      const range = doc.createRange();
      range.setStart(b.start.node as unknown as Node, b.start.offset);
      range.setEnd(b.end.node as unknown as Node, b.end.offset);
      range.deleteContents();
      if (insert) range.insertNode(doc.createTextNode(insert));
    } else {
      // A pure insertion: put it right after the character before it.
      const b = r.start > 0 ? spanToBoundaries(extracted, r.start - 1, r.start) : spanToBoundaries(extracted, 0, 1);
      if (!b || !insert) continue;
      const range = doc.createRange();
      if (r.start > 0) range.setStart(b.end.node as unknown as Node, b.end.offset);
      else range.setStart(b.start.node as unknown as Node, b.start.offset);
      range.collapse(true);
      range.insertNode(doc.createTextNode(insert));
    }
    applied++;
  }
  root.normalize();
  return applied;
}
