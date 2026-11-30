import { describe, expect, it } from 'vitest';
import { stockPhrases } from '../../src/rules/index.js';
import { passages, run } from './harness.js';

const valid = [
  // essay
  'My grandmother kept a box of letters under the bed. Most were from her sister in Ohio, and a few were from a man she never mentioned.',
  // email
  'Hi Sam, the invoice went out on Friday. Can you check whether finance received it? Thanks, Dana',
  // technical doc
  'Run `npm test` before you push. The suite takes about two minutes and needs Node 20 or later.',
  // news
  'The council voted 7 to 2 on Tuesday to close the Elm Street bridge for repairs, which are expected to take six weeks.',
  // single weak words are fine
  'The bridge needs a robust inspection schedule. It is crucial that we fund it this year.',
  'We will leverage the existing contract rather than tender a new one.',
  'Her nuanced reading of the poem changed how I saw the last stanza.',
  // literal senses
  'The kids spent the weekend with a foster family near the coast.',
  'She took a photo of the desert landscape at dawn.',
  // inside code, URLs and quotes nothing counts
  'Call `delve()` to walk the tree. See https://example.com/delve-into-tapestry for details.',
  '> Let us delve into the rich tapestry of history.\n\nThat quote is from a chatbot transcript.',
  // phrases people use too are counted only when buzzwords pile up (the eval corpus has each in human writing)
  'We delved into the archives for a week.',
  'This is a real game-changer for small shops.',
  'The festival is a testament to the town and its people.',
  "It's worth noting that the café closes early on Sundays.",
  'Without further ado, here is the list.',
  'It’s important to note that prices vary.',
  'The museum is a treasure trove of maps.',
  'It is a multi-faceted problem with no single cause.',
  'The governor played a pivotal role in the deal.',
];

const longEssay = (() => {
  const filler =
    'The town grew around the mill, and the mill grew around the river. People came for work and stayed for the school. ';
  const body = filler.repeat(90); // about 1,900 words
  return `${body}The levee was robust. A robust budget helped. The plan was robust. Timing was crucial. Funding was crucial.`;
})();

const invalid: [string, string[]][] = [
  ["In today's fast-paced world, every team needs a plan.", ["In today's fast-paced world"]],
  ["Let's delve into the data.", ["Let's delve into"]],
  ['Unlock the full potential of your morning routine.', ['Unlock the full potential of']],
  ['The festival is a testament to the rich tapestry of local culture.', ['rich tapestry']],
  ['The tower stands as a testament to their skill.', ['stands as a testament']],
  ['As an AI language model, I cannot predict the weather.', ['As an AI language model']],
  ["Whether you're a beginner or a seasoned pro, this guide helps.", ["Whether you're a beginner or a seasoned pro"]],
  ['Our multifaceted approach builds synergy across teams.', ['synergy']],
  ['Look no further than our ever-evolving landscape of tools.', ['Look no further', 'ever-evolving landscape']],
];

describe('stock-phrases', () => {
  it.each(valid)('passes: %s', (text) => {
    expect(run(stockPhrases, text)).toEqual([]);
  });

  it('passes a long essay with a few weak words', () => {
    expect(run(stockPhrases, longEssay)).toEqual([]);
  });

  it.each(invalid)('flags: %s', (text, expected) => {
    expect(passages(stockPhrases, text)).toEqual(expected);
  });

  it('matches across a line wrap', () => {
    expect(passages(stockPhrases, 'Today we embark on a\njourney through Rome.')).toEqual(['embark on a\njourney']);
  });

  it('labels chatbot residue', () => {
    const [r] = run(stockPhrases, 'As of my last knowledge update, the law was unchanged.');
    expect(r?.message).toBe('Leftover chatbot text: "As of my last knowledge update".');
  });

  it('aggregates weak buzzwords when they pile up', () => {
    const text =
      'Our robust platform helps teams leverage data. Moreover, its seamless design fosters growth and empowers staff.';
    const reports = run(stockPhrases, text);
    expect(reports).toHaveLength(1);
    const r = reports[0]!;
    expect(r.text).toBe('robust');
    expect(r.summary).toBe('6 buzzwords in 16 words');
    expect(r.spans?.map((s) => text.slice(s.start, s.end))).toEqual([
      'robust',
      'leverage',
      'Moreover',
      'seamless',
      'fosters',
      'empowers',
    ]);
    expect(r.message).toBe('Buzzwords pile up (6 buzzwords in 16 words): robust, leverage, moreover, and 3 more.');
  });

  it('counts the demoted phrases in the buzzword pile', () => {
    const text = "It's important to note that this game-changer is a testament to our robust, seamless design.";
    const [r] = run(stockPhrases, text);
    expect(r?.summary).toBe('5 buzzwords in 15 words');
    expect(r?.spans?.map((sp) => text.slice(sp.start, sp.end))).toEqual([
      "It's important to note that",
      'game-changer',
      'a testament to',
      'robust',
      'seamless',
    ]);
  });

  it('is a warning by default', () => {
    expect(stockPhrases.meta.defaultSeverity).toBe('warn');
  });

  it('respects weak thresholds', () => {
    const text = 'A robust and seamless plan. It is crucial.';
    expect(run(stockPhrases, text)).toHaveLength(1);
    expect(run(stockPhrases, text, { weakMinCount: 4 })).toEqual([]);
    expect(run(stockPhrases, text, { weakPer100Words: 50 })).toEqual([]);
  });

  it('does not count a weak word that sits inside a phrase', () => {
    expect(passages(stockPhrases, 'The apps seamlessly integrate. It is robust and crucial.')).toEqual([
      'seamlessly integrate',
    ]);
  });

  it('collapses overlapping hits to the longest', () => {
    expect(passages(stockPhrases, "Now let's delve deeper into the ever-evolving landscape.")).toEqual([
      "let's delve deeper",
      'ever-evolving landscape',
    ]);
  });

  it('allow suppresses an entry by key, inflections included', () => {
    expect(run(stockPhrases, 'She was delving into old maps.', { allow: ['delve'] })).toEqual([]);
    expect(run(stockPhrases, 'A true GAME-CHANGER.', { allow: ['game-changer'] })).toEqual([]);
  });

  it('allow suppresses an exact matched text', () => {
    expect(passages(stockPhrases, 'They synergize. They synergized.', { allow: ['Synergized'] })).toEqual(['synergize']);
  });

  it('ban flags extra literal phrases', () => {
    expect(passages(stockPhrases, 'This is a win-win (really) for all.', { ban: ['win-win (really)'] })).toEqual([
      'win-win (really)',
    ]);
  });

  it('reports offsets into the original text, past Markdown markup', () => {
    const text = '## Intro\n\nThis is **a paradigm shift** for us.';
    const [r] = run(stockPhrases, text);
    expect(r?.text).toBe('paradigm shift');
    expect(r?.start).toBe(text.indexOf('paradigm shift'));
  });
});
