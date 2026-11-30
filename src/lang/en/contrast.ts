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
const SENTENCE_START = '(?<=^\\s*|[.!?]\\s+|\\n\\s*)';
const DASH = '(?:\\s*[—–]\\s*|\\s+-\\s+)';
const FRAGMENT_WORD = '\\s+[^\\s.!?,]+';
const SHORT_WORD = '\\s+[^\\s.!?,;—–]+';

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
    // "It's not magic. It's math."
    form: 'two-sentences',
    tier: 'plain',
    re: new RegExp(
      `${SENTENCE_START}${SUBJECT}(?:${APOS}(?:s|re)\\s+not|\\s+(?:is|are|was|were)\\s+not|\\s+(?:is|are|was|were)n${APOS}t)(?:${SHORT_WORD}){1,5}[.!]\\s+${RESTART}(?:${SHORT_WORD}){1,5}[.!]`,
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
