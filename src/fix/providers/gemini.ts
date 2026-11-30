import { joinUrl, postJson, ProviderError } from './http.js';
import type { Provider, ProviderOptions } from './http.js';

export const GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta';

/** Google Gemini generateContent. The key goes in a header, never the URL, so it cannot leak through logs of URLs. */
export function gemini(options: ProviderOptions): Provider {
  const model = options.model.replace(/^models\//, '');
  const url = joinUrl(options.baseUrl ?? GEMINI_BASE_URL, `models/${encodeURIComponent(model)}:generateContent`);
  return {
    name: 'gemini',
    model: options.model,
    source: options.keyEnv,
    async complete(system, user, signal) {
      const headers: Record<string, string> = {};
      if (options.apiKey) headers['x-goog-api-key'] = options.apiKey;
      const body: Record<string, unknown> = {
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: 'user', parts: [{ text: user }] }],
      };
      if (options.maxTokens !== undefined) body.generationConfig = { maxOutputTokens: options.maxTokens };
      const json = (await postJson({ label: 'Gemini', url, headers, body, options, signal })) as {
        candidates?: { content?: { parts?: { text?: unknown }[] } }[];
      };
      const text = (json.candidates?.[0]?.content?.parts ?? [])
        .map((p) => (typeof p?.text === 'string' ? p.text : ''))
        .join('');
      if (!text) throw new ProviderError('response', 'Gemini sent a reply without any text.');
      return text;
    },
  };
}
