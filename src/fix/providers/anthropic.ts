import { joinUrl, postJson, ProviderError } from './http.js';
import type { Provider, ProviderOptions } from './http.js';

export const ANTHROPIC_BASE_URL = 'https://api.anthropic.com/v1';
export const ANTHROPIC_VERSION = '2023-06-01';
const DEFAULT_MAX_TOKENS = 8192;

/** Anthropic Messages API. */
export function anthropic(options: ProviderOptions): Provider {
  const url = joinUrl(options.baseUrl ?? ANTHROPIC_BASE_URL, 'messages');
  return {
    name: 'anthropic',
    model: options.model,
    source: options.keyEnv,
    async complete(system, user, signal) {
      const headers: Record<string, string> = { 'anthropic-version': ANTHROPIC_VERSION };
      if (options.apiKey) headers['x-api-key'] = options.apiKey;
      const body = {
        model: options.model,
        max_tokens: options.maxTokens ?? DEFAULT_MAX_TOKENS,
        system,
        messages: [{ role: 'user', content: user }],
      };
      const json = (await postJson({ label: 'Anthropic', url, headers, body, options, signal })) as {
        content?: { type?: string; text?: unknown }[];
      };
      const text = (json.content ?? [])
        .filter((b) => b?.type === 'text' && typeof b.text === 'string')
        .map((b) => b.text as string)
        .join('');
      if (!text) throw new ProviderError('response', 'Anthropic sent a reply without any text.');
      return text;
    },
  };
}
