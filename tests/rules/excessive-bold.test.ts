import { describe, expect, it } from 'vitest';
import { excessiveBold } from '../../src/rules/index.js';
import { run } from './harness.js';

/** n words of plain filler. */
const words = (n: number) => Array.from({ length: n }, () => 'word').join(' ');

const valid = [
  // a few bold terms in an article
  `Volcanoes can erupt **without warning**. ${words(80)} Keep a **go bag** ready. ${words(80)}`,
  // a glossary under a heading
  '## Glossary\n\n- **Lava:** molten rock above ground.\n- **Magma:** molten rock below ground.\n- **Tephra:** rock thrown into the air.\n- **Vent:** the opening.',
  // a glossary with no heading, in alphabetical order
  '- **Ash:** fine rock.\n- **Bomb:** a large blob of lava.\n- **Caldera:** a collapsed crater.\n- **Dike:** a sheet of magma.',
  // an options reference
  '## Options\n\n- **--watch:** rerun on change.\n- **--quiet:** print less.\n- **--json:** machine output.',
  // keyboard keys bolded in a technical tip
  'In Bash, use **ctrl-w** to delete a word, **ctrl-u** to clear the line, **ctrl-a** to jump to the start, **ctrl-e** to jump to the end and **ctrl-l** to clear the screen. ' +
    words(200),
  // bold inside headings and code does not count
  '## **Setup**\n\n```\n**a** **b** **c** **d** **e**\n```\n\nRun the script once.',
  // snake_case names are not bold
  'Python calls __init__ when it builds the object and __repr__ when it prints it, and __eq__ to compare.',
  // an interview with bold questions in a long text
  `**Q: Why reading?**\n\n${words(120)}\n\n**Q: What is missing?**\n\n${words(120)}\n\n**Q: Are we readers?**\n\n${words(120)}\n\n**Q: What next?**\n\n${words(120)}`,
  // a single bold warning in a how-to
  `**Note:** back up first. ${words(60)}`,
  // an interview repeats its speaker labels
  '**Q:** How did you start?\n\n**A:** By accident.\n\n**Q:** And now?\n\n**A:** On purpose.\n\n**Q:** Next?\n\n**A:** Sleep.',
  // two bold labels are not a pattern
  '- **Speed:** fast.\n- **Price:** fair.\n- Support is good.',
];

const invalid: [string, string][] = [
  ['- **Speed:** Loads in a second.\n- **Price:** Fair for teams.\n- **Support:** Real people, fast.', '3 items open with a bold label'],
  ['- **Focus** - one thing a day.\n- **Rest** - sleep eight hours.\n- **Move** - walk after lunch.', '3 items open with a bold label'],
  [
    '**1. Talk to customers.**\nThey know.\n\n**2. Ship small.**\nThen measure.\n\n**3. Say no.**\nOften.\n\n**4. Write it down.**\nAlways.\n\n**5. Listen.**\nMore.',
    '5 bold phrases in 23 words',
  ],
  [
    `Our **fresh bread** is baked **every morning** with **local flour**, **sea salt** and **real butter**. ${words(30)}`,
    '5 bold phrases in 45 words',
  ],
  [
    `${words(300)}\n\n**Made with love.** **Shared with joy.** **From our family to yours.** **Baked daily.**`,
    '4 bold phrases in one paragraph',
  ],
  [
    'Sleep matters.\n\n- **Think clearly:** better choices.\n- **Collaborate better:** more patience.\n- **Stay healthy:** less stress.\n- **Perform:** less fatigue.',
    '4 items open with a bold label',
  ],
  [
    '__Fast setup__, __clear pricing__, __real support__, __no contracts__ and __zero fees__ for every team.',
    '5 bold phrases in 14 words',
  ],
  [
    '**It lowers stress.** Cortisol drops.\n\n**It sharpens focus.** Attention is a muscle.\n\n**It improves sleep.** The mind slows down.',
    '3 items open with a bold label',
  ],
  [
    '1. **Discover:** talk to users.\n2. **Define:** write the problem.\n3. **Deliver:** ship it.',
    '3 items open with a bold label',
  ],
];

describe('excessive-bold', () => {
  it.each(valid)('passes case %#', (text) => {
    expect(run(excessiveBold, text)).toEqual([]);
  });

  it.each(invalid)('flags: %s', (text, summary) => {
    const reports = run(excessiveBold, text);
    expect(reports).toHaveLength(1);
    expect(reports[0]?.summary).toBe(summary);
  });

  it('reports one finding that covers every bold span', () => {
    const text = '- **Speed:** fast.\n- **Price:** fair.\n- **Support:** great.';
    const r = run(excessiveBold, text)[0]!;
    expect(r.text).toBe('**Speed:**');
    expect(r.spans).toHaveLength(3);
    expect(r.message).toBe(
      '3 items open with a bold label. Keep bold for the one or two things a reader must not miss.',
    );
  });

  it('respects options', () => {
    const text = '- **Speed:** fast.\n- **Price:** fair.\n- **Support:** great.';
    expect(run(excessiveBold, text, { minLeadIns: 4 })).toEqual([]);
  });
});
