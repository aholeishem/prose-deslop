/**
 * The hosted Deslop API over plain node:http, no framework.
 *
 *   GET  /healthz      -> 200 "ok"
 *   POST /v1/rewrite   {"text": "...", "lang"?: "en"}  -> RewriteResponse
 *
 * Errors are JSON: {"error": "<code>", "message": "<one line>"}.
 *
 * Text is held in memory only for the length of the request and is never
 * logged. The access log line has the method, path, status, size and time.
 */

import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { ProviderError, type Provider } from '../fix/index.js';
import { rewrite } from './rewrite.js';

export interface ServerOptions {
  provider: Provider;
  /** Bearer tokens that may call the API. Empty: no token needed (local development only). */
  tokens?: readonly string[];
  /**
   * Origins allowed to call from a browser, e.g. "chrome-extension://<id>".
   * Empty: any chrome-extension:// origin (local development only).
   */
  origins?: readonly string[];
  /** Longest text accepted, in characters. Default 20,000. */
  maxChars?: number;
  /** Requests per client per minute. Default 20. */
  perMinute?: number;
  /** Where the access log goes. Default: stderr. */
  log?: (line: string) => void;
  /** Injected by tests. */
  now?: () => number;
}

export const DEFAULT_MAX_CHARS = 20_000;
export const DEFAULT_PER_MINUTE = 20;

class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

function allowedOrigin(origin: string | undefined, origins: readonly string[]): string | null {
  if (!origin) return null;
  if (origins.length === 0) return origin.startsWith('chrome-extension://') ? origin : null;
  return origins.includes(origin) ? origin : null;
}

async function readBody(req: IncomingMessage, limit: number): Promise<string> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > limit) throw new HttpError(413, 'too_large', 'The request is too large.');
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function send(res: ServerResponse, status: number, body: unknown): void {
  const json = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(json);
}

/** A fixed-window counter per client. Enough to stop one runaway client; real limits belong at the edge. */
function rateLimiter(perMinute: number, now: () => number) {
  const windows = new Map<string, { start: number; count: number }>();
  return (client: string): boolean => {
    const t = now();
    let w = windows.get(client);
    if (!w || t - w.start >= 60_000) {
      w = { start: t, count: 0 };
      windows.set(client, w);
      if (windows.size > 10_000) windows.clear();
    }
    w.count++;
    return w.count <= perMinute;
  };
}

function providerStatus(error: ProviderError): number {
  return error.kind === 'rate' ? 503 : error.kind === 'timeout' ? 504 : 502;
}

export function createApi(options: ServerOptions): Server {
  const tokens = options.tokens ?? [];
  const origins = options.origins ?? [];
  const maxChars = options.maxChars ?? DEFAULT_MAX_CHARS;
  const now = options.now ?? Date.now;
  const log = options.log ?? ((line: string) => process.stderr.write(`${line}\n`));
  const allow = rateLimiter(options.perMinute ?? DEFAULT_PER_MINUTE, now);

  return createServer((req, res) => {
    const started = now();
    const path = (req.url ?? '/').split('?')[0]!;
    res.on('finish', () => log(`${req.method} ${path} ${res.statusCode} ${now() - started}ms`));

    const origin = allowedOrigin(req.headers.origin, origins);
    if (origin) {
      res.setHeader('access-control-allow-origin', origin);
      res.setHeader('vary', 'origin');
    }

    void (async () => {
      try {
        if (req.method === 'OPTIONS') {
          if (!origin) throw new HttpError(403, 'origin', 'This origin may not call the API.');
          res.writeHead(204, {
            'access-control-allow-methods': 'POST, OPTIONS',
            'access-control-allow-headers': 'content-type, authorization',
            'access-control-max-age': '600',
          });
          res.end();
          return;
        }
        if (path === '/healthz' && req.method === 'GET') {
          res.writeHead(200, { 'content-type': 'text/plain' });
          res.end('ok');
          return;
        }
        if (path !== '/v1/rewrite') throw new HttpError(404, 'not_found', 'No such endpoint.');
        if (req.method !== 'POST') throw new HttpError(405, 'method', 'Use POST.');
        if (req.headers.origin && !origin) throw new HttpError(403, 'origin', 'This origin may not call the API.');
        if (tokens.length > 0) {
          const auth = req.headers.authorization ?? '';
          const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
          if (!tokens.includes(token)) throw new HttpError(401, 'auth', 'Missing or unknown token.');
        }
        const client = String(req.headers['x-forwarded-for'] ?? req.socket.remoteAddress ?? '').split(',')[0]!.trim();
        if (!allow(client)) throw new HttpError(429, 'rate', 'Too many rewrites in a minute. Try again shortly.');

        // UTF-8 is at most 4 bytes a character, plus room for the JSON around it.
        const raw = await readBody(req, maxChars * 4 + 1024);
        let body: unknown;
        try {
          body = JSON.parse(raw);
        } catch {
          throw new HttpError(400, 'json', 'The body is not JSON.');
        }
        const { text, lang } = (body ?? {}) as { text?: unknown; lang?: unknown };
        if (typeof text !== 'string' || text.trim() === '') throw new HttpError(400, 'text', '"text" must be a non-empty string.');
        if (text.length > maxChars) throw new HttpError(413, 'too_large', `The text is over ${maxChars} characters.`);
        if (lang !== undefined && (typeof lang !== 'string' || !/^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})?$/.test(lang))) {
          throw new HttpError(400, 'lang', '"lang" must be a language code such as "en".');
        }

        const controller = new AbortController();
        req.on('close', () => {
          if (!res.writableFinished) controller.abort();
        });
        const out = await rewrite(text, {
          provider: options.provider,
          signal: controller.signal,
          ...(typeof lang === 'string' ? { lang } : {}),
        });
        send(res, 200, out);
      } catch (error) {
        if (res.headersSent) {
          res.destroy();
          return;
        }
        if (error instanceof HttpError) {
          send(res, error.status, { error: error.code, message: error.message });
        } else if (error instanceof ProviderError) {
          // The provider's message is key-free (see redact), but it is ours, not the client's business.
          log(`provider error: ${error.kind}${error.status ? ` ${error.status}` : ''}`);
          send(res, providerStatus(error), { error: 'model', message: 'The rewrite model is unavailable. Try again shortly.' });
        } else {
          log(`internal error: ${error instanceof Error ? error.name : 'unknown'}`);
          send(res, 500, { error: 'internal', message: 'Something went wrong.' });
        }
      }
    })();
  });
}
