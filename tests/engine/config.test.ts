import { describe, expect, it } from 'vitest';
import { ConfigError, resolveRules, validateConfig } from '../../src/core/config.js';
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

describe('validateConfig: fix and feedback', () => {
  const check = (raw: unknown) => validateConfig(raw, allFakeRules);

  it('accepts a full fix section and a feedback section', () => {
    const raw = {
      fix: { provider: 'openai-compatible', model: 'llama3', baseUrl: 'http://localhost:11434/v1', apiKeyEnv: 'MY_KEY', mode: 'full' },
      feedback: { enabled: false, path: 'logs/f.jsonl' },
    };
    expect(check(raw)).toEqual(raw);
    expect(check({ fix: {}, feedback: {} })).toEqual({ fix: {}, feedback: {} });
  });

  it.each([
    [{ fix: 3 }, /"fix" must be an object/],
    [{ fix: { provider: 'acme' } }, /Unknown provider "acme" in "fix.provider"/],
    [{ fix: { model: '' } }, /"fix.model" must be a non-empty string/],
    [{ fix: { baseUrl: 'localhost:11434' } }, /"fix.baseUrl" must be an http\(s\) URL/],
    [{ fix: { mode: 'all' } }, /"fix.mode" must be "spans" or "full"/],
    [{ fix: { apiKey: 'x' } }, /Unknown key "fix.apiKey"/],
    [{ fix: { apiKeyEnv: 'has spaces' } }, /NAME of an environment variable/],
    [{ feedback: { enabled: 'yes' } }, /"feedback.enabled" must be true or false/],
    [{ feedback: { path: 3 } }, /"feedback.path" must be a non-empty string/],
    [{ feedback: { dir: 'x' } }, /Unknown key "feedback.dir"/],
  ])('rejects %j', (raw, message) => {
    expect(() => check(raw)).toThrow(ConfigError);
    expect(() => check(raw)).toThrow(message);
  });

  it.each(['sk-proj-abc123def456', 'sk_live_123456789', 'AIzaSyA1234567890abcdefghij', 'aB3dE5gH7jK9mN1pQ3sT5vX7'])(
    'treats an actual key in apiKeyEnv as an error and never echoes it (%s)',
    (key) => {
      let message = '';
      try {
        check({ fix: { apiKeyEnv: key } });
      } catch (error) {
        expect(error).toBeInstanceOf(ConfigError);
        message = (error as Error).message;
      }
      expect(message).toContain('the NAME of an environment variable');
      expect(message).not.toContain(key);
    },
  );

  it('accepts ordinary variable names, long ones included', () => {
    expect(check({ fix: { apiKeyEnv: 'COMPANY_INTERNAL_LLM_GATEWAY_API_KEY' } }).fix?.apiKeyEnv).toBe(
      'COMPANY_INTERNAL_LLM_GATEWAY_API_KEY',
    );
  });
});
