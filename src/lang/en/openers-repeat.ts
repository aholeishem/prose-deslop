/**
 * English data for the repetitive-openers rule.
 */

/**
 * Openers that repeat in any normal text. A run of them counts only when the
 * first two words repeat ("The best teams ... The best teams ...").
 */
export const WEAK_OPENERS: readonly string[] = ['the', 'a', 'an', 'it', 'i', 'and', 'but', 'so', 'or', 'then'];

/** Openers that never count, even as part of two words: dialogue tags and list glue. */
export const IGNORED_OPENERS: readonly string[] = ['said', 'says', 'yes', 'no', 'oh', 'well', 'step', 'note'];

/**
 * Personal pronouns. Narrative leans on them ("He went. He took. He said."),
 * so a pronoun run counts only when the sentences are back to back.
 */
export const PRONOUN_OPENERS: readonly string[] = ['he', 'she', 'they', 'we', 'you', 'his', 'her', 'their', 'our', 'your', 'my'];
