import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { resolveRules } from '../core/config.js';
import { makeFeedbackRecord, rulesetHash } from '../core/feedback.js';
import type { FeedbackDecision } from '../core/feedback.js';
import { lint } from '../core/linter.js';
import { SHORT } from '../core/name.js';
import type { Config, LintResult, Rule } from '../core/types.js';
import { FeedbackLog } from '../feedback/log.js';
import { formatDiff } from '../fix/apply.js';
import { spliceOne } from '../fix/guards.js';
import { applySuggestions, fix, passingSuggestions } from '../fix/index.js';
import type { FixResult, UnitSuggestion } from '../fix/index.js';
import { ProviderError, selectProvider } from '../fix/providers/index.js';
import type { FetchLike, Provider } from '../fix/providers/index.js';
import type { LoadedConfig } from '../node/config.js';
import { builtinRules } from '../rules/index.js';

export interface FixTarget {
  text: string;
  /** Shown in messages; undefined for stdin. */
  display?: string;
  /** Absolute path to write back to; undefined for stdin. */
  abs?: string;
  config?: Config;
  plugins: Rule[];
  loaded?: LoadedConfig;
  result: LintResult;
}

export type FixChoice = 'yes' | 'review' | 'dry-run';

export interface FixFlowOptions {
  choice: FixChoice;
  noModel: boolean;
  provider?: string;
  model?: string;
  /** `--base-url`. */
  baseUrl?: string;
  full: boolean;
  lang?: string;
  color: boolean;
  cwd: string;
  env: Record<string, string | undefined>;
  version: string;
  fetch?: FetchLike;
  retryDelayMs?: number;
  /** Human-readable output. */
  say: (text: string) => void;
  /** Flush pending output before a question. */
  flush: () => void;
  prompt?: (question: string) => Promise<string>;
  openEditor: (file: string) => Promise<void>;
  warn: (message: string) => void;
}

export interface FixFlowResult {
  /** Lint of each target's text after the flow, in order. */
  finals: LintResult[];
  /** Rewritten stdin text, to print to stdout. */
  stdinText?: string;
  /** Set when a provider failed: one line, already free of keys. */
  error?: string;
}

const plural = (n: number, word: string, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;

/** "a", "a and b", "a, b and c". */
function listOf(items: string[]): string {
  return items.length <= 1 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

/** "kept the number", "kept all 6 numbers and the link"; empty when nothing had to be kept. */
export function keptSummary(units: readonly Pick<UnitSuggestion, 'protected'>[]): string {
  let numbers = 0;
  let links = 0;
  let names = 0;
  for (const s of units) {
    numbers += s.protected.numbers.length;
    // A Markdown link's target is usually also a URL; count it once.
    links += new Set([...s.protected.urls, ...s.protected.links]).size;
    names += s.protected.names.length;
  }
  const kept = (n: number, word: string) => (n === 0 ? '' : n === 1 ? `the ${word}` : `all ${n} ${word}s`);
  const parts = [kept(numbers, 'number'), kept(links, 'link'), kept(names, 'name')].filter(Boolean);
  return parts.length ? `kept ${listOf(parts)}` : '';
}

/** One changed stretch of lines between two versions of a text. */
interface Hunk {
  /** First changed line in the old text, 1-based. */
  line: number;
  lines: number;
  before: string;
  after: string;
}

/** The changed stretches of lines from `before` to `after`, for showing automatic fixes as diffs. */
export function lineHunks(before: string, after: string): Hunk[] {
  if (before === after) return [];
  const a = before.split('\n');
  const b = after.split('\n');
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const midA = a.slice(head, a.length - tail);
  const midB = b.slice(head, b.length - tail);
  const n = midA.length;
  const m = midB.length;
  if (n * m > 4_000_000) return [{ line: head + 1, lines: n, before: midA.join('\n'), after: midB.join('\n') }];
  const table: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      table[i]![j] = midA[i] === midB[j] ? table[i + 1]![j + 1]! + 1 : Math.max(table[i + 1]![j]!, table[i]![j + 1]!);
    }
  }
  const hunks: Hunk[] = [];
  let open: { line: number; before: string[]; after: string[] } | null = null;
  const close = () => {
    if (open) {
      // Blank lines at the edges of a change carry nothing to read; leave them out of the diff.
      while (open.before[0]?.trim() === '' && (open.after[0] ?? '').trim() === '' && open.before.length > 1) {
        open.before.shift();
        if (open.after.length) open.after.shift();
        open.line++;
      }
      while (open.before.length > 1 && open.before[open.before.length - 1]!.trim() === '' && (open.after[open.after.length - 1] ?? '').trim() === '') {
        open.before.pop();
        if (open.after.length) open.after.pop();
      }
      hunks.push({ line: open.line, lines: open.before.length, before: open.before.join('\n'), after: open.after.join('\n') });
    }
    open = null;
  };
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && midA[i] === midB[j]) {
      close();
      i++;
      j++;
    } else {
      open ??= { line: head + i + 1, before: [], after: [] };
      if (j >= m || (i < n && table[i + 1]![j]! >= table[i]![j + 1]!)) open.before.push(midA[i++]!);
      else open.after.push(midB[j++]!);
    }
  }
  close();
  return hunks;
}

/** "stock phrase, filler opener" for a unit. */
function labels(s: UnitSuggestion): string {
  return [...new Set(s.unit.passages.map((p) => p.finding.label))].join(', ');
}

async function editText(initial: string, openEditor: (file: string) => Promise<void>): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), `${SHORT}-edit-`));
  const file = path.join(dir, 'rewrite.md');
  try {
    // Editors like a final newline; take it off again if the text had none.
    await writeFile(file, initial.endsWith('\n') ? initial : `${initial}\n`);
    await openEditor(file);
    const edited = await readFile(file, 'utf8');
    return initial.endsWith('\n') ? edited : edited.replace(/\r?\n$/, '');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

interface Decision {
  s: UnitSuggestion;
  decision: FeedbackDecision;
  final: string;
  /** True only when the person looked at this one rewrite and decided on it. */
  reviewed: boolean;
}

/**
 * Deslop the targets: deterministic fixes, model rewrites that pass the
 * guards, decided all at once ("yes"), one by one ("review"), or only shown
 * ("dry-run", which still asks the model so it can show the rewrites, but
 * writes and logs nothing).
 */
export async function runFixFlow(targets: FixTarget[], o: FixFlowOptions): Promise<FixFlowResult> {
  const finals: LintResult[] = targets.map((t) => t.result);
  let stdinText: string | undefined;
  let hinted = false;
  let quit = false;
  let acceptRest = false;
  const logs = new Map<string, FeedbackLog>();

  for (const [index, target] of targets.entries()) {
    const name = target.display ?? '<stdin>';
    if (quit || target.result.findings.length === 0) {
      if (o.choice !== 'dry-run' && target.abs === undefined && stdinText === undefined) stdinText = target.text;
      continue;
    }

    let provider: Provider | null = null;
    let source = '';
    if (!o.noModel) {
      const selection = selectProvider({
        config: target.config?.fix,
        provider: o.provider,
        model: o.model,
        baseUrl: o.baseUrl,
        env: o.env,
        fetch: o.fetch,
        retryDelayMs: o.retryDelayMs,
      });
      if (selection.provider) {
        provider = selection.provider;
        source = selection.source;
      } else if (!hinted) {
        hinted = true;
        o.say(`  ${selection.reason}\n`);
      }
    }

    const mode = o.full ? 'full' : undefined;
    let result: FixResult;
    try {
      result = await fix(target.text, {
        provider,
        config: target.config,
        rules: target.plugins,
        lang: o.lang,
        filePath: target.display,
        mode,
      });
    } catch (error) {
      if (error instanceof ProviderError) return { finals, stdinText, error: error.message };
      throw error;
    }

    const passing = result.units.filter((s) => s.guards?.passed && s.suggestion !== undefined);
    const skipped = result.units.filter((s) => s.suggestion !== undefined && !s.guards?.passed);
    const missing = result.units.filter((s) => provider && s.attempts > 0 && s.suggestion === undefined);
    const decisions: Decision[] = [];

    if (o.choice === 'dry-run') {
      // Show everything "yes" would do: the automatic fixes, then each rewrite that passed the guards.
      const fixLabels = (from: number, lines: number) => {
        const found = target.result.findings.filter((f) => f.fix && f.line >= from && f.line < from + Math.max(lines, 1));
        return found.length ? [...new Set(found.map((f) => f.label))].join(', ') : 'automatic fix';
      };
      for (const h of lineHunks(result.input, result.text)) {
        o.say(`${name}:${h.line}  ${fixLabels(h.line, h.lines)} (automatic fix)\n${formatDiff(h.before, h.after, { color: o.color, indent: '  ' })}`);
      }
      for (const s of passing) {
        o.say(`${name}:${s.unit.line}  ${labels(s)}\n${formatDiff(s.unit.text, s.suggestion!, { color: o.color, indent: '  ' })}`);
      }
    } else if (o.choice === 'yes' || acceptRest) {
      // Taken in bulk: nobody looked at each one.
      for (const s of passing) decisions.push({ s, decision: 'accepted', final: s.suggestion!, reviewed: false });
    } else {
      for (const s of passing) {
        if (quit) break;
        if (acceptRest) {
          decisions.push({ s, decision: 'accepted', final: s.suggestion!, reviewed: false });
          continue;
        }
        o.say(`\n${name}:${s.unit.line}  ${labels(s)}\n${formatDiff(s.unit.text, s.suggestion!, { color: o.color, indent: '  ' })}`);
        for (;;) {
          o.flush();
          const raw = (await (o.prompt ?? (async () => 'q'))('[a]ccept  [r]eject  [e]dit  accept [A]ll  [q]uit > ')).trim();
          const answer = raw === 'A' || raw.toLowerCase() === 'all' ? 'all' : raw.toLowerCase();
          if (answer === 'a' || answer === 'accept' || answer === 'y' || answer === '') {
            decisions.push({ s, decision: 'accepted', final: s.suggestion!, reviewed: true });
          } else if (answer === 'r' || answer === 'reject' || answer === 'n') {
            decisions.push({ s, decision: 'rejected', final: s.unit.text, reviewed: true });
          } else if (answer === 'e' || answer === 'edit') {
            let edited: string;
            try {
              edited = await editText(s.suggestion!, o.openEditor);
            } catch (error) {
              o.say(`  ${error instanceof Error ? error.message.split('\n')[0] : String(error)} Pick again.\n`);
              continue;
            }
            const decision: FeedbackDecision =
              edited === s.suggestion ? 'accepted' : edited === s.unit.text ? 'rejected' : 'edited';
            decisions.push({ s, decision, final: edited, reviewed: true });
          } else if (answer === 'all') {
            acceptRest = true;
            // This one was on screen when the person chose; the rest are taken unseen.
            decisions.push({ s, decision: 'accepted', final: s.suggestion!, reviewed: true });
          } else if (answer === 'q' || answer === 'quit') {
            quit = true;
          } else {
            o.say('  Type a, r, e, A or q.\n');
            continue;
          }
          break;
        }
      }
    }

    const chosen = new Map<number, string>();
    for (const d of decisions) if (d.decision !== 'rejected') chosen.set(d.s.unit.id, d.final);
    // A dry run scores the text "yes" would leave, without writing it.
    const finalText = o.choice === 'dry-run' ? applySuggestions(result, passingSuggestions(result)) : applySuggestions(result, chosen);
    const lintOptions = { config: target.config, rules: target.plugins, lang: o.lang, filePath: target.display };
    const finalLint = finalText === target.text ? target.result : lint(finalText, lintOptions);
    finals[index] = finalLint;

    if (o.choice !== 'dry-run') {
      if (target.abs !== undefined) {
        if (finalText !== target.text) await writeFile(target.abs, finalText);
      } else {
        stdinText = finalText;
      }
      if (decisions.length > 0) logDecisions(decisions, result, target, o, logs, provider, lintOptions);
    }

    // Summary, in the spirit of: rewrote 4 passages with anthropic (ANTHROPIC_API_KEY); kept all 6 numbers
    const accepted = decisions.filter((d) => d.decision !== 'rejected');
    const parts: string[] = [];
    const dry = o.choice === 'dry-run';
    if (result.fixesApplied > 0) {
      parts.push(`${dry ? 'would apply' : 'applied'} ${plural(result.fixesApplied, 'fix', 'fixes')}`);
    }
    const rewritten = dry ? passing : accepted.map((d) => d.s);
    if (provider && rewritten.length > 0) {
      parts.push(`${dry ? 'would rewrite' : 'rewrote'} ${plural(rewritten.length, 'passage')} with ${provider.name} ${provider.model} (${source})`);
      const kept = keptSummary(dry ? passing : decisions.filter((d) => d.decision === 'accepted').map((d) => d.s));
      if (kept) parts.push(kept);
    }
    const rejected = decisions.filter((d) => d.decision === 'rejected').length;
    if (rejected > 0) parts.push(`left ${plural(rejected, 'passage')} as written`);
    o.say(`  ${parts.length ? parts.join('; ') : 'nothing to change'}${targets.length > 1 ? ` in ${name}` : ''}\n`);
    for (const s of skipped) {
      o.say(`  skipped line ${s.unit.line} (${labels(s)}): the rewrite ${s.guards!.failed.map((f) => f.message).join('; ')}\n`);
    }
    if (missing.length > 0) o.say(`  skipped ${plural(missing.length, 'passage')}: the model gave no rewrite\n`);
    o.say(`  ${name}  ${target.result.score.value} → ${finalLint.score.value}${dry ? ' (dry run, nothing written)' : ''}\n`);
  }
  return { finals, stdinText };
}

function logDecisions(
  decisions: Decision[],
  result: FixResult,
  target: FixTarget,
  o: FixFlowOptions,
  logs: Map<string, FeedbackLog>,
  provider: Provider | null,
  lintOptions: Parameters<typeof lint>[1],
): void {
  const root = target.loaded?.dir ?? o.cwd;
  let log = logs.get(root);
  if (!log) {
    log = new FeedbackLog({ root, config: target.loaded?.config.feedback, warn: o.warn });
    logs.set(root, log);
  }
  if (!log.enabled) return;
  const hash = rulesetHash(resolveRules(target.config ?? {}, [...builtinRules, ...target.plugins]));
  const lang = o.lang ?? target.config?.lang ?? 'en';
  const file = target.abs ? path.relative(root, target.abs).split(path.sep).join('/') : null;
  for (const d of decisions) {
    const { s } = d;
    const finalScore =
      d.decision === 'accepted'
        ? s.scores.suggestion
        : d.decision === 'rejected'
          ? s.scores.original
          : lint(spliceOne(result.text, s.unit, d.final), lintOptions).score.value;
    const record = makeFeedbackRecord({
      version: o.version,
      rulesetHash: hash,
      source: 'cli',
      text: result.text,
      file,
      lang,
      unit: { start: s.unit.start, end: s.unit.end, line: s.unit.line },
      suggestion: s.suggestion!,
      decision: d.decision,
      reviewed: d.reviewed,
      final: d.final,
      rules: s.unit.passages.map((p) => ({
        id: p.finding.ruleId,
        severity: p.finding.severity,
        span: [p.span.start, p.span.end] as [number, number],
        text: p.text,
      })),
      model: {
        provider: provider?.name ?? null,
        model: provider?.model ?? null,
        mode: result.mode,
        promptVersion: result.promptVersion,
      },
      guards: { passed: s.guards?.passed ?? false, failed: (s.guards?.failed ?? []).map((f) => f.guard) },
      scores: { original: s.scores.original, suggestion: s.scores.suggestion, final: finalScore },
    });
    log.append(record);
  }
}

