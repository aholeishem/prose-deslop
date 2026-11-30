import { defineRule, findAll, phraseRegExp } from '../../src/core/rule-helpers.js';
import type { Rule, RuleMeta } from '../../src/core/types.js';

function meta<O>(id: string, extra: Partial<RuleMeta<O>> & { defaultOptions: O }): RuleMeta<O> {
  return {
    id,
    category: 'phrases',
    defaultSeverity: 'warn',
    label: id.replace(/-/g, ' '),
    description: `Test rule ${id}.`,
    explanation: `Explains ${id}.`,
    languages: '*',
    fixable: false,
    weight: 1,
    ...extra,
  };
}

/** Flags a word (default "delve") and offers to replace it with "dig". */
export const wordRule = defineRule<{ word: string; replacement: string }>({
  meta: meta('fake-word', { defaultOptions: { word: 'delve', replacement: 'dig' }, fixable: true }),
  check(doc, ctx) {
    for (const hit of findAll(phraseRegExp(ctx.options.word), doc.prose)) {
      ctx.report({
        start: hit.start,
        end: hit.end,
        message: `"${hit.text}"`,
        fix: { start: hit.start, end: hit.end, text: ctx.options.replacement },
      });
    }
  },
});

/** An error-level rule that flags "landscape". */
export const errorRule = defineRule<Record<string, never>>({
  meta: meta('fake-error', { defaultOptions: {}, defaultSeverity: 'error', label: 'tired metaphor' }),
  check(doc, ctx) {
    for (const hit of findAll(phraseRegExp('landscape'), doc.prose)) {
      ctx.report({ start: hit.start, end: hit.end, message: 'landscape' });
    }
  },
});

/** English only; flags the first word. */
export const englishRule = defineRule<Record<string, never>>({
  meta: meta('fake-english', { defaultOptions: {}, languages: ['en'] }),
  check(doc, ctx) {
    const start = doc.wordStarts[0];
    if (start !== undefined) ctx.report({ start, end: start + 1, message: 'first' });
  },
});

/** Needs at least 10 words; reports one document-wide summary finding. */
export const longRule = defineRule<Record<string, never>>({
  meta: meta('fake-long', { defaultOptions: {}, minWords: 10, defaultSeverity: 'off' }),
  check(doc, ctx) {
    ctx.report({ start: 0, end: doc.text.length, message: 'long', summary: `${doc.wordCount} words` });
  },
});

/** Reports invalid ranges that the linter must ignore. */
export const brokenRule = defineRule<Record<string, never>>({
  meta: meta('fake-broken', { defaultOptions: {} }),
  check(doc, ctx) {
    ctx.report({ start: -1, end: 2, message: 'negative' });
    ctx.report({ start: 0, end: doc.text.length + 5, message: 'past end' });
    ctx.report({ start: 3, end: 3, message: 'empty' });
  },
});

export const allFakeRules: Rule[] = [wordRule, errorRule, englishRule, longRule, brokenRule];
