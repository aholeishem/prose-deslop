export { lint, applyFixes } from './core/linter.js';
export type { LintOptions } from './core/linter.js';
export { Document, countWords } from './core/document.js';
export type { Block, BlockType, Sentence, DocumentOptions } from './core/document.js';
export {
  defineRule,
  escapeRegExp,
  phraseRegExp,
  literalPhraseRegExp,
  findAll,
  dropOverlaps,
  oneLine,
} from './core/rule-helpers.js';
export type { Hit } from './core/rule-helpers.js';
export { score, bandOf, BANDS, SCORE_K, SCORE_CAP, SCORE_MIN_WORDS, LOW_CONFIDENCE_WORDS } from './core/score.js';
export type { Score, ScoreBand, ScoreOptions } from './core/score.js';
export { ConfigError, resolveRules, validateConfig } from './core/config.js';
export type { ActiveRule } from './core/config.js';
export { builtinRules } from './rules/index.js';
export { NAME } from './core/name.js';
export { buildRewritePrompt, buildFollowUpPrompt } from './core/deslop-prompt.js';
export type * from './core/types.js';
export {
  FEEDBACK_SCHEMA,
  FEEDBACK_CONTEXT_CHARS,
  makeFeedbackRecord,
  rulesetHash,
  fnv1a64,
  stableStringify,
  formatOf,
} from './core/feedback.js';
export type { FeedbackRecord, FeedbackInput, FeedbackSource, FeedbackDecision, HashableRule } from './core/feedback.js';
