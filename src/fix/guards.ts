import { lint } from '../core/linter.js';
import type { LintOptions } from '../core/linter.js';
import type { Finding, LintResult, Rule, Span } from '../core/types.js';
import { builtinRules } from '../rules/index.js';
import { findingSpans } from './plan.js';

export type GuardId =
  | 'missing'
  | 'empty'
  | 'identical'
  | 'length'
  | 'numbers'
  | 'urls'
  | 'links'
  | 'code'
  | 'emails'
  | 'names'
  | 'em-dashes'
  | 'invented'
  | 'lint';

export interface GuardFailure {
  guard: GuardId;
  /** Plain words that complete "the rewrite ...", e.g. 'dropped the number "42"'. */
  message: string;
}

export interface GuardResult {
  passed: boolean;
  failed: GuardFailure[];
  /** Slop score of the whole document with this rewrite in place (when the lint guard ran). */
  score?: number;
  /** Weighted findings inside the unit before and after (when the lint guard ran). */
  contribution?: { before: number; after: number };
}

export interface LengthBounds {
  min: number;
  max: number;
}

export const DEFAULT_LENGTH_BOUNDS: LengthBounds = { min: 0.4, max: 1.6 };

/** What a rewrite must keep. */
export interface ProtectedTokens {
  numbers: string[];
  urls: string[];
  links: string[];
  code: string[];
  emails: string[];
  names: string[];
}

const URL_RE = /\b(?:https?:\/\/|www\.)[^\s<>\])"'`]+/g;
const LINK_TARGET_RE = /\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g;
const REF_TARGET_RE = /\]\[([^\]\n]+)\]/g;
const CODE_RE = /(`+)[^`\n]+?\1/g;
const EMAIL_RE = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
/** Digits with thousands separators and decimals, an optional currency sign, and a unit or suffix stuck to it. */
const NUMBER_RE = /[$€£¥]?\d+(?:[.,]\d+)*(?:%|[A-Za-z]{1,3}\b)?/g;
const WORD_RE = /\p{L}[\p{L}\p{N}'’-]*/gu;
/** Skipped when looking back for a sentence end; a dash or bullet mid-line starts a new thought too. */
const MARKUP_BEFORE = /[\s*_#>(\[{"'“‘`~|+•–-]/;
const LIST_PREFIX = /^\s*(?:(?:[-*+•>]|#{1,6}|\d{1,3}[.)])\s+)+[*_"'“‘(\[]*$/;
const EM_DASH = /—/g;

const unique = (xs: string[]) => [...new Set(xs)];
const trimUrl = (u: string) => u.replace(/[.,;:!?]+$/, '');

function blank(text: string, re: RegExp): string {
  return text.replace(re, (m) => ' '.repeat(m.length));
}

function stripPossessive(word: string): string {
  return word.replace(/['’]s$/, '').replace(/[-'’]+$/, '');
}

function atSentenceStart(text: string, index: number): boolean {
  const lineStart = text.lastIndexOf('\n', index - 1) + 1;
  if (LIST_PREFIX.test(text.slice(lineStart, index))) return true;
  let j = index - 1;
  while (j >= 0 && MARKUP_BEFORE.test(text[j]!)) j--;
  return j < 0 || /[.!?:;…]/.test(text[j]!);
}

const isAcronym = (w: string) => /^\p{Lu}[\p{Lu}\p{N}]+$/u.test(w);
const isMixedCase = (w: string) => /^\p{Ll}+\p{Lu}/u.test(w) || /^\p{Lu}\p{Ll}+\p{Lu}/u.test(w);
const isPronounI = (w: string) => /^I(?:['’](?:m|ve|d|ll))?$/.test(w);

function words(text: string): Set<string> {
  const out = new Set<string>();
  for (const m of text.matchAll(WORD_RE)) out.add(stripPossessive(m[0]));
  return out;
}

/**
 * Names, heuristically: capitalised words that do not open a sentence, plus
 * acronyms ("API") and mixed-case words ("GitHub"). In headings, where title
 * case is itself the pattern being fixed, only acronyms and mixed-case words count.
 */
function names(text: string, heading: boolean): string[] {
  const found: string[] = [];
  for (const m of text.matchAll(WORD_RE)) {
    const w = stripPossessive(m[0]);
    if (w.length === 0 || isPronounI(w)) continue;
    if (isAcronym(w) || isMixedCase(w)) found.push(w);
    else if (!heading && /^\p{Lu}/u.test(w) && !atSentenceStart(text, m.index)) found.push(w);
  }
  return unique(found);
}

function numbers(text: string): string[] {
  return unique([...text.matchAll(NUMBER_RE)].map((m) => m[0]));
}

/** Everything in `text` a rewrite has to keep. */
export function protectedTokens(text: string, options: { heading?: boolean } = {}): ProtectedTokens {
  const urls = unique([...text.matchAll(URL_RE)].map((m) => trimUrl(m[0])));
  const links = unique([
    ...[...text.matchAll(LINK_TARGET_RE)].map((m) => m[1]!),
    ...[...text.matchAll(REF_TARGET_RE)].map((m) => `][${m[1]!}]`),
  ]);
  const code = unique([...text.matchAll(CODE_RE)].map((m) => m[0]));
  const emails = unique([...text.matchAll(EMAIL_RE)].map((m) => m[0]));
  // Numbers and names inside URLs, code and addresses are covered by their own guards.
  let rest = blank(text, CODE_RE);
  rest = blank(rest, LINK_TARGET_RE);
  rest = blank(rest, URL_RE);
  rest = blank(rest, EMAIL_RE);
  return { numbers: numbers(rest), urls, links, code, emails, names: names(rest, options.heading ?? false) };
}

function listed(items: string[], what: string, plural = `${what}s`): string {
  const shown = items.slice(0, 3).map((i) => `"${i}"`);
  const more = items.length > 3 ? ` and ${items.length - 3} more` : '';
  return `dropped the ${items.length === 1 ? what : plural} ${shown.join(', ')}${more}`;
}

export interface TextGuardOptions {
  bounds?: LengthBounds;
  /** The unit is a heading, so title-cased words are not names. */
  heading?: boolean;
  /**
   * Where new facts may come from besides the original passage, such as the
   * whole document plus the writer's answer. When set, the "invented" guard
   * fails any number, URL, link target, email address or name in the rewrite
   * that appears in neither the passage nor this text.
   */
  additionsFrom?: string;
}

/** A number without its currency sign, unit or separators: "$1,200" and "1200" both give "1200", "40%" gives "40". */
function numberCore(n: string): string {
  return n.replace(/^[$€£¥]/, '').replace(/(?:%|[A-Za-z]{1,3})$/, '').replace(/,/g, '');
}

/** Facts in `rewrite` that appear in neither `original` nor `source`. */
function invented(original: string, rewrite: string, source: string, heading: boolean | undefined): string[] {
  const from = `${original}\n${source}`;
  const lowerFrom = from.toLowerCase();
  const got = protectedTokens(rewrite, { heading });
  const cores = new Set([...from.matchAll(NUMBER_RE)].map((m) => numberCore(m[0])));
  const known = new Set([...words(from)].map((w) => w.toLowerCase()));
  return unique([
    ...got.numbers.filter((n) => !cores.has(numberCore(n))),
    ...got.urls.filter((u) => !from.includes(u)),
    ...got.links.filter((l) => !from.includes(l)),
    ...got.emails.filter((e) => !lowerFrom.includes(e.toLowerCase())),
    ...got.names.filter((n) => !known.has(n.toLowerCase())),
  ]);
}

/** The guards that need only the two strings: everything except the lint check. */
export function checkText(original: string, rewrite: string, options: TextGuardOptions = {}): GuardFailure[] {
  const failed: GuardFailure[] = [];
  const a = original.trim();
  const b = rewrite.trim();
  if (b === '') return [{ guard: 'empty', message: 'came back empty' }];
  if (a === b) return [{ guard: 'identical', message: 'changed nothing' }];

  const bounds = options.bounds ?? DEFAULT_LENGTH_BOUNDS;
  const ratio = b.length / Math.max(a.length, 1);
  if (ratio < bounds.min || ratio > bounds.max) {
    failed.push({
      guard: 'length',
      message: `${ratio < bounds.min ? 'cut' : 'grew'} the passage to ${Math.round(ratio * 100)}% of its length (allowed ${Math.round(
        bounds.min * 100,
      )}% to ${Math.round(bounds.max * 100)}%)`,
    });
  }

  const keep = protectedTokens(a, { heading: options.heading });
  const got = protectedTokens(b, { heading: options.heading });
  const missingNumbers = keep.numbers.filter((n) => !got.numbers.includes(n));
  if (missingNumbers.length) failed.push({ guard: 'numbers', message: listed(missingNumbers, 'number') });
  const missingUrls = keep.urls.filter((u) => !b.includes(u));
  if (missingUrls.length) failed.push({ guard: 'urls', message: listed(missingUrls, 'URL') });
  const missingLinks = keep.links.filter((l) => !b.includes(l));
  if (missingLinks.length) failed.push({ guard: 'links', message: listed(missingLinks, 'link target') });
  const missingCode = keep.code.filter((c) => !b.includes(c));
  if (missingCode.length) failed.push({ guard: 'code', message: listed(missingCode, 'inline code span') });
  const missingEmails = keep.emails.filter((e) => !b.includes(e));
  if (missingEmails.length) failed.push({ guard: 'emails', message: listed(missingEmails, 'email address', 'email addresses') });
  const present = words(b);
  const missingNames = keep.names.filter((n) => !present.has(n));
  if (missingNames.length) failed.push({ guard: 'names', message: listed(missingNames, 'name') });

  const dashesBefore = a.match(EM_DASH)?.length ?? 0;
  const dashesAfter = b.match(EM_DASH)?.length ?? 0;
  if (dashesAfter > dashesBefore) failed.push({ guard: 'em-dashes', message: 'added em dashes' });

  if (options.additionsFrom !== undefined) {
    const added = invented(a, b, options.additionsFrom, options.heading);
    if (added.length) {
      const shown = added.slice(0, 3).map((x) => `"${x}"`).join(', ');
      const more = added.length > 3 ? ` and ${added.length - 3} more` : '';
      failed.push({ guard: 'invented', message: `added ${shown}${more}, which appear in neither the passage nor the answer` });
    }
  }
  return failed;
}

function weightsFor(rules?: readonly Rule[]): Map<string, number> {
  const weights = new Map<string, number>();
  for (const rule of [...builtinRules, ...(rules ?? [])]) weights.set(rule.meta.id, rule.meta.weight);
  return weights;
}

/**
 * How much slop the findings put inside a span: each passage that overlaps it
 * counts its rule's weight, doubled for errors. Lower is better.
 */
export function contribution(findings: readonly Finding[], span: Span, rules?: readonly Rule[]): number {
  const weights = weightsFor(rules);
  let total = 0;
  for (const f of findings) {
    const hits = findingSpans(f).filter((s) => s.start < span.end && s.end > span.start).length;
    if (hits === 0) continue;
    total += hits * Math.max(weights.get(f.ruleId) ?? 1, 0.1) * (f.severity === 'error' ? 2 : 1);
  }
  return total;
}

export interface RewriteCheck {
  /** The whole document the unit lives in. */
  text: string;
  unit: Span & { text: string; kind?: string };
  rewrite: string;
  lint?: LintOptions;
  /** The document's lint result before the rewrite, if already known. */
  before?: LintResult;
  bounds?: LengthBounds;
  /** See `TextGuardOptions.additionsFrom`. */
  additionsFrom?: string;
}

/** Splice one rewrite into the document. */
export function spliceOne(text: string, span: Span, replacement: string): string {
  return text.slice(0, span.start) + replacement + text.slice(span.end);
}

/**
 * Run every guard on one rewrite: the text guards, then a re-lint of the
 * document with the rewrite in place, which must leave less slop inside the unit.
 */
export function checkRewrite(check: RewriteCheck): GuardResult {
  const { text, unit, rewrite } = check;
  const failed = checkText(unit.text, rewrite, {
    bounds: check.bounds,
    heading: unit.kind === 'heading',
    ...(check.additionsFrom !== undefined ? { additionsFrom: check.additionsFrom } : {}),
  });
  if (failed.some((f) => f.guard === 'empty' || f.guard === 'identical')) return { passed: false, failed };

  const before = check.before ?? lint(text, check.lint);
  const after = lint(spliceOne(text, unit, rewrite), check.lint);
  const rules = check.lint?.rules;
  const c = {
    before: contribution(before.findings, unit, rules),
    after: contribution(after.findings, { start: unit.start, end: unit.start + rewrite.length }, rules),
  };
  if (c.after >= c.before) {
    failed.push({
      guard: 'lint',
      message: c.after > c.before ? 'added new slop patterns' : 'did not remove the flagged patterns',
    });
  }
  return { passed: failed.length === 0, failed, score: after.score.value, contribution: c };
}
