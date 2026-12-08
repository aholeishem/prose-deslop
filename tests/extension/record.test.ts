import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FEEDBACK_SCHEMA, makeFeedbackRecord } from '../../src/core/feedback.js';
import { lint } from '../../src/core/linter.js';
import { EXTENSION_VERSION, extensionRulesetHash, thumbRecord, toJsonl, withRecord } from '../../extension/src/record.js';
import type { Side } from '../../extension/src/record.js';

const root = resolve(import.meta.dirname, '../..');

function side(text: string): Side {
  const r = lint(text, { maskBlockquotes: false });
  return { text, score: r.score.value, band: r.score.band, findings: r.findings };
}

const before = side("Great question! Let's delve into the ever-evolving landscape of remote work. I hope this helps!");
const after = side('Remote work is the default now for most teams I talk to.');

describe('feedback records from the thumbs', () => {
  it('thumbs up: accepted, the rewrite is the suggestion and the final text', () => {
    const r = thumbRecord({ before, after, thumb: 'up', id: 'id-1', ts: '2026-11-30T12:00:00.000Z' });
    expect(r.schema).toBe(FEEDBACK_SCHEMA);
    expect(r.id).toBe('id-1');
    expect(r.ts).toBe('2026-11-30T12:00:00.000Z');
    expect(r.source).toBe('extension');
    expect(r.decision).toBe('accepted');
    expect(r.reviewed).toBe(true);
    expect(r.original).toBe(before.text);
    expect(r.suggestion).toBe(after.text);
    expect(r.final).toBe(after.text);
    expect(r.unit).toEqual({ start: 0, end: before.text.length, line: 1 });
    expect(r.doc).toEqual({ file: null, lang: 'en', format: 'markdown' });
    expect(r.context).toEqual({ before: '', after: '' });
    expect(r.model).toEqual({ provider: null, model: null, mode: null, promptVersion: null });
    expect(r.scores).toEqual({ original: before.score, suggestion: after.score, final: after.score });
    expect(r.tool).toEqual({ version: EXTENSION_VERSION, rulesetHash: extensionRulesetHash() });
    expect(r.rules.length).toBe(before.findings.length);
    expect(r.rules[0]).toEqual({
      id: before.findings[0]!.ruleId,
      severity: before.findings[0]!.severity,
      span: [before.findings[0]!.start, before.findings[0]!.end],
      text: before.findings[0]!.text,
    });
  });

  it('thumbs down: rejected, so the final text is the original (as the schema defines)', () => {
    const r = thumbRecord({ before, after, thumb: 'down' });
    expect(r.decision).toBe('rejected');
    expect(r.reviewed).toBe(true);
    expect(r.suggestion).toBe(after.text);
    expect(r.final).toBe(before.text);
    expect(r.scores.final).toBe(before.score);
    expect(r.id).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('records which button made the rewrite', () => {
    expect(thumbRecord({ before, after, thumb: 'up', method: 'ask' }).method).toBe('ask');
    expect(thumbRecord({ before, after, thumb: 'up', method: 'rewrite' }).method).toBe('rewrite');
    // Deslop is the default, and the field is always written.
    expect(thumbRecord({ before, after, thumb: 'down' }).method).toBe('rewrite');
    expect(JSON.parse(toJsonl([thumbRecord({ before, after, thumb: 'up', method: 'ask' })])).method).toBe('ask');
  });

  it('a record built without a method has no method key', () => {
    const r = makeFeedbackRecord({
      version: '1',
      rulesetHash: 'h',
      source: 'cli',
      text: 'abc',
      unit: { start: 0, end: 3 },
      suggestion: 'xyz',
      decision: 'accepted',
      reviewed: true,
    });
    expect('method' in r).toBe(false);
    expect(JSON.parse(JSON.stringify(r))).not.toHaveProperty('method');
  });

  it('the ruleset hash is stable', () => {
    expect(extensionRulesetHash()).toMatch(/^fnv1a64:[0-9a-f]{16}$/);
    expect(extensionRulesetHash()).toBe(extensionRulesetHash());
  });

  it('appends, and a changed mind replaces the earlier record for the same rewrite', () => {
    const a = thumbRecord({ before, after, thumb: 'up', id: 'a' });
    const b = thumbRecord({ before, after, thumb: 'down', id: 'b' });
    const other = thumbRecord({ before: after, after: before, thumb: 'up', id: 'c' });
    let list = withRecord([], a);
    list = withRecord(list, other);
    list = withRecord(list, b, 'a');
    expect(list.map((r) => r.id)).toEqual(['c', 'b']);
  });

  it('exports JSON Lines: one record per line, newline-terminated', () => {
    const a = thumbRecord({ before, after, thumb: 'up', id: 'a' });
    const b = thumbRecord({ before, after, thumb: 'down', id: 'b' });
    const text = toJsonl([a, b]);
    expect(text.endsWith('\n')).toBe(true);
    const lines = text.trimEnd().split('\n');
    expect(lines.map((l) => JSON.parse(l).id)).toEqual(['a', 'b']);
    expect(toJsonl([])).toBe('');
  });

  it('the version matches the manifest', () => {
    const manifest = JSON.parse(readFileSync(resolve(root, 'extension/manifest.json'), 'utf8'));
    expect(manifest.version).toBe(EXTENSION_VERSION);
  });
});
