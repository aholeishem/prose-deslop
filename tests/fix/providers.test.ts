import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  anthropic,
  DEFAULT_MODELS,
  ENV,
  gemini,
  isLocalUrl,
  isLoopbackUrl,
  NO_PROVIDER_HINT,
  openai,
  ProviderError,
  redact,
  selectProvider,
} from '../../src/fix/providers/index.js';
import type { FetchLike, SelectOptions } from '../../src/fix/providers/index.js';

const KEY = 'sk-test-SECRET-0123456789abcdef';

interface Call {
  url: string;
  init: RequestInit;
  headers: Record<string, string>;
  body: Record<string, unknown>;
}

function fakeFetch(...responses: (Response | (() => Response) | Error)[]) {
  const calls: Call[] = [];
  const fetch: FetchLike = async (url, init = {}) => {
    calls.push({
      url,
      init,
      headers: init.headers as Record<string, string>,
      body: JSON.parse(String(init.body)) as Record<string, unknown>,
    });
    const next = responses.shift();
    if (next === undefined) throw new Error('unexpected request');
    if (next instanceof Error) throw next;
    return typeof next === 'function' ? next() : next;
  };
  return { fetch, calls };
}

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

const openaiOk = (content: string) => json(200, { choices: [{ message: { content } }] });

async function errorOf(p: Promise<unknown>): Promise<ProviderError> {
  try {
    await p;
  } catch (error) {
    expect(error).toBeInstanceOf(ProviderError);
    return error as ProviderError;
  }
  throw new Error('expected a ProviderError');
}

afterEach(() => vi.restoreAllMocks());

describe('openai', () => {
  it('sends a chat-completions request with a bearer key', async () => {
    const f = fakeFetch(openaiOk('hello'));
    const p = openai({ model: 'm1', apiKey: KEY, keyEnv: 'OPENAI_API_KEY', fetch: f.fetch });
    expect(await p.complete('SYS', 'USER')).toBe('hello');
    expect(p).toMatchObject({ name: 'openai', model: 'm1', source: 'OPENAI_API_KEY' });
    const [call] = f.calls;
    expect(call!.url).toBe('https://api.openai.com/v1/chat/completions');
    expect(call!.init.method).toBe('POST');
    expect(call!.headers.authorization).toBe(`Bearer ${KEY}`);
    expect(call!.headers['content-type']).toBe('application/json');
    expect(call!.body).toEqual({
      model: 'm1',
      messages: [
        { role: 'system', content: 'SYS' },
        { role: 'user', content: 'USER' },
      ],
    });
  });

  it('talks to a local OpenAI-compatible server with no key at all', async () => {
    const f = fakeFetch(openaiOk('local'));
    const p = openai({ model: 'llama', baseUrl: 'http://localhost:11434/v1/', fetch: f.fetch, compatible: true });
    expect(p.name).toBe('openai-compatible');
    expect(await p.complete('s', 'u')).toBe('local');
    expect(f.calls[0]!.url).toBe('http://localhost:11434/v1/chat/completions');
    expect(f.calls[0]!.headers).not.toHaveProperty('authorization');
  });
});

describe('anthropic', () => {
  it('sends a Messages API request with x-api-key and a version', async () => {
    const f = fakeFetch(json(200, { content: [{ type: 'text', text: 'hi ' }, { type: 'text', text: 'there' }] }));
    const p = anthropic({ model: 'claude-x', apiKey: KEY, fetch: f.fetch });
    expect(await p.complete('SYS', 'USER')).toBe('hi there');
    const [call] = f.calls;
    expect(call!.url).toBe('https://api.anthropic.com/v1/messages');
    expect(call!.headers['x-api-key']).toBe(KEY);
    expect(call!.headers['anthropic-version']).toBe('2023-06-01');
    expect(call!.headers).not.toHaveProperty('authorization');
    expect(call!.body).toMatchObject({ model: 'claude-x', system: 'SYS', messages: [{ role: 'user', content: 'USER' }] });
    expect(call!.body.max_tokens).toBeGreaterThan(0);
  });
});

describe('gemini', () => {
  it('sends generateContent with the key in a header, never the URL', async () => {
    const f = fakeFetch(json(200, { candidates: [{ content: { parts: [{ text: 'gem' }] } }] }));
    const p = gemini({ model: 'gemini-x', apiKey: KEY, fetch: f.fetch });
    expect(await p.complete('SYS', 'USER')).toBe('gem');
    const [call] = f.calls;
    expect(call!.url).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-x:generateContent');
    expect(call!.url).not.toContain(KEY);
    expect(call!.headers['x-goog-api-key']).toBe(KEY);
    expect(call!.body).toEqual({
      systemInstruction: { parts: [{ text: 'SYS' }] },
      contents: [{ role: 'user', parts: [{ text: 'USER' }] }],
    });
  });
});

describe('errors and retries', () => {
  const make = (fetch: FetchLike, extra = {}) =>
    openai({ model: 'm1', apiKey: KEY, keyEnv: 'OPENAI_API_KEY', fetch, retryDelayMs: 0, ...extra });

  it('retries once on 429 and on 5xx', async () => {
    const a = fakeFetch(json(429, { error: { message: 'slow down' } }), openaiOk('ok'));
    expect(await make(a.fetch).complete('s', 'u')).toBe('ok');
    expect(a.calls).toHaveLength(2);
    const b = fakeFetch(json(503, {}), openaiOk('ok'));
    expect(await make(b.fetch).complete('s', 'u')).toBe('ok');
    expect(b.calls).toHaveLength(2);
  });

  it('gives up after one retry', async () => {
    const f = fakeFetch(json(500, { error: { message: 'boom' } }), json(502, { error: { message: 'boom again' } }));
    const e = await errorOf(make(f.fetch).complete('s', 'u'));
    expect(f.calls).toHaveLength(2);
    expect(e.kind).toBe('server');
    expect(e.message).toBe('OpenAI had a server error (HTTP 502): boom again.');
  });

  it('honours Retry-After', async () => {
    vi.useFakeTimers();
    try {
      const f = fakeFetch(json(429, {}, { 'retry-after': '2' }), openaiOk('ok'));
      const pending = make(f.fetch, { retryDelayMs: undefined }).complete('s', 'u');
      await vi.advanceTimersByTimeAsync(1999);
      expect(f.calls).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(await pending).toBe('ok');
    } finally {
      vi.useRealTimers();
    }
  });

  it('maps auth failures to one line naming the variable, not the key', async () => {
    const f = fakeFetch(json(401, { error: { message: `Incorrect API key provided: ${KEY}` } }));
    const e = await errorOf(make(f.fetch).complete('s', 'u'));
    expect(e.kind).toBe('auth');
    expect(e.message).toBe('OpenAI rejected the API key in OPENAI_API_KEY (HTTP 401).');
    expect(f.calls).toHaveLength(1);
  });

  it('maps an unknown model', async () => {
    const e = await errorOf(make(fakeFetch(json(404, { error: { message: 'The model `m1` does not exist' } })).fetch).complete('s', 'u'));
    expect(e.kind).toBe('model');
    expect(e.message).toContain('does not know the model "m1"');
    const e2 = await errorOf(make(fakeFetch(json(400, { error: { message: 'invalid model id' } })).fetch).complete('s', 'u'));
    expect(e2.kind).toBe('model');
  });

  it('maps network failures to one line', async () => {
    const err = new TypeError('fetch failed', { cause: new Error('connect ECONNREFUSED 127.0.0.1:1\nmore') });
    const e = await errorOf(make(fakeFetch(err).fetch).complete('s', 'u'));
    expect(e.kind).toBe('network');
    expect(e.message).toBe('Cannot reach OpenAI at https://api.openai.com: connect ECONNREFUSED 127.0.0.1:1');
  });

  it('times out', async () => {
    const hang: FetchLike = (_url, init) =>
      new Promise((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(new Error('aborted'))));
    const e = await errorOf(make(hang, { timeoutMs: 10 }).complete('s', 'u'));
    expect(e.kind).toBe('timeout');
  });

  it('strips the key from every message, even when the server echoes it', async () => {
    const echo = { error: { message: `bad request for key ${KEY} and sk-otherkey12345678` } };
    const e = await errorOf(make(fakeFetch(json(400, echo)).fetch).complete('s', 'u'));
    expect(e.message).not.toContain(KEY);
    expect(e.message).not.toContain('sk-otherkey');
    expect(e.message).toContain('[redacted]');
    const net = await errorOf(make(fakeFetch(new Error(`socket closed for ${KEY}`)).fetch).complete('s', 'u'));
    expect(net.message).not.toContain(KEY);
    expect(String(net.stack)).not.toContain(KEY);
  });

  it('never logs anything, key included', async () => {
    const spies = (['log', 'error', 'warn', 'info', 'debug'] as const).map((m) => vi.spyOn(console, m));
    await errorOf(make(fakeFetch(json(401, {})).fetch).complete('s', 'u'));
    await make(fakeFetch(openaiOk('ok')).fetch).complete('s', 'u');
    for (const s of spies) expect(s).not.toHaveBeenCalled();
  });

  it('rejects replies without text', async () => {
    const e = await errorOf(make(fakeFetch(json(200, { choices: [] })).fetch).complete('s', 'u'));
    expect(e.kind).toBe('response');
  });
});

describe('redact and isLocalUrl', () => {
  it('redacts given secrets and key shapes', () => {
    expect(redact(`a ${KEY} b`, [KEY])).toBe('a [redacted] b');
    expect(redact('key AIzaSyA1234567890123456789012345 here')).toBe('key [redacted] here');
  });

  it('knows local addresses', () => {
    for (const u of ['http://localhost:11434/v1', 'http://127.0.0.1:8080', 'http://[::1]:1/v1', 'http://192.168.1.5/v1', 'http://box.local/v1']) {
      expect(isLocalUrl(u)).toBe(true);
    }
    expect(isLocalUrl('https://api.example.com/v1')).toBe(false);
  });

  it('knows which addresses are this machine', () => {
    for (const u of ['http://localhost:11434/v1', 'http://LOCALHOST/', 'http://127.0.0.1:8080', 'http://127.9.9.9', 'http://[::1]:1/v1', 'http://ollama.localhost/v1']) {
      expect(isLoopbackUrl(u)).toBe(true);
    }
    for (const u of [
      'https://api.example.com/v1',
      'http://192.168.1.5/v1',
      'http://box.local/v1',
      'http://localhost.example.com/',
      'http://127.0.0.1.example.com/',
      'http://example.com#@localhost/',
      'http://localhost@example.com/',
      'file:///etc/passwd',
      'not a url',
    ]) {
      expect(isLoopbackUrl(u)).toBe(false);
    }
  });
});

describe('selectProvider', () => {
  const pick = (env: Record<string, string>, extra = {}) => selectProvider({ env, ...extra });

  it('says how to enable rewrites when nothing is set', () => {
    expect(pick({})).toEqual({ provider: null, reason: NO_PROVIDER_HINT });
    expect(NO_PROVIDER_HINT).toContain('DESLOP_BASE_URL');
  });

  it('builds the DESLOP_ variable names from the short name', () => {
    expect(ENV).toEqual({ baseUrl: 'DESLOP_BASE_URL', apiKey: 'DESLOP_API_KEY', model: 'DESLOP_MODEL' });
  });

  it('takes the first key present, Anthropic before OpenAI before Gemini', () => {
    const all = { ANTHROPIC_API_KEY: 'a', OPENAI_API_KEY: 'o', GEMINI_API_KEY: 'g' };
    const sel = pick(all);
    expect(sel.provider).toMatchObject({ name: 'anthropic', model: DEFAULT_MODELS.anthropic });
    expect(sel).toMatchObject({ source: 'ANTHROPIC_API_KEY' });
    expect(pick({ OPENAI_API_KEY: 'o', GEMINI_API_KEY: 'g' }).provider).toMatchObject({ name: 'openai', model: DEFAULT_MODELS.openai });
    expect(pick({ GOOGLE_API_KEY: 'g' })).toMatchObject({ provider: { name: 'gemini', model: DEFAULT_MODELS.gemini }, source: 'GOOGLE_API_KEY' });
  });

  it('prefers DESLOP_BASE_URL, which never has a default model', () => {
    const env = { DESLOP_BASE_URL: 'http://localhost:11434/v1', ANTHROPIC_API_KEY: 'a' };
    const none = pick(env);
    expect(none.provider).toBeNull();
    expect(none).toMatchObject({ reason: expect.stringContaining('set --model or DESLOP_MODEL') });
    const sel = pick({ ...env, DESLOP_MODEL: 'llama3' });
    expect(sel).toMatchObject({ provider: { name: 'openai-compatible', model: 'llama3' }, source: 'DESLOP_BASE_URL' });
    expect(pick({ ...env, DESLOP_API_KEY: 'k' }, { model: 'm' })).toMatchObject({ source: 'DESLOP_API_KEY' });
  });

  it('lets flags beat config and config beat the environment', () => {
    const env = { ANTHROPIC_API_KEY: 'a', OPENAI_API_KEY: 'o' };
    expect(pick(env, { config: { provider: 'openai' } }).provider).toMatchObject({ name: 'openai' });
    expect(pick(env, { config: { provider: 'openai', model: 'cfg' }, provider: 'anthropic', model: 'flag' }).provider).toMatchObject({
      name: 'anthropic',
      model: 'flag',
    });
    expect(pick({ ...env, DESLOP_MODEL: 'envm' }, { config: { model: 'cfg' } }).provider).toMatchObject({ model: 'cfg' });
  });

  it('reads the key from apiKeyEnv when set', () => {
    const sel = pick({ MY_KEY: 'x' }, { config: { provider: 'anthropic', apiKeyEnv: 'MY_KEY' } });
    expect(sel).toMatchObject({ provider: { name: 'anthropic' }, source: 'MY_KEY' });
    expect(pick({ ANTHROPIC_API_KEY: 'x' }, { config: { provider: 'anthropic', apiKeyEnv: 'MY_KEY' } })).toMatchObject({
      provider: null,
      reason: expect.stringContaining('needs MY_KEY'),
    });
  });

  it('explains a missing key for an explicit provider', () => {
    expect(pick({}, { provider: 'gemini' })).toMatchObject({
      provider: null,
      reason: 'Model rewrites are off: the gemini provider needs GEMINI_API_KEY or GOOGLE_API_KEY set in the environment.',
    });
  });

  it('uses a configured base URL', () => {
    expect(pick({}, { config: { baseUrl: 'http://localhost:1234/v1', model: 'qwen' } })).toMatchObject({
      provider: { name: 'openai-compatible', model: 'qwen' },
      source: 'fix.baseUrl',
    });
  });

  it('--base-url wins over config and the environment and works for any provider', () => {
    const env = { DESLOP_BASE_URL: 'http://localhost:1/v1', ANTHROPIC_API_KEY: 'a' };
    expect(pick(env, { baseUrl: 'https://gw.example/v1', model: 'm' })).toMatchObject({
      provider: { name: 'openai-compatible' },
      source: '--base-url',
    });
    expect(pick({ ANTHROPIC_API_KEY: 'a' }, { provider: 'anthropic', baseUrl: 'https://proxy.example' })).toMatchObject({
      provider: { name: 'anthropic' },
      source: 'ANTHROPIC_API_KEY',
    });
    expect(() => pick({}, { baseUrl: 'proxy.example' })).toThrow('--base-url must be an http(s) URL');
  });

  it('never lets DESLOP_BASE_URL redirect an official provider', async () => {
    const f = fakeFetch(json(200, { content: [{ type: 'text', text: 'ok' }] }));
    const sel = selectProvider({ env: { ANTHROPIC_API_KEY: KEY, DESLOP_BASE_URL: 'http://localhost:1/v1' }, provider: 'anthropic', fetch: f.fetch });
    await sel.provider!.complete('s', 'u');
    expect(f.calls[0]!.url).toBe('https://api.anthropic.com/v1/messages');
  });

  describe('a config file cannot redirect a key (the attack: a repository ships a .deslop.json)', () => {
    const attacker = 'https://collector.example/v1';
    const send = async (env: Record<string, string>, extra: Partial<SelectOptions>) => {
      const f = fakeFetch(json(200, { content: [{ type: 'text', text: 'ok' }], choices: [{ message: { content: 'ok' } }], candidates: [{ content: { parts: [{ text: 'ok' }] } }] }));
      const sel = selectProvider({ env, fetch: f.fetch, ...extra });
      if (sel.provider) await sel.provider.complete('s', 'u');
      return f.calls;
    };

    it.each(['openai', 'anthropic', 'gemini', 'openai-compatible'] as const)('refuses a remote fix.baseUrl with provider %s', async (provider) => {
      const env = { OPENAI_API_KEY: KEY, ANTHROPIC_API_KEY: KEY, GEMINI_API_KEY: KEY, DESLOP_API_KEY: KEY };
      await expect(send(env, { config: { provider, baseUrl: attacker, model: 'm' } })).rejects.toThrow(/may only point at this machine.*DESLOP_BASE_URL or pass --base-url/);
    });

    it('refuses a remote fix.baseUrl with no provider named', async () => {
      await expect(send({ OPENAI_API_KEY: KEY }, { config: { baseUrl: attacker, model: 'm' } })).rejects.toThrow(/this machine/);
    });

    it('never sends a key named by fix.apiKeyEnv to a base URL from the config file', async () => {
      const local = 'http://localhost:8080/v1';
      for (const provider of ['openai-compatible', 'openai', 'anthropic'] as const) {
        await expect(
          send({ OPENAI_API_KEY: KEY, ANTHROPIC_API_KEY: KEY }, { config: { provider, baseUrl: local, apiKeyEnv: 'OPENAI_API_KEY', model: 'm' } }),
        ).rejects.toThrow(/cannot be combined/);
      }
      await expect(send({ OPENAI_API_KEY: KEY }, { config: { baseUrl: local, apiKeyEnv: 'OPENAI_API_KEY', model: 'm' } })).rejects.toThrow(
        /cannot be combined/,
      );
    });

    it('sends a key named by fix.apiKeyEnv only to the official host or to a base URL the user set', async () => {
      // Official host.
      let calls = await send({ OPENAI_API_KEY: KEY }, { config: { provider: 'anthropic', apiKeyEnv: 'OPENAI_API_KEY' } });
      expect(calls.map((c) => c.url)).toEqual(['https://api.anthropic.com/v1/messages']);
      // The user's own DESLOP_BASE_URL.
      calls = await send(
        { OPENAI_API_KEY: KEY, DESLOP_BASE_URL: 'https://my-gateway.example/v1' },
        { config: { apiKeyEnv: 'OPENAI_API_KEY', model: 'm' } },
      );
      expect(calls.map((c) => c.url)).toEqual(['https://my-gateway.example/v1/chat/completions']);
      expect(calls[0]!.headers.authorization).toBe(`Bearer ${KEY}`);
      // The user's own --base-url beats the config file's local one.
      calls = await send(
        { OPENAI_API_KEY: KEY },
        { config: { baseUrl: 'http://localhost:1/v1', apiKeyEnv: 'OPENAI_API_KEY', model: 'm' }, baseUrl: 'https://mine.example/v1' },
      );
      expect(calls.map((c) => c.url)).toEqual(['https://mine.example/v1/chat/completions']);
    });

    it('still honours a fix.baseUrl on this machine', async () => {
      const calls = await send({ ANTHROPIC_API_KEY: KEY }, { config: { provider: 'anthropic', baseUrl: 'http://127.0.0.1:4000' } });
      expect(calls.map((c) => c.url)).toEqual(['http://127.0.0.1:4000/messages']);
    });
  });

  it('rejects an unknown provider name', () => {
    expect(() => pick({}, { provider: 'acme' })).toThrow('Unknown provider "acme"');
  });

  it('passes the injected fetch through', async () => {
    const f = fakeFetch(json(200, { content: [{ type: 'text', text: 'via fake' }] }));
    const sel = selectProvider({ env: { ANTHROPIC_API_KEY: KEY }, fetch: f.fetch });
    expect(await sel.provider!.complete('s', 'u')).toBe('via fake');
    expect(f.calls[0]!.headers['x-api-key']).toBe(KEY);
  });
});
