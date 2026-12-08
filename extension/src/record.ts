/**
 * Feedback records for a thumbs click, in the shared schema
 * (`src/core/feedback.ts`), with source "extension", the method that made
 * the rewrite, and no model fields:
 * the model runs behind the Deslop rewrite API, which the extension never sees into.
 */

import { resolveRules } from '../../src/core/config.js';
import { makeFeedbackRecord, rulesetHash, type FeedbackMethod, type FeedbackRecord } from '../../src/core/feedback.js';
import { builtinRules } from '../../src/rules/index.js';
import type { Finding } from '../../src/core/types.js';

/** Keep in step with extension/manifest.json (a test checks they match). */
export const EXTENSION_VERSION = '0.1.0';

let cachedHash: string | undefined;
/** Hash of the rule set the extension runs (the recommended defaults). */
export function extensionRulesetHash(): string {
  cachedHash ??= rulesetHash(resolveRules({}, builtinRules));
  return cachedHash;
}

/** One side of a rewrite: the reply as it was, or as rewritten. */
export interface Side {
  text: string;
  score: number;
  band: string;
  findings: Finding[];
}

export interface ThumbInput {
  before: Side;
  after: Side;
  /** Thumbs up: the rewrite is better. Thumbs down: it is not. */
  thumb: 'up' | 'down';
  /** Which button made the rewrite: Deslop ("rewrite") or Ask me ("ask"). Default "rewrite". */
  method?: FeedbackMethod;
  /** Injected by tests. */
  id?: string;
  ts?: string | Date;
}

/**
 * original = the reply Deslop was clicked on, suggestion = the rewrite.
 * final follows the schema: the rewrite when accepted, the original when rejected.
 */
export function thumbRecord(input: ThumbInput): FeedbackRecord {
  const { before, after } = input;
  const decision = input.thumb === 'up' ? 'accepted' : 'rejected';
  return makeFeedbackRecord({
    version: EXTENSION_VERSION,
    rulesetHash: extensionRulesetHash(),
    source: 'extension',
    // Always written here, so the two fixes can be compared by thumbs-up rate.
    method: input.method ?? 'rewrite',
    text: before.text,
    file: null,
    format: 'markdown',
    unit: { start: 0, end: before.text.length, line: 1 },
    suggestion: after.text,
    decision,
    // A thumbs click is a judgement on this one rewrite.
    reviewed: true,
    rules: before.findings.map((f) => ({ id: f.ruleId, severity: f.severity, span: [f.start, f.end], text: f.text })),
    model: null,
    scores: {
      original: before.score,
      suggestion: after.score,
      final: decision === 'accepted' ? after.score : before.score,
    },
    ...(input.id !== undefined ? { id: input.id } : {}),
    ...(input.ts !== undefined ? { ts: input.ts } : {}),
  });
}

/** Records as JSON Lines, one per line, ending with a newline. */
export function toJsonl(records: readonly FeedbackRecord[]): string {
  return records.map((r) => JSON.stringify(r)).join('\n') + (records.length > 0 ? '\n' : '');
}

/**
 * Add a record to the stored list. A second thumb on the same rewrite
 * replaces the first one (`replaceId`), so changing your mind leaves one record.
 */
export function withRecord(records: readonly FeedbackRecord[], record: FeedbackRecord, replaceId?: string): FeedbackRecord[] {
  const kept = replaceId ? records.filter((r) => r.id !== replaceId) : [...records];
  kept.push(record);
  return kept;
}
