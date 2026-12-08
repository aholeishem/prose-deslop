/**
 * The "ask" fix: instead of paraphrasing a vague passage, ask the writer one
 * to three short questions about it, then rewrite with their answers.
 *
 * This file holds the asking half: which passages may get a question, the
 * prompts that ask the model to pick them, and the checks each question must
 * pass. The rewrite with answers runs through `fix()` with `answers` set.
 */

import type { RewriteUnit } from './plan.js';
import { asItems, extractJson, PROMPT_VERSION } from './prompt.js';

/** Bumped whenever the asking prompts below change. */
export const ASK_PROMPT_VERSION = 'q1';
/** Reported in `FixResult.promptVersion` when a rewrite used the writer's answers. */
export const ANSWERS_PROMPT_VERSION = `${PROMPT_VERSION}+a1`;

/** Questions per reply, at most. */
export const MAX_QUESTIONS = 3;
/** Passages sent to the model to choose from, at most. */
export const MAX_ASK_CANDIDATES = 8;
/** Longest question kept, in characters. */
export const MAX_QUESTION_CHARS = 160;

/** Findings that never call for a question: layout, and the stock openers and closers that should simply go. */
const SKIP_RULES = new Set(['filler-openers', 'filler-closers']);

/** One question for the writer, about one planned unit. */
export interface Question {
  /** The unit id, stable for the same text. */
  id: number;
  question: string;
  /** The unit's text. */
  passage: string;
}

/**
 * Units that may get a question: prose sentences with at least one finding
 * that is about wording, not formatting, and not a filler opener or closer.
 * At most `MAX_ASK_CANDIDATES`, in document order.
 */
export function askCandidates(units: readonly RewriteUnit[]): RewriteUnit[] {
  return units
    .filter((u) => u.kind === 'sentences' && u.findings.some((f) => f.category !== 'formatting' && !SKIP_RULES.has(f.ruleId)))
    .slice(0, MAX_ASK_CANDIDATES);
}

const ASK_RULES = [
  `Pick at most ${MAX_QUESTIONS} passages where a concrete detail that only the writer knows would replace vague wording.`,
  'For each one, write one short question that asks for that detail: who, which, how many, or what happened.',
  'Ask about facts, not opinions or style. One question per passage, on one line, ending with a question mark.',
  'Skip passages that are clear enough already. Picking none is fine.',
  'Do not use em dashes.',
];

const ASK_ANSWER =
  'Answer with JSON only, no other text and no code fences: an array with one object per chosen passage, ' +
  '[{"id": <passage id>, "question": "<the question>"}]. Answer [] if no passage needs a question.';

/** The system prompt for choosing passages and writing the questions. */
export function askSystemPrompt(): string {
  const intro =
    'You help a writer make a draft more specific. Generic writing is often missing information, ' +
    'so instead of rewording it you ask the writer for the missing facts. ' +
    'Each passage comes with its surrounding paragraph as context.';
  return `${intro}\n\nRules:\n${ASK_RULES.map((r) => `- ${r}`).join('\n')}\n\n${ASK_ANSWER}\n`;
}

/** The user message listing the candidate passages. */
export function askUserPrompt(units: readonly RewriteUnit[]): string {
  const parts = units.map((unit) => {
    const lines = [`Passage ${unit.id}`];
    if (unit.context.text.trim() !== unit.text.trim()) lines.push(`Context:\n<<<\n${unit.context.text}\n>>>`);
    lines.push(`Passage:\n<<<\n${unit.text}\n>>>`);
    return lines.join('\n');
  });
  return `${parts.join('\n\n')}\n\nChoose from ids ${units.map((u) => u.id).join(', ')}. Return at most ${MAX_QUESTIONS} objects.`;
}

/** A question worth showing: one line, short, ends with "?", no em dash. */
export function usableQuestion(question: string): boolean {
  return (
    question.length > 1 &&
    question.length <= MAX_QUESTION_CHARS &&
    !/[\r\n]/.test(question) &&
    question.endsWith('?') &&
    !question.includes('—')
  );
}

/**
 * Parse the model's answer into questions for the given units. Keeps a
 * question only if its id is one of the units and the question is usable;
 * one question per unit, at most `MAX_QUESTIONS`, in document order.
 */
export function parseQuestions(raw: string, units: readonly RewriteUnit[]): Question[] {
  const parsed = extractJson(raw);
  if (parsed === undefined) return [];
  const byId = new Map(units.map((u) => [u.id, u]));
  const found = new Map<number, Question>();
  for (const item of asItems(parsed)) {
    if (typeof item !== 'object' || item === null) continue;
    const rec = item as Record<string, unknown>;
    const id = typeof rec.id === 'number' ? rec.id : typeof rec.id === 'string' ? Number(rec.id) : NaN;
    const unit = byId.get(id);
    if (!unit || found.has(id) || typeof rec.question !== 'string') continue;
    const question = rec.question.trim();
    if (!usableQuestion(question)) continue;
    found.set(id, { id, question, passage: unit.text });
  }
  return [...found.values()].sort((a, b) => a.id - b.id).slice(0, MAX_QUESTIONS);
}
