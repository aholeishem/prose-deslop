import { describe, expect, it } from 'vitest';
import { contrastConstruction } from '../../src/rules/index.js';
import { passages, run } from './harness.js';

const filler = (n: number) =>
  Array.from({ length: n }, () => 'The committee met on Thursday and agreed on a budget for the spring term.').join(' ');

const valid = [
  'The API is not stable yet, and it is subject to change.',
  'It is not raining.',
  // a lone plain form in an otherwise ordinary page
  `${filler(10)} The new rules not only cut costs but also shortened the wait. ${filler(10)}`,
  `${filler(5)} The fix was not just quick but cheap. ${filler(5)}`,
  // email
  "Hi Lee, I don't know yet. The vendor hasn't replied, and it's not clear when they will.",
  // technical doc
  'This flag is not supported on Windows. It is ignored there, and a warning is printed.',
  // news
  'The minister said the decision was not final. She expects a vote next month.',
  // essay
  'My father was not a patient man, but he was a fair one, and he never raised his voice at us.',
  "He wasn't sure the bridge would hold - the river was high - so we waited.",
  'No one came. No one called. We ate dinner alone.',
  'It was more than a year before we spoke again.',
  // quotes are skipped
  "> It's not a bug — it's a feature.\n\nThat old joke still gets a laugh.",
];

const invalid: [string, string[]][] = [
  ["It's not a bug — it's a feature.", ["It's not a bug — it's a feature."]],
  ['This isn’t about money—it’s about trust.', ['This isn’t about money—it’s about trust.']],
  ["Look, we're not selling software – we're selling peace of mind.", ["we're not selling software – we're selling peace of mind."]],
  ['Success is not luck - it is discipline, repeated daily.', ['Success is not luck - it is discipline, repeated daily.']],
  ["This isn't just a tool. It's a mindset.", ["This isn't just a tool. It's a mindset."]],
  ["We don't just build websites. We build experiences that last.", ["We don't just build websites. We build experiences that last."]],
  ['No fluff. No jargon. Just results.', ['No fluff. No jargon. Just results.']],
  ['Sign up today. No credit card, no contracts. Just great coffee.', ['No credit card, no contracts. Just great coffee.']],
  [
    "It's not magic. It's math. And the team not only ships fast but also ships often.",
    ["It's not magic. It's math.", 'And the team not only ships fast but also ships often.'],
  ],
  [
    "It's not a bug, it's a feature. This is more than just a release.",
    ["It's not a bug, it's a feature.", 'This is more than just a release.'],
  ],
  [
    '## It’s Not a Tool — It’s a Mindset\n\nRead on.',
    ['It’s Not a Tool — It’s a Mindset'],
  ],
];

describe('contrast-construction', () => {
  it.each(valid)('passes: %s', (text) => {
    expect(run(contrastConstruction, text)).toEqual([]);
  });

  it.each(invalid)('flags: %s', (text, expected) => {
    expect(passages(contrastConstruction, text)).toEqual(expected);
  });

  it('reports plain forms once there are more than the allowance', () => {
    const text =
      'The plan is not just cheap, but fast. It not only saves money but also saves time. It is more than just a plan.';
    const reports = run(contrastConstruction, text);
    expect(reports.map((r) => r.text)).toEqual([
      'The plan is not just cheap, but fast.',
      'It not only saves money but also saves time.',
      'It is more than just a plan.',
    ]);
    expect(reports[0]?.message).toBe('Contrast framing again: 3 in 24 words, where 1 would do.');
  });

  it('scales the allowance with length', () => {
    const text = `${filler(40)} It is not cheap, it is free. ${filler(40)} We not only ship but also support. ${filler(40)}`;
    expect(run(contrastConstruction, text)).toEqual([]);
    expect(run(contrastConstruction, text, { maxPer500Words: 0.1 })).toHaveLength(2);
  });

  it('counts reveal forms toward the allowance', () => {
    const text = "It's not a bug — it's a feature. The fix was not just quick but cheap.";
    expect(passages(contrastConstruction, text)).toEqual([
      "It's not a bug — it's a feature.",
      'The fix was not just quick but cheap.',
    ]);
  });
});
