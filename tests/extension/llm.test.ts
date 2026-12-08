import { describe, expect, it } from 'vitest';
import { describeError, providerFor } from '../../extension/src/llm.js';
import { parseLlm, PROVIDERS, PROVIDER_NAMES } from '../../extension/src/llm-settings.js';
import { ProviderError } from '../../src/fix/providers/http.js';

describe('parseLlm', () => {
  it('accepts a provider with a key and trims both the key and the model', () => {
    expect(parseLlm({ provider: 'anthropic', apiKey: '  sk-test-1234 ', model: ' m ' })).toEqual({
      provider: 'anthropic',
      apiKey: 'sk-test-1234',
      model: 'm',
    });
  });

  it.each([null, undefined, 'x', {}, { provider: 'nope', apiKey: 'k' }, { provider: 'openai', apiKey: '   ' }, { provider: 'openai' }])(
    'rejects %j',
    (value) => {
      expect(parseLlm(value)).toBeNull();
    },
  );

  it('defaults a missing model to empty', () => {
    expect(parseLlm({ provider: 'gemini', apiKey: 'k' })?.model).toBe('');
  });
});

describe('providerFor', () => {
  it.each(PROVIDER_NAMES)('%s uses its default model when none is set', (name) => {
    const provider = providerFor({ provider: name, apiKey: 'k', model: '' });
    expect(provider.model).toBe(PROVIDERS[name].defaultModel);
    expect(provider.name).toBe(name);
  });

  it('uses the model the writer typed', () => {
    expect(providerFor({ provider: 'openai', apiKey: 'k', model: 'my-model' }).model).toBe('my-model');
  });
});

describe('describeError', () => {
  it('points at settings, not at command-line flags', () => {
    const msg = describeError(new ProviderError('model', 'OpenAI does not know the model "x". Pick another with --model.'));
    expect(msg).not.toContain('--model');
    expect(msg).toContain('settings');
  });

  it('never shows an environment variable name', () => {
    const msg = describeError(new ProviderError('auth', 'Anthropic rejected the API key in ANTHROPIC_API_KEY (HTTP 401).'));
    expect(msg).toBe('Anthropic rejected the API key (HTTP 401).');
  });

  it('gives a plain line for anything else', () => {
    expect(describeError(new Error('boom with sk-secret-value'))).toBe("Couldn't get a rewrite.");
  });
});
