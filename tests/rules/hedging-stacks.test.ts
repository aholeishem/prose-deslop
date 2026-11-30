import { describe, expect, it } from 'vitest';
import { hedgingStacks } from '../../src/rules/index.js';
import { applyFixes, passages, run } from './harness.js';

const valid = [
  'This may help if the build is slow.',
  'It could rain on Saturday, so bring a coat.',
  'It is possibly the best pizza in the city.',
  'Could you possibly send it by Friday?',
  'I cannot possibly finish the report tonight.',
  'What could possibly go wrong?',
  // email
  'Hi Jo, we might move the call to Thursday. Perhaps that suits you better?',
  // technical doc
  'The cache can grow large. Generally, you should clear it once a week.',
  // news
  'Officials said the bridge may reopen in May, potentially ahead of schedule.',
  // essay
  'Children tend to copy what they see, and they are generally right to.',
  'We met in May potentially to sign the lease, but the landlord never came.',
  'The `may potentially` flag is documented in the API reference.',
  // pairs human writers use all the time are no longer flagged
  'Caching can potentially improve load times.',
  'Anything that could potentially embarrass you is worth avoiding.',
  'You could conceivably place a class definition inside an if statement.',
];

const invalid: [string, string[]][] = [
  ['This may potentially reduce costs.', ['may potentially']],
  ['The update might possibly break older plugins.', ['might possibly']],
  ['We could perhaps revisit this next quarter.', ['could perhaps']],
  ['Potentially could save hours each week.', ['Potentially could']],
  ['It possibly might rain later.', ['possibly might']],
  ['Users generally tend to skip long forms.', ['generally tend to']],
  ['Prices tend to typically rise in winter.', ['tend to typically']],
  ['The results were somewhat relatively weak.', ['somewhat relatively']],
  ['The plan is fairly somewhat risky.', ['fairly somewhat']],
  ['It was sort of kind of fun.', ['sort of kind of']],
  ['This arguably could be the best release yet.', ['arguably could']],
  ['May potentially affect your rights.', ['May potentially']],
];

const fixes: [string, string][] = [
  ['This may potentially reduce costs.', 'This may reduce costs.'],
  ['Potentially could save hours each week.', 'Could save hours each week.'],
  ['Users generally tend to skip long forms.', 'Users tend to skip long forms.'],
  ['Generally tends to work.', 'Tends to work.'],
  ['Prices tend to typically rise in winter.', 'Prices tend to rise in winter.'],
  ['The plan is fairly somewhat risky.', 'The plan is fairly risky.'],
  ['It was sort of kind of fun.', 'It was sort of fun.'],
  ['This arguably could be the best.', 'This could be the best.'],
  ['Might\npossibly work.', 'Might work.'],
];

describe('hedging-stacks', () => {
  it.each(valid)('passes: %s', (text) => {
    expect(run(hedgingStacks, text)).toEqual([]);
  });

  it.each(invalid)('flags: %s', (text, expected) => {
    expect(passages(hedgingStacks, text)).toEqual(expected);
  });

  it.each(fixes)('fixes: %s', (text, expected) => {
    expect(applyFixes(text, run(hedgingStacks, text))).toBe(expected);
  });

  it('says which hedge to keep', () => {
    expect(run(hedgingStacks, 'It may potentially fail.')[0]?.message).toBe(
      'Two hedges on one claim: "may potentially". "may" is enough.',
    );
  });
});
