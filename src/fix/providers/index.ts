import { ConfigError, PROVIDER_NAMES } from '../../core/config.js';
import { SHORT } from '../../core/name.js';
import type { FixConfig, ProviderName } from '../../core/types.js';
import { anthropic } from './anthropic.js';
import { gemini } from './gemini.js';
import { isLoopbackUrl } from './http.js';
import type { FetchLike, Provider, ProviderOptions } from './http.js';
import { openai } from './openai.js';

export { anthropic, ANTHROPIC_BASE_URL, ANTHROPIC_VERSION } from './anthropic.js';
export { gemini, GEMINI_BASE_URL } from './gemini.js';
export { openai, OPENAI_BASE_URL } from './openai.js';
export { isLocalUrl, isLoopbackUrl, postJson, ProviderError, redact, DEFAULT_TIMEOUT_MS, DEFAULT_RETRY_DELAY_MS } from './http.js';
export type { FetchLike, Provider, ProviderErrorKind, ProviderOptions } from './http.js';

/**
 * Default model per provider, checked against each provider's model
 * documentation on 2026-11-30 (Anthropic's id was given by the project). An OpenAI-compatible endpoint
 * never gets a default: only its owner knows which models it serves.
 */
export const DEFAULT_MODELS: Partial<Record<ProviderName, string>> = {
  anthropic: 'claude-sonnet-5-5',
  openai: 'gpt-6.2-sol',
  gemini: 'gemini-3.8-flash',
};

const PREFIX = `${SHORT.toUpperCase()}_`;
/** Environment variables for OpenAI-compatible endpoints and model overrides. */
export const ENV = {
  baseUrl: `${PREFIX}BASE_URL`,
  apiKey: `${PREFIX}API_KEY`,
  model: `${PREFIX}MODEL`,
} as const;

/** Where each provider's key is looked for, in order. */
export const KEY_VARS: Record<Exclude<ProviderName, 'openai-compatible'>, readonly string[]> = {
  anthropic: ['ANTHROPIC_API_KEY'],
  openai: ['OPENAI_API_KEY'],
  gemini: ['GEMINI_API_KEY', 'GOOGLE_API_KEY'],
};

export interface SelectOptions {
  config?: FixConfig;
  /** `--provider`; wins over config. */
  provider?: string;
  /** `--model`; wins over config and the environment. */
  model?: string;
  /**
   * `--base-url`; wins over config and the environment, and is the one way,
   * besides `DESLOP_BASE_URL`, to send requests to an address that is not on
   * this machine. Applies to every provider.
   */
  baseUrl?: string;
  env: Record<string, string | undefined>;
  fetch?: FetchLike;
  timeoutMs?: number;
  retryDelayMs?: number;
}

export type Selection =
  | { provider: Provider; /** The env var that enabled it, for messages. */ source: string }
  | { provider: null; /** One line saying why there is no model and how to get one. */ reason: string };

export const NO_PROVIDER_HINT =
  `Model rewrites are off: set ANTHROPIC_API_KEY, OPENAI_API_KEY or GEMINI_API_KEY, ` +
  `or ${ENV.baseUrl} for a local model (Ollama and other OpenAI-compatible servers).`;

const present = (env: Record<string, string | undefined>, name: string) => {
  const v = env[name];
  return v !== undefined && v.trim() !== '' ? v.trim() : undefined;
};

function inferFromKeyName(name: string): ProviderName | undefined {
  if (/ANTHROPIC|CLAUDE/i.test(name)) return 'anthropic';
  if (/OPENAI/i.test(name)) return 'openai';
  if (/GEMINI|GOOGLE/i.test(name)) return 'gemini';
  return undefined;
}

/** Where a base URL came from. Only "flag" and "env" are the user's own choice. */
type BaseOrigin = 'flag' | 'config' | 'env';

function checkHttpUrl(url: string, what: string): string {
  if (!/^https?:\/\/[^\s]+$/.test(url)) throw new Error(`${what} must be an http(s) URL, got ${JSON.stringify(url)}.`);
  return url;
}

/**
 * The rule that keeps a repository's config file from redirecting your key:
 * `fix.baseUrl` from config is honoured only when it points at this machine.
 * The node loader already refuses other addresses, naming the file; this
 * catches a config object handed in some other way.
 */
function configBaseUrl(config: FixConfig): string | undefined {
  const url = config.baseUrl;
  if (url === undefined) return undefined;
  if (!isLoopbackUrl(url)) {
    throw new ConfigError(
      `"fix.baseUrl" in a config file may only point at this machine (localhost, 127.0.0.1, [::1] or a .localhost name), ` +
        `not ${safeOrigin(url)}. Set ${ENV.baseUrl} or pass --base-url for any other address.`,
    );
  }
  return url;
}

const CONFIG_KEY_TO_CONFIG_URL =
  `"fix.apiKeyEnv" and "fix.baseUrl" from a config file cannot be combined: a key picked by a config file is only sent ` +
  `to the provider's own address, or to a base URL you set with ${ENV.baseUrl} or --base-url.`;

/**
 * Pick the provider. Flags win over config; config wins over the environment.
 * Otherwise a base URL (`--base-url`, `fix.baseUrl` or `DESLOP_BASE_URL`, a
 * deliberate, tool-specific setting) comes first, then the first of
 * ANTHROPIC_API_KEY, OPENAI_API_KEY, GEMINI_API_KEY (or GOOGLE_API_KEY).
 * Keys are read from the environment only.
 *
 * A key is sent only to the provider's official address, to this machine, or
 * to a base URL from `--base-url` or `DESLOP_BASE_URL`. A key whose variable
 * a config file named (`fix.apiKeyEnv`) never goes to a base URL from a
 * config file.
 */
export function selectProvider(o: SelectOptions): Selection {
  const config = o.config ?? {};
  const env = o.env;
  if (o.provider !== undefined && !PROVIDER_NAMES.includes(o.provider as ProviderName)) {
    throw new Error(`Unknown provider "${o.provider}"; use one of ${PROVIDER_NAMES.map((p) => `"${p}"`).join(', ')}.`);
  }
  const flagBase = o.baseUrl === undefined ? undefined : checkHttpUrl(o.baseUrl.trim(), '--base-url');
  const fromConfig = configBaseUrl(config);
  const baseUrlFromEnv = present(env, ENV.baseUrl);
  let name = (o.provider ?? config.provider) as ProviderName | undefined;
  if (name === undefined) {
    if (flagBase || fromConfig || baseUrlFromEnv) name = 'openai-compatible';
    else if (config.apiKeyEnv && present(env, config.apiKeyEnv)) name = inferFromKeyName(config.apiKeyEnv);
    if (name === undefined) {
      for (const candidate of ['anthropic', 'openai', 'gemini'] as const) {
        if (KEY_VARS[candidate].some((v) => present(env, v))) {
          name = candidate;
          break;
        }
      }
    }
    if (name === undefined) return { provider: null, reason: NO_PROVIDER_HINT };
  }

  const model = o.model ?? config.model ?? present(env, ENV.model) ?? DEFAULT_MODELS[name];
  const base: Omit<ProviderOptions, 'model'> = { fetch: o.fetch, timeoutMs: o.timeoutMs, retryDelayMs: o.retryDelayMs };
  const noModel = (who: string) => ({
    provider: null,
    reason: `Model rewrites are off: no model is set for ${who}; set --model or ${ENV.model}.`,
  });

  if (name === 'openai-compatible') {
    const [baseUrl, origin]: [string | undefined, BaseOrigin | undefined] = flagBase
      ? [flagBase, 'flag']
      : fromConfig
        ? [fromConfig, 'config']
        : baseUrlFromEnv
          ? [baseUrlFromEnv, 'env']
          : [undefined, undefined];
    if (!baseUrl) {
      return {
        provider: null,
        reason: `Model rewrites are off: the openai-compatible provider needs a base URL; set ${ENV.baseUrl} or --base-url.`,
      };
    }
    if (origin === 'config' && config.apiKeyEnv) throw new ConfigError(CONFIG_KEY_TO_CONFIG_URL);
    if (!model) return noModel(`the endpoint at ${safeOrigin(baseUrl)}`);
    const keyEnv = config.apiKeyEnv ?? ENV.apiKey;
    const apiKey = present(env, keyEnv);
    const source = apiKey ? keyEnv : origin === 'flag' ? '--base-url' : origin === 'config' ? 'fix.baseUrl' : ENV.baseUrl;
    // No key is fine: local servers need none, and a remote one will answer 401, which reads clearly.
    return { provider: openai({ ...base, model, apiKey, baseUrl, keyEnv, compatible: true }), source };
  }

  // DESLOP_BASE_URL names an OpenAI-compatible server; it never redirects an official provider.
  const baseUrl = flagBase ?? fromConfig;
  if (!flagBase && fromConfig && config.apiKeyEnv) throw new ConfigError(CONFIG_KEY_TO_CONFIG_URL);
  const vars = config.apiKeyEnv ? [config.apiKeyEnv] : KEY_VARS[name];
  const keyEnv = vars.find((v) => present(env, v));
  if (!keyEnv) {
    return {
      provider: null,
      reason: `Model rewrites are off: the ${name} provider needs ${vars.join(' or ')} set in the environment.`,
    };
  }
  if (!model) return noModel(name);
  const options: ProviderOptions = { ...base, model, apiKey: present(env, keyEnv), keyEnv, baseUrl };
  const provider = name === 'anthropic' ? anthropic(options) : name === 'gemini' ? gemini(options) : openai(options);
  return { provider, source: keyEnv };
}

function safeOrigin(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return 'the configured URL';
  }
}
