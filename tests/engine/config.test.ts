import { describe, expect, it } from 'vitest';
import { ConfigError, resolveRules } from '../../src/core/config.js';
import type { Config } from '../../src/core/types.js';
import { allFakeRules } from './fake-rules.js';

const ids = (config: Config) => resolveRules(config, allFakeRules).map((a) => `${a.rule.meta.id}:${a.severity}`);

describe('resolveRules', () => {
  it('uses default severities for recommended, skipping rules that are off', () => {
    expect(ids({})).toEqual(['fake-word:warn', 'fake-error:error', 'fake-english:warn', 'fake-broken:warn']);
    expect(ids({ extends: 'recommended' })).toEqual(ids({}));
  });

  it('turns off-by-default rules to warn in strict and all', () => {
    expect(ids({ extends: 'strict' })).toContain('fake-long:warn');
    expect(ids({ extends: 'all' })).toContain('fake-long:warn');
  });

  it('turns everything off for none, then applies overrides', () => {
    expect(ids({ extends: 'none' })).toEqual([]);
    expect(ids({ extends: 'none', rules: { 'fake-long': 'error' } })).toEqual(['fake-long:error']);
  });

  it('applies severity overrides and shallow-merges options', () => {
    const active = resolveRules(
      { rules: { 'fake-word': ['error', { word: 'tapestry' }], 'fake-error': 'off' } },
      allFakeRules,
    );
    const word = active.find((a) => a.rule.meta.id === 'fake-word')!;
    expect(word.severity).toBe('error');
    expect(word.options).toEqual({ word: 'tapestry', replacement: 'dig' });
    expect(active.some((a) => a.rule.meta.id === 'fake-error')).toBe(false);
  });

  it('keeps default options when an override gives only a severity', () => {
    const active = resolveRules({ rules: { 'fake-word': ['warn'] } }, allFakeRules);
    expect(active[0]!.options).toEqual({ word: 'delve', replacement: 'dig' });
  });

  it('throws ConfigError on unknown rules, presets and severities', () => {
    expect(() => resolveRules({ rules: { nope: 'warn' } }, allFakeRules)).toThrow(ConfigError);
    expect(() => resolveRules({ rules: { nope: 'warn' } }, allFakeRules)).toThrow('Unknown rule "nope"');
    expect(() => resolveRules({ extends: 'loose' as never }, allFakeRules)).toThrow('Unknown preset "loose"');
    expect(() => resolveRules({ rules: { 'fake-word': 'loud' as never } }, allFakeRules)).toThrow(
      /invalid severity "loud"/,
    );
    expect(() => resolveRules({ rules: { 'fake-word': ['warn', 3 as never] } }, allFakeRules)).toThrow(
      ConfigError,
    );
  });
});
