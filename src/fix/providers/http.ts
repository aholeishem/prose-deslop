import type { ProviderName } from '../../core/types.js';

/** A model provider: one system prompt and one user message in, the reply text out. */
export interface Provider {
  name: ProviderName;
  model: string;
  /** Where the key came from, for messages ("ANTHROPIC_API_KEY", "DESLOP_BASE_URL"). Never the key. */
  source?: string;
  complete(system: string, user: string, signal?: AbortSignal): Promise<string>;
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface ProviderOptions {
  model: string;
  /** Read from the environment by the caller; never from config. */
  apiKey?: string;
  baseUrl?: string;
  /** Name of the variable the key came from, used in messages. */
  keyEnv?: string;
  fetch?: FetchLike;
  /** Per request. Default 60 s. */
  timeoutMs?: number;
  /** Wait before the single retry on 429 or 5xx, unless the server says otherwise. Default 1 s. */
  retryDelayMs?: number;
  /** Upper bound on the reply length, in tokens. */
  maxTokens?: number;
}

export type ProviderErrorKind = 'auth' | 'model' | 'network' | 'timeout' | 'rate' | 'server' | 'request' | 'response';

/** A one-line, key-free error from a provider. */
export class ProviderError extends Error {
  override name = 'ProviderError';
  constructor(
    readonly kind: ProviderErrorKind,
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}

export const DEFAULT_TIMEOUT_MS = 60_000;
export const DEFAULT_RETRY_DELAY_MS = 1_000;
const MAX_RETRY_DELAY_MS = 20_000;

/** Shapes of API keys, stripped from anything shown even when the exact key is unknown. */
const KEY_SHAPES = /\b(?:sk-[A-Za-z0-9_-]{8,}|sk_[A-Za-z0-9_-]{8,}|AIza[0-9A-Za-z_-]{20,}|xai-[A-Za-z0-9_-]{8,}|gsk_[A-Za-z0-9_-]{8,})/g;

/** Remove secrets from a string: the given values wherever they appear, and anything shaped like a key. */
export function redact(text: string, secrets: readonly (string | undefined)[] = []): string {
  let out = text;
  for (const s of secrets) {
    if (s && s.length >= 4) out = out.split(s).join('[redacted]');
  }
  return out.replace(KEY_SHAPES, '[redacted]');
}

/**
 * Whether a URL points at this machine: `localhost`, a `.localhost` name,
 * 127.0.0.0/8 or [::1]. Stricter than `isLocalUrl`, which also counts the
 * local network. A base URL read from a config file must pass this.
 */
export function isLoopbackUrl(url: string): boolean {
  try {
    const u = new URL(url);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
    const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
    return (
      host === 'localhost' ||
      host.endsWith('.localhost') ||
      host === '::1' ||
      /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host)
    );
  } catch {
    return false;
  }
}

/** Whether a URL points at this machine or the local network (private ranges, `.local`). */
export function isLocalUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname.replace(/^\[|\]$/g, '');
    return (
      host === 'localhost' ||
      host.endsWith('.localhost') ||
      host === '::1' ||
      host === '0.0.0.0' ||
      /^127\./.test(host) ||
      /^10\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
      host.endsWith('.local')
    );
  } catch {
    return false;
  }
}

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (ms <= 0) return resolve();
    const t = setTimeout(resolve, ms);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(t);
        reject(signal.reason);
      },
      { once: true },
    );
  });

function retryDelay(res: Response, fallback: number): number {
  const header = res.headers.get('retry-after');
  const seconds = header === null ? NaN : Number(header);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(seconds * 1000, MAX_RETRY_DELAY_MS);
  return fallback;
}

/** The error text from a provider body, flattened to one short line. */
function errorDetail(body: string): string {
  let detail = body;
  try {
    const parsed = JSON.parse(body) as { error?: { message?: unknown } | string; message?: unknown };
    const e = parsed.error;
    if (typeof e === 'string') detail = e;
    else if (e && typeof e.message === 'string') detail = e.message;
    else if (typeof parsed.message === 'string') detail = parsed.message;
  } catch {
    // not JSON
  }
  const flat = detail.replace(/\s+/g, ' ').trim();
  return flat.length > 200 ? `${flat.slice(0, 199)}…` : flat;
}

export interface PostOptions {
  /** Display name, e.g. "Anthropic". */
  label: string;
  url: string;
  headers: Record<string, string>;
  body: unknown;
  options: ProviderOptions;
  signal?: AbortSignal;
}

/**
 * POST JSON with a timeout and one retry on 429 or 5xx. Every failure becomes a
 * ProviderError with one plain line and no key in it.
 */
export async function postJson(p: PostOptions): Promise<unknown> {
  const { options } = p;
  const doFetch = options.fetch ?? (globalThis.fetch as FetchLike);
  const secrets = [options.apiKey];
  const clean = (s: string) => redact(s, secrets);
  const keyHint = options.keyEnv ? ` in ${options.keyEnv}` : '';
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  for (let attempt = 0; ; attempt++) {
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
    const onAbort = () => controller.abort();
    p.signal?.addEventListener('abort', onAbort, { once: true });
    let res: Response;
    let text: string;
    try {
      res = await doFetch(p.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...p.headers },
        body: JSON.stringify(p.body),
        signal: controller.signal,
      });
      text = await res.text();
    } catch (error) {
      if (timedOut) throw new ProviderError('timeout', `${p.label} did not answer within ${Math.round(timeoutMs / 1000)} s.`);
      if (p.signal?.aborted) throw new ProviderError('network', `${p.label} request was cancelled.`);
      const why = error instanceof Error ? (error.cause instanceof Error ? error.cause.message : error.message) : String(error);
      throw new ProviderError('network', clean(`Cannot reach ${p.label} at ${originOf(p.url)}: ${why.split('\n')[0]}`));
    } finally {
      clearTimeout(timer);
      p.signal?.removeEventListener('abort', onAbort);
    }

    if (res.ok) {
      try {
        return JSON.parse(text) as unknown;
      } catch {
        throw new ProviderError('response', `${p.label} sent a reply that is not JSON.`, res.status);
      }
    }

    const detail = clean(errorDetail(text));
    const status = res.status;
    if ((status === 429 || status >= 500) && attempt === 0) {
      await sleep(retryDelay(res, options.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS), p.signal);
      continue;
    }
    if (status === 401 || status === 403) {
      throw new ProviderError(
        'auth',
        options.apiKey
          ? `${p.label} rejected the API key${keyHint} (HTTP ${status}).`
          : `${p.label} needs an API key (HTTP ${status}); set ${options.keyEnv ?? 'one'} in the environment.`,
        status,
      );
    }
    const aboutModel = /model/i.test(detail);
    if (status === 404 || (aboutModel && (status === 400 || status === 422))) {
      throw new ProviderError(
        'model',
        `${p.label} does not know the model "${options.model}"${detail ? ` (${detail})` : ''}. Pick another with --model.`,
        status,
      );
    }
    if (status === 429) throw new ProviderError('rate', `${p.label} is rate limiting requests (HTTP 429)${detail ? `: ${detail}` : ''}.`, status);
    if (status >= 500) throw new ProviderError('server', `${p.label} had a server error (HTTP ${status})${detail ? `: ${detail}` : ''}.`, status);
    throw new ProviderError('request', `${p.label} refused the request (HTTP ${status})${detail ? `: ${detail}` : ''}.`, status);
  }
}

function originOf(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return 'the configured URL';
  }
}

export function joinUrl(base: string, path: string): string {
  return `${base.replace(/\/+$/, '')}/${path.replace(/^\/+/, '')}`;
}
