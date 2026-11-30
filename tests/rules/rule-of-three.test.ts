import { describe, expect, it } from 'vitest';
import { ruleOfThree } from '../../src/rules/index.js';
import { run } from './harness.js';

/** Count every triad, however few, to test detection on its own. */
const EVERY = { minCount: 1, maxPer1000Words: 0 };

const valid = [
  // one triad in an ordinary paragraph is normal English
  'We packed bread, cheese, and a flask of tea, then walked down to the harbour before the rain came in. The ferry was late again, so we sat on the wall and watched the gulls fight over a crust.',
  // email
  'Hi Sam, the invoice went out on Monday. Could you check whether the purchase order number is right? Finance needs it before they can pay, and they close the books on Friday.',
  // technical doc
  'Set the timeout in milliseconds. If the server does not answer in time, the client closes the socket and retries once. A second failure is logged and returned to the caller as an error.',
  // news
  'The council voted 7 to 2 to close the pool for repairs. The work is expected to take most of the summer, and the nearby leisure centre will extend its opening hours while it is shut.',
  // fiction
  'She left the letter on the table and went out without her coat. The street was empty. By the time she reached the bridge she had decided not to go back, at least not that night.',
  // review: a list of proper nouns is a list, not a triad
  'The tour stops in Paris, Rome, and Madrid. Each city gets two nights, which is not much, but the hotels are central and the trains between them are quick.',
  // a recipe: numbers and four-item lists are excluded
  'You will need 200 g flour, 100 g butter, and 2 eggs. Add salt, pepper, nutmeg, and a little lemon zest to the filling. Bake for 25 minutes.',
  // dates
  'The clinic is open on Monday, Wednesday, and Friday. Appointments are booked by phone, and the waiting list is about three weeks long at the moment.',
  // a lone three-word fragment run is not enough
  'He ran. He fell. He got up. Nobody in the crowd noticed, and when he finally crossed the line the clock had already been switched off for the day.',
];

const triads: [string, string][] = [
  ['Our service is fast, friendly, and reliable.', 'fast, friendly, and reliable'],
  ['We plan, build, and ship.', 'We plan, build, and ship'],
  ['It brings clarity, focus and momentum to every team.', 'It brings clarity, focus and momentum to every team'],
  ['Our service is fast, friendly, and reliable for everyone.', 'fast, friendly, and reliable for everyone'],
  ['Three things matter: clarity, speed, focus.', 'clarity, speed, focus'],
  ['Plan. Track. Deliver.', 'Plan. Track. Deliver.'],
  ['You can call, email, or visit us.', 'You can call, email, or visit us'],
];

const invalid = [
  'Our bakery is warm, welcoming, and proudly local. Every loaf is mixed, shaped, and baked by hand. We believe in quality, care, and community.',
  'Lifelong learning builds curiosity, humility, and resilience. It sharpens our minds, widens our world, and deepens our relationships. It keeps us open, engaged, and growing.',
  'The platform is simple, secure, and scalable. Teams can plan, track, and deliver work in one place. Get clarity, speed, and control.',
  'Meditation reduces stress, improves focus, and supports better sleep. It fosters patience, kindness, and balance. Breathe. Notice. Return.',
  'Great leaders listen, adapt, and inspire. They build trust, foster growth, and drive results. Their teams feel seen, heard, and valued.',
  'These headphones deliver rich bass, crisp highs, and immersive sound. Designed for travel, work, and play. Comfortable, durable, and stylish.',
  'Our mission is to connect, empower, and inspire. We serve students, teachers, and families. Together we learn, grow, and thrive.',
  'Sustainable fashion means buying less, choosing well, and wearing longer. Look for natural fibres, fair wages, and transparent supply chains. Repair, resell, or donate.',
];

describe('rule-of-three', () => {
  it.each(valid)('passes: %s', (text) => {
    expect(run(ruleOfThree, text)).toEqual([]);
  });

  it.each(invalid)('flags: %s', (text) => {
    const reports = run(ruleOfThree, text);
    expect(reports).toHaveLength(1);
    expect(reports[0]!.spans!.length).toBeGreaterThanOrEqual(3);
    expect(reports[0]!.summary).toMatch(/^\d+ lists of three in \d+ words$/);
  });

  it.each(triads)('finds the triad in: %s', (text, expected) => {
    const reports = run(ruleOfThree, text, EVERY);
    expect(reports).toHaveLength(1);
    const span = reports[0]!.spans![0]!;
    expect(text.slice(span.start, span.end)).toBe(expected);
  });

  it.each([
    'We visited Paris, Rome, and Madrid.',
    'The scores were 12, 15, and 19.',
    'Bring a tent, a stove, a lamp, and a map.',
    'Tired, he went home and slept.',
    'The office is shut on Saturday, Sunday and Monday.',
    'In a rapidly changing world, knowledge and skills fade.',
  ])('does not count a non-triad: %s', (text) => {
    expect(run(ruleOfThree, text, EVERY)).toEqual([]);
  });

  it('needs both the count and the rate', () => {
    const text = invalid[0]!;
    expect(run(ruleOfThree, text, { minCount: 4 })).toEqual([]);
    expect(run(ruleOfThree, text, { maxPer1000Words: 200 })).toEqual([]);
  });

  it('reports one finding with a span per triad', () => {
    const text = invalid[2]!;
    const [report] = run(ruleOfThree, text);
    expect(report!.summary).toBe('3 lists of three in 22 words');
    expect(report!.message).not.toMatch(/—/);
  });
});
