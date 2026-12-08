import type { FixMode } from '../core/types.js';
import type { RewriteUnit } from './plan.js';

/** Bumped whenever the wording below changes, so feedback records stay comparable. */
export const PROMPT_VERSION = 'p1';

const RULES = [
  'Remove the patterns named for each passage. Fix only those.',
  'Keep the meaning and every fact, number, name, link, URL, email address and inline code span exactly as written.',
  'Keep the language, the register and the Markdown formatting (bold, links, code, list and heading markers).',
  'Change as little as possible. Do not add content, examples, opinions or summaries.',
  'Do not introduce em dashes or any of the patterns listed.',
];

const ANSWER =
  'Answer with JSON only, no other text and no code fences: an array with one object per passage, ' +
  '[{"id": <passage id>, "rewrite": "<the rewritten passage>"}].';

/**
 * Rules for a rewrite where some passages come with the writer's answer to a
 * question about them (the "ask" fix). They replace the "change as little as
 * possible" rule, since an answered passage is meant to gain the writer's facts.
 */
const ANSWERED_RULES = [
  'Remove the patterns named for each passage. Fix only those.',
  'Keep the meaning and every fact, number, name, link, URL, email address and inline code span exactly as written.',
  'Keep the language, the register and the Markdown formatting (bold, links, code, list and heading markers).',
  "Some passages come with a question to the writer and the writer's answer. In those passages, use the facts in the answer to replace the vague wording.",
  'Add nothing that is in neither the passage nor its answer: no new names, numbers, links, examples, opinions or summaries.',
  'Passages without an answer: change as little as possible.',
  'Do not introduce em dashes or any of the patterns listed.',
];

export interface SystemPromptOptions {
  /** Some passages carry the writer's answers (see `userPrompt`). */
  answers?: boolean;
}

/** The system prompt for a mode. */
export function systemPrompt(mode: FixMode = 'spans', options: SystemPromptOptions = {}): string {
  const rules = options.answers ? ANSWERED_RULES : RULES;
  const intro =
    mode === 'full'
      ? 'You edit a whole document to remove patterns that make writing read as generic machine-written filler.'
      : 'You edit passages of a document to remove patterns that make writing read as generic machine-written filler. ' +
        'Each passage comes with its surrounding paragraph as context. The context is read-only: use it to understand ' +
        'the passage, and never rewrite or repeat it.';
  return `${intro}\n\nRules:\n${rules.map((r) => `- ${r}`).join('\n')}\n\n${ANSWER}\n`;
}

const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim();
const quote = (s: string, max = 120) => {
  const flat = oneLine(s);
  return `"${flat.length > max ? `${flat.slice(0, max - 1)}…` : flat}"`;
};

/** 'stock phrase: "delve into"' lines, one per distinct flagged passage, with the finding's advice when it adds any. */
export function describePatterns(unit: RewriteUnit): string[] {
  const lines: string[] = [];
  const seen = new Set<string>();
  for (const p of unit.passages) {
    const message = oneLine(p.finding.message);
    // Many messages only restate the label and passage ("Stock phrase: ..."); those add nothing.
    const adds = message !== '' && !message.toLowerCase().startsWith(p.finding.label.toLowerCase());
    const line = `${p.finding.label}: ${quote(p.text)}${adds ? ` (${message})` : ''}`;
    if (seen.has(line)) continue;
    seen.add(line);
    lines.push(line);
  }
  return lines;
}

/** A failed earlier attempt, so the retry can be told what went wrong. */
export interface RetryNote {
  previous: string;
  failures: string[];
}

/** The writer's answer to a question about one passage. */
export interface WriterAnswer {
  question: string;
  answer: string;
}

/** The user message for one batch of units. `answers` adds the writer's answers under their passages. */
export function userPrompt(
  units: readonly RewriteUnit[],
  mode: FixMode = 'spans',
  retries?: Map<number, RetryNote>,
  answers?: ReadonlyMap<number, WriterAnswer>,
): string {
  const parts: string[] = [];
  for (const unit of units) {
    const lines = [`Passage ${unit.id}`, 'Patterns to remove:', ...describePatterns(unit).map((l) => `- ${l}`)];
    const given = answers?.get(unit.id);
    if (given) {
      lines.push(`Question to the writer: ${oneLine(given.question)}`, `The writer's answer:\n<<<\n${given.answer.trim()}\n>>>`);
    }
    const retry = retries?.get(unit.id);
    if (retry) {
      lines.push(
        'Your previous rewrite was rejected because it ' + retry.failures.join('; ') + '. Try again and fix that.',
        `Previous rewrite:\n<<<\n${retry.previous}\n>>>`,
      );
    }
    // Headings and list items are their own context; only prose sentences get the paragraph around them.
    if (mode !== 'full' && unit.kind === 'sentences' && unit.context.text.trim() !== unit.text.trim()) {
      lines.push(`Context (read-only):\n<<<\n${unit.context.text}\n>>>`);
    }
    lines.push(`${mode === 'full' ? 'Document' : 'Passage'} to rewrite:\n<<<\n${unit.text}\n>>>`);
    parts.push(lines.join('\n'));
  }
  return `${parts.join('\n\n')}\n\nReturn ${units.length === 1 ? 'one object' : `${units.length} objects`} with ids ${units
    .map((u) => u.id)
    .join(', ')}.`;
}

/**
 * Escape raw newlines inside strings and drop trailing commas. Works on
 * characters, so string contents are otherwise untouched.
 */
function repair(s: string): string {
  let out = '';
  let inString = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]!;
    if (inString) {
      if (ch === '\\') {
        out += ch + (s[i + 1] ?? '');
        i++;
      } else if (ch === '"') {
        inString = false;
        out += ch;
      } else if (ch === '\n') out += '\\n';
      else if (ch === '\r') out += '\\r';
      else if (ch === '\t') out += '\\t';
      else out += ch;
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
    } else if (ch === ',') {
      // A trailing comma: the next non-space character closes the array or object.
      const rest = s.slice(i + 1).trimStart();
      if (rest.startsWith(']') || rest.startsWith('}')) continue;
      out += ch;
    } else out += ch;
  }
  return out;
}

/** Index of the bracket closing the one at `start`, skipping strings; -1 if it never closes. */
function balancedEnd(s: string, start: number): number {
  let depth = 0;
  let inString = false;
  for (let i = start; i < s.length; i++) {
    const ch = s[i];
    if (inString) {
      if (ch === '\\') i++;
      else if (ch === '"') inString = false;
    } else if (ch === '"') inString = true;
    else if (ch === '[' || ch === '{') depth++;
    else if (ch === ']' || ch === '}') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/** Find the JSON in model output: inside a code fence if there is one, else after any leading prose. */
export function extractJson(raw: string): unknown {
  const whole = raw.trim();
  const fence = /```[A-Za-z]*[ \t]*\n?([\s\S]*?)```/.exec(whole);
  // A rewrite can itself contain a fence, so the unfenced text is the fallback.
  for (const s of fence ? [fence[1]!.trim(), whole] : [whole]) {
    for (let i = 0; i < s.length; i++) {
      const open = s[i];
      if (open !== '[' && open !== '{') continue;
      const ends = [balancedEnd(s, i), s.lastIndexOf(open === '[' ? ']' : '}')];
      for (const end of ends) {
        if (end <= i) continue;
        try {
          return JSON.parse(repair(s.slice(i, end + 1)));
        } catch {
          // Leading prose with a bracket in it; try the next one.
        }
      }
    }
  }
  return undefined;
}

/** The list of answer items, whether bare or wrapped in an object. */
export function asItems(parsed: unknown): unknown[] {
  if (Array.isArray(parsed)) return parsed;
  if (typeof parsed === 'object' && parsed !== null) {
    for (const key of ['rewrites', 'questions', 'results', 'passages', 'items', 'data']) {
      const v = (parsed as Record<string, unknown>)[key];
      if (Array.isArray(v)) return v;
    }
    return [parsed];
  }
  return [];
}

/**
 * Parse the model's answer into rewrites by unit id. Tolerates code fences,
 * prose before or after, trailing commas, raw newlines in strings, a wrapping
 * object, string ids, and missing ids (matched by position when the count
 * fits). Units the answer does not cover are simply absent.
 */
export function parseRewrites(raw: string, ids: readonly number[]): Map<number, string> {
  const result = new Map<number, string>();
  const parsed = extractJson(raw);
  if (parsed === undefined) return result;
  const items = asItems(parsed);
  const unnamed: string[] = [];
  for (const item of items) {
    if (typeof item === 'string') {
      unnamed.push(item);
      continue;
    }
    if (typeof item !== 'object' || item === null) continue;
    const rec = item as Record<string, unknown>;
    const rewrite = [rec.rewrite, rec.text, rec.rewritten, rec.output].find((v) => typeof v === 'string') as
      | string
      | undefined;
    if (rewrite === undefined) continue;
    if (rec.id === undefined || rec.id === null) {
      unnamed.push(rewrite);
      continue;
    }
    const id = typeof rec.id === 'number' ? rec.id : typeof rec.id === 'string' ? Number(rec.id) : NaN;
    // An id that names no passage is dropped, never guessed.
    if (Number.isInteger(id) && ids.includes(id)) result.set(id, rewrite);
  }
  // Items without usable ids fill the remaining units in order, but only when that is unambiguous.
  const missing = ids.filter((id) => !result.has(id));
  if (unnamed.length > 0 && unnamed.length === missing.length) {
    missing.forEach((id, i) => result.set(id, unnamed[i]!));
  }
  return result;
}
