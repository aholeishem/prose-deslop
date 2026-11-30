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
export { ConfigError, resolveRules } from './core/config.js';
export type { ActiveRule } from './core/config.js';
export { builtinRules } from './rules/index.js';
export { NAME } from './core/name.js';
export type * from './core/types.js';
