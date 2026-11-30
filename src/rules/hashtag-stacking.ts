import { defineRule } from '../core/rule-helpers.js';
import type { Span } from '../core/types.js';

export interface HashtagStackingOptions {
  /** Report this many hashtags in a row, or more. */
  minRun: number;
}

/**
 * A hashtag: "#" after a line start, space or opening bracket, then a letter.
 * "#123" (an issue number), "C#" and "page#section" never match.
 */
const HASHTAG = /(?<=^|[\s(\[])#(?=\p{L})[\p{L}\p{M}\p{N}_]+(?![\p{L}\p{M}\p{N}_#/.-]*[\p{L}\p{N}])/gu;
/** C preprocessor lines and similar, left behind when code loses its fences. */
const DIRECTIVE = /^#(?:include|define|undef|ifdef|ifndef|if|elif|else|endif|pragma|import|error|warning|region|endregion|line)$/;
/** A colour such as #a1b2c3 or #f0f: hex digits with at least one number. */
const HEX_COLOUR = /^#(?=[0-9a-f]*\d)(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
/** What may sit between two hashtags of one pile. */
const GAP = /^[\s,·|•]*$/u;

export const hashtagStacking = defineRule<HashtagStackingOptions>({
  meta: {
    id: 'hashtag-stacking',
    category: 'formatting',
    defaultSeverity: 'warn',
    label: 'hashtag pile',
    description: 'A pile of hashtags, usually on the last line of a post.',
    explanation:
      'A row of hashtags at the end of a post is a template habit; one or two well-chosen tags read as written by a person.',
    languages: '*',
    fixable: false,
    weight: 2,
    defaultOptions: { minRun: 3 },
  },
  check(doc, ctx) {
    const text = doc.masked;
    const tags: Span[] = [];
    for (const m of text.matchAll(HASHTAG)) {
      if (HEX_COLOUR.test(m[0]) || DIRECTIVE.test(m[0])) continue;
      tags.push({ start: m.index, end: m.index + m[0].length });
    }

    const runs: Span[][] = [];
    let run: Span[] = [];
    for (const tag of tags) {
      const prev = run[run.length - 1];
      if (prev && GAP.test(text.slice(prev.end, tag.start)) && !/\n[ \t]*\n/.test(text.slice(prev.end, tag.start))) {
        run.push(tag);
      } else {
        if (run.length) runs.push(run);
        run = [tag];
      }
    }
    if (run.length) runs.push(run);

    for (const r of runs) {
      if (r.length < ctx.options.minRun) continue;
      const summary = `${r.length} hashtags in a row`;
      ctx.report({
        start: r[0]!.start,
        end: r[r.length - 1]!.end,
        message: `${summary}. Keep the one or two that people actually search for.`,
        summary,
        spans: r,
      });
    }
  },
});
