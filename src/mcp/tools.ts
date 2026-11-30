import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { resolveRules } from '../core/config.js';
import { buildRewritePrompt } from '../core/deslop-prompt.js';
import { makeFeedbackRecord, rulesetHash } from '../core/feedback.js';
import type { FeedbackDecision } from '../core/feedback.js';
import { applyFixes, lint } from '../core/linter.js';
import type { LintOptions } from '../core/linter.js';
import { SHORT } from '../core/name.js';
import { BANDS } from '../core/score.js';
import type { Score } from '../core/score.js';
import type { Config, Finding, LintResult, Rule } from '../core/types.js';
import { FeedbackLog } from '../feedback/log.js';
import { checkRewrite } from '../fix/guards.js';
import type { GuardFailure } from '../fix/guards.js';
import { ConfigResolver, configForFile, isIgnored } from '../node/config.js';
import type { LoadedConfig } from '../node/config.js';
import { builtinRules } from '../rules/index.js';

/** A problem the calling model can act on: reported in the result with `isError: true`. */
export class ToolError extends Error {}

export interface ToolContext {
  /** Relative paths are resolved against this; config discovery for `text` starts here. */
  cwd: string;
  /** Package version, for feedback records. */
  version: string;
  /** Diagnostics; never stdout. */
  warn: (message: string) => void;
}

export interface ToolAnnotations {
  title?: string;
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint?: boolean;
}

export interface ToolDefinition {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown> & { type: 'object' };
  outputSchema: Record<string, unknown>;
  annotations: ToolAnnotations;
}

export interface ToolOutput {
  /** Plain words for the model. */
  text: string;
  /** Conforms to the tool's outputSchema. */
  structured: Record<string, unknown>;
}

export interface Tool {
  definition: ToolDefinition;
  run(args: Record<string, unknown>, ctx: ToolContext): Promise<ToolOutput>;
}

export const TOOL_NAMES = {
  check: `${SHORT}_check`,
  score: `${SHORT}_score`,
  fix: `${SHORT}_fix`,
  verify: `${SHORT}_verify`,
} as const;

/** Inputs larger than this are refused rather than linted. */
export const MAX_TEXT_CHARS = 2_000_000;

const NOT_A_DETECTOR =
  'It is a style check for patterns common in machine-written prose (stock phrases, filler openers and closers, ' +
  'hedging stacks, em dash runs and similar). It is not an AI detector: it cannot tell who or what wrote a text, ' +
  'and a person can trip it too.';

const SCORE_MEANING = `The score runs from 0 to 100; higher means more of these patterns. Bands: ${BANDS.map((b, i) => {
  const from = i === 0 ? 0 : BANDS[i - 1]!.max + 1;
  return `${b.band} ${from} to ${b.max}`;
}).join(', ')}.`;

// ---------------------------------------------------------------- schemas

const sourceProperties = {
  text: {
    type: 'string',
    description: 'The text to check, as Markdown or plain text. Give either text or path, not both.',
  },
  path: {
    type: 'string',
    description:
      "Path of a file to read, relative to the server's working directory (usually the project root). " +
      'The project config file is honoured, including its ignore list. Give either text or path, not both.',
  },
  lang: {
    type: 'string',
    description: 'Language code such as "en" or "en-GB". Defaults to the config, then "en".',
  },
};

const sourceInput = { type: 'object' as const, properties: sourceProperties, additionalProperties: false };

const scoreSchema = {
  type: 'object',
  properties: {
    value: { type: 'integer', minimum: 0, maximum: 100, description: 'Higher means more patterns.' },
    band: { type: 'string', enum: BANDS.map((b) => b.band) },
    lowConfidence: { type: 'boolean', description: 'True when the text is too short for the number to mean much.' },
  },
  required: ['value', 'band', 'lowConfidence'],
  additionalProperties: false,
};

const findingSchema = {
  type: 'object',
  properties: {
    label: { type: 'string', description: 'The pattern, in plain words.' },
    rule: { type: 'string', description: 'Rule id, for config and inline directives.' },
    severity: { type: 'string', enum: ['error', 'warn'] },
    passage: { type: 'string', description: 'The flagged passage, quoted from the text.' },
    summary: { type: 'string', description: 'For findings that count a pattern across the text.' },
    why: { type: 'string', description: 'Why this reads as machine-written.' },
    line: { type: 'integer', minimum: 1 },
    column: { type: 'integer', minimum: 1 },
    endLine: { type: 'integer', minimum: 1 },
    endColumn: { type: 'integer', minimum: 1 },
  },
  required: ['label', 'rule', 'severity', 'passage', 'why', 'line', 'column', 'endLine', 'endColumn'],
  additionalProperties: false,
};

const fileProperty = { type: 'string', description: 'The file, when the input was a path.' };

// ---------------------------------------------------------------- helpers

interface Source {
  text: string;
  /** As given, for messages and records. */
  file?: string;
  abs?: string;
  loaded?: LoadedConfig;
  config?: Config;
  plugins: Rule[];
  lang?: string;
}

function checkKeys(args: Record<string, unknown>, allowed: readonly string[]): void {
  const unknown = Object.keys(args).filter((k) => !allowed.includes(k));
  if (unknown.length > 0) {
    throw new ToolError(`Unknown argument${unknown.length === 1 ? '' : 's'} ${unknown.map((k) => `"${k}"`).join(', ')}. Accepted: ${allowed.join(', ')}.`);
  }
}

function optionalString(args: Record<string, unknown>, key: string): string | undefined {
  const value = args[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') throw new ToolError(`"${key}" must be a string.`);
  return value;
}

function requiredString(args: Record<string, unknown>, key: string): string {
  const value = optionalString(args, key);
  if (value === undefined) throw new ToolError(`"${key}" is required.`);
  return value;
}

function checkSize(text: string, what: string): void {
  if (text.length > MAX_TEXT_CHARS) {
    throw new ToolError(`${what} is ${text.length} characters long; the limit is ${MAX_TEXT_CHARS}. Check a smaller part.`);
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function configFor(ctx: ToolContext, abs: string | undefined): Promise<Pick<Source, 'loaded' | 'config' | 'plugins'>> {
  // A fresh resolver per call, so edits to the config file apply without a restart.
  const resolver = new ConfigResolver({ cwd: ctx.cwd });
  let loaded: LoadedConfig | undefined;
  try {
    loaded = abs === undefined ? await resolver.forDirectory(ctx.cwd) : await resolver.forFile(abs);
  } catch (error) {
    throw new ToolError(errorMessage(error));
  }
  return {
    loaded,
    config: loaded && (abs === undefined ? loaded.config : configForFile(loaded, abs)),
    plugins: loaded?.plugins ?? [],
  };
}

/** Exactly one of `text` and `path`; the path is read from disk, honouring the config's ignore list. */
async function resolveSource(args: Record<string, unknown>, ctx: ToolContext): Promise<Source> {
  checkKeys(args, ['text', 'path', 'lang']);
  const text = optionalString(args, 'text');
  const file = optionalString(args, 'path');
  const lang = optionalString(args, 'lang');
  if (text !== undefined && file !== undefined) throw new ToolError('Give either "text" or "path", not both.');
  if (text === undefined && file === undefined) throw new ToolError('Give "text" (the prose to check) or "path" (a file to read).');

  if (text !== undefined) {
    checkSize(text, 'The text');
    return { text, lang, ...(await configFor(ctx, undefined)) };
  }

  if (file!.trim() === '') throw new ToolError('"path" is empty.');
  const abs = path.resolve(ctx.cwd, file!);
  const found = await configFor(ctx, abs);
  if (found.loaded && isIgnored(found.loaded, abs)) {
    const where = path.relative(ctx.cwd, found.loaded.path) || found.loaded.path;
    throw new ToolError(`Skipped "${file}": it matches "ignore" in ${where}. Pass the text instead if you want it checked anyway.`);
  }
  let info;
  try {
    info = await stat(abs);
  } catch {
    throw new ToolError(`Cannot find "${file}" (looked in ${ctx.cwd}).`);
  }
  if (info.isDirectory()) throw new ToolError(`"${file}" is a folder. Give one file at a time.`);
  if (!info.isFile()) throw new ToolError(`"${file}" is not a regular file.`);
  if (info.size > MAX_TEXT_CHARS * 4) throw new ToolError(`"${file}" is too large to check (${info.size} bytes).`);
  let content: string;
  try {
    content = await readFile(abs, 'utf8');
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    throw new ToolError(`Cannot read "${file}"${code ? ` (${code})` : ''}.`);
  }
  checkSize(content, `"${file}"`);
  return { text: content, file, abs, lang, ...found };
}

function lintOptions(source: Source): LintOptions {
  return { config: source.config, rules: source.plugins, lang: source.lang, filePath: source.file };
}

function scoreOut(s: Score) {
  return { value: s.value, band: s.band, lowConfidence: s.lowConfidence };
}

function findingOut(f: Finding) {
  const out: Record<string, unknown> = {
    label: f.label,
    rule: f.ruleId,
    severity: f.severity,
    passage: f.text,
    why: f.explanation,
    line: f.line,
    column: f.column,
    endLine: f.endLine,
    endColumn: f.endColumn,
  };
  if (f.summary !== undefined) out.summary = f.summary;
  return out;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const flat = (s: string, max = 100) => {
  const t = s.replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 3).trimEnd()}...` : t;
};

function scoreLine(s: Score): string {
  const low = s.lowConfidence ? ' Low confidence: the text is short, so read the number loosely.' : '';
  return `Score ${s.value} (${s.band}).${low}`;
}

function findingLines(findings: readonly Finding[]): string[] {
  return findings.map((f) => {
    const what = f.summary ? `${f.label}: ${f.summary}` : `${f.label}: "${flat(f.text)}"`;
    return `- line ${f.line}, column ${f.column}: ${what}\n  Why: ${f.explanation}`;
  });
}

function where(source: Source): string {
  return source.file ? ` in ${source.file}` : '';
}

function withFile(source: Source, body: Record<string, unknown>): Record<string, unknown> {
  return source.file === undefined ? body : { file: source.file, ...body };
}

// ---------------------------------------------------------------- check

const check: Tool = {
  definition: {
    name: TOOL_NAMES.check,
    title: 'Check prose for machine-written patterns',
    description:
      'Lint a text or a file for writing patterns that make prose read as generic machine-written filler, and list each one ' +
      'with its line, column, the quoted passage and why it reads that way, plus an overall score. ' +
      `${NOT_A_DETECTOR} ` +
      'Use it on prose: drafts, docs, READMEs, posts, emails, commit or PR descriptions, your own answers before you send them. ' +
      'It does not check grammar, spelling, facts or code. Read-only: it never changes a file. ' +
      `To get the text fixed, call ${TOOL_NAMES.fix}; for the number alone, ${TOOL_NAMES.score}. ${SCORE_MEANING}`,
    inputSchema: sourceInput,
    outputSchema: {
      type: 'object',
      properties: {
        file: fileProperty,
        score: scoreSchema,
        wordCount: { type: 'integer', minimum: 0 },
        findings: { type: 'array', items: findingSchema },
      },
      required: ['score', 'wordCount', 'findings'],
      additionalProperties: false,
    },
    annotations: { title: 'Check prose', readOnlyHint: true, openWorldHint: false },
  },
  async run(args, ctx) {
    const source = await resolveSource(args, ctx);
    const result = lint(source.text, lintOptions(source));
    const head =
      result.findings.length === 0
        ? `No patterns found${where(source)}. ${scoreLine(result.score)}`
        : `${plural(result.findings.length, 'finding')}${where(source)}. ${scoreLine(result.score)}`;
    return {
      text: [head, ...findingLines(result.findings)].join('\n'),
      structured: withFile(source, {
        score: scoreOut(result.score),
        wordCount: result.wordCount,
        findings: result.findings.map(findingOut),
      }),
    };
  },
};

// ---------------------------------------------------------------- score

const scoreTool: Tool = {
  definition: {
    name: TOOL_NAMES.score,
    title: 'Score prose for machine-written patterns',
    description:
      'Return only the score for a text or a file: how densely it uses writing patterns common in machine-written prose. ' +
      `${NOT_A_DETECTOR} ${SCORE_MEANING} ` +
      `Use it to compare drafts or to gate a text against a threshold. For the passages behind the number, call ${TOOL_NAMES.check}. ` +
      'Read-only: it never changes a file.',
    inputSchema: sourceInput,
    outputSchema: {
      type: 'object',
      properties: { file: fileProperty, score: scoreSchema, wordCount: { type: 'integer', minimum: 0 } },
      required: ['score', 'wordCount'],
      additionalProperties: false,
    },
    annotations: { title: 'Score prose', readOnlyHint: true, openWorldHint: false },
  },
  async run(args, ctx) {
    const source = await resolveSource(args, ctx);
    const result = lint(source.text, lintOptions(source));
    return {
      text: `${scoreLine(result.score)} ${plural(result.wordCount, 'word')}${where(source)}.`,
      structured: withFile(source, { score: scoreOut(result.score), wordCount: result.wordCount }),
    };
  },
};

// ---------------------------------------------------------------- fix

/**
 * The pattern list and the "how to rewrite it" rules from the chatbot prompt,
 * without the parts that only make sense when pasted into a chat.
 */
export function rewriteGuidance(text: string, findings: Finding[]): string {
  const prompt = buildRewritePrompt(text, findings).split('\n');
  const from = prompt.findIndex((l) => l.startsWith('A style checker flagged'));
  const to = prompt.findIndex((l) => l === 'The text:');
  const body = from === -1 || to === -1 ? prompt : prompt.slice(from, to);
  return body
    .filter((l) => !l.startsWith('- Reply with the rewritten text'))
    .join('\n')
    .trim();
}

function fixInstructions(text: string, findings: Finding[], fixesApplied: number): string {
  if (findings.length === 0) {
    return fixesApplied > 0
      ? 'The automatic fixes removed every flagged pattern, so no rewrite is needed. Nothing has been written to disk: ' +
          'if the user wants the change saved, write "text" to the file with your own tools.'
      : 'No patterns found. Nothing to change.';
  }
  return [
    'Rewrite "text" to remove the patterns below. Work on "text", which already has the automatic fixes applied.',
    '',
    rewriteGuidance(text, findings),
    '',
    `Then call ${TOOL_NAMES.verify} with "original" set to "text" and "rewrite" set to your version, before you show the rewrite or save it. ` +
      'If it fails, fix what it names and call it again. If you cannot make it pass, keep "text" as it is and tell the user why.',
    'Nothing has been written to disk. Save the result with your own file tools only if the user wants that.',
  ].join('\n');
}

const fixTool: Tool = {
  definition: {
    name: TOOL_NAMES.fix,
    title: 'Fix machine-written patterns in prose',
    description:
      'Start a rewrite that removes writing patterns common in machine-written prose from a text or a file. ' +
      'It applies the safe automatic fixes, then returns the fixed text, the patterns still left, and instructions for you to ' +
      `rewrite the rest yourself: this tool calls no model and needs no API key. After rewriting, call ${TOOL_NAMES.verify} ` +
      'on your version before you show or save it. It never writes files; save the result with your own tools if the user asks. ' +
      `${NOT_A_DETECTOR} Use it when the user wants prose cleaned up, not to judge authorship.`,
    inputSchema: sourceInput,
    outputSchema: {
      type: 'object',
      properties: {
        file: fileProperty,
        text: { type: 'string', description: 'The text after the automatic fixes. Rewrite this one.' },
        fixesApplied: { type: 'integer', minimum: 0 },
        changed: { type: 'boolean', description: 'Whether the automatic fixes changed the text.' },
        needsRewrite: { type: 'boolean', description: 'Whether patterns remain that need your rewrite.' },
        score: {
          type: 'object',
          properties: { before: scoreSchema, afterFixes: scoreSchema },
          required: ['before', 'afterFixes'],
          additionalProperties: false,
        },
        findings: { type: 'array', items: findingSchema, description: 'Patterns left in "text".' },
        instructions: { type: 'string' },
      },
      required: ['text', 'fixesApplied', 'changed', 'needsRewrite', 'score', 'findings', 'instructions'],
      additionalProperties: false,
    },
    annotations: { title: 'Fix prose', readOnlyHint: true, openWorldHint: false },
  },
  async run(args, ctx) {
    const source = await resolveSource(args, ctx);
    const options = lintOptions(source);
    const before = lint(source.text, options);
    let text = source.text;
    let fixesApplied = 0;
    let base = before;
    const fixed = applyFixes(source.text, before.findings);
    if (fixed.applied > 0) {
      text = fixed.text;
      fixesApplied = fixed.applied;
      base = lint(text, options);
    }
    const instructions = fixInstructions(text, base.findings, fixesApplied);
    const head = [
      `Score ${before.score.value} (${before.score.band})${where(source)}` +
        (fixesApplied > 0 ? `; ${plural(fixesApplied, 'automatic fix', 'automatic fixes')} applied, now ${base.score.value} (${base.score.band}).` : '.'),
      base.findings.length > 0 ? `${plural(base.findings.length, 'pattern')} left:` : '',
      ...findingLines(base.findings),
    ].filter((l) => l !== '');
    const showText = base.findings.length > 0 || fixesApplied > 0;
    return {
      text: [...head, '', instructions, ...(showText ? ['', 'text:', '"""', text, '"""'] : [])].join('\n'),
      structured: withFile(source, {
        text,
        fixesApplied,
        changed: text !== source.text,
        needsRewrite: base.findings.length > 0,
        score: { before: scoreOut(before.score), afterFixes: scoreOut(base.score) },
        findings: base.findings.map(findingOut),
        instructions,
      }),
    };
  },
};

// ---------------------------------------------------------------- verify

const DECISIONS: readonly FeedbackDecision[] = ['accepted', 'rejected', 'edited'];

/** Guard failures as sentences that start with "the rewrite". */
function reasons(failed: readonly GuardFailure[]): string[] {
  return failed.map((f) => `the rewrite ${f.message}`);
}

const verifyTool: Tool = {
  definition: {
    name: TOOL_NAMES.verify,
    title: 'Verify a rewrite of prose',
    description:
      'Check a rewrite against its original before you show it or save it. To pass, the rewrite must keep every ' +
      'number, name, URL, link target, email address and inline code span. Its length must stay within 40% to 160% of the original. ' +
      'It may not add em dashes, and it has to lint cleaner than the original. On failure it says what went wrong in plain words. ' +
      `Call it after rewriting the "text" from ${TOOL_NAMES.fix}, with that text as "original". ` +
      'Optionally record the outcome: pass "decision" (accepted, rejected or edited, plus "final" when edited) once the user ' +
      'has decided, and one line is appended to the local feedback log if the project config leaves it on. ' +
      `No network calls. ${NOT_A_DETECTOR}`,
    inputSchema: {
      type: 'object',
      properties: {
        original: { type: 'string', description: 'The text before your rewrite (the "text" returned by the fix tool).' },
        rewrite: { type: 'string', description: 'Your rewritten text.' },
        path: {
          type: 'string',
          description:
            'Optional. The file the text belongs to, relative to the working directory. Used only to pick the project config and to label the feedback record; it is not read.',
        },
        lang: sourceProperties.lang,
        decision: {
          type: 'string',
          enum: [...DECISIONS],
          description: 'Optional. What the user chose: accepted the rewrite, rejected it, or edited it. Records feedback.',
        },
        final: { type: 'string', description: 'The text the user kept. Required when decision is "edited".' },
      },
      required: ['original', 'rewrite'],
      additionalProperties: false,
    },
    outputSchema: {
      type: 'object',
      properties: {
        passed: { type: 'boolean' },
        reasons: { type: 'array', items: { type: 'string' }, description: 'Why it failed, in plain words. Empty on a pass.' },
        failed: {
          type: 'array',
          items: {
            type: 'object',
            properties: { guard: { type: 'string' }, message: { type: 'string' } },
            required: ['guard', 'message'],
            additionalProperties: false,
          },
        },
        score: {
          type: 'object',
          properties: { before: scoreSchema, after: scoreSchema },
          required: ['before', 'after'],
          additionalProperties: false,
        },
        findings: { type: 'array', items: findingSchema, description: 'Patterns still in the rewrite.' },
        feedback: {
          type: 'object',
          properties: {
            recorded: { type: 'boolean' },
            path: { type: 'string' },
            note: { type: 'string' },
          },
          required: ['recorded', 'note'],
          additionalProperties: false,
        },
      },
      required: ['passed', 'reasons', 'failed', 'score', 'findings'],
      additionalProperties: false,
    },
    annotations: {
      title: 'Verify rewrite',
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
  },
  async run(args, ctx) {
    checkKeys(args, ['original', 'rewrite', 'path', 'lang', 'decision', 'final']);
    const original = requiredString(args, 'original');
    const rewrite = requiredString(args, 'rewrite');
    const file = optionalString(args, 'path');
    const lang = optionalString(args, 'lang');
    const decisionRaw = optionalString(args, 'decision');
    const finalArg = optionalString(args, 'final');
    checkSize(original, '"original"');
    checkSize(rewrite, '"rewrite"');
    if (finalArg !== undefined) checkSize(finalArg, '"final"');
    if (original.trim() === '') throw new ToolError('"original" is empty.');
    let decision: FeedbackDecision | undefined;
    if (decisionRaw !== undefined) {
      if (!DECISIONS.includes(decisionRaw as FeedbackDecision)) {
        throw new ToolError(`"decision" must be one of ${DECISIONS.join(', ')}.`);
      }
      decision = decisionRaw as FeedbackDecision;
      if (decision === 'edited' && finalArg === undefined) throw new ToolError('"final" is required when "decision" is "edited".');
    } else if (finalArg !== undefined) {
      throw new ToolError('"final" only makes sense with "decision".');
    }

    const abs = file === undefined || file.trim() === '' ? undefined : path.resolve(ctx.cwd, file);
    const found = await configFor(ctx, abs);
    const source: Source = { text: original, file, abs, lang, ...found };
    const options = lintOptions(source);
    const before = lint(original, options);
    const after: LintResult = lint(rewrite, options);

    const guards = checkRewrite({
      text: original,
      unit: { start: 0, end: original.length, text: original, kind: 'document' },
      rewrite,
      lint: options,
      before,
    });
    let failed = guards.failed;
    // A text that was clean already only has to stay clean.
    if (guards.contribution && guards.contribution.before === 0 && guards.contribution.after === 0) {
      failed = failed.filter((f) => f.guard !== 'lint');
    }
    const passed = failed.length === 0;

    const structured: Record<string, unknown> = {
      passed,
      reasons: reasons(failed),
      failed: failed.map((f) => ({ guard: f.guard, message: f.message })),
      score: { before: scoreOut(before.score), after: scoreOut(after.score) },
      findings: after.findings.map(findingOut),
    };

    const lines = [
      passed
        ? `Passed. Score ${before.score.value} (${before.score.band}) before, ${after.score.value} (${after.score.band}) after.`
        : `Failed: ${reasons(failed).join('; ')}. Score ${before.score.value} before, ${after.score.value} after.`,
    ];
    if (!passed) lines.push('Fix what is named above and call this tool again, or keep the original.');
    if (after.findings.length > 0) lines.push(`${plural(after.findings.length, 'pattern')} still in the rewrite:`, ...findingLines(after.findings));

    if (decision !== undefined) {
      const feedback = recordFeedback({ ctx, source, original, rewrite, decision, finalArg, before, after, passed, failed, options });
      structured.feedback = feedback;
      lines.push(feedback.note);
    }
    return { text: lines.join('\n'), structured };
  },
};

interface FeedbackArgs {
  ctx: ToolContext;
  source: Source;
  original: string;
  rewrite: string;
  decision: FeedbackDecision;
  finalArg?: string;
  before: LintResult;
  after: LintResult;
  passed: boolean;
  failed: GuardFailure[];
  options: LintOptions;
}

function recordFeedback(a: FeedbackArgs): { recorded: boolean; path?: string; note: string } {
  const root = a.source.loaded?.dir ?? a.ctx.cwd;
  const log = new FeedbackLog({ root, config: a.source.loaded?.config.feedback, warn: a.ctx.warn });
  const shown = path.relative(a.ctx.cwd, log.path) || log.path;
  if (!log.enabled) return { recorded: false, note: 'Feedback not recorded: the feedback log is turned off in the project config.' };
  const final = a.decision === 'accepted' ? a.rewrite : a.decision === 'rejected' ? a.original : a.finalArg!;
  const finalScore =
    a.decision === 'accepted' ? a.after.score.value : a.decision === 'rejected' ? a.before.score.value : lint(final, a.options).score.value;
  const config = a.source.config ?? {};
  const record = makeFeedbackRecord({
    version: a.ctx.version,
    rulesetHash: rulesetHash(resolveRules(config, [...builtinRules, ...a.source.plugins])),
    source: 'mcp',
    text: a.original,
    file: a.source.abs ? path.relative(root, a.source.abs).split(path.sep).join('/') : null,
    lang: a.source.lang ?? config.lang ?? 'en',
    unit: { start: 0, end: a.original.length, line: 1 },
    suggestion: a.rewrite,
    decision: a.decision,
    // The host passes the user's own decision on this one rewrite.
    reviewed: true,
    final,
    rules: a.before.findings.map((f) => ({ id: f.ruleId, severity: f.severity, span: [f.start, f.end] as [number, number], text: f.text })),
    model: { provider: null, model: null, mode: 'full', promptVersion: null },
    guards: { passed: a.passed, failed: a.failed.map((f) => f.guard) },
    scores: { original: a.before.score.value, suggestion: a.after.score.value, final: finalScore },
  });
  const recorded = log.append(record);
  return recorded
    ? { recorded, path: shown, note: `Feedback recorded (${a.decision}) in ${shown}.` }
    : { recorded, path: shown, note: `Feedback not recorded: cannot write ${shown}.` };
}

/** In the order `tools/list` returns them. */
export const TOOLS: readonly Tool[] = [check, scoreTool, fixTool, verifyTool];
