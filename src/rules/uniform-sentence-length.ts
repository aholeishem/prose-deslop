import type { Sentence } from '../core/document.js';
import { defineRule } from '../core/rule-helpers.js';

export interface UniformSentenceLengthOptions {
  /** How many sentences in a row are judged together. */
  windowSentences: number;
  /** Report when the spread of sentence lengths (standard deviation divided by the mean) is below this. */
  minVariation: number;
  /** Ignore windows whose average sentence is shorter than this many words. */
  minMeanWords: number;
}

function variation(lengths: number[]): { mean: number; cv: number } {
  const mean = lengths.reduce((a, b) => a + b, 0) / lengths.length;
  const variance = lengths.reduce((a, b) => a + (b - mean) ** 2, 0) / lengths.length;
  return { mean, cv: mean === 0 ? 0 : Math.sqrt(variance) / mean };
}

export const uniformSentenceLength = defineRule<UniformSentenceLengthOptions>({
  meta: {
    id: 'uniform-sentence-length',
    category: 'rhythm',
    defaultSeverity: 'off',
    label: 'sentences all the same length',
    description: 'A long stretch of sentences that are all about the same length.',
    explanation:
      'People mix short sentences with long ones without thinking about it; chatbots often produce sentence after sentence of the same size, which reads as flat.',
    languages: ['en'],
    fixable: false,
    weight: 1,
    minWords: 150,
    defaultOptions: { windowSentences: 10, minVariation: 0.2, minMeanWords: 8 },
  },
  check(doc, ctx) {
    const { windowSentences: n, minVariation, minMeanWords } = ctx.options;
    // Prose only: list items and headings have their own rhythm.
    const prose: Sentence[] = doc.sentences.filter((s) => doc.blocks[s.block]!.type === 'paragraph');
    let run: { from: number; to: number; cv: number; mean: number } | null = null;
    const flush = () => {
      if (!run) return;
      const first = prose[run.from]!;
      const last = prose[run.to]!;
      const count = run.to - run.from + 1;
      const mean = Math.round(run.mean);
      ctx.report({
        start: first.start,
        end: last.end,
        message: `${count} sentences in a row of about ${mean} words each. Break one up, or let a short one land.`,
        summary: `${count} sentences of about ${mean} words`,
        spans: prose.slice(run.from, run.to + 1).map((s) => ({ start: s.start, end: s.end })),
        data: { sentences: count, meanWords: run.mean, variation: run.cv },
      });
      run = null;
    };
    for (let i = 0; i + n <= prose.length; i++) {
      const { mean, cv } = variation(prose.slice(i, i + n).map((s) => s.words));
      if (cv < minVariation && mean >= minMeanWords) {
        if (run && i <= run.to) {
          run.to = i + n - 1;
          run.cv = Math.min(run.cv, cv);
        } else {
          flush();
          run = { from: i, to: i + n - 1, cv, mean };
        }
      }
    }
    flush();
  },
});
