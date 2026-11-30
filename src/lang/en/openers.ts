/**
 * English data for the filler-openers rule, in phraseRegExp syntax.
 * Opener patterns must match a whole sentence, so "Great questions rarely
 * have simple answers." never matches "great question".
 */
export const OPENER_SENTENCES: readonly string[] = [
  "(?:what an? |that's an? |that is an? |such an? |an? )?(?:really |very |truly |super )?(?:great|excellent|fantastic|good|wonderful|fascinating|interesting|insightful|thoughtful|brilliant|terrific|amazing|important) (?:question|point|observation|idea)[!.]+",
  "you(?:'ve| have) (?:raised|made|asked) (?:a|an|some) (?:really |very )?(?:great|excellent|good|fascinating|important|interesting|thoughtful) (?:questions?|points?)[!.]+",
  "you(?:'re| are) (?:absolutely|completely|totally|so) right[!.]+",
  '(?:certainly|absolutely|sure|of course|sure thing|definitely|gladly)[!.]+',
  "I(?:'d| would) (?:be )?(?:happy|glad|delighted|love) to help(?: you)?(?: (?:out )?with (?:that|this|it|your [^.!?]+))?[!.]+",
  "(?:I'm |I am )?(?:happy|glad|delighted) to help[!.]+",
  'thank(?:s| you) (?:so much )?for (?:your|the|this|that|such a) (?:great |thoughtful |interesting |excellent |good )?question[!.]+',
  'thank(?:s| you) for asking[!.]+',
];

/**
 * A chatbot preamble starts like this. It counts only when it is a whole
 * one-sentence paragraph that ends in a colon and also matches PREAMBLE_CUE.
 */
export const PREAMBLE_LEAD =
  "(?:(?:sure|certainly|absolutely|of course|okay|ok|great)[,!]? )?(?:here(?:'s| is| are)|below (?:is|are)|I(?:'ve| have) (?:rewritten|revised|polished|edited|drafted|updated|put together|created|written)|this is (?:a|an|the) (?:revised|rewritten|polished|updated|improved|edited))";

/** Words that tie the preamble to a request, so "Here are three reasons it failed:" passes. */
export const PREAMBLE_CUE =
  '(?:your|you|version|draft|revised|rewritten|polished|updated|improved|edited|suggested|requested|rewrite)';
