#!/usr/bin/env node
/**
 * Run the hosted Deslop API.
 *
 * Environment:
 *   PORT                      default 8787
 *   HOST                      default 127.0.0.1 (set 0.0.0.0 behind a load balancer)
 *   ANTHROPIC_API_KEY, OPENAI_API_KEY, GEMINI_API_KEY, DESLOP_MODEL, ...
 *                             the model, chosen exactly as the CLI chooses it
 *   DESLOP_API_TOKENS         comma-separated bearer tokens; empty means no auth (development only)
 *   DESLOP_ALLOWED_ORIGINS    comma-separated, e.g. chrome-extension://<id>; empty allows any extension
 *   DESLOP_MAX_CHARS          longest text accepted (default 20000)
 *   DESLOP_PER_MINUTE         rewrites per client per minute (default 20)
 */

import { NAME } from '../core/name.js';
import { selectProvider } from '../fix/index.js';
import { createApi, DEFAULT_MAX_CHARS, DEFAULT_PER_MINUTE } from './http.js';

const env = process.env;
const list = (v: string | undefined) => (v ?? '').split(',').map((s) => s.trim()).filter(Boolean);
const int = (v: string | undefined, fallback: number) => {
  const n = Number.parseInt(v ?? '', 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

const selection = selectProvider({ env });
if (!selection.provider) {
  process.stderr.write(`${NAME}: ${selection.reason}\n`);
  process.exit(1);
}

const tokens = list(env.DESLOP_API_TOKENS);
const origins = list(env.DESLOP_ALLOWED_ORIGINS);
const host = env.HOST ?? '127.0.0.1';
const port = int(env.PORT, 8787);
if (tokens.length === 0 || origins.length === 0) {
  process.stderr.write(`${NAME}: warning: DESLOP_API_TOKENS or DESLOP_ALLOWED_ORIGINS is empty; fine for local development only.\n`);
}

const server = createApi({
  provider: selection.provider,
  tokens,
  origins,
  maxChars: int(env.DESLOP_MAX_CHARS, DEFAULT_MAX_CHARS),
  perMinute: int(env.DESLOP_PER_MINUTE, DEFAULT_PER_MINUTE),
});
server.listen(port, host, () => {
  const p = selection.provider!;
  process.stderr.write(`${NAME}: API on http://${host}:${port} using ${p.name} ${p.model}\n`);
});
