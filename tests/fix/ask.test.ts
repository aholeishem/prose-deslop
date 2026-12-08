import { describe, expect, it, vi } from 'vitest';
import { lint } from '../../src/core/linter.js';
import {
  ANSWERS_PROMPT_VERSION,
  askCandidates,
  askSystemPrompt,
  askUserPrompt,
  fix,
  MAX_ASK_CANDIDATES,
  parseQuestions,
  PROMPT_VERSION,
  usableQuestion,
} from '../../src/fix/index.js';
import type { Provider } from '../../src/fix/index.js';
import { planUnits } from '../../src/fix/plan.js';
import { answer, finding, spanOf } from './helpers.js';

vi.mock('../../src/rules/index.js', async () => {
  const fake = await import('../engine/fake-rules.js');
  return { builtinRules: [fake.wordRule, fake.errorRule] };
});

const TEXT = 'The landscape is vast. Plain middle here. Another landscape at 10%.';
const units = () => planUnits(TEXT, lint(TEXT).findings);

describe('askCandidates', () => {
  it('keeps prose units with a wording finding', () => {
    expect(askCandidates(units()).map((u) => u.id)).toEqual([1, 2]);
  });

  it('skips formatting findings, filler openers and closers, and non-prose units', () => {
    const text = 'Great question here. Hope this helps you. Some **bold** words.\n\n## A Heading Here\n';
    const findings = [
      finding(text, ...spanRange(text, 'Great question'), { ruleId: 'filler-openers' }),
      finding(text, ...spanRange(text, 'Hope this helps'), { ruleId: 'filler-closers' }),
      finding(text, ...spanRange(text, '**bold**'), { ruleId: 'excessive-bold', category: 'formatting' }),
      finding(text, ...spanRange(text, 'Heading'), { ruleId: 'stock-phrases' }),
    ];
    const planned = planUnits(text, findings);
    expect(planned.length).toBeGreaterThan(1);
    expect(askCandidates(planned)).toEqual([]);
  });

  it('sends at most eight', () => {
    const text = Array.from({ length: 12 }, (_, i) => `Line ${i} has a landscape.`).join('\n\n');
    expect(askCandidates(planUnits(text, lint(text).findings))).toHaveLength(MAX_ASK_CANDIDATES);
  });
});

function spanRange(text: string, needle: string): [number, number] {
  const s = spanOf(text, needle);
  return [s.start, s.end];
}

describe('the ask prompts', () => {
  it('ask for at most three questions as JSON', () => {
    const s = askSystemPrompt();
    expect(s).toContain('at most 3 passages');
    expect(s).toContain('[{"id": <passage id>, "question"');
    expect(s).not.toContain('—');
    const user = askUserPrompt(units());
    expect(user).toContain('Passage 1');
    expect(user).toContain('Passage:\n<<<\nThe landscape is vast.\n>>>');
    expect(user).toContain(`Context:\n<<<\n${TEXT}\n>>>`);
    expect(user).toContain('Choose from ids 1, 2.');
  });
});

describe('parseQuestions', () => {
  it('keeps usable questions about candidate passages, in passage order', () => {
    const raw = JSON.stringify([
      { id: 2, question: 'What is at 10%?' },
      { id: 1, question: ' Which place do you mean? ' },
      { id: 1, question: 'A second one for the same passage?' },
      { id: 7, question: 'Not a candidate?' },
    ]);
    expect(parseQuestions(raw, units())).toEqual([
      { id: 1, question: 'Which place do you mean?', passage: 'The landscape is vast.' },
      { id: 2, question: 'What is at 10%?', passage: 'Another landscape at 10%.' },
    ]);
  });

  it('drops questions that are long, multi-line, dashed or not questions', () => {
    const bad = ['No question mark.', 'Two\nlines?', 'Which one — this?', `${'x'.repeat(160)}?`, '', '?'];
    expect(parseQuestions(JSON.stringify(bad.map((q) => ({ id: 1, question: q }))), units())).toEqual([]);
    expect(usableQuestion(`${'x'.repeat(159)}?`)).toBe(true);
  });

  it('tolerates fences and wrappers, and gives nothing for garbage', () => {
    expect(parseQuestions('```json\n{"questions": [{"id": "1", "question": "Which?"}]}\n```', units())).toHaveLength(1);
    expect(parseQuestions('I cannot help with that.', units())).toEqual([]);
    expect(parseQuestions('[]', units())).toEqual([]);
  });

  it('returns at most three', () => {
    const text = Array.from({ length: 5 }, (_, i) => `Line ${i} has a landscape.`).join('\n\n');
    const planned = planUnits(text, lint(text).findings);
    const raw = JSON.stringify(planned.map((u) => ({ id: u.id, question: `Which ${u.id}?` })));
    expect(parseQuestions(raw, planned).map((q) => q.id)).toEqual([1, 2, 3]);
  });
});

describe('fix with answers', () => {
  function recorder(fn: (user: string) => string) {
    const calls: { system: string; user: string }[] = [];
    const provider: Provider = {
      name: 'openai',
      model: 'fake',
      async complete(system, user) {
        calls.push({ system, user });
        return fn(user);
      },
    };
    return { provider, calls };
  }

  it('uses the answer, its prompt variant and version, and the raised length ceiling', async () => {
    const { provider, calls } = recorder((user) =>
      answer(user, (t, id) => (id === 1 ? 'The Gobi desert, where Acme drills 40% of its wells, is vast.' : t.replace('landscape', 'terrain'))),
    );
    const answers = new Map([[1, { question: 'Which place?', answer: 'The Gobi desert. Acme drills 40 percent of its wells there.' }]]);
    const r = await fix(TEXT, { provider, answers });
    expect(r.promptVersion).toBe(ANSWERS_PROMPT_VERSION);
    expect(calls[0]!.system).toContain('use the facts in the answer');
    expect(calls[0]!.user).toContain("The writer's answer:\n<<<\nThe Gobi desert.");
    expect(r.units.map((u) => u.guards?.passed)).toEqual([true, true]);
  });

  it('rejects an invented fact in an answered unit, and keeps the plain ceiling elsewhere', async () => {
    const { provider } = recorder((user) =>
      answer(user, (t, id) => (id === 1 ? 'The Gobi desert covers 70% of the land.' : 'Another terrain, at 10%, which goes on and on and on for far too long.')),
    );
    const answers = new Map([[1, { question: 'Which place?', answer: 'The Gobi desert, about 40 percent of it.' }]]);
    const r = await fix(TEXT, { provider, answers });
    expect(r.units[0]!.guards?.failed.map((f) => f.guard)).toEqual(['invented']);
    expect(r.units[1]!.guards?.failed.map((f) => f.guard)).toEqual(['length']);
  });

  it('ignores answers for ids that match no unit', async () => {
    const { provider, calls } = recorder((user) => answer(user, (t) => t.replace('landscape', 'terrain')));
    const r = await fix(TEXT, { provider, answers: new Map([[9, { question: 'Who?', answer: 'Bob.' }]]) });
    expect(r.promptVersion).toBe(PROMPT_VERSION);
    expect(calls[0]!.system).not.toContain('use the facts in the answer');
    expect(calls[0]!.user).not.toContain('Bob');
  });
});
