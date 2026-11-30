import { defineRule } from '../core/rule-helpers.js';
import type { Span } from '../core/types.js';

export interface EmojiBulletsOptions {
  /** Report when at least this many list items, headings or lines in a row start with an emoji. */
  minLeading: number;
  /** Report end-of-line emoji when at least this many lines end with one... */
  minTrailing: number;
  /** ...and they are at least this share of the text's lines. */
  trailingShare: number;
}

/**
 * One emoji: a flag, a keycap, or a pictograph with optional variation selector,
 * skin tone, and ZWJ-joined parts. ©, ® and ™ count only in their emoji form (with U+FE0F).
 */
const EMOJI_SOURCE =
  '(?:\\p{Regional_Indicator}{2}|[0-9#*]\\uFE0F?\\u20E3|(?:[©®™]\\uFE0F|(?![©®™])\\p{Extended_Pictographic})\\uFE0F?\\p{Emoji_Modifier}?(?:\\u200D\\p{Extended_Pictographic}\\uFE0F?\\p{Emoji_Modifier}?)*)';

/** Line start: indentation, a list or heading marker, and emphasis markup, then emoji. */
const LEADING = new RegExp(
  `^([ \\t]*(?:#{1,6}[ \\t]+|(?:[-*+•]|\\d{1,3}[.)])[ \\t]+)?(?:\\*{1,2}|_{1,2})?)((?:${EMOJI_SOURCE})+)[ \\t]*`,
  'u',
);
/** Line end: emoji (group 1), then any closing punctuation. */
const TRAILING = new RegExp(`((?:${EMOJI_SOURCE})(?:[ \\t]*(?:${EMOJI_SOURCE}))*)[ \\t]*[.!?]*[ \\t]*$`, 'u');
const HAS_WORD = /[\p{L}\p{N}]/u;
const HASHTAGS_ONLY = /^[ \t]*(?:#[\p{L}\p{N}_]+[ \t]*)+$/u;

interface Trail extends Span {
  /** What the fix deletes: the space before the emoji and the emoji, keeping closing punctuation. */
  fix: Span;
}

interface Lead extends Span {
  /** Where the fix deletion ends: after the emoji and the space after it. */
  fixEnd: number;
  structural: boolean;
}

export const emojiBullets = defineRule<EmojiBulletsOptions>({
  meta: {
    id: 'emoji-bullets',
    category: 'formatting',
    defaultSeverity: 'warn',
    label: 'emoji bullets',
    description: 'Lists, headings or lines that each start (or end) with an emoji.',
    explanation:
      'Chatbots decorate every bullet and heading with an emoji, which makes a post look templated rather than written.',
    languages: '*',
    fixable: true,
    weight: 2,
    defaultOptions: { minLeading: 3, minTrailing: 3, trailingShare: 0.6 },
  },
  check(doc, ctx) {
    const { minLeading, minTrailing, trailingShare } = ctx.options;
    const text = doc.masked;

    const leads: Lead[] = [];
    const trailing: Trail[] = [];
    let contentLines = 0;
    // Lines in a row (blank lines allowed between) that are plain paragraphs starting with an emoji.
    let run: Lead[] = [];
    const runs: Lead[][] = [];

    let pos = 0;
    while (pos <= text.length) {
      const nl = text.indexOf('\n', pos);
      const end = nl === -1 ? text.length : nl;
      const line = text.slice(pos, end).replace(/\r$/, '');
      const lineStart = pos;
      pos = end + 1;
      if (line.trim() === '') continue;
      if (!HAS_WORD.test(line) && !LEADING.test(line)) continue;
      if (HASHTAGS_ONLY.test(line)) continue;
      contentLines++;

      const m = LEADING.exec(line);
      if (m && HAS_WORD.test(line.slice(m[0].length))) {
        const start = lineStart + m[1]!.length;
        const lead: Lead = {
          start,
          end: start + m[2]!.length,
          fixEnd: lineStart + m[0].length,
          structural: /^[ \t]*(?:#{1,6}[ \t]|[-*+•][ \t]|\d{1,3}[.)][ \t])/.test(line),
        };
        leads.push(lead);
        if (lead.structural) {
          if (run.length) runs.push(run);
          run = [];
        } else {
          run.push(lead);
        }
      } else {
        if (run.length) runs.push(run);
        run = [];
        const t = TRAILING.exec(line);
        if (t && HAS_WORD.test(line.slice(0, t.index))) {
          const start = lineStart + t.index;
          const space = /[ \t]*$/.exec(line.slice(0, t.index))![0].length;
          const beforePunct = /^[ \t]*(?=[.!?])/.exec(t[0].slice(t[1]!.length))?.[0].length ?? 0;
          trailing.push({
            start,
            end: start + t[0].trimEnd().length,
            fix: { start: start - space, end: start + t[1]!.length + beforePunct },
          });
        }
      }
    }
    if (run.length) runs.push(run);

    const structural = leads.filter((l) => l.structural);
    const flagged = new Set<Lead>();
    if (structural.length >= minLeading) structural.forEach((l) => flagged.add(l));
    for (const r of runs) if (r.length >= minLeading) r.forEach((l) => flagged.add(l));

    for (const l of leads) {
      if (!flagged.has(l)) continue;
      const emoji = doc.text.slice(l.start, l.end);
      ctx.report({
        start: l.start,
        end: l.end,
        message: `Line starts with ${emoji} as a bullet. Let the words carry the line.`,
        fix: { start: l.start, end: l.fixEnd, text: '' },
      });
    }

    const lines = Math.max(contentLines, 1);
    if (trailing.length >= minTrailing && trailing.length / lines >= trailingShare) {
      // One finding per line, so the automatic fix can take each decoration off.
      const summary = `${trailing.length} of ${contentLines} lines end with an emoji`;
      for (const t of trailing) {
        const emoji = doc.text.slice(t.start, t.fix.end).trim();
        ctx.report({
          start: t.start,
          end: t.end,
          message: `Line ends with ${emoji} as decoration (${summary}). Keep one where it adds something, or none.`,
          fix: { ...t.fix, text: '' },
        });
      }
    }
  },
});
