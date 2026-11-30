import { score } from '../core/score.js';
import type { Finding, Severity } from '../core/types.js';

/** One line of the "tells" list: a kind of pattern, in plain words. */
export interface Tell {
  /** Plain words, e.g. "stock phrase". Never a rule id. */
  label: string;
  /** Why it reads as machine-made. */
  explanation: string;
  /** Passages found (an aggregated finding counts each of its passages). */
  count: number;
  /** Points of the score this tell accounts for (0 when unknown). */
  points: number;
  /** The worst severity among its findings. */
  severity: Severity;
  /** Counted notes such as "9 em dashes in 410 words", when the finding gives one. */
  notes: string[];
}

function passages(finding: Finding): number {
  return finding.spans && finding.spans.length > 0 ? finding.spans.length : 1;
}

/** "stock phrase" -> "Stock phrase". */
export function capitalize(label: string): string {
  return label.length > 0 ? label[0]!.toUpperCase() + label.slice(1) : label;
}

/** "once", "4 times". */
export function timesText(count: number): string {
  return count === 1 ? 'once' : `${count} times`;
}

/**
 * Group findings into the plain-word list the UI shows, biggest share of the
 * score first. Pass the result's `score.byRule` to rank by the real score;
 * without it, shares are computed for a 100-word text, which ranks the same way.
 */
export function summarizeFindings(findings: readonly Finding[], byRule?: Record<string, number>): Tell[] {
  const shares = byRule ?? score(findings, 100).byRule;
  const tells = new Map<string, Tell & { rules: Set<string>; order: number }>();
  for (const f of findings) {
    let t = tells.get(f.label);
    if (!t) {
      t = {
        label: f.label,
        explanation: f.explanation,
        count: 0,
        points: 0,
        severity: f.severity,
        notes: [],
        rules: new Set(),
        order: tells.size,
      };
      tells.set(f.label, t);
    }
    t.count += passages(f);
    if (f.severity === 'error') t.severity = 'error';
    if (f.summary && !t.notes.includes(f.summary)) t.notes.push(f.summary);
    if (!t.rules.has(f.ruleId)) {
      t.rules.add(f.ruleId);
      t.points += shares[f.ruleId] ?? 0;
    }
  }
  return [...tells.values()]
    .sort((a, b) => b.points - a.points || b.count - a.count || a.order - b.order)
    .map(({ rules: _rules, order: _order, ...tell }) => ({ ...tell, points: Math.round(tell.points * 10) / 10 }));
}
