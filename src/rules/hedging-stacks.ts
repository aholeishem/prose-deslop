import { defineRule, dropOverlaps, oneLine, phraseRegExp } from '../core/rule-helpers.js';
import type { Span } from '../core/types.js';
import { HEDGE_PAIRS } from '../lang/en/hedges.js';

const PAIRS = HEDGE_PAIRS.map((p) => ({ keep: p.keep, re: phraseRegExp(`(${p.first}) (${p.second})`) }));

interface Hit extends Span {
  text: string;
  kept: string;
}

export const hedgingStacks = defineRule<Record<string, never>>({
  meta: {
    id: 'hedging-stacks',
    category: 'tone',
    defaultSeverity: 'error',
    label: 'stacked hedges',
    description: 'Two hedges on one claim ("may potentially").',
    explanation: 'Chatbots are trained to qualify everything, so they double up hedges that a person would use once.',
    languages: ['en'],
    fixable: true,
    weight: 2,
    defaultOptions: {},
  },
  check(doc, ctx) {
    const hits: Hit[] = [];
    for (const { keep, re } of PAIRS) {
      for (const m of doc.prose.matchAll(re)) {
        // "in May potentially" is the month, not the modal.
        if (/^May\b/.test(m[0]) && !/(?:^|[.!?:]\s*)$/.test(doc.prose.slice(0, m.index).trimEnd())) continue;
        let kept = m[keep]!;
        if (/^\p{Lu}/u.test(m[0])) kept = kept[0]!.toUpperCase() + kept.slice(1);
        hits.push({ start: m.index, end: m.index + m[0].length, text: m[0], kept });
      }
    }
    for (const hit of dropOverlaps(hits)) {
      const text = oneLine(hit.text);
      ctx.report({
        start: hit.start,
        end: hit.end,
        message: `Two hedges on one claim: "${text}". "${oneLine(hit.kept)}" is enough.`,
        fix: { start: hit.start, end: hit.end, text: oneLine(hit.kept) },
      });
    }
  },
});
