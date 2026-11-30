import type { Rule } from '../core/types.js';
import { contrastConstruction } from './contrast-construction.js';
import { emDashDensity } from './em-dash-density.js';
import { fillerOpeners } from './filler-openers.js';
import { hedgingStacks } from './hedging-stacks.js';
import { stockPhrases } from './stock-phrases.js';
import { emojiBullets } from './emoji-bullets.js';
import { emptyIntensifiers } from './empty-intensifiers.js';
import { excessiveBold } from './excessive-bold.js';
import { fillerClosers } from './filler-closers.js';
import { hashtagStacking } from './hashtag-stacking.js';
import { titleCaseHeadings } from './title-case-headings.js';
import { repetitiveOpeners } from './repetitive-openers.js';
import { ruleOfThree } from './rule-of-three.js';
import { uniformSentenceLength } from './uniform-sentence-length.js';
import { vagueAbstractions } from './vague-abstractions.js';

export { repetitiveOpeners, ruleOfThree, uniformSentenceLength, vagueAbstractions };

export { emojiBullets, emptyIntensifiers, excessiveBold, fillerClosers, hashtagStacking, titleCaseHeadings };

export { contrastConstruction, emDashDensity, fillerOpeners, hedgingStacks, stockPhrases };

export const builtinRules: readonly Rule[] = [
  stockPhrases,
  fillerOpeners,
  contrastConstruction,
  emDashDensity,
  hedgingStacks,
  fillerClosers,
  emptyIntensifiers,
  excessiveBold,
  emojiBullets,
  hashtagStacking,
  titleCaseHeadings,
  ruleOfThree,
  repetitiveOpeners,
  uniformSentenceLength,
  vagueAbstractions,
];
