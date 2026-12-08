import { describe, expect, it } from 'vitest';
import {
  buildFollowUpPrompt,
  buildRewritePrompt,
  PROMPT_MAX_GROUPS,
  PROMPT_MAX_QUOTES,
} from '../../src/core/deslop-prompt.js';
import { lint } from '../../src/core/linter.js';
import type { Finding } from '../../src/core/types.js';
import { askSystemPrompt } from '../../src/fix/ask.js';
import { systemPrompt } from '../../src/fix/prompt.js';
import * as api from '../../src/index.js';
import { finding } from '../browser/helpers.js';

const SLOPPY = `In today's fast-paced world, it's not about the tools — it's about the people. Let's delve into why.

✅ Trust comes first
✅ Speed comes second
✅ Care comes always

Visit https://example.com/report for the 2025 numbers from Acme Corp.

#Leadership #Growth #Innovation #Mindset #Teams`;

/** The fixed wording of a prompt, without the user's text and the quoted passages. */
function wording(prompt: string): string {
  return prompt
    .replace(/"""[\s\S]*?"""/g, '')
    .replace(/"[^"\n]*"/g, 'it')
    .replace(/^ {2}Why it reads as machine-made: .*$/gm, '');
}

describe('buildRewritePrompt', () => {
  const { findings } = lint(SLOPPY);

  it('is exported from the package entry point', () => {
    expect(api.buildRewritePrompt).toBe(buildRewritePrompt);
    expect(api.buildFollowUpPrompt).toBe(buildFollowUpPrompt);
  });

  it('returns an empty string when there is nothing to fix', () => {
    expect(buildRewritePrompt(SLOPPY, [])).toBe('');
    expect(buildFollowUpPrompt([])).toBe('');
  });

  it('contains the text and the flagged passages grouped under plain labels', () => {
    const prompt = buildRewritePrompt(SLOPPY, findings);
    expect(prompt).toContain(SLOPPY.trim());
    expect(prompt).toContain('- stock phrase: ');
    expect(prompt).toContain(`"In today's fast-paced world"`);
    expect(prompt).toContain('- contrast framing: ');
    expect(prompt).toContain('- hashtag pile: 5 hashtags in a row');
    // Each label once, with its explanation; never a rule id.
    expect(prompt.match(/^- stock phrase:/gm)).toHaveLength(1);
    expect(prompt).toContain('Why it reads as machine-made: Chatbots reach for');
    for (const f of findings) expect(prompt).not.toContain(f.ruleId);
  });

  it('gives the rewrite instructions', () => {
    const prompt = buildRewritePrompt(SLOPPY, findings);
    expect(prompt).toMatch(/every fact, number, name and link/);
    expect(prompt).toMatch(/meaning, the language, the format/);
    expect(prompt).toMatch(/roughly the same length/);
    expect(prompt).toMatch(/Change only what you need/);
    expect(prompt).toMatch(/rewritten text and nothing else/);
    expect(prompt).toMatch(/introduction before it or notes after it/);
  });

  it('caps the quotes per group and the number of groups', () => {
    const text = Array.from({ length: 30 }, (_, i) => `word${i}`).join(' ');
    const many: Finding[] = [];
    for (let i = 0; i < 10; i++) {
      const start = text.indexOf(`word${i} `);
      many.push(finding(text, start, start + `word${i}`.length));
    }
    for (let g = 0; g < PROMPT_MAX_GROUPS + 3; g++) {
      const start = text.indexOf(`word${10 + g} `);
      many.push(finding(text, start, start + 6, { ruleId: `rule-${g}`, label: `pattern ${g}` }));
    }
    const prompt = buildRewritePrompt(text, many);
    const stock = prompt.split('\n').find((l) => l.startsWith('- stock phrase:'))!;
    expect(stock.match(/"word\d+"/g)).toHaveLength(PROMPT_MAX_QUOTES);
    expect(stock).toContain(`and ${10 - PROMPT_MAX_QUOTES} more`);
    expect(prompt.split('\n').filter((l) => /^- (stock phrase|pattern \d+):/.test(l))).toHaveLength(PROMPT_MAX_GROUPS);
    expect(prompt).toContain('- 4 smaller patterns not listed here');
  });

  it('shortens long passages and flattens line breaks in quotes', () => {
    const text = `Start. ${'very long passage '.repeat(20)}\nend.`;
    const prompt = buildRewritePrompt(text, [finding(text, 7, text.length)]);
    const line = prompt.split('\n').find((l) => l.startsWith('- stock phrase:'))!;
    expect(line.length).toBeLessThan(130);
    expect(line).toMatch(/\.\.\."$/);
  });

  it('uses the summary for findings that count, not quote', () => {
    const text = 'a — b — c — d';
    const dashes = [...text.matchAll(/—/g)].map((m) => ({ start: m.index, end: m.index + 1 }));
    const f = finding(text, 2, 3, {
      ruleId: 'em-dash-density',
      label: 'too many em dashes',
      summary: '3 em dashes in 4 words',
      spans: dashes,
    });
    const prompt = buildRewritePrompt(text, [f]);
    expect(prompt).toContain('- too many em dashes: 3 em dashes in 4 words\n');
  });
});

describe('buildFollowUpPrompt', () => {
  const { findings } = lint(SLOPPY);

  it('asks to rewrite the previous reply without repeating the text', () => {
    const prompt = buildFollowUpPrompt(findings);
    expect(prompt.startsWith('Rewrite your previous reply')).toBe(true);
    expect(prompt).not.toContain('"""');
    expect(prompt).not.toContain('Trust comes first');
    expect(prompt).toContain('- stock phrase: ');
    expect(prompt).toMatch(/every fact, number, name and link/);
    expect(prompt).toMatch(/rewritten text and nothing else/);
  });
});

describe('prompt wording', () => {
  const { findings } = lint(SLOPPY);
  const prompts = {
    rewrite: buildRewritePrompt(SLOPPY, findings),
    followUp: buildFollowUpPrompt(findings),
    // The "Ask me" fix: choosing questions, and rewriting with the writer's answers.
    askQuestions: askSystemPrompt(),
    rewriteWithAnswers: systemPrompt('spans', { answers: true }),
  };

  for (const [name, prompt] of Object.entries(prompts)) {
    it(`${name}: the fixed wording is clean by the linter's own standard`, () => {
      const result = lint(wording(prompt), { config: { extends: 'all' } });
      expect(result.findings.map((f) => `${f.label}: ${f.text}`)).toEqual([]);
      expect(result.score.value).toBe(0);
    });

    it(`${name}: the fixed wording has no em dashes`, () => {
      expect(wording(prompt)).not.toMatch(/[—–]/);
    });
  }

  it('the rule explanations quoted in prompts are clean too', () => {
    const explanations = [...new Set(api.builtinRules.map((r) => r.meta.explanation))].join('\n\n');
    const result = lint(explanations);
    expect(result.findings.map((f) => `${f.label}: ${f.text}`)).toEqual([]);
    expect(explanations).not.toMatch(/—/);
  });
});
