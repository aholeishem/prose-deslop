import { joinUrl, postJson, ProviderError } from './http.js';
import type { Provider, ProviderOptions } from './http.js';

export const OPENAI_BASE_URL = 'https://api.openai.com/v1';

/**
 * OpenAI Chat Completions, and any endpoint that speaks the same shape
 * (Ollama, LM Studio, vLLM, OpenRouter and others) through `baseUrl`.
 * The key is optional: local servers usually need none.
 */
export function openai(options: ProviderOptions & { compatible?: boolean }): Provider {
  const compatible = options.compatible ?? false;
  const label = compatible ? 'The model server' : 'OpenAI';
  const url = joinUrl(options.baseUrl ?? OPENAI_BASE_URL, 'chat/completions');
  return {
    name: compatible ? 'openai-compatible' : 'openai',
    model: options.model,
    source: options.keyEnv,
    async complete(system, user, signal) {
      const headers: Record<string, string> = {};
      if (options.apiKey) headers.authorization = `Bearer ${options.apiKey}`;
      const body: Record<string, unknown> = {
        model: options.model,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
      };
      if (options.maxTokens !== undefined) body.max_completion_tokens = options.maxTokens;
      const json = (await postJson({ label, url, headers, body, options, signal })) as {
        choices?: { message?: { content?: unknown } }[];
      };
      const content = json.choices?.[0]?.message?.content;
      if (typeof content === 'string') return content;
      // Some servers return content as a list of parts.
      if (Array.isArray(content)) {
        return content.map((p: { text?: unknown }) => (typeof p?.text === 'string' ? p.text : '')).join('');
      }
      throw new ProviderError('response', `${label} sent a reply without any text.`);
    },
  };
}
