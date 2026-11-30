import { describe, expect, it, vi } from 'vitest';
import { applySuggestions, fix, passingSuggestions, PROMPT_VERSION, ProviderError } from '../../src/fix/index.js';
import type { Provider } from '../../src/fix/index.js';
import { answer } from './helpers.js';

vi.mock('../../src/rules/index.js', async () => {
  const fake = await import('../engine/fake-rules.js');
  return { builtinRules: [fake.wordRule, fake.errorRule] };
});

/** A provider whose answers come from `fn`, recording every request. */
function fakeProvider(fn: (user: string, call: number) => string): Provider & { calls: { system: string; user: string }[] } {
  const calls: { system: string; user: string }[] = [];
  return {
    name: 'openai',
    model: 'fake-model',
    source: 'OPENAI_API_KEY',
    calls,
    async complete(system, user) {
      calls.push({ system, user });
      return fn(user, calls.length);
    },
  };
}

const TEXT = 'Intro with 3 cats. The landscape is vast for Acme.\n\nWe delve here.\n\nAnother landscape at 10%.\n';

describe('fix', () => {
  it('applies deterministic fixes first, then asks for every unit in one batch', async () => {
    const p = fakeProvider((user) => answer(user, (t) => t.replace('landscape', 'terrain')));
    const r = await fix(TEXT, { provider: p });
    expect(r.fixesApplied).toBe(1);
    expect(r.text).toBe(TEXT.replace('delve', 'dig'));
    expect(r.before.findings).toHaveLength(3);
    expect(r.base.findings).toHaveLength(2);
    expect(p.calls).toHaveLength(1);
    expect(r.units.map((s) => [s.unit.text, s.suggestion, s.guards?.passed, s.attempts])).toEqual([
      ['The landscape is vast for Acme.', 'The terrain is vast for Acme.', true, 1],
      ['Another landscape at 10%.', 'Another terrain at 10%.', true, 1],
    ]);
    expect(r.units[0]!.protected.names).toEqual(['Acme']);
    expect(r.units[0]!.scores.original).toBe(r.base.score.value);
    expect(r.units[0]!.scores.suggestion).toBeLessThan(r.base.score.value);
    expect(r).toMatchObject({ mode: 'spans', promptVersion: PROMPT_VERSION, provider: { name: 'openai', model: 'fake-model' } });

    const out = applySuggestions(r, passingSuggestions(r));
    expect(out).toBe('Intro with 3 cats. The terrain is vast for Acme.\n\nWe dig here.\n\nAnother terrain at 10%.\n');
  });

  it('does not apply anything itself', async () => {
    const p = fakeProvider((user) => answer(user, (t) => t.replace('landscape', 'terrain')));
    const r = await fix(TEXT, { provider: p });
    expect(r.input).toBe(TEXT);
    expect(r.text).not.toContain('terrain');
  });

  it('retries a unit that failed a guard, saying which, then reports it if it fails again', async () => {
    const p = fakeProvider((user, call) =>
      answer(user, (t) => (call === 1 ? t.replace('landscape', 'terrain').replace(' for Acme', '') : t.replace('landscape', 'land'))),
    );
    const r = await fix(TEXT, { provider: p });
    expect(p.calls).toHaveLength(2);
    expect(p.calls[1]!.user).toContain('rejected because it dropped the name "Acme"');
    expect(p.calls[1]!.user).toContain('Passage 1');
    expect(p.calls[1]!.user).not.toContain('Passage 2');
    const first = r.units[0]!;
    expect(first.attempts).toBe(2);
    expect(first.suggestion).toBe('The land is vast for Acme.');
    expect(first.guards?.passed).toBe(true);

    const stubborn = fakeProvider((user) => answer(user, (t) => t.replace(' for Acme', '').replace('landscape', 'terrain')));
    const r2 = await fix('The landscape is vast for Acme.', { provider: stubborn });
    expect(stubborn.calls).toHaveLength(2);
    expect(r2.units[0]!.guards).toMatchObject({ passed: false, failed: [{ guard: 'names' }] });
    expect(passingSuggestions(r2).size).toBe(0);
  });

  it('retries units the model left out', async () => {
    const p = fakeProvider((user, call) => (call === 1 ? '[]' : answer(user, (t) => t.replace('landscape', 'terrain'))));
    const r = await fix(TEXT, { provider: p });
    expect(p.calls).toHaveLength(2);
    expect(r.units.every((s) => s.guards?.passed)).toBe(true);
  });

  it('marks units still missing after the retry', async () => {
    const p = fakeProvider(() => 'no idea');
    const r = await fix('The landscape.', { provider: p });
    expect(r.units[0]!.suggestion).toBeUndefined();
    expect(r.units[0]!.guards).toEqual({ passed: false, failed: [{ guard: 'missing', message: 'was missing from the answer' }] });
  });

  it('can skip the retry and batch smaller', async () => {
    const p = fakeProvider(() => '[]');
    await fix(TEXT, { provider: p, retry: false, batchSize: 1 });
    expect(p.calls).toHaveLength(2);
  });

  it('plans units but calls nothing without a provider', async () => {
    const r = await fix(TEXT);
    expect(r.provider).toBeNull();
    expect(r.units).toHaveLength(2);
    expect(r.units.every((s) => s.suggestion === undefined && s.attempts === 0)).toBe(true);
  });

  it('rewrites the whole document in full mode, under the same guards', async () => {
    const p = fakeProvider((user) => answer(user, (t) => t.replaceAll('landscape', 'terrain')));
    const r = await fix(TEXT, { provider: p, mode: 'full' });
    expect(r.mode).toBe('full');
    expect(r.units).toHaveLength(1);
    expect(p.calls[0]!.system).toContain('whole document');
    expect(applySuggestions(r, passingSuggestions(r))).toBe(TEXT.replace('delve', 'dig').replaceAll('landscape', 'terrain'));
  });

  it('takes the mode from config', async () => {
    const r = await fix(TEXT, { config: { fix: { mode: 'full' } } });
    expect(r.mode).toBe('full');
  });

  it('keeps the unit\'s outer whitespace and drops echoed delimiters', async () => {
    const p = fakeProvider((user) => answer(user, (t) => `<<<\n${t.replace('landscape', 'terrain')}\n>>>\n`));
    const r = await fix('A landscape.', { provider: p });
    expect(r.units[0]!.suggestion).toBe('A terrain.');
  });

  it('lets provider errors through', async () => {
    const p: Provider = {
      name: 'anthropic',
      model: 'm',
      complete: async () => {
        throw new ProviderError('auth', 'Anthropic rejected the API key in ANTHROPIC_API_KEY (HTTP 401).');
      },
    };
    await expect(fix(TEXT, { provider: p })).rejects.toThrow('rejected the API key');
  });

  it('can leave deterministic fixes out', async () => {
    const r = await fix(TEXT, { deterministic: false });
    expect(r.text).toBe(TEXT);
    expect(r.units).toHaveLength(3);
  });

  it('does nothing for clean text', async () => {
    const p = fakeProvider(() => '[]');
    const r = await fix('All fine here.', { provider: p });
    expect(r.units).toEqual([]);
    expect(p.calls).toHaveLength(0);
  });
});
