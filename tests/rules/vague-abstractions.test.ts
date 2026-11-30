import { describe, expect, it } from 'vitest';
import { vagueAbstractions } from '../../src/rules/index.js';
import { run } from './harness.js';

const valid = [
  // one vague sentence is not a habit
  'We are grateful for every opportunity to share our passion and experience. The shop opens at eight on weekdays and nine on Saturdays, and the first batch of croissants is usually gone by ten.',
  // abstract nouns next to numbers and names are concrete enough
  'Revenue growth slowed to 4% in the third quarter, and the board blamed weaker demand in Germany. Margins held up better than expected, at 31%, thanks to lower shipping costs.',
  'Success at Toyota meant small, constant improvements on the line. Ohno wanted workers to stop the line the moment they saw a defect.',
  // technical doc
  'The cache stores values in memory and evicts the oldest entry when it is full. Set the size in megabytes. A larger cache uses more memory but makes repeated lookups faster.',
  // essay with one abstract sentence among concrete ones
  'My grandfather kept bees for forty years. He wore no gloves and was stung most days. Understanding, he said, was the beginning of wisdom. I think he meant that he had stopped expecting the bees to change.',
  // news
  'The council approved the new bus lane after a two-hour debate. Residents on Mill Road had collected 600 signatures against it, saying it would push traffic onto side streets.',
  // review
  'The battery lasts about nine hours with the screen at half brightness. The keyboard is shallow but quiet, and the trackpad is the best I have used on a laptop under a thousand pounds.',
  // email
  'Hi Priya, thanks for the notes on the draft. I have cut the second section and moved the chart to the appendix. Can we talk on Thursday about the budget table?',
];

const invalid = [
  'Lifelong learning fosters growth, resilience, and a meaningful sense of purpose. It transforms ordinary experiences into opportunities for reflection and discovery.',
  'Our mission is to empower communities through innovation and collaboration. We believe meaningful connections create lasting impact and shared value.',
  'Effective leadership builds trust, clarity, and confidence. Leaders who embrace curiosity unlock potential and drive sustainable growth.',
  'Meditation cultivates awareness, balance, and inner peace. Over time, it creates space for clarity, patience, and emotional resilience.',
  'Our solutions deliver efficiency, agility, and measurable outcomes. We partner with teams to turn vision into transformation and lasting success.',
  'Every visit is an opportunity to share our passion and craftsmanship. It is about connection, community, and creating meaningful experiences.',
  'Sustainability should be a genuine commitment, not merely a marketing strategy. True value comes from transparency, integrity, and accountability.',
  'This journey has deepened my understanding of impact and purpose. I hope to bring that perspective, curiosity, and commitment to your community.',
];

describe('vague-abstractions', () => {
  it.each(valid)('passes: %s', (text) => {
    expect(run(vagueAbstractions, text)).toEqual([]);
  });

  it.each(invalid)('flags: %s', (text) => {
    const reports = run(vagueAbstractions, text);
    expect(reports).toHaveLength(1);
    expect(reports[0]!.spans).toHaveLength(2);
    expect(reports[0]!.summary).toMatch(/^2 vague sentences in \d+ words$/);
  });

  it('needs both the count and the rate', () => {
    expect(run(vagueAbstractions, invalid[0]!, { minCount: 3 })).toEqual([]);
    expect(run(vagueAbstractions, invalid[0]!, { maxPer1000Words: 200 })).toEqual([]);
  });

  it('skips sentences with a number or a name', () => {
    const text =
      'Our 2024 strategy drives growth, innovation and impact. Acme brings vision, passion and excellence to every partnership.';
    expect(run(vagueAbstractions, text)).toEqual([]);
  });
});
