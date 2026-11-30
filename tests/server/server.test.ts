import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyRewrites, ProviderError } from '../../src/fix/index.js';
import type { Provider } from '../../src/fix/index.js';
import { createApi, type ServerOptions } from '../../src/server/http.js';
import { replacementsBetween, rewrite } from '../../src/server/rewrite.js';
import { answer } from '../fix/helpers.js';

vi.mock('../../src/rules/index.js', async () => {
  const fake = await import('../engine/fake-rules.js');
  return { builtinRules: [fake.wordRule, fake.errorRule] };
});

function provider(fn: (user: string) => string | Promise<string>): Provider {
  return { name: 'openai', model: 'fake', async complete(_s, user) { return fn(user); } };
}
const terrain = provider((user) => answer(user, (t) => t.replace('landscape', 'terrain')));

const TEXT = 'Intro with 3 cats. The landscape is vast for Acme.\n\nWe delve here.\n\nAnother landscape at 10%.\n';

describe('replacementsBetween', () => {
  it('gives edits that rebuild the new text from the old', () => {
    const cases: [string, string][] = [
      ['a b c', 'a x c'],
      ['The landscape is vast.', 'The terrain is wide.'],
      ['keep all', 'keep all'],
      ['one two', 'one two three'],
      ['drop this word', 'drop word'],
    ];
    for (const [a, b] of cases) expect(applyRewrites(a, replacementsBetween(a, b))).toBe(b);
  });
});

describe('rewrite', () => {
  it('applies deterministic fixes and passing model rewrites, with edits against the input', async () => {
    const out = await rewrite(TEXT, { provider: terrain });
    expect(out.text).toBe('Intro with 3 cats. The terrain is vast for Acme.\n\nWe dig here.\n\nAnother terrain at 10%.\n');
    expect(applyRewrites(TEXT, out.replacements)).toBe(out.text);
    expect(out.after.score).toBeLessThan(out.before.score);
    expect(out.rewritten).toBe(2);
    expect(out.kept).toBe(0);
  });
});

describe('the API', () => {
  let close: (() => void) | undefined;
  afterEach(() => close?.());

  async function start(options: Partial<ServerOptions> = {}) {
    const server = createApi({ provider: terrain, log: () => {}, ...options });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    close = () => server.close();
    const { port } = server.address() as AddressInfo;
    return (path: string, init?: RequestInit) => fetch(`http://127.0.0.1:${port}${path}`, init);
  }
  const post = (body: unknown, headers: Record<string, string> = {}): RequestInit => ({
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });

  it('rewrites', async () => {
    const call = await start();
    const res = await call('/v1/rewrite', post({ text: TEXT }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.text).toContain('terrain');
    expect(applyRewrites(TEXT, body.replacements)).toBe(body.text);
  });

  it('answers the health check', async () => {
    const call = await start();
    expect(await (await call('/healthz')).text()).toBe('ok');
  });

  it('checks tokens when it has any', async () => {
    const call = await start({ tokens: ['secret'] });
    expect((await call('/v1/rewrite', post({ text: TEXT }))).status).toBe(401);
    expect((await call('/v1/rewrite', post({ text: TEXT }, { authorization: 'Bearer nope' }))).status).toBe(401);
    expect((await call('/v1/rewrite', post({ text: TEXT }, { authorization: 'Bearer secret' }))).status).toBe(200);
  });

  it('allows only the listed origins', async () => {
    const call = await start({ origins: ['chrome-extension://good'] });
    const bad = await call('/v1/rewrite', post({ text: TEXT }, { origin: 'https://evil.example' }));
    expect(bad.status).toBe(403);
    const good = await call('/v1/rewrite', post({ text: TEXT }, { origin: 'chrome-extension://good' }));
    expect(good.status).toBe(200);
    expect(good.headers.get('access-control-allow-origin')).toBe('chrome-extension://good');
  });

  it('rejects bad input', async () => {
    const call = await start({ maxChars: 50 });
    expect((await call('/v1/rewrite', post({}))).status).toBe(400);
    expect((await call('/v1/rewrite', post({ text: 'x'.repeat(51) }))).status).toBe(413);
    expect((await call('/v1/rewrite', { method: 'POST', body: '{' })).status).toBe(400);
    expect((await call('/v1/rewrite', post({ text: 'hi', lang: 'not a lang' }))).status).toBe(400);
    expect((await call('/nope')).status).toBe(404);
  });

  it('limits rewrites per minute', async () => {
    const call = await start({ perMinute: 2 });
    expect((await call('/v1/rewrite', post({ text: TEXT }))).status).toBe(200);
    expect((await call('/v1/rewrite', post({ text: TEXT }))).status).toBe(200);
    expect((await call('/v1/rewrite', post({ text: TEXT }))).status).toBe(429);
  });

  it('hides provider details behind a generic error', async () => {
    const call = await start({ provider: provider(() => { throw new ProviderError('auth', 'bad key sk-abc'); }) });
    const res = await call('/v1/rewrite', post({ text: TEXT }));
    expect(res.status).toBe(502);
    const body = await res.json();
    expect(body.error).toBe('model');
    expect(JSON.stringify(body)).not.toContain('sk-');
  });
});
