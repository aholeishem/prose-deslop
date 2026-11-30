import { describe, expect, it } from 'vitest';
import { FEEDBACK_SCHEMA, fnv1a64, formatOf, makeFeedbackRecord, rulesetHash, stableStringify } from '../../src/core/feedback.js';
import type { FeedbackInput } from '../../src/core/feedback.js';
import * as api from '../../src/index.js';

const text = `${'a'.repeat(400)}\nThe landscape is vast.\n${'b'.repeat(400)}`;
const start = 401;
const end = start + 'The landscape is vast.'.length;
const base: FeedbackInput = {
  version: '0.1.0',
  rulesetHash: 'fnv1a64:0000000000000000',
  source: 'cli',
  text,
  file: 'docs/intro.md',
  lang: 'en',
  unit: { start, end },
  suggestion: 'The terrain is vast.',
  decision: 'accepted',
  reviewed: true,
  rules: [{ id: 'stock-phrases', severity: 'warn', span: [start + 4, start + 13], text: 'landscape' }],
  model: { provider: 'anthropic', model: 'claude-sonnet-5-5', mode: 'spans', promptVersion: 'p1' },
  guards: { passed: true, failed: [] },
  scores: { original: 62, suggestion: 18 },
  id: 'fixed-id',
  ts: new Date('2026-11-30T12:00:00.000Z'),
};

describe('makeFeedbackRecord', () => {
  it('fills in the schema, context, line and final', () => {
    const r = makeFeedbackRecord(base);
    expect(r).toEqual({
      schema: 'deslop.feedback/v1',
      id: 'fixed-id',
      ts: '2026-11-30T12:00:00.000Z',
      tool: { version: '0.1.0', rulesetHash: 'fnv1a64:0000000000000000' },
      source: 'cli',
      doc: { file: 'docs/intro.md', lang: 'en', format: 'markdown' },
      unit: { start, end, line: 2 },
      context: { before: text.slice(start - 300, start), after: text.slice(end, end + 300) },
      original: 'The landscape is vast.',
      suggestion: 'The terrain is vast.',
      final: 'The terrain is vast.',
      decision: 'accepted',
      reviewed: true,
      rules: base.rules,
      model: base.model,
      guards: { passed: true, failed: [] },
      scores: { original: 62, suggestion: 18, final: null },
    });
    expect(r.context.before).toHaveLength(300);
    expect(r.context.after).toHaveLength(300);
    expect(FEEDBACK_SCHEMA).toBe('deslop.feedback/v1');
  });

  it('keeps whether a person reviewed the rewrite', () => {
    expect(makeFeedbackRecord({ ...base, reviewed: false }).reviewed).toBe(false);
    expect(makeFeedbackRecord(base).reviewed).toBe(true);
  });

  it('sets final from the decision', () => {
    expect(makeFeedbackRecord({ ...base, decision: 'rejected' }).final).toBe('The landscape is vast.');
    expect(makeFeedbackRecord({ ...base, decision: 'edited', final: 'It is vast.' }).final).toBe('It is vast.');
  });

  it('allows null model fields for sources that made no model call', () => {
    const r = makeFeedbackRecord({ ...base, source: 'extension', model: null, file: null });
    expect(r.model).toEqual({ provider: null, model: null, mode: null, promptVersion: null });
    expect(r.doc.file).toBeNull();
  });

  it('makes a fresh id and time when not given', () => {
    const { id: _id, ts: _ts, ...rest } = base;
    const a = makeFeedbackRecord(rest);
    const b = makeFeedbackRecord(rest);
    expect(a.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(a.id).not.toBe(b.id);
    expect(Date.parse(a.ts)).not.toBeNaN();
  });

  it('keeps short context whole', () => {
    const r = makeFeedbackRecord({ ...base, text: 'Hi. Mid. Bye.', unit: { start: 4, end: 8 } });
    expect(r.context).toEqual({ before: 'Hi. ', after: ' Bye.' });
    expect(r.original).toBe('Mid.');
  });

  it('tells text from Markdown by extension', () => {
    expect(formatOf('notes.txt')).toBe('text');
    expect(formatOf('a.md')).toBe('markdown');
    expect(formatOf(null)).toBe('markdown');
  });

  it('is exported from the package entry', () => {
    expect(api.makeFeedbackRecord).toBe(makeFeedbackRecord);
    expect(api.rulesetHash).toBe(rulesetHash);
  });
});

describe('rulesetHash', () => {
  const rules = [
    { id: 'stock-phrases', severity: 'warn', options: { ban: ['x'], allow: [] } },
    { id: 'em-dash-density', severity: 'error', options: { max: 3 } },
  ];

  it('is stable and ignores order, of rules and of option keys', () => {
    const h = rulesetHash(rules);
    expect(h).toMatch(/^fnv1a64:[0-9a-f]{16}$/);
    expect(rulesetHash([...rules].reverse())).toBe(h);
    expect(
      rulesetHash([
        { id: 'stock-phrases', severity: 'warn', options: { allow: [], ban: ['x'] } },
        { id: 'em-dash-density', severity: 'error', options: { max: 3 } },
      ]),
    ).toBe(h);
  });

  it('changes with severities, options and the rule set', () => {
    const h = rulesetHash(rules);
    expect(rulesetHash([{ ...rules[0]!, severity: 'error' }, rules[1]!])).not.toBe(h);
    expect(rulesetHash([{ ...rules[0]!, options: { ban: ['y'], allow: [] } }, rules[1]!])).not.toBe(h);
    expect(rulesetHash([rules[0]!])).not.toBe(h);
  });

  it('accepts active rules from resolveRules', () => {
    const active = api.resolveRules({}, api.builtinRules);
    expect(rulesetHash(active)).toBe(rulesetHash(active.map((a) => ({ id: a.rule.meta.id, severity: a.severity, options: a.options }))));
  });

  it('uses 64-bit FNV-1a', () => {
    expect(fnv1a64('')).toBe('cbf29ce484222325');
    expect(fnv1a64('a')).toBe('af63dc4c8601ec8c');
    expect(stableStringify({ b: 1, a: [{ d: 2, c: undefined }] })).toBe('{"a":[{"d":2}],"b":1}');
  });
});
