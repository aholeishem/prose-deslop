/**
 * The message shapes between the content script and the background worker,
 * and the pure step that puts a rewrite into a copy of the reply's DOM.
 */

import type { ScoreBand } from '../../src/core/score.js';
import { extract, spanToBoundaries, type DomNode, type ExtractOptions } from './extract.js';

export const REWRITE_MESSAGE = 'deslop:rewrite';
export const ASK_MESSAGE = 'deslop:ask';

export const NEEDS_KEY = "Add your own API key in Deslop's settings to rewrite. Opening settings.";

/** The writer's answer to one question from the ask step. */
export interface Answer {
  id: number;
  question: string;
  answer: string;
}

export interface RewriteRequest {
  type: typeof REWRITE_MESSAGE;
  text: string;
  /** The writer's answers, for the "Ask me" fix. */
  answers?: Answer[];
}

export interface AskRequest {
  type: typeof ASK_MESSAGE;
  text: string;
}

/** One question for the writer (src/fix/ask.ts, Question). */
export interface Question {
  id: number;
  question: string;
  passage: string;
}

/** What the ask step returns (src/server/rewrite.ts, AskResponse). */
export interface AskResult {
  questions: Question[];
  before: { score: number; band: ScoreBand };
}

export type AskReply = { ok: true; result: AskResult } | { ok: false; message: string };

/** What the rewrite returns (src/server/rewrite.ts, RewriteResponse). */
export interface RewriteResult {
  text: string;
  replacements: { start: number; end: number; text: string }[];
  before: { score: number; band: ScoreBand };
  after: { score: number; band: ScoreBand };
  rewritten: number;
  kept: number;
}

export type RewriteReply = { ok: true; result: RewriteResult } | { ok: false; message: string };

function isAnswer(a: unknown): a is Answer {
  const r = a as Answer;
  return typeof a === 'object' && a !== null && Number.isInteger(r.id) && typeof r.question === 'string' && typeof r.answer === 'string';
}

export function isRewriteRequest(m: unknown): m is RewriteRequest {
  if (typeof m !== 'object' || m === null) return false;
  const r = m as RewriteRequest;
  return r.type === REWRITE_MESSAGE && typeof r.text === 'string' && (r.answers === undefined || (Array.isArray(r.answers) && r.answers.every(isAnswer)));
}

export function isAskRequest(m: unknown): m is AskRequest {
  return typeof m === 'object' && m !== null && (m as AskRequest).type === ASK_MESSAGE && typeof (m as AskRequest).text === 'string';
}

export const OPTIONS_MESSAGE = 'deslop:options';

/** Ask the background worker to open the settings page (a content script cannot). */
export interface OptionsRequest {
  type: typeof OPTIONS_MESSAGE;
}

export function isOptionsRequest(m: unknown): m is OptionsRequest {
  return typeof m === 'object' && m !== null && (m as OptionsRequest).type === OPTIONS_MESSAGE;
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
