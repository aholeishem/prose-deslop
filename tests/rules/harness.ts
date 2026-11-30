import { Document } from '../../src/core/document.js';
import type { Report, Rule } from '../../src/core/types.js';

export interface TestReport extends Report {
  /** The reported passage, sliced from the original text. */
  text: string;
}

/** Run one rule on a text, without the linter. Options are merged over the rule's defaults. */
export function run<O>(rule: Rule<O>, text: string, options: Partial<O> = {}): TestReport[] {
  const doc = new Document(text);
  const reports: TestReport[] = [];
  rule.check(doc, {
    options: { ...rule.meta.defaultOptions, ...options },
    lang: doc.lang,
    report: (r) => reports.push({ ...r, text: doc.text.slice(r.start, r.end) }),
  });
  return reports;
}

/** Matched passages, in report order. */
export function passages<O>(rule: Rule<O>, text: string, options: Partial<O> = {}): string[] {
  return run(rule, text, options).map((r) => r.text);
}

/** Apply every fix, last first, and return the result. */
export function applyFixes(text: string, reports: Report[]): string {
  const fixes = reports.flatMap((r) => (r.fix ? [r.fix] : [])).sort((a, b) => b.start - a.start);
  let out = text;
  for (const f of fixes) out = out.slice(0, f.start) + f.text + out.slice(f.end);
  return out;
}
