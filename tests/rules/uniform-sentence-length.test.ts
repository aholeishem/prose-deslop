import { describe, expect, it } from 'vitest';
import { uniformSentenceLength } from '../../src/rules/index.js';
import { run } from './harness.js';

/** Sentences of 11 to 13 words, the steady size that reads as flat. */
const EVEN = [
  'Remote teams need clear habits to stay connected across many time zones.',
  'Written updates help everyone follow decisions without joining another long meeting.',
  'Managers should set expectations early and revisit them every few months.',
  'Shared calendars make it easier to protect focus time for deep work.',
  'Regular check-ins give people space to raise concerns before they grow.',
  'Good documentation reduces repeated questions and speeds up onboarding for new hires.',
  'Async tools work best when the team agrees on response times.',
  'Social rituals matter too, even when everyone joins from a different city.',
  'Leaders can model healthy boundaries by logging off at a reasonable hour.',
  'Small experiments help teams learn which practices actually fit their work.',
  'Feedback should be specific, timely, and focused on the work itself.',
  'Over time, these habits build trust that carries the team through change.',
];

/** Ten even sentences starting at `from`, wrapping around. */
const even = (from: number, n = 10) => Array.from({ length: n }, (_, i) => EVEN[(from + i) % EVEN.length]).join(' ');

const valid = [
  // essay with natural variety
  'I learned to cook late. My mother never let anyone near the stove, and by the time I left home I could boil an egg and not much else. The first winter on my own I lived on toast. Then a neighbour, a retired chef with a bad knee and a lot of opinions, started leaving notes under my door with recipes and the occasional insult. I kept them all. Some are stained beyond reading now. Others I still follow exactly, down to the brand of tinned tomatoes he insisted on. He died the year I moved away. I think of him whenever I burn the garlic.',
  // news
  'The bridge will close for six weeks from Monday. Engineers found corrosion in two of the main supports during a routine inspection in March, and the council says the repairs cannot wait. Buses will be diverted. Drivers face a detour of about four miles through the town centre, where roadworks are already causing delays at peak times. Shops near the bridge say they expect to lose trade. One owner said footfall fell by a third the last time the bridge shut. The council has promised extra signs. Work is due to finish before the school holidays begin.',
  // technical doc
  'Install the package with your usual package manager. The command line tool reads a config file from the project root if there is one; otherwise it uses defaults. Run it once. If it reports errors, fix the first one and run it again, because later errors often follow from earlier ones. Output goes to standard output. Use the quiet flag in scripts. The exit code is zero when nothing was found and one otherwise, which makes it easy to fail a build. Large projects may want to cache results between runs.',
  // fewer than ten sentences can't be judged
  even(0, 9),
  // a list of even items is a list, not prose
  EVEN.slice(0, 10).map((s) => `- ${s}`).join('\n'),
  // even sentences broken up by one short one and one long one
  `${even(0, 5)} Not always. ${EVEN[5]} And when it fails, it usually fails slowly, over months, as people quietly stop reading the updates and the shared calendar fills back up with meetings nobody wanted. ${even(6, 4)}`,
  // very short sentences are left to other rules
  'Wake up. Stretch. Drink water. Make tea. Read a page. Walk the dog. Write a line. Eat. Work. Rest. Sleep.',
  // fiction dialogue-heavy paragraph
  '"Are you coming?" she asked. He shook his head. "Not tonight." She waited at the door for a while, long enough that the cold came in around her ankles, and then she went without him. The street was empty. Somewhere a radio was playing something old. She walked fast. By the time she reached the corner she had stopped being angry and started being tired, which was worse. He was asleep when she got back.',
];

const invalid = [even(0), even(1), even(2), even(3), even(4, 11), even(5, 12), even(6), `${even(7)}\n\n${even(0, 3)}`];

describe('uniform-sentence-length', () => {
  it('is off by default', () => {
    expect(uniformSentenceLength.meta.defaultSeverity).toBe('off');
  });

  it.each(valid)('passes: %s', (text) => {
    expect(run(uniformSentenceLength, text)).toEqual([]);
  });

  it.each(invalid)('flags: %s', (text) => {
    const reports = run(uniformSentenceLength, text);
    expect(reports).toHaveLength(1);
    expect(reports[0]!.spans!.length).toBeGreaterThanOrEqual(10);
    expect(reports[0]!.message).toMatch(/^\d+ sentences in a row of about 1[123] words each\./);
  });

  it('merges overlapping windows into one finding', () => {
    const [report] = run(uniformSentenceLength, even(0, 12));
    expect(report!.spans).toHaveLength(12);
    expect(report!.summary).toBe('12 sentences of about 12 words');
  });

  it('respects the window and threshold options', () => {
    expect(run(uniformSentenceLength, even(0, 9), { windowSentences: 8 })).toHaveLength(1);
    expect(run(uniformSentenceLength, even(0), { minVariation: 0.01 })).toEqual([]);
  });
});
