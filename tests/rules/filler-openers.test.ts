import { describe, expect, it } from 'vitest';
import { fillerOpeners } from '../../src/rules/index.js';
import { applyFixes, passages, run } from './harness.js';

const valid = [
  'Great questions rarely have simple answers.',
  'Sure, the plan has flaws, but it works.',
  'Of course the river floods every spring.',
  'Absolutely nobody expected the vote to pass.',
  'Thank you for your patience while we fixed the billing bug.',
  // email
  'Hi Priya,\n\nThe draft looks good. I left two comments on the budget table.',
  // technical doc
  'Install the CLI with npm. Then run `deslop init` in your project folder.',
  // news
  'The storm knocked out power to 40,000 homes overnight, the utility said.',
  // a colon paragraph without a request cue is a normal lead-in
  'Here are three reasons the plan failed:\n\n- No budget\n- No owner\n- No deadline',
  // the opener words later in the text do not count
  'The meeting ran long. Great question, though, from the intern.\n\nCertainly! Here is the summary:\n\nIt went fine.',
  // a lone colon line with nothing after it is not a preamble
  "Here's your revised draft:",
  // only the start of the document is checked
  '# Notes\n\n- Sure!\n- Of course!',
];

const invalid: [string, string[]][] = [
  ['Great question! The short answer is no.', ['Great question!']],
  ['What a fascinating question! Rivers move.', ['What a fascinating question!']],
  ["That's a really good point. We should test it.", ["That's a really good point."]],
  ['Certainly! The capital of France is Paris.', ['Certainly!']],
  ['Absolutely! Let me explain.', ['Absolutely!']],
  ["Sure! Here's the plan.", ['Sure!']],
  ['Of course! It depends on the budget.', ['Of course!']],
  ["I'd be happy to help with that. First, open the settings page.", ["I'd be happy to help with that."]],
  ['Happy to help! The form is on page two.', ['Happy to help!']],
  ['Thank you for your question. The office opens at nine.', ['Thank you for your question.']],
  [
    "Great question! I'd be happy to help. The answer is 42.",
    ['Great question!', "I'd be happy to help."],
  ],
  [
    "Certainly! Here's a polished version of your post:\n\nWe shipped the new search today.",
    ['Certainly!', "Here's a polished version of your post:"],
  ],
  ["Here's a polished version of your post:\n\nWe shipped it.", ["Here's a polished version of your post:"]],
  ['Sure, here is the rewritten paragraph:\n\nThe lake froze early.', ['Sure, here is the rewritten paragraph:']],
  ['# Draft\n\nGreat question! Paris.', ['Great question!']],
];

describe('filler-openers', () => {
  it.each(valid)('passes: %s', (text) => {
    expect(run(fillerOpeners, text)).toEqual([]);
  });

  it.each(invalid)('flags: %s', (text, expected) => {
    expect(passages(fillerOpeners, text)).toEqual(expected);
  });

  it('fix deletes the opener and the space after it', () => {
    const text = 'Great question! The short answer is no.';
    expect(applyFixes(text, run(fillerOpeners, text))).toBe('The short answer is no.');
  });

  it('fix deletes opener and preamble paragraph together', () => {
    const text = "Certainly! Here's a polished version of your post:\n\nWe shipped the new search today.";
    expect(applyFixes(text, run(fillerOpeners, text))).toBe('We shipped the new search today.');
  });

  it('handles a curly apostrophe', () => {
    expect(passages(fillerOpeners, 'That’s a great point! Moving on.')).toEqual(['That’s a great point!']);
  });
});
