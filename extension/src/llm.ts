/**
 * The provider client for the writer's own settings, and the one-line text
 * for its errors. Used by the background worker only.
 */

import { anthropic } from '../../src/fix/providers/anthropic.js';
import { gemini } from '../../src/fix/providers/gemini.js';
import { ProviderError } from '../../src/fix/providers/http.js';
import type { Provider } from '../../src/fix/providers/http.js';
import { openai } from '../../src/fix/providers/openai.js';
import { PROVIDERS, type LlmSettings } from './llm-settings.js';

/** The provider client for these settings. It sends the key only to that provider's own address. */
export function providerFor(settings: LlmSettings, timeoutMs = 100_000): Provider {
  const options = {
    model: settings.model || PROVIDERS[settings.provider].defaultModel,
    apiKey: settings.apiKey,
    timeoutMs,
  };
  if (settings.provider === 'anthropic') return anthropic(options);
  if (settings.provider === 'gemini') return gemini(options);
  return openai(options);
}

/** One plain line for the pill. Provider errors already carry no key; the command-line hints are swapped for settings ones. */
export function describeError(error: unknown): string {
  if (error instanceof ProviderError) {
    return error.message
      .replace(/ Pick another with --model\./, " Change the model in Deslop's settings.")
      .replace(/ in [A-Z_]+_API_KEY/, '');
  }
  return "Couldn't get a rewrite.";
}
