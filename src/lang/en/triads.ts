/**
 * English data for the rule-of-three rule.
 */

/** Words that join the last item of a list: "A, B, and C". */
export const LIST_CONJUNCTIONS: readonly string[] = ['and', 'or'];

/**
 * Items that start with one of these are clauses, not list items, unless all
 * three start with the same one ("we plan, we build, and we ship").
 */
export const SUBJECT_PRONOUNS: readonly string[] = ['i', 'he', 'she', 'it', 'we', 'they', 'you', 'there', 'this', 'that'];

/** Capitalised words that do not make an item a proper noun. */
export const NOT_PROPER: readonly string[] = ['i'];

/** Month and weekday names: a list of them is a date list, not a triad. */
export const CALENDAR_WORDS: readonly string[] = [
  'january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october',
  'november', 'december', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday',
];

/** An item that starts with one of these is a clause, so the run is not a list. */
export const CLAUSE_OPENER_WORDS: readonly string[] = [
  'whatever', 'whoever', 'whichever', 'however', 'which', 'who', 'whom', 'whose', 'where', 'when', 'while', 'whereas',
  'because', 'although', 'though', 'if', 'unless', 'since', 'as', 'but', 'so', 'yet', 'then', 'than', 'until',
  'after', 'before', 'once', 'says', 'said', 'asked', 'replied', 'perhaps', 'maybe', 'too', 'also', 'not', 'even',
];

/** A sentence that opens with one of these starts with an introductory phrase, not with a list item. */
export const INTRO_WORDS: readonly string[] = [
  'in', 'on', 'at', 'for', 'with', 'after', 'before', 'during', 'throughout', 'from', 'by', 'as', 'since', 'when',
  'while', 'if', 'although', 'though', 'because', 'once', 'over', 'under', 'across', 'among', 'within', 'without',
  'beyond', 'despite', 'unlike', 'like', 'through', 'whether', 'until', 'unless', 'given', 'to', 'of', 'into',
];
