import { builtinRules } from '../rules/index.js';
import { resolveRules } from './config.js';
import { Document } from './document.js';
import { SHORT } from './name.js';
import { score } from './score.js';
import type { Config, Finding, LintResult, Report, Rule } from './types.js';

export interface LintOptions {
  config?: Config;
  filePath?: string;
  /** Language code such as "en" or "en-US". Overrides config.lang. */
  lang?: string;
  /** Extra rules appended to the built-ins, for plugins and tests. */
  rules?: readonly Rule[];
  maskBlockquotes?: boolean;
}

type DirectiveKind = 'disable' | 'enable' | 'disable-next-line' | 'disable-file';

interface Directive {
  kind: DirectiveKind;
  /** Empty means every rule. */
  ids: string[];
  start: number;
  /** 1-based line the directive ends on. */
  line: number;
}

const KINDS = 'disable-next-line|disable-file|disable|enable';
const COMMENT_DIRECTIVE = new RegExp(`<!--[ \\t]*${SHORT}-(${KINDS})\\b([\\s\\S]*?)-->`, 'g');
const BARE_DIRECTIVE = new RegExp(`^[ \\t]*${SHORT}-(${KINDS})\\b([^\\n]*)$`, 'gm');

export function baseLanguage(lang: string): string {
  return lang.split(/[-_]/)[0]!.toLowerCase();
}

function parseDirectives(doc: Document): Directive[] {
  const found: Directive[] = [];
  for (const re of [COMMENT_DIRECTIVE, BARE_DIRECTIVE]) {
    for (const m of doc.text.matchAll(re)) {
      const ids = m[2]!.split(/[\s,]+/).filter(Boolean);
      const end = m.index + m[0].length;
      found.push({ kind: m[1] as DirectiveKind, ids, start: m.index, line: doc.positionAt(end).line });
    }
  }
  return found.sort((a, b) => a.start - b.start);
}

function applies(directive: Directive, ruleId: string): boolean {
  return directive.ids.length === 0 || directive.ids.includes(ruleId);
}

function isDisabled(directives: Directive[], ruleId: string, offset: number, line: number): boolean {
  let disabled = false;
  for (const d of directives) {
    if (!applies(d, ruleId)) continue;
    if (d.kind === 'disable-file') return true;
    if (d.kind === 'disable-next-line' && line === d.line + 1) return true;
    if (d.start < offset) {
      if (d.kind === 'disable') disabled = true;
      else if (d.kind === 'enable') disabled = false;
    }
  }
  return disabled;
}

export function lint(text: string, options: LintOptions = {}): LintResult {
  const config = options.config ?? {};
  const lang = options.lang ?? config.lang ?? 'en';
  const base = baseLanguage(lang);
  const doc = new Document(text, { lang, maskBlockquotes: options.maskBlockquotes });
  const registry = options.rules ? [...builtinRules, ...options.rules] : builtinRules;
  const directives = parseDirectives(doc);
  const findings: Finding[] = [];

  for (const { rule, severity, options: ruleOptions } of resolveRules(config, registry)) {
    const { meta } = rule;
    if (meta.languages !== '*' && !meta.languages.includes(base)) continue;
    if (meta.minWords !== undefined && doc.wordCount < meta.minWords) continue;
    const report = (r: Report) => {
      if (r.start < 0 || r.end > text.length || r.end <= r.start) return;
      const from = doc.positionAt(r.start);
      if (isDisabled(directives, meta.id, r.start, from.line)) return;
      const to = doc.positionAt(r.end);
      const finding: Finding = {
        ruleId: meta.id,
        category: meta.category,
        severity,
        label: meta.label,
        message: r.message,
        explanation: meta.explanation,
        line: from.line,
        column: from.column,
        endLine: to.line,
        endColumn: to.column,
        start: r.start,
        end: r.end,
        text: text.slice(r.start, r.end),
      };
      if (r.summary !== undefined) finding.summary = r.summary;
      if (r.spans) finding.spans = r.spans;
      if (r.fix) finding.fix = r.fix;
      if (r.data) finding.data = r.data;
      findings.push(finding);
    };
    rule.check(doc, { options: ruleOptions, lang: base, report });
  }

  findings.sort((a, b) => a.start - b.start || a.end - b.end || (a.ruleId < b.ruleId ? -1 : a.ruleId > b.ruleId ? 1 : 0));
  const result: LintResult = {
    findings,
    wordCount: doc.wordCount,
    sentenceCount: doc.sentences.length,
    score: score(findings, doc.wordCount, { rules: options.rules }),
  };
  if (options.filePath !== undefined) result.filePath = options.filePath;
  return result;
}

/** Apply non-overlapping fixes, earliest first. Later fixes that overlap a taken one are skipped. */
export function applyFixes(text: string, findings: Finding[]): { text: string; applied: number } {
  const fixes = findings
    .flatMap((f) => (f.fix ? [f.fix] : []))
    .sort((a, b) => a.start - b.start || a.end - b.end);
  const taken: typeof fixes = [];
  let lastEnd = -1;
  for (const fix of fixes) {
    if (fix.start < lastEnd || fix.start < 0 || fix.end > text.length || fix.end < fix.start) continue;
    taken.push(fix);
    lastEnd = fix.end;
  }
  let out = '';
  let pos = 0;
  for (const fix of taken) {
    out += text.slice(pos, fix.start) + fix.text;
    pos = fix.end;
  }
  return { text: out + text.slice(pos), applied: taken.length };
}
