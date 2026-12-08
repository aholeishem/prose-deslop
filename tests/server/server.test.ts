import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyRewrites, ProviderError } from '../../src/fix/index.js';
import type { Provider } from '../../src/fix/index.js';
import { createApi, type ServerOptions } from '../../src/server/http.js';
import { ask, replacementsBetween, rewrite } from '../../src/server/rewrite.js';
import { answer, passagesIn } from '../fix/helpers.js';

vi.mock('../../src/rules/index.js', async () => {
  const fake = await import('../engine/fake-rules.js');
  return { builtinRules: [fake.wordRule, fake.errorRule] };
});

function provider(fn: (user: string) => string | Promise<string>): Provider {
  return { name: 'openai', model: 'fake', async complete(_s, user) { return fn(user); } };
}
const terrain = provider((user) => answer(user, (t) => t.replace('landscape', 'terrain')));

const TEXT = 'Intro with 3 cats. The landscape is vast for Acme.\n\nWe delve here.\n\nAnother landscape at 10%.\n';

const QUESTIONS = JSON.stringify([
  { id: 1, question: 'Which landscape do you mean?' },
  { id: 2, question: 'Not a question.' },
  { id: 9, question: 'About no passage?' },
]);
/**
 * Answers the ask step with QUESTIONS, and rewrites passage 1 as `answered`
 * when it comes with the writer's answer; other passages get "terrain".
 */
function asking(answered = 'The Gobi desert, 40% of it, is vast for Acme.'): Provider {
  return provider((user) => {
    if (user.includes('Choose from ids')) return QUESTIONS;
    const withAnswer = new Set(passagesIn(user).filter((p) => hasAnswer(user, p.id)).map((p) => p.id));
    return answer(user, (t, id) => (withAnswer.has(id) ? answered : t.replace('landscape', 'terrain')));
  });
}
function hasAnswer(user: string, id: number): boolean {
  const block = user.split(/\n\n(?=Passage \d+\n)/).find((b) => b.startsWith(`Passage ${id}\n`)) ?? '';
  return block.includes("The writer's answer:");
}
const GOBI = { id: 1, question: 'Which landscape do you mean?', answer: 'The Gobi desert, about 40 percent of it.' };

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

describe('ask', () => {
  it('returns the usable questions with their passages and the score', async () => {
    const out = await ask(TEXT, { provider: asking() });
    expect(out.questions).toEqual([{ id: 1, question: 'Which landscape do you mean?', passage: 'The landscape is vast for Acme.' }]);
    expect(out.before.score).toBeGreaterThan(0);
  });

  it('returns no questions, without calling the model, when nothing qualifies', async () => {
    const complete = vi.fn(async () => QUESTIONS);
    const out = await ask('We delve here. Plain words.', { provider: { name: 'openai', model: 'fake', complete } });
    expect(out.questions).toEqual([]);
    expect(complete).not.toHaveBeenCalled();
  });

  it('returns no questions when the model gives none worth asking', async () => {
    const out = await ask(TEXT, { provider: provider(() => 'Nothing to ask here.') });
    expect(out.questions).toEqual([]);
  });
});

describe('rewrite with answers', () => {
  it('uses the answer for its passage and the plain rewrite elsewhere', async () => {
    const out = await rewrite(TEXT, { provider: asking(), answers: new Map([[1, GOBI]]) });
    expect(out.text).toBe('Intro with 3 cats. The Gobi desert, 40% of it, is vast for Acme.\n\nWe dig here.\n\nAnother terrain at 10%.\n');
    expect(out.rewritten).toBe(2);
  });

  it('keeps the passage when the rewrite invents a fact', async () => {
    const out = await rewrite(TEXT, { provider: asking('The Gobi desert, 70% of it, is vast for Acme.'), answers: new Map([[1, GOBI]]) });
    expect(out.text).toContain('The landscape is vast for Acme.');
    expect(out.text).not.toContain('70%');
    expect(out.rewritten).toBe(1);
    expect(out.kept).toBe(1);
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

  it('asks', async () => {
    const call = await start({ provider: asking() });
    const res = await call('/v1/ask', post({ text: TEXT }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.questions).toEqual([{ id: 1, question: 'Which landscape do you mean?', passage: 'The landscape is vast for Acme.' }]);
    expect(body.before).toEqual({ score: expect.any(Number), band: expect.any(String) });
  });

  it('asks nothing, with a 200, when nothing qualifies', async () => {
    const call = await start({ provider: asking() });
    const res = await call('/v1/ask', post({ text: 'Plain words only.' }));
    expect(res.status).toBe(200);
    expect((await res.json()).questions).toEqual([]);
  });

  it('rejects bad input to /v1/ask', async () => {
    const call = await start({ provider: asking(), maxChars: 50 });
    expect((await call('/v1/ask', post({}))).status).toBe(400);
    expect((await call('/v1/ask', post({ text: '  ' }))).status).toBe(400);
    expect((await call('/v1/ask', post({ text: 'x'.repeat(51) }))).status).toBe(413);
    expect((await call('/v1/ask', post({ text: 'hi', lang: 'not a lang' }))).status).toBe(400);
    expect((await call('/v1/ask', { method: 'POST', body: '{' })).status).toBe(400);
    expect((await call('/v1/ask')).status).toBe(405);
  });

  it('rewrites with answers', async () => {
    const call = await start({ provider: asking() });
    const res = await call('/v1/rewrite', post({ text: TEXT, answers: [GOBI, { id: 42, question: 'Who?', answer: 'Nobody.' }] }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.text).toContain('The Gobi desert, 40% of it, is vast for Acme.');
    expect(applyRewrites(TEXT, body.replacements)).toBe(body.text);
  });

  it('rejects a rewrite with answers that invents a number', async () => {
    const call = await start({ provider: asking('The Gobi desert, 70% of it, is vast for Acme.') });
    const body = await (await call('/v1/rewrite', post({ text: TEXT, answers: [GOBI] }))).json();
    expect(body.text).toContain('The landscape is vast for Acme.');
    expect(body.text).not.toContain('70%');
  });

  it('checks the shape of answers', async () => {
    const call = await start({ provider: asking() });
    const status = async (answers: unknown) => (await call('/v1/rewrite', post({ text: TEXT, answers }))).status;
    const ok = { id: 1, question: 'Which?', answer: 'This one.' };
    expect(await status([ok])).toBe(200);
    expect(await status([])).toBe(200);
    expect(await status('not a list')).toBe(400);
    expect(await status({ 0: ok })).toBe(400);
    expect(await status([ok, ok, ok, ok])).toBe(400);
    expect(await status([{ ...ok, id: 1.5 }])).toBe(400);
    expect(await status([{ ...ok, id: '1' }])).toBe(400);
    expect(await status([{ ...ok, question: '' }])).toBe(400);
    expect(await status([{ ...ok, question: 'q'.repeat(301) }])).toBe(400);
    expect(await status([{ ...ok, answer: '   ' }])).toBe(400);
    expect(await status([{ ...ok, answer: 'a'.repeat(501) }])).toBe(400);
    expect(await status([{ id: 1, question: 'Which?' }])).toBe(400);
    expect(await status([null])).toBe(400);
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
