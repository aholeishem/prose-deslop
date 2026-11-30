import type { Rule } from '../core/types.js';
import { contrastConstruction } from './contrast-construction.js';
import { emDashDensity } from './em-dash-density.js';
import { fillerOpeners } from './filler-openers.js';
import { hedgingStacks } from './hedging-stacks.js';
import { stockPhrases } from './stock-phrases.js';

export { contrastConstruction, emDashDensity, fillerOpeners, hedgingStacks, stockPhrases };

export const builtinRules: readonly Rule[] = [
  stockPhrases,
  fillerOpeners,
  contrastConstruction,
  emDashDensity,
  hedgingStacks,
];
