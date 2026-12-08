/**
 * The writer's own model account: which provider, their API key and an
 * optional model name. Pure data and checks, light enough for every bundle.
 */

export type LlmProvider = 'anthropic' | 'openai' | 'gemini';

export interface LlmSettings {
  provider: LlmProvider;
  apiKey: string;
  /** Empty means the provider's default model. */
  model: string;
}

export interface ProviderInfo {
  label: string;
  /** The one origin a key for this provider is sent to. */
  origin: string;
  defaultModel: string;
}

/** Default models match src/fix/providers/index.ts (DEFAULT_MODELS). */
export const PROVIDERS: Record<LlmProvider, ProviderInfo> = {
  anthropic: { label: 'Anthropic (Claude)', origin: 'https://api.anthropic.com', defaultModel: 'claude-sonnet-5-5' },
  openai: { label: 'OpenAI', origin: 'https://api.openai.com', defaultModel: 'gpt-6.2-sol' },
  gemini: { label: 'Google (Gemini)', origin: 'https://generativelanguage.googleapis.com', defaultModel: 'gemini-3.8-flash' },
};

export const PROVIDER_NAMES = Object.keys(PROVIDERS) as LlmProvider[];

/** What storage handed back, checked: a usable setting or nothing. */
export function parseLlm(value: unknown): LlmSettings | null {
  if (typeof value !== 'object' || value === null) return null;
  const v = value as Record<string, unknown>;
  if (typeof v.provider !== 'string' || !PROVIDER_NAMES.includes(v.provider as LlmProvider)) return null;
  if (typeof v.apiKey !== 'string' || v.apiKey.trim() === '') return null;
  return { provider: v.provider as LlmProvider, apiKey: v.apiKey.trim(), model: typeof v.model === 'string' ? v.model.trim() : '' };
}
