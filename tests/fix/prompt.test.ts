import { describe, expect, it, vi } from 'vitest';
import { lint } from '../../src/core/linter.js';
import { planFull, planUnits } from '../../src/fix/plan.js';
import { parseRewrites, PROMPT_VERSION, systemPrompt, userPrompt } from '../../src/fix/prompt.js';

vi.mock('../../src/rules/index.js', async () => {
  const fake = await import('../engine/fake-rules.js');
  return { builtinRules: [fake.wordRule, fake.errorRule] };
});

describe('prompts', () => {
  it('has a version', () => {
    expect(PROMPT_VERSION).toBe('p1');
  });

  it('states the rules and the JSON answer shape', () => {
    const s = systemPrompt();
    for (const phrase of ['every fact, number, name, link', 'inline code', 'Markdown formatting', 'Change as little as possible', 'Do not add content', 'em dashes', '[{"id"']) {
      expect(s).toContain(phrase);
    }
    expect(s).toContain('read-only');
    expect(systemPrompt('full')).toContain('whole document');
    expect(s).not.toContain('—');
  });

  it('names each pattern in plain words with the passage quoted, plus context', () => {
    const text = 'Plain start. The landscape is vast. Plain end.';
    const units = planUnits(text, lint(text).findings);
    const user = userPrompt(units);
    expect(user).toContain('Passage 1');
    expect(user).toContain('- tired metaphor: "landscape" (landscape)');
    expect(user).toContain('Context (read-only):\n<<<\nPlain start. The landscape is vast. Plain end.\n>>>');
    expect(user).toContain('Passage to rewrite:\n<<<\nThe landscape is vast.\n>>>');
    expect(user).not.toContain('fake-error');
  });

  it('tells a retry which guard failed and shows the previous attempt', () => {
    const text = 'The landscape is vast.';
    const units = planUnits(text, lint(text).findings);
    const user = userPrompt(units, 'spans', new Map([[1, { previous: 'It is vast.', failures: ['dropped the name "Paris"'] }]]));
    expect(user).toContain('rejected because it dropped the name "Paris"');
    expect(user).toContain('Previous rewrite:\n<<<\nIt is vast.\n>>>');
  });

  it('has a variant for rewrites that use the writer\'s answers', () => {
    const s = systemPrompt('spans', { answers: true });
    expect(s).toContain("use the facts in the answer to replace the vague wording");
    expect(s).toContain('Add nothing that is in neither the passage nor its answer');
    expect(s).toContain('[{"id"');
    expect(s).not.toContain('—');
    expect(systemPrompt('spans', {})).toBe(systemPrompt());
  });

  it('shows the question and the answer under the matching passage only', () => {
    const text = 'The landscape is vast. Plain middle. Another landscape here.';
    const units = planUnits(text, lint(text).findings);
    expect(units.map((u) => u.id)).toEqual([1, 2]);
    const user = userPrompt(units, 'spans', undefined, new Map([[2, { question: 'Which place?\n', answer: ' The Gobi. ' }]]));
    const [first, second] = user.split('\n\nPassage 2');
    expect(first).not.toContain('Question to the writer');
    expect(second).toContain("Question to the writer: Which place?\nThe writer's answer:\n<<<\nThe Gobi.\n>>>");
    expect(second!.indexOf('The writer')).toBeLessThan(second!.indexOf('Passage to rewrite'));
    expect(userPrompt(units)).toBe(userPrompt(units, 'spans', undefined, new Map()));
  });

  it('sends the whole document in full mode, without separate context', () => {
    const text = 'A landscape.\n\nMore text.\n';
    const user = userPrompt(planFull(text, lint(text).findings), 'full');
    expect(user).toContain(`Document to rewrite:\n<<<\n${text}\n>>>`);
    expect(user).not.toContain('Context');
  });
});

describe('parseRewrites', () => {
  const ids = [1, 2];
  const expectBoth = (raw: string) =>
    expect(Object.fromEntries(parseRewrites(raw, ids))).toEqual({ 1: 'One.', 2: 'Two.' });

  it('reads plain JSON', () => {
    expectBoth('[{"id": 1, "rewrite": "One."}, {"id": 2, "rewrite": "Two."}]');
  });

  it('reads JSON in a code fence', () => {
    expectBoth('```json\n[{"id": 1, "rewrite": "One."}, {"id": 2, "rewrite": "Two."}]\n```');
    expectBoth('```\n[{"id": 1, "rewrite": "One."}, {"id": 2, "rewrite": "Two."}]\n```');
  });

  it('skips leading and trailing prose, brackets in it included', () => {
    expectBoth('Sure [as asked], here you go:\n[{"id": 1, "rewrite": "One."}, {"id": 2, "rewrite": "Two."}]\nHope that helps [really].');
  });

  it('tolerates trailing commas and raw newlines in strings', () => {
    expectBoth('[{"id": 1, "rewrite": "One.",}, {"id": 2, "rewrite": "Two.",},]');
    expect(parseRewrites('[{"id": 1, "rewrite": "Line one\nline two"}]', [1]).get(1)).toBe('Line one\nline two');
  });

  it('keeps commas and brackets inside strings', () => {
    expect(parseRewrites('[{"id": 1, "rewrite": "a, ] b,}"}]', [1]).get(1)).toBe('a, ] b,}');
  });

  it('accepts a wrapping object and string ids', () => {
    expectBoth('{"rewrites": [{"id": "1", "rewrite": "One."}, {"id": "2", "rewrite": "Two."}]}');
  });

  it('fills missing ids by position only when the count matches', () => {
    expectBoth('[{"rewrite": "One."}, {"rewrite": "Two."}]');
    expect(parseRewrites('{"rewrite": "Only."}', [7]).get(7)).toBe('Only.');
    expect(parseRewrites('[{"rewrite": "Only one."}]', ids).size).toBe(0);
    expect(Object.fromEntries(parseRewrites('[{"id": 2, "rewrite": "Two."}, {"rewrite": "One."}]', ids))).toEqual({
      1: 'One.',
      2: 'Two.',
    });
  });

  it('ignores unknown ids and items without a rewrite', () => {
    expect(Object.fromEntries(parseRewrites('[{"id": 9, "rewrite": "x"}, {"id": 1}, {"id": 2, "rewrite": "Two."}]', ids))).toEqual({
      2: 'Two.',
    });
  });

  it('returns nothing for answers that are not JSON', () => {
    expect(parseRewrites('I cannot help with that.', ids).size).toBe(0);
    expect(parseRewrites('', ids).size).toBe(0);
    expect(parseRewrites('[{"id": 1, "rewrite": ', ids).size).toBe(0);
  });
});
