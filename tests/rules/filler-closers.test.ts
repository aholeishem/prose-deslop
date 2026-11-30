import { describe, expect, it } from 'vitest';
import { fillerClosers } from '../../src/rules/index.js';
import { applyFixes, passages, run } from './harness.js';

const valid = [
  // email: an ordinary closing line is not a chatbot offer
  'Hi Sam,\n\nThe invoice is attached. Let me know if you have any questions.\n\nBest,\nAna',
  'The venue is booked for Friday. Feel free to reach out if anything comes up.',
  // a real offer to a person, with nothing about editing a draft
  'The trains are down again. Want me to pick you up at six?',
  'I can also bring the projector if the room has none.',
  // fiction and essays
  'They argued all winter about the land.\n\nIn the end, she sold the farm and moved to the coast.',
  "I hope this helps explain why the delay happened. We won't let it happen again.",
  // the sign-off words in the middle of a text do not count
  "Let me know if you'd like me to adjust the tone.\n\nThat was the note my editor left. I ignored it and the piece ran as written.",
  // a text that ends in a list has no closing paragraph to judge
  'Packing list:\n\n- Tent\n- Stove\n- Want me to bring the map?',
  // technical doc
  '## Install\n\nRun `npm i`.\n\n## License\n\nMIT',
  // a one-paragraph note that opens with "Ultimately" is not a conclusion
  'Ultimately, the river decides where the town ends.',
  // "Overall," is left out on purpose
  'We tested four tents.\n\nOverall, the cheapest one kept us driest.',
  // a question to the reader is not an offer to edit
  'That is my list.\n\nWhich of these habits do you find hardest?',
];

const invalid: [string, string[]][] = [
  ["We open at nine.\n\nLet me know if you'd like me to adjust the tone.", ["Let me know if you'd like me to adjust the tone."]],
  ['The new trail opens in May.\n\nWant me to make it shorter?', ['Want me to make it shorter?']],
  ['Our bakery bakes daily.\n\nFeel free to tweak it.', ['Feel free to tweak it.']],
  ['Close the valve first, then drain the tank.\n\nI hope this helps!', ['I hope this helps!']],
  ['Join us Friday for the launch.\n\nWould you like a version for Instagram?', ['Would you like a version for Instagram?']],
  [
    'We shipped search today.\n\nWant to tailor this post further?\n\n- Make it punchier\n- Add a hook',
    ['Want to tailor this post further?\n\n- Make it punchier\n- Add a hook'],
  ],
  [
    'Fresh bread every morning.\n\nI’ve chosen a warm tone and avoided inventing details about the bakery.',
    ['I’ve chosen a warm tone and avoided inventing details about the bakery.'],
  ],
  [
    'Sleep matters.\n\n---\n\nThat comes in at about 300 words. I can adjust the tone or add citations.',
    ['That comes in at about 300 words. I can adjust the tone or add citations.'],
  ],
  [
    'Body text here.\n\n*Note: This is an illustrative story using a fictional client.*',
    ['Note: This is an illustrative story using a fictional client.*'],
  ],
  [
    'If you tell me your company’s tone, I can tighten it up.',
    ['If you tell me your company’s tone, I can tighten it up.'],
  ],
  ['Rivers shape towns.\n\nIn conclusion, rivers matter more than roads.', ['In conclusion,']],
  ['Learning never stops.\n\nUltimately, it is a way of becoming more fully human.', ['Ultimately,']],
  [
    'Habits compound.\n\nTo sum up, start small.\n\nWant me to make it punchier?',
    ['Want me to make it punchier?', 'To sum up,'],
  ],
];

const fixes: [string, string][] = [
  ["We open at nine.\n\nLet me know if you'd like me to adjust the tone.\n", 'We open at nine.\n'],
  ['Body text here.\n\n---\n\nWant me to make it shorter?', 'Body text here.'],
  ['We shipped search today.\n\nWant to tailor this post further?\n\n- Make it punchier\n- Add a hook\n', 'We shipped search today.\n'],
  ['Thanks for reading. Feel free to tweak it.', 'Thanks for reading.'],
  [
    'We shipped it.\n\nWant me to adjust the tone? Send me the details and I’ll fill in the blanks.',
    'We shipped it.',
  ],
  // the fix never rewrites an "In conclusion" paragraph
  ['Rivers shape towns.\n\nIn conclusion, rivers matter.', 'Rivers shape towns.\n\nIn conclusion, rivers matter.'],
  // a code block before the sign-off is kept
  ['Intro.\n\n```\ncode\n```\n\nFeel free to tweak it.', 'Intro.\n\n```\ncode\n```\n\n'],
];

describe('filler-closers', () => {
  it.each(valid)('passes: %s', (text) => {
    expect(run(fillerClosers, text)).toEqual([]);
  });

  it.each(invalid)('flags: %s', (text, expected) => {
    expect(passages(fillerClosers, text)).toEqual(expected);
  });

  it.each(fixes)('fixes: %s', (text, expected) => {
    expect(applyFixes(text, run(fillerClosers, text))).toBe(expected);
  });

  it('can leave summary openers alone', () => {
    expect(run(fillerClosers, 'Rivers shape towns.\n\nIn conclusion, rivers matter.', { summaryOpeners: false })).toEqual([]);
  });

  it('explains the finding', () => {
    expect(run(fillerClosers, 'Done.\n\nWant me to make it shorter?')[0]?.message).toBe(
      'Left over from a chatbot reply: "Want me to make it shorter?". Delete it before you publish.',
    );
  });
});
