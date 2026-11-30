/**
 * English patterns for the contrast-construction rule.
 *
 * `reveal` forms are always reported. `plain` forms are normal English once,
 * so the rule reports them only when contrast framing repeats.
 * Every pattern needs the g flag.
 */
export interface ContrastPattern {
  form: string;
  tier: 'reveal' | 'plain';
  re: RegExp;
}

const APOS = "['’]";
/** "isn't", "is not", "it's not", "they're not". */
const NEG_COPULA = `(?:\\b(?:is|are|was|were)n${APOS}t|\\b(?:is|are|was|were|am)\\s+not|${APOS}(?:s|re|m)\\s+not)\\b`;
const SUBJECT = '(?:it|this|that|they|we|you|he|she)';
/** "it's", "they are": the pronoun restart of the second half. */
const RESTART = `\\b${SUBJECT}(?:${APOS}(?:s|re)|\\s+(?:is|are|was|were))\\b`;
/** "It's", "They are": the restart of a two-sentence contrast. */
const PRONOUN_RESTART = `\\b(?:it|they)(?:${APOS}(?:s|re)|\\s+(?:is|are|was|were))\\b`;
/** Whitespace inside one paragraph: a soft line wrap, never a blank line. */
const SP = '(?:[ \\t]*\\n[ \\t]*|[ \\t]+)';
const SENTENCE_START = '(?<=^\\s*|[.!?]\\s+|\\n\\s*)';
const DASH = '(?:\\s*[—–]\\s*|\\s+-\\s+)';
const FRAGMENT_WORD = '\\s+[^\\s.!?,]+';
/** Words that open both halves of "not that A, but that B". */
const PARALLEL_WORD = '(?:that|in|by|when|what|how|about|to|for|from|with|on|whether|who|where|why)';
/** One word of the short tail in "X, not Y." */
const TAIL_WORD = "[\\p{L}\\p{N}][\\p{L}\\p{N}'’-]*";

export const CONTRAST_PATTERNS: readonly ContrastPattern[] = [
  {
    // "It's not a bug — it's a feature."
    form: 'dash',
    tier: 'reveal',
    re: new RegExp(`${NEG_COPULA}(?:(?![.!?\\n—–]).){1,80}?${DASH}(?:(?:but|rather|instead),?\\s+)?${RESTART}`, 'giu'),
  },
  {
    // "This isn't just a tool. It's a mindset." / "We don't just build websites. We build experiences."
    form: 'full-stop',
    tier: 'reveal',
    re: new RegExp(
      `(?:${NEG_COPULA}\\s+(?:just|only|merely|simply|about)|\\b(?:don${APOS}t|doesn${APOS}t|didn${APOS}t|won${APOS}t|do not|does not|did not|will not)\\s+(?:just|only|merely|simply))\\b(?:(?!\\bbut\\b)[^.!?\\n]){1,80}[.!]\\s+${SUBJECT}\\b`,
      'giu',
    ),
  },
  {
    // "No fluff. No jargon. Just results."
    form: 'fragments',
    tier: 'reveal',
    re: new RegExp(
      `${SENTENCE_START}No(?:${FRAGMENT_WORD}){1,5}[.,!]\\s+[Nn]o(?:${FRAGMENT_WORD}){1,5}[.!](?:\\s+No(?:${FRAGMENT_WORD}){1,5}[.!])*\\s+(?:Just|Only|Simply)(?:${FRAGMENT_WORD}){1,8}[.!]`,
      'gu',
    ),
  },
  {
    // "less about willpower than about design", "spend less time chasing and more time doing",
    // "focus less on X and more on Y". About one in 200,000 words of human text.
    form: 'less-more',
    tier: 'reveal',
    re: /\bless\s+(about|on|time)\b(?:(?![.!?\n]).){1,100}?\s(?:and\s+more|than)\s+\1\b/giu,
  },
  {
    form: 'not-only-but-also',
    tier: 'plain',
    re: /\bnot only\b(?:(?![.!?\n]).){1,150}?\bbut(?:\s+\p{L}+)?\s+also\b/giu,
  },
  {
    form: 'not-just-but',
    tier: 'plain',
    re: /\bnot (?:just|merely|simply)\b(?:(?![.!?\n]).){1,100}?\s+but\b/giu,
  },
  {
    // "It's not a bug, it's a feature."
    form: 'comma',
    tier: 'plain',
    re: new RegExp(`${NEG_COPULA}(?:(?![.!?\\n,;—–]).){1,60}[,;]\\s+${RESTART}`, 'giu'),
  },
  {
    // "Sleep is not time taken away from work. It is an investment." The plain
    // "It's not magic. It's math." is the short case. Humans write this too
    // (about 0.1 per 1,000 words), so it only counts toward repetition.
    form: 'two-sentences',
    tier: 'plain',
    re: new RegExp(`${NEG_COPULA}(?!\\s+(?:just|only|merely|simply|about)\\b)[^.!?\\n]{1,120}[.!][ \\t]*\\n?[ \\t]*${PRONOUN_RESTART}(?!\\s+not\\b)`, 'giu'),
  },
  {
    // "What separates them is not that they predict it, but that they respond."
    // "not in what AI can do, but in how it ..." The function word repeats.
    form: 'not-x-but-x',
    tier: 'plain',
    re: new RegExp(`\\bnot\\s+(${PARALLEL_WORD})\\s(?:(?![.!?\\n]).){1,100}?,?\\s+but\\s+(?:rather\\s+)?\\1\\b`, 'giu'),
  },
  {
    // "Customer feedback is data, not ground truth." "Anchor to purpose, not to plans"
    form: 'comma-not',
    tier: 'plain',
    re: new RegExp(`(?<=[\\p{L}\\p{N}]),${SP}not${SP}(?:(?:just|merely|only|simply)${SP})?(?:${TAIL_WORD}${SP}){0,3}${TAIL_WORD}(?=[ \\t]*(?:[.!]|\\n|$))`, 'giu'),
  },
  {
    // "People don't need answers. They need honesty." The verb comes back.
    form: 'verb-restart',
    tier: 'plain',
    re: new RegExp(
      `\\b(?:don${APOS}t|doesn${APOS}t|didn${APOS}t|won${APOS}t|do not|does not|did not|will not)\\s+(\\p{L}+)\\b[^.!?\\n]{1,80}[.!]${SP}(?:${SUBJECT}|people)\\s+(?:also\\s+|just\\s+|only\\s+)?\\1(?:s|es|ed|d)?\\b`,
      'giu',
    ),
  },
  {
    // "Plans change. Purpose should not." "One mile is not."
    form: 'elliptical',
    tier: 'plain',
    re: new RegExp(
      `${SENTENCE_START}(?:[^\\s.!?]+${SP}){0,5}[^\\s.!?]+[.!]${SP}(?:[^\\s.!?,]+${SP}){1,3}(?:is|are|was|were|does|do|did|should|will|can|has|have)(?:\\s+not|n${APOS}t)[.!]`,
      'giu',
    ),
  },
  {
    form: 'more-than-just',
    tier: 'plain',
    re: /\bmore than just (?:a|an)\b/giu,
  },
];

/** Characters that open a new clause, so a finding starts after them. */
export const CLAUSE_BREAK = /[,:;—–(]/;
