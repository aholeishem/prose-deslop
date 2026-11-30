/**
 * The one operation the hosted Deslop API offers: take a text, return the
 * rewrite. The prompts, the guards and the retry loop all run here, on the
 * server, so a client only ever sees text in and text out.
 */

import { lint } from '../core/linter.js';
import type { ScoreBand } from '../core/score.js';
import { applySuggestions, diffWords, fix, passingSuggestions } from '../fix/index.js';
import type { Provider, Replacement } from '../fix/index.js';

export interface RewriteResponse {
  /** The full rewritten text. Equal to the input when nothing could be improved. */
  text: string;
  /**
   * The same rewrite as edits to the INPUT text, sorted and non-overlapping,
   * so a client can splice it into markup it already has instead of
   * replacing the whole thing.
   */
  replacements: Replacement[];
  before: { score: number; band: ScoreBand };
  after: { score: number; band: ScoreBand };
  /** Passages the model rewrote and the guards accepted. */
  rewritten: number;
  /** Passages left as they were because no rewrite passed the guards. */
  kept: number;
}

/**
 * Edits that turn `before` into `after`, by word-level diff. Neighbouring
 * removed and added runs merge into one replacement; unchanged text between
 * them ends it.
 */
export function replacementsBetween(before: string, after: string): Replacement[] {
  const out: Replacement[] = [];
  let pos = 0;
  let open: Replacement | null = null;
  for (const op of diffWords(before, after)) {
    if (op.type === 'same') {
      if (open) out.push(open);
      open = null;
      pos += op.text.length;
      continue;
    }
    open ??= { start: pos, end: pos, text: '' };
    if (op.type === 'removed') {
      pos += op.text.length;
      open.end = pos;
    } else {
      open.text += op.text;
    }
  }
  if (open) out.push(open);
  return out;
}

export interface RewriteOptions {
  provider: Provider;
  lang?: string;
  signal?: AbortSignal;
}

/** Rewrite `text` without the patterns the linter finds. Provider failures throw ProviderError. */
export async function rewrite(text: string, options: RewriteOptions): Promise<RewriteResponse> {
  const result = await fix(text, {
    provider: options.provider,
    ...(options.lang ? { lang: options.lang } : {}),
    ...(options.signal ? { signal: options.signal } : {}),
  });
  const chosen = passingSuggestions(result);
  const final = applySuggestions(result, chosen);
  const after = final === text ? result.before : lint(final, options.lang ? { lang: options.lang } : {});
  return {
    text: final,
    replacements: final === text ? [] : replacementsBetween(text, final),
    before: { score: result.before.score.value, band: result.before.score.band },
    after: { score: after.score.value, band: after.score.band },
    rewritten: chosen.size,
    kept: result.units.length - chosen.size,
  };
}
