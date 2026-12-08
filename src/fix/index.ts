import { applyFixes, lint } from '../core/linter.js';
import type { LintOptions } from '../core/linter.js';
import type { Config, FixMode, LintResult, Rule } from '../core/types.js';
import { applyRewrites } from './apply.js';
import { ANSWERS_PROMPT_VERSION } from './ask.js';
import { checkRewrite, DEFAULT_LENGTH_BOUNDS, protectedTokens } from './guards.js';
import type { GuardResult, LengthBounds, ProtectedTokens } from './guards.js';
import { planFull, planUnits } from './plan.js';
import type { RewriteUnit } from './plan.js';
import { parseRewrites, PROMPT_VERSION, systemPrompt, userPrompt } from './prompt.js';
import type { RetryNote, WriterAnswer } from './prompt.js';
import type { Provider } from './providers/http.js';

export { applyRewrites, diffWords, formatDiff } from './apply.js';
export type { DiffFormatOptions, DiffOp, Replacement } from './apply.js';
export {
  checkRewrite,
  checkText,
  contribution,
  protectedTokens,
  spliceOne,
  DEFAULT_LENGTH_BOUNDS,
} from './guards.js';
export type { GuardFailure, GuardId, GuardResult, LengthBounds, ProtectedTokens, RewriteCheck, TextGuardOptions } from './guards.js';
export { findingSpans, planFull, planUnits } from './plan.js';
export type { PlanOptions, RewriteUnit, UnitPassage } from './plan.js';
export { describePatterns, parseRewrites, PROMPT_VERSION, systemPrompt, userPrompt } from './prompt.js';
export type { RetryNote, SystemPromptOptions, WriterAnswer } from './prompt.js';
export {
  ANSWERS_PROMPT_VERSION,
  ASK_PROMPT_VERSION,
  askCandidates,
  askSystemPrompt,
  askUserPrompt,
  MAX_ASK_CANDIDATES,
  MAX_QUESTION_CHARS,
  MAX_QUESTIONS,
  parseQuestions,
  usableQuestion,
} from './ask.js';
export type { Question } from './ask.js';
export * from './providers/index.js';

export interface FixOptions {
  /** Where rewrites come from. Without one, `fix` plans units and applies deterministic fixes only. */
  provider?: Provider | null;
  config?: Config;
  /** Plugin rules, as for `lint`. */
  rules?: readonly Rule[];
  lang?: string;
  filePath?: string;
  /** "spans" (default, or `config.fix.mode`) rewrites flagged sentences; "full" the whole document. */
  mode?: FixMode;
  /** Apply the rules' own deterministic fixes before planning. Default true. */
  deterministic?: boolean;
  /** Units per request. Default 6. */
  batchSize?: number;
  /** Ask once more for units that failed the guards, saying which guard failed. Default true. */
  retry?: boolean;
  bounds?: LengthBounds;
  signal?: AbortSignal;
  /**
   * The writer's answers to questions about some units, by unit id (the "ask"
   * fix). Answered units are rewritten with the facts in the answer, may grow
   * to 3 times their length, and fail the "invented" guard if they add a fact
   * found in neither the document nor the answer. Ids that match no unit are ignored.
   */
  answers?: ReadonlyMap<number, WriterAnswer>;
}

/** Length ceiling for a unit rewritten with the writer's answer. */
export const ANSWERED_MAX_LENGTH = 3.0;

export interface UnitSuggestion {
  unit: RewriteUnit;
  /** The model's last rewrite for the unit, passing or not. Absent when no model was asked or it gave none. */
  suggestion?: string;
  /** Guard results for `suggestion`. Absent when no model was asked. */
  guards?: GuardResult;
  /** Requests that covered this unit (0, 1 or 2). */
  attempts: number;
  /** What the unit had to keep. */
  protected: ProtectedTokens;
  /** Document slop score before, and with only this suggestion in place. */
  scores: { original: number; suggestion: number | null };
}

export interface FixResult {
  /** The text as given. */
  input: string;
  /** The text after deterministic fixes. Unit offsets refer to this. */
  text: string;
  fixesApplied: number;
  /** Lint of `input`. */
  before: LintResult;
  /** Lint of `text`. */
  base: LintResult;
  units: UnitSuggestion[];
  mode: FixMode;
  promptVersion: string;
  provider: { name: string; model: string; source?: string } | null;
}

const DEFAULT_BATCH = 6;

/** Fit a model answer to the unit: drop echoed delimiters, keep the unit's own outer whitespace. */
function normalize(unitText: string, rewrite: string): string {
  const core = rewrite.replace(/^\s*<<<\s*\n?/, '').replace(/\n?\s*>>>\s*$/, '').trim();
  const lead = /^\s*/.exec(unitText)![0];
  const trail = /\s*$/.exec(unitText)![0];
  return core === '' ? '' : lead + core + trail;
}

function chunks<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/**
 * Plan rewrites for a text and ask the model for them, checking each against
 * the guards. Nothing is applied and nobody is asked: the caller decides what
 * to keep and splices it in with `applySuggestions`.
 *
 * Provider failures (bad key, unknown model, network) throw ProviderError.
 */
export async function fix(input: string, options: FixOptions = {}): Promise<FixResult> {
  const lintOptions: LintOptions = { config: options.config, rules: options.rules, lang: options.lang, filePath: options.filePath };
  const before = lint(input, lintOptions);
  let text = input;
  let fixesApplied = 0;
  let base = before;
  if (options.deterministic !== false) {
    const fixed = applyFixes(input, before.findings);
    if (fixed.applied > 0) {
      text = fixed.text;
      fixesApplied = fixed.applied;
      base = lint(text, lintOptions);
    }
  }

  const mode: FixMode = options.mode ?? options.config?.fix?.mode ?? 'spans';
  const lang = options.lang ?? options.config?.lang;
  const units =
    base.findings.length === 0 ? [] : mode === 'full' ? planFull(text, base.findings) : planUnits(text, base.findings, { lang });
  const suggestions: UnitSuggestion[] = units.map((unit) => ({
    unit,
    attempts: 0,
    protected: protectedTokens(unit.text, { heading: unit.kind === 'heading' }),
    scores: { original: base.score.value, suggestion: null },
  }));
  const provider = options.provider ?? null;
  // Only answers that name a planned unit count; the rest are ignored.
  const answers = new Map<number, WriterAnswer>();
  for (const s of suggestions) {
    const given = options.answers?.get(s.unit.id);
    if (given) answers.set(s.unit.id, given);
  }
  const result: FixResult = {
    input,
    text,
    fixesApplied,
    before,
    base,
    units: suggestions,
    mode,
    promptVersion: answers.size > 0 ? ANSWERS_PROMPT_VERSION : PROMPT_VERSION,
    provider: provider && { name: provider.name, model: provider.model, source: provider.source },
  };
  if (!provider || suggestions.length === 0) return result;

  const system = systemPrompt(mode, answers.size > 0 ? { answers: true } : {});
  const bounds = options.bounds ?? DEFAULT_LENGTH_BOUNDS;
  const answeredBounds: LengthBounds = { min: bounds.min, max: Math.max(bounds.max, ANSWERED_MAX_LENGTH) };
  const ask = async (targets: UnitSuggestion[], retries?: Map<number, RetryNote>) => {
    for (const batch of chunks(targets, options.batchSize ?? DEFAULT_BATCH)) {
      const user = userPrompt(batch.map((s) => s.unit), mode, retries, answers.size > 0 ? answers : undefined);
      const reply = await provider.complete(system, user, options.signal);
      const rewrites = parseRewrites(reply, batch.map((s) => s.unit.id));
      for (const s of batch) {
        s.attempts++;
        const raw = rewrites.get(s.unit.id);
        if (raw === undefined) {
          if (s.suggestion === undefined) {
            s.guards = { passed: false, failed: [{ guard: 'missing', message: 'was missing from the answer' }] };
          }
          continue;
        }
        const rewrite = normalize(s.unit.text, raw);
        const given = answers.get(s.unit.id);
        const guards = checkRewrite({
          text,
          unit: s.unit,
          rewrite,
          lint: lintOptions,
          before: base,
          bounds: given ? answeredBounds : options.bounds,
          // An answered unit may bring in the writer's facts, and nothing else new.
          ...(given ? { additionsFrom: `${text}\n${given.answer}` } : {}),
        });
        s.suggestion = rewrite;
        s.guards = guards;
        s.scores.suggestion = guards.score ?? null;
      }
    }
  };

  await ask(suggestions);
  if (options.retry !== false) {
    const failed = suggestions.filter((s) => !s.guards?.passed);
    if (failed.length > 0) {
      const notes = new Map<number, RetryNote>();
      for (const s of failed) {
        if (s.suggestion !== undefined && s.guards) {
          notes.set(s.unit.id, { previous: s.suggestion, failures: s.guards.failed.map((f) => f.message) });
        }
      }
      await ask(failed, notes);
    }
  }
  return result;
}

/** Splice chosen rewrites (by unit id) into the fixed text. Text outside those units is unchanged. */
export function applySuggestions(result: Pick<FixResult, 'text' | 'units'>, chosen: ReadonlyMap<number, string>): string {
  const replacements = result.units
    .filter((s) => chosen.has(s.unit.id))
    .map((s) => ({ start: s.unit.start, end: s.unit.end, text: chosen.get(s.unit.id)! }));
  return applyRewrites(result.text, replacements);
}

/** Every suggestion that passed the guards, by unit id: what "yes" applies. */
export function passingSuggestions(result: Pick<FixResult, 'units'>): Map<number, string> {
  const out = new Map<number, string>();
  for (const s of result.units) if (s.guards?.passed && s.suggestion !== undefined) out.set(s.unit.id, s.suggestion);
  return out;
}
