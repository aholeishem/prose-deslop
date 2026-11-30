import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { run } from '../../src/cli/main.js';
import { answer } from '../fix/helpers.js';

vi.mock('../../src/rules/index.js', async () => {
  const fake = await import('../engine/fake-rules.js');
  return { builtinRules: [fake.wordRule, fake.errorRule] };
});

/** A local server speaking the OpenAI chat-completions shape, as Ollama does. */
const seen: { path: string; auth?: string; model: string }[] = [];
const server = createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => (raw += c));
  req.on('end', () => {
    const body = JSON.parse(raw) as { model: string; messages: { role: string; content: string }[] };
    seen.push({ path: req.url ?? '', auth: req.headers.authorization, model: body.model });
    const content = answer(body.messages[1]!.content, (t) => t.replaceAll('landscape', 'terrain'));
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }] }));
  });
});

let dir: string;
let baseUrl: string;
beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
  dir = await mkdtemp(path.join(tmpdir(), 'deslop-e2e-'));
});
afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
  await rm(dir, { recursive: true, force: true });
});

describe('end to end with a local OpenAI-compatible server', () => {
  it('rewrites the file through real HTTP with no API key', async () => {
    const file = path.join(dir, 'post.md');
    await writeFile(file, 'We delve in.\n\nThe landscape of 2026 at [docs](https://a.io).\n');
    const r = await run(['--fix', 'post.md'], {
      cwd: dir,
      isTTY: false,
      env: { DESLOP_BASE_URL: baseUrl, DESLOP_MODEL: 'llama3.3' },
    });
    expect(r.stderr).toBe('');
    expect(r.code).toBe(0);
    expect(await readFile(file, 'utf8')).toBe('We dig in.\n\nThe terrain of 2026 at [docs](https://a.io).\n');
    expect(seen).toEqual([{ path: '/v1/chat/completions', auth: undefined, model: 'llama3.3' }]);
    expect(r.stdout).toContain('rewrote 1 passage with openai-compatible llama3.3 (DESLOP_BASE_URL); kept the number and the link');
    const log = (await readFile(path.join(dir, '.deslop', 'feedback.jsonl'), 'utf8')).trim().split('\n');
    expect(log).toHaveLength(1);
  });
});
