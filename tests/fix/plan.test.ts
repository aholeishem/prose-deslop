import { describe, expect, it, vi } from 'vitest';
import { lint } from '../../src/core/linter.js';
import { planFull, planUnits } from '../../src/fix/plan.js';
import { finding, spanOf } from './helpers.js';

vi.mock('../../src/rules/index.js', async () => {
  const fake = await import('../engine/fake-rules.js');
  return { builtinRules: [fake.wordRule, fake.errorRule] };
});

const unitsFor = (text: string) => planUnits(text, lint(text).findings);

describe('planUnits', () => {
  it('takes the flagged sentence and carries the paragraph as context', () => {
    const text = 'First one here. The landscape is wide. Last one here.\n';
    const [unit, ...rest] = unitsFor(text);
    expect(rest).toEqual([]);
    expect(unit).toMatchObject({ id: 1, kind: 'sentences', text: 'The landscape is wide.', line: 1 });
    expect(text.slice(unit!.start, unit!.end)).toBe(unit!.text);
    expect(unit!.context.text).toBe('First one here. The landscape is wide. Last one here.');
    expect(unit!.passages.map((p) => p.text)).toEqual(['landscape']);
    expect(unit!.findings).toHaveLength(1);
  });

  it('merges adjacent flagged sentences into one unit', () => {
    const text = 'Plain start. A landscape here. We delve there. Plain end.';
    const units = unitsFor(text);
    expect(units).toHaveLength(1);
    expect(units[0]!.text).toBe('A landscape here. We delve there.');
    expect(units[0]!.passages.map((p) => p.finding.ruleId)).toEqual(['fake-error', 'fake-word']);
  });

  it('keeps sentences apart when an unflagged one sits between them', () => {
    const text = 'A landscape here. Nothing to see. We delve there.';
    expect(unitsFor(text).map((u) => u.text)).toEqual(['A landscape here.', 'We delve there.']);
  });

  it('never overlaps, even with two findings in one sentence', () => {
    const text = 'We delve into the landscape and delve again.';
    const units = unitsFor(text);
    expect(units).toHaveLength(1);
    expect(units[0]!.passages).toHaveLength(3);
  });

  it('uses the whole block, without its marker, for headings and list items', () => {
    const text = '## The landscape today\n\n- first item\n- we delve here. And more.\n';
    const units = unitsFor(text);
    expect(units.map((u) => [u.kind, u.text])).toEqual([
      ['heading', 'The landscape today'],
      ['list-item', 'we delve here. And more.'],
    ]);
    expect(units[1]!.line).toBe(4);
  });

  it('takes markup touching a sentence along with it', () => {
    const text = 'Intro text. **The landscape is big.** Outro text.';
    expect(unitsFor(text)[0]!.text).toBe('**The landscape is big.**');
  });

  it('splits a multi-passage finding into one unit per paragraph', () => {
    const text = 'One — two.\n\nThree is fine.\n\nFour — five.';
    const spans = [spanOf(text, '—'), spanOf(text, '—', 1)];
    const f = finding(text, spans[0]!.start, spans[0]!.end, { spans, summary: '2 em dashes' });
    const units = planUnits(text, [f]);
    expect(units.map((u) => u.text)).toEqual(['One — two.', 'Four — five.']);
    expect(units.map((u) => u.id)).toEqual([1, 2]);
  });

  it('leaves passages outside any block alone', () => {
    const text = '```\nlandscape in code\n```\n';
    const f = finding(text, ...(Object.values(spanOf(text, 'landscape')) as [number, number]));
    expect(planUnits(text, [f])).toEqual([]);
  });
});

describe('planFull', () => {
  it('makes the whole document one unit with every passage', () => {
    const text = 'A landscape.\n\nWe delve.\n';
    const units = planFull(text, lint(text).findings);
    expect(units).toHaveLength(1);
    expect(units[0]).toMatchObject({ id: 1, kind: 'document', start: 0, end: text.length, text });
    expect(units[0]!.passages).toHaveLength(2);
  });
});
