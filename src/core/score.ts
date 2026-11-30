import { builtinRules } from '../rules/index.js';
import type { Finding, Rule } from './types.js';

export type ScoreBand = 'clean' | 'mixed' | 'sloppy';

export interface Score {
  /** 0 to 99 in practice (the curve never reaches 100); higher means more slop. */
  value: number;
  band: ScoreBand;
  /** The text is too short for the number to mean much. */
  lowConfidence: boolean;
  /** How many of the score's points each rule accounts for (shares of `value`, one decimal). */
  byRule: Record<string, number>;
}

export interface ScoreOptions {
  /** Rules whose `meta.weight` to use, on top of the built-ins (plugins). */
  rules?: readonly Rule[];
  /** Explicit weights by rule id; win over `meta.weight`. */
  weights?: Record<string, number>;
}

/** Steepness of the saturating curve: raw points per 100 words that give 63/100. */
export const SCORE_K = 4;
/** Passages counted per rule, at most. Keeps one runaway rule from deciding the score alone. */
export const SCORE_CAP = 8;
/** Below this many words, length normalisation treats the text as this long. */
export const SCORE_MIN_WORDS = 100;
/** Texts shorter than this get a score marked low-confidence. */
export const LOW_CONFIDENCE_WORDS = 50;
/** Weight for a rule the scorer has no `meta.weight` for. */
const DEFAULT_WEIGHT = 1;

export const BANDS: readonly { band: ScoreBand; max: number }[] = [
  { band: 'clean', max: 15 },
  { band: 'mixed', max: 40 },
  { band: 'sloppy', max: 100 },
];

export function bandOf(value: number): ScoreBand {
  for (const b of BANDS) if (value <= b.max) return b.band;
  return 'sloppy';
}

/** A finding that sums up several passages counts once per passage. */
function passages(finding: Pick<Finding, 'spans'>): number {
  return finding.spans && finding.spans.length > 0 ? finding.spans.length : 1;
}

/**
 * Turn findings into a 0-100 slop score.
 *
 * Each rule contributes weight x min(passages, cap). The sum is divided by the
 * length in hundreds of words (never less than SCORE_MIN_WORDS, so a short
 * reply is judged as if it were that long rather than blown up), then passed
 * through 100 x (1 - e^(-raw / k)), which approaches but never reaches 100
 * (the shown value tops out at 99).
 */
export function score(
  findings: readonly Pick<Finding, 'ruleId' | 'spans'>[],
  wordCount: number,
  options: ScoreOptions = {},
): Score {
  const weights = new Map<string, number>();
  for (const rule of [...builtinRules, ...(options.rules ?? [])]) weights.set(rule.meta.id, rule.meta.weight);
  for (const [id, w] of Object.entries(options.weights ?? {})) weights.set(id, w);

  const counts = new Map<string, number>();
  for (const f of findings) counts.set(f.ruleId, (counts.get(f.ruleId) ?? 0) + passages(f));

  const points = new Map<string, number>();
  let total = 0;
  for (const [id, count] of counts) {
    const p = Math.max(0, weights.get(id) ?? DEFAULT_WEIGHT) * Math.min(count, SCORE_CAP);
    if (p <= 0) continue;
    points.set(id, p);
    total += p;
  }

  const hundreds = Math.max(wordCount, SCORE_MIN_WORDS) / 100;
  const raw = total / hundreds;
  const exact = 100 * (1 - Math.exp(-raw / SCORE_K));
  // The curve only approaches 100; rounding must not get there either.
  const value = Math.min(99, Math.max(0, Math.round(exact)));

  const byRule: Record<string, number> = {};
  for (const [id, p] of points) byRule[id] = Math.round(((value * p) / total) * 10) / 10;

  return { value, band: bandOf(value), lowConfidence: wordCount < LOW_CONFIDENCE_WORDS, byRule };
}
