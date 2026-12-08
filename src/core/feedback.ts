import { SHORT } from './name.js';
import type { Severity } from './types.js';

/** Schema id written into every record. */
export const FEEDBACK_SCHEMA = `${SHORT}.feedback/v1` as const;
/** Context kept on each side of a unit, at most. */
export const FEEDBACK_CONTEXT_CHARS = 300;

export type FeedbackSource = 'cli' | 'extension' | 'mcp';
export type FeedbackDecision = 'accepted' | 'rejected' | 'edited';
/** How the rewrite was made: a plain rewrite, or one that used the writer's answers to questions. */
export type FeedbackMethod = 'rewrite' | 'ask';

/**
 * One decision on one rewrite, as appended to `.deslop/feedback.jsonl` (CLI)
 * or kept in extension storage. Preference pairs fall out of the records with
 * `reviewed: true`: accepted means suggestion beats original, rejected the
 * reverse, edited means final beats both. Records with `reviewed: false` were
 * applied in bulk (`--fix`, "yes", "accept all") without anyone judging each
 * rewrite, so they say nothing about preference.
 */
export interface FeedbackRecord {
  schema: typeof FEEDBACK_SCHEMA;
  id: string;
  /** ISO 8601. */
  ts: string;
  tool: { version: string; rulesetHash: string };
  source: FeedbackSource;
  /**
   * How the rewrite was made. Written only by callers that offer more than
   * one way (the extension); absent means a plain rewrite.
   */
  method?: FeedbackMethod;
  doc: { file: string | null; lang: string; format: 'markdown' | 'text' };
  unit: { start: number; end: number; line: number };
  context: { before: string; after: string };
  original: string;
  suggestion: string;
  /** Equals suggestion when accepted, original when rejected, the user's text when edited. */
  final: string;
  decision: FeedbackDecision;
  /**
   * True when a person looked at this rewrite and made this decision on it
   * (review mode, a thumbs click, an MCP host passing the user's decision);
   * false when it was applied in bulk without being looked at.
   */
  reviewed: boolean;
  rules: { id: string; severity: Severity; span: [number, number]; text: string }[];
  /** Null fields when no model call was made by this tool (the extension asks the chatbot itself). */
  model: { provider: string | null; model: string | null; mode: 'spans' | 'full' | null; promptVersion: string | null };
  guards: { passed: boolean; failed: string[] };
  scores: { original: number | null; suggestion: number | null; final: number | null };
}

export interface FeedbackInput {
  version: string;
  rulesetHash: string;
  source: FeedbackSource;
  /** Written into the record only when given. See `FeedbackRecord.method`. */
  method?: FeedbackMethod;
  /** The whole document the unit sits in, for context. */
  text: string;
  file?: string | null;
  lang?: string;
  format?: 'markdown' | 'text';
  unit: { start: number; end: number; line?: number };
  suggestion: string;
  decision: FeedbackDecision;
  /** Whether a person judged this one rewrite. See `FeedbackRecord.reviewed`. */
  reviewed: boolean;
  /** Required when edited; otherwise derived from the decision. */
  final?: string;
  rules?: FeedbackRecord['rules'];
  model?: Partial<FeedbackRecord['model']> | null;
  guards?: FeedbackRecord['guards'];
  scores?: Partial<FeedbackRecord['scores']>;
  /** Injected for tests; defaults to crypto.randomUUID() and now. */
  id?: string;
  ts?: string | Date;
}

function lineAt(text: string, offset: number): number {
  let line = 1;
  for (let i = 0; i < offset && i < text.length; i++) if (text.charCodeAt(i) === 10) line++;
  return line;
}

function randomId(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c?.randomUUID) return c.randomUUID();
  // Fallback for very old runtimes: an RFC 4122 v4 shape from Math.random.
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (ch) => {
    const r = (Math.random() * 16) | 0;
    return (ch === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

/** "docs/a.txt" is plain text; everything else, stdin included, is treated as Markdown. */
export function formatOf(file: string | null | undefined): 'markdown' | 'text' {
  return file && /\.txt$/i.test(file) ? 'text' : 'markdown';
}

/** Build a record, filling in id, time, context (capped at 300 chars a side), line and final. */
export function makeFeedbackRecord(input: FeedbackInput): FeedbackRecord {
  const { text, unit } = input;
  const original = text.slice(unit.start, unit.end);
  const final =
    input.decision === 'accepted' ? input.suggestion : input.decision === 'rejected' ? original : (input.final ?? input.suggestion);
  const ts = input.ts instanceof Date ? input.ts.toISOString() : (input.ts ?? new Date().toISOString());
  const file = input.file ?? null;
  return {
    schema: FEEDBACK_SCHEMA,
    id: input.id ?? randomId(),
    ts,
    tool: { version: input.version, rulesetHash: input.rulesetHash },
    source: input.source,
    ...(input.method !== undefined ? { method: input.method } : {}),
    doc: { file, lang: input.lang ?? 'en', format: input.format ?? formatOf(file) },
    unit: { start: unit.start, end: unit.end, line: unit.line ?? lineAt(text, unit.start) },
    context: {
      before: text.slice(Math.max(0, unit.start - FEEDBACK_CONTEXT_CHARS), unit.start),
      after: text.slice(unit.end, unit.end + FEEDBACK_CONTEXT_CHARS),
    },
    original,
    suggestion: input.suggestion,
    final,
    decision: input.decision,
    reviewed: input.reviewed,
    rules: input.rules ?? [],
    model: {
      provider: input.model?.provider ?? null,
      model: input.model?.model ?? null,
      mode: input.model?.mode ?? null,
      promptVersion: input.model?.promptVersion ?? null,
    },
    guards: input.guards ?? { passed: true, failed: [] },
    scores: {
      original: input.scores?.original ?? null,
      suggestion: input.scores?.suggestion ?? null,
      final: input.scores?.final ?? null,
    },
  };
}

/** JSON with object keys sorted at every level, so equal values serialise equally. */
export function stableStringify(value: unknown): string {
  if (value === undefined) return 'null';
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(',')}}`;
}

/** 64-bit FNV-1a over UTF-16 code units, as 16 hex digits. Pure, so it runs the same in Node and browsers. */
export function fnv1a64(text: string): string {
  let hash = 0xcbf29ce484222325n;
  const prime = 0x100000001b3n;
  const mask = 0xffffffffffffffffn;
  for (let i = 0; i < text.length; i++) {
    hash ^= BigInt(text.charCodeAt(i));
    hash = (hash * prime) & mask;
  }
  return hash.toString(16).padStart(16, '0');
}

/** The parts of an active rule that change what gets flagged. `ActiveRule` from resolveRules fits. */
export interface HashableRule {
  rule?: { meta: { id: string } };
  id?: string;
  severity: string;
  options?: Record<string, unknown>;
}

/**
 * A stable hash of the active rule ids, severities and options, so records
 * made under different settings can be told apart. Order does not matter.
 */
export function rulesetHash(rules: readonly HashableRule[]): string {
  const canonical = rules
    .map((r) => ({ id: r.id ?? r.rule?.meta.id ?? '', severity: r.severity, options: r.options ?? {} }))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return `fnv1a64:${fnv1a64(stableStringify(canonical))}`;
}
