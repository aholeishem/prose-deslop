import { describe, expect, it } from 'vitest';
import { emDashDensity } from '../../src/rules/index.js';
import { passages, run } from './harness.js';

/** n words of plain filler. */
const words = (n: number) => Array.from({ length: n }, () => 'word').join(' ');

const valid = [
  // two em dashes in a 60-word note
  `Quick note — the vendor called back. ${words(50)} — that is all for now.`,
  // a long essay with an em dash every 300 words
  Array.from({ length: 6 }, () => `${words(300)} — `).join('') + words(20),
  // email with no dashes
  'Hi Ana, the shipment left Rotterdam on Monday. It should reach the warehouse by Friday. Best, Tom',
  // technical doc: hyphens and number ranges are not em dashes
  'Use ports 3000-3010 for local services. Set `--max-old-space-size` to 4096 for large builds.',
  // en dash in a range, unspaced
  'Read pages 12–40 before the 9–11 a.m. seminar on 1914–1918.',
  // dashes inside code are not counted
  '```\n// a — b — c — d — e\n```\n\nThe code above prints a list.',
  // news with one aside
  'The mayor — who took office in January — announced the budget on Tuesday. ' + words(40),
  // three dashes in a short line is fine: at least four are needed
  'It works — mostly — and it ships — today.',
  // a heavy human user: 10 per 1000 words is common in essays and fiction
  Array.from({ length: 10 }, () => `${words(99)} — `).join(''),
  // at the edge: 9 dashes in 600 words is exactly 15 per 1000, not above it
  Array.from({ length: 9 }, () => `${words(66)} — `).join('') + words(6),
];

describe('em-dash-density', () => {
  it.each(valid)('passes case %#', (text) => {
    expect(run(emDashDensity, text)).toEqual([]);
  });

  it('flags four em dashes in 200 words, as one finding with every dash', () => {
    const text = `${words(50)} — ${words(50)} — ${words(50)} — ${words(49)} — end`;
    const reports = run(emDashDensity, text);
    expect(reports).toHaveLength(1);
    const r = reports[0]!;
    expect(r.text).toBe('—');
    expect(r.start).toBe(text.indexOf('—'));
    expect(r.summary).toBe('4 em dashes in 200 words');
    expect(r.spans).toHaveLength(4);
    expect(r.message).toBe('4 em dashes in 200 words. Swap most of them for commas, colons, or full stops.');
  });

  it('counts spaced en dashes as em dashes', () => {
    const text = 'The plan – such as it was – failed. The team – all four of them – quit.';
    expect(run(emDashDensity, text)[0]?.summary).toBe('4 em dashes in 14 words');
  });

  const invalid: [string, string][] = [
    ['Short—note—with—four—dashes.', '4 em dashes in 5 words'],
    ['It works — mostly — and it ships — today — maybe.', '4 em dashes in 8 words'],
    [`${words(50)} — ${words(50)} — ${words(50)} — ${words(50)} — end`, '4 em dashes in 201 words'],
    ['The answer—surprisingly—was yes. The cost—as always—was time.', '4 em dashes in 11 words'],
    ['**Speed** — fast. **Price** — fair. **Support** — great. **Setup** — easy.', '4 em dashes in 8 words'],
    ['- One — a\n- Two — b\n- Three — c\n- Four — d', '4 em dashes in 8 words'],
    [`${words(300)} ${'— x '.repeat(5)}`, '5 em dashes in 305 words'],
    ['Wait — what? No — really — no — stop.', '4 em dashes in 6 words'],
  ];

  it.each(invalid)('flags case %#', (text, summary) => {
    const reports = run(emDashDensity, text);
    expect(reports).toHaveLength(1);
    expect(reports[0]?.summary).toBe(summary);
  });

  it('respects options', () => {
    const text = 'It works — mostly — and it ships — today.';
    expect(passages(emDashDensity, text, { minCount: 3 })).toEqual(['—']);
    expect(run(emDashDensity, `${words(500)} — a — b — c — d`, { maxPer1000Words: 10 })).toEqual([]);
    expect(run(emDashDensity, Array.from({ length: 10 }, () => `${words(99)} — `).join(''), { maxPer1000Words: 5 })).toHaveLength(1);
  });
});
