/**
 * Pairs of hedges that stack on one claim, in phraseRegExp syntax.
 * The two words must be adjacent. `keep` says which half the fix keeps:
 * the modal verb, or the first word for adverb pairs.
 *
 * Left out on purpose: "could possibly" and "can possibly" ("What could
 * possibly go wrong?") and "cannot possibly", which are idioms, not hedges.
 * Also left out, because human writers use them all the time and the machine
 * samples never do: "could potentially" and "can potentially" (common in
 * technical and business writing) and "conceivably" after any modal ("You
 * could conceivably put a class inside an if statement").
 */
export interface HedgePair {
  first: string;
  second: string;
  keep: 1 | 2;
}

const TEND = 'tend(?:s|ed|ing)? to';

export const HEDGE_PAIRS: readonly HedgePair[] = [
  { first: 'may', second: '(?:potentially|possibly|perhaps)', keep: 1 },
  { first: 'might', second: '(?:potentially|possibly|perhaps)', keep: 1 },
  { first: 'could', second: 'perhaps', keep: 1 },
  { first: '(?:potentially|possibly|perhaps|arguably)', second: '(?:could|might|may)', keep: 2 },
  { first: 'potentially', second: 'can', keep: 2 },
  { first: '(?:generally|typically|usually)', second: TEND, keep: 2 },
  { first: TEND, second: '(?:typically|generally|usually)', keep: 1 },
  { first: 'somewhat', second: '(?:relatively|fairly|rather)', keep: 1 },
  { first: '(?:relatively|fairly|rather)', second: 'somewhat', keep: 1 },
  { first: 'sort of', second: 'kind of', keep: 1 },
  { first: 'kind of', second: 'sort of', keep: 1 },
];
