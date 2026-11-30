/**
 * English data for the empty-intensifiers rule, in phraseRegExp syntax.
 */

/** Words that only turn up the volume of the next word. */
export const INTENSIFIERS: readonly string[] = [
  'truly',
  'really',
  'very',
  'incredibly',
  'extremely',
  'remarkably',
  'deeply',
  'profoundly',
  'genuinely',
  'absolutely',
  'utterly',
  'highly',
  'exceptionally',
  'tremendously',
  'immensely',
  'undeniably',
  'unbelievably',
  'insanely',
  'super',
];

/**
 * Uses of an intensifier word that are not intensifiers: "the very first",
 * "this very room", "not really". Matched against the intensifier and the
 * word before it.
 */
export const NOT_INTENSIFIER =
  "(?:(?:the|this|that|these|those|his|her|its|their|our|my|your) very|not really|really\\?)";

/** The intensifiers chatbots pair with praise ("truly remarkable", "deeply meaningful"). */
export const PRAISE_INTENSIFIERS =
  '(?:truly|incredibly|remarkably|deeply|profoundly|genuinely|exceptionally|tremendously|immensely|undeniably|unbelievably|absolutely|utterly)';

/** Praise adjectives that need no help. */
export const PRAISE_ADJECTIVES =
  '(?:remarkable|incredible|amazing|extraordinary|exceptional|outstanding|transformative|transformational|meaningful|powerful|profound|inspiring|inspirational|rewarding|fulfilling|invaluable|unique|special|essential|vital|crucial|impactful|innovative|enriching|empowering|compelling|stunning|magical|unforgettable|life-changing|game-changing|groundbreaking|seamless|effortless|immersive|unparalleled|unmatched|indispensable|pivotal)';
