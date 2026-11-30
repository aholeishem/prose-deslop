import type { Document } from './document.js';

export type Severity = 'error' | 'warn';
export type SeveritySetting = Severity | 'off';
export type Category = 'phrases' | 'tone' | 'structure' | 'formatting' | 'rhythm';

export interface Span {
  start: number;
  end: number;
}

export interface Fix extends Span {
  text: string;
}

export interface RuleMeta<O> {
  /** Stable id used in config and inline directives, e.g. "stock-phrases". */
  id: string;
  category: Category;
  defaultSeverity: SeveritySetting;
  /** Plain words shown to writers, e.g. "stock phrase". Never the id. */
  label: string;
  /** One line for rule listings. */
  description: string;
  /** Why this reads as slop. Shown next to a finding. */
  explanation: string;
  /** Base language codes the rule applies to, or '*' for all. */
  languages: readonly string[] | '*';
  /** Whether the rule can attach a deterministic fix. */
  fixable: boolean;
  /** Contribution to the slop score. */
  weight: number;
  defaultOptions: O;
  /** Skip the rule on texts shorter than this many words. */
  minWords?: number;
}

export interface Report extends Span {
  message: string;
  /** For findings that describe a count, not one passage ("9 em dashes in 410 words"). */
  summary?: string;
  /** Every passage the finding covers, when there is more than one. */
  spans?: Span[];
  fix?: Fix;
  data?: Record<string, unknown>;
}

export interface RuleContext<O> {
  options: O;
  lang: string;
  report(report: Report): void;
}

// eslint-style: options are rule-specific, so the registry holds Rule<any>.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export interface Rule<O = any> {
  meta: RuleMeta<O>;
  check(doc: Document, ctx: RuleContext<O>): void;
}

export interface Finding extends Span {
  ruleId: string;
  category: Category;
  severity: Severity;
  label: string;
  message: string;
  explanation: string;
  summary?: string;
  line: number;
  column: number;
  endLine: number;
  endColumn: number;
  /** The matched passage, taken from the original text. */
  text: string;
  spans?: Span[];
  fix?: Fix;
  data?: Record<string, unknown>;
}

export type RuleSetting = SeveritySetting | [SeveritySetting, Record<string, unknown>?];
export type Preset = 'recommended' | 'strict' | 'all' | 'none';

export interface Config {
  extends?: Preset;
  lang?: string;
  rules?: Record<string, RuleSetting>;
}

export interface LintResult {
  filePath?: string;
  findings: Finding[];
  wordCount: number;
  sentenceCount: number;
}
