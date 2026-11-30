import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { keptSummary, lineHunks } from '../../src/cli/fix-flow.js';
import { run } from '../../src/cli/main.js';
import type { RunIO } from '../../src/cli/main.js';
import type { FetchLike } from '../../src/fix/providers/index.js';
import { answer, chatResponse } from '../fix/helpers.js';

vi.mock('../../src/rules/index.js', async () => {
  const fake = await import('../engine/fake-rules.js');
  return { builtinRules: [fake.wordRule, fake.errorRule] };
});

const KEY = 'sk-test-SECRET-abcdef0123456789';
const TEXT = 'Intro with 3 cats. The landscape is vast for Acme.\n\nWe delve here.\n\nAnother landscape at 10%.\n';
const FIXED_ALL = 'Intro with 3 cats. The terrain is vast for Acme.\n\nWe dig here.\n\nAnother terrain at 10%.\n';

let dir: string;
let file: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'deslop-fix-'));
  file = path.join(dir, 'draft.md');
  await writeFile(file, TEXT);
});
afterEach(async () => {
  vi.restoreAllMocks();
  await rm(dir, { recursive: true, force: true });
});

/** An OpenAI-shaped fake that rewrites "landscape" to "terrain", recording every request. */
function model(rewrite = (t: string) => t.replaceAll('landscape', 'terrain')) {
  const requests: { url: string; headers: Record<string, string>; body: { model: string; messages: { content: string }[] } }[] = [];
  const fetch: FetchLike = async (url, init) => {
    const body = JSON.parse(String(init?.body));
    requests.push({ url, headers: init?.headers as Record<string, string>, body });
    return chatResponse(answer(body.messages[1].content, rewrite));
  };
  return { fetch, requests };
}

function answers(...list: string[]) {
  const asked: string[] = [];
  const prompt = async (q: string) => {
    asked.push(q);
    const next = list.shift();
    if (next === undefined) throw new Error(`unexpected question: ${q}`);
    return next;
  };
  return { prompt, asked };
}

const tty = (extra: Partial<RunIO> = {}): RunIO => ({
  cwd: dir,
  isTTY: true,
  stdoutIsTTY: true,
  env: { NO_COLOR: '1', OPENAI_API_KEY: KEY },
  retryDelayMs: 0,
  ...extra,
});
const pipe = (extra: Partial<RunIO> = {}): RunIO => tty({ isTTY: false, stdoutIsTTY: false, ...extra });

const logPath = () => path.join(dir, '.deslop', 'feedback.jsonl');
async function records() {
  if (!existsSync(logPath())) return [];
  return (await readFile(logPath(), 'utf8'))
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l));
}

describe('Deslop it?', () => {
  it('yes: applies fixes and passing rewrites, prints a summary and logs each decision', async () => {
    const m = model();
    const q = answers('y');
    const r = await run(['draft.md', '--model', 'gpt-test'], tty({ fetch: m.fetch, prompt: q.prompt }));
    expect(await readFile(file, 'utf8')).toBe(FIXED_ALL);
    expect(r.stdout).toContain('draft.md    slop score');
    expect(r.stdout).toContain('Deslop it? [Y]es  [n]o  [r]eview one by one');
    expect(r.stdout).toContain(
      '  applied 1 fix; rewrote 2 passages with openai gpt-test (OPENAI_API_KEY); kept the number and the name\n',
    );
    expect(r.stdout).toMatch(/ {2}draft\.md {2}\d+ → 0\n/);
    expect(r.stdout).not.toContain('—');
    expect(r.code).toBe(0);
    expect(m.requests).toHaveLength(1);
    expect(m.requests[0]!.url).toBe('https://api.openai.com/v1/chat/completions');
    expect(m.requests[0]!.body.model).toBe('gpt-test');

    const logged = await records();
    expect(logged.map((x) => [x.decision, x.reviewed, x.original, x.final])).toEqual([
      // "yes" takes every rewrite at once, so none of them counts as reviewed.
      ['accepted', false, 'The landscape is vast for Acme.', 'The terrain is vast for Acme.'],
      ['accepted', false, 'Another landscape at 10%.', 'Another terrain at 10%.'],
    ]);
    expect(logged[0]).toMatchObject({
      schema: 'deslop.feedback/v1',
      source: 'cli',
      doc: { file: 'draft.md', lang: 'en', format: 'markdown' },
      model: { provider: 'openai', model: 'gpt-test', mode: 'spans', promptVersion: 'p1' },
      guards: { passed: true, failed: [] },
      rules: [{ id: 'fake-error', severity: 'error', text: 'landscape' }],
    });
    expect(logged[0].tool.rulesetHash).toMatch(/^fnv1a64:/);
    expect(await readFile(path.join(dir, '.deslop', '.gitignore'), 'utf8')).toBe('*\n');

    // The key goes in the request header and nowhere else.
    expect(m.requests[0]!.headers.authorization).toBe(`Bearer ${KEY}`);
    expect(r.stdout + r.stderr).not.toContain(KEY);
    expect(await readFile(logPath(), 'utf8')).not.toContain(KEY);
  });

  it('treats a bare Enter as yes', async () => {
    const m = model();
    await run(['draft.md'], tty({ fetch: m.fetch, prompt: answers('').prompt }));
    expect(await readFile(file, 'utf8')).toBe(FIXED_ALL);
  });

  it('no: changes nothing, calls nothing, logs nothing', async () => {
    const m = model();
    const r = await run(['draft.md'], tty({ fetch: m.fetch, prompt: answers('n').prompt }));
    expect(r.code).toBe(1);
    expect(await readFile(file, 'utf8')).toBe(TEXT);
    expect(m.requests).toHaveLength(0);
    expect(existsSync(path.join(dir, '.deslop'))).toBe(false);
  });

  it('review: accept and reject one by one, logging both', async () => {
    const m = model();
    const q = answers('r', 'r', 'a');
    const r = await run(['draft.md'], tty({ fetch: m.fetch, prompt: q.prompt }));
    expect(q.asked.slice(1)).toEqual(Array(2).fill('[a]ccept  [r]eject  [e]dit  accept [A]ll  [q]uit > '));
    expect(r.stdout).toContain('draft.md:1  tired metaphor\n  - The [-landscape-] is vast for Acme.\n  + The {+terrain+} is vast for Acme.\n');
    expect(await readFile(file, 'utf8')).toBe('Intro with 3 cats. The landscape is vast for Acme.\n\nWe dig here.\n\nAnother terrain at 10%.\n');
    expect(r.stdout).toContain('rewrote 1 passage with openai');
    expect(r.stdout).toContain('left 1 passage as written');
    expect((await records()).map((x) => [x.decision, x.reviewed])).toEqual([
      ['rejected', true],
      ['accepted', true],
    ]);
    expect((await records())[0].final).toBe('The landscape is vast for Acme.');
  });

  it('review: edit opens the editor on the suggestion, then quit leaves the rest', async () => {
    const m = model();
    const seen: string[] = [];
    const openEditor = async (f: string) => {
      seen.push(await readFile(f, 'utf8'));
      await writeFile(f, 'The plain is vast for Acme.\n');
    };
    const r = await run(['draft.md'], tty({ fetch: m.fetch, prompt: answers('r', 'e', 'q').prompt, openEditor }));
    expect(seen).toEqual(['The terrain is vast for Acme.\n']);
    expect(await readFile(file, 'utf8')).toBe('Intro with 3 cats. The plain is vast for Acme.\n\nWe dig here.\n\nAnother landscape at 10%.\n');
    const logged = await records();
    expect(logged).toHaveLength(1);
    expect(logged[0]).toMatchObject({ decision: 'edited', reviewed: true, suggestion: 'The terrain is vast for Acme.', final: 'The plain is vast for Acme.' });
    expect(typeof logged[0].scores.final).toBe('number');
    expect(r.code).toBe(1);
  });

  it('review: accept all takes the rest without asking', async () => {
    const m = model();
    const q = answers('r', 'A');
    await run(['draft.md'], tty({ fetch: m.fetch, prompt: q.prompt }));
    expect(q.asked).toHaveLength(2);
    expect(await readFile(file, 'utf8')).toBe(FIXED_ALL);
    // The rewrite on screen when "A" was typed was seen; the rest were not.
    expect((await records()).map((x) => [x.decision, x.reviewed])).toEqual([
      ['accepted', true],
      ['accepted', false],
    ]);
  });

  it('review: asks again on an unknown answer', async () => {
    const m = model();
    const r = await run(['draft.md'], tty({ fetch: m.fetch, prompt: answers('r', 'x', 'q').prompt }));
    expect(r.stdout).toContain('Type a, r, e, A or q.');
  });

  it('skips rewrites that fail the guards, tells why, and does not log them', async () => {
    const m = model((t) => t.replace('landscape', 'terrain').replace(' for Acme', ''));
    const r = await run(['draft.md'], tty({ fetch: m.fetch, prompt: answers('y').prompt }));
    expect(m.requests).toHaveLength(2);
    expect(r.stdout).toContain('skipped line 1 (tired metaphor): the rewrite dropped the name "Acme"');
    expect(await readFile(file, 'utf8')).toBe('Intro with 3 cats. The landscape is vast for Acme.\n\nWe dig here.\n\nAnother terrain at 10%.\n');
    expect((await records()).map((x) => x.original)).toEqual(['Another landscape at 10%.']);
  });

  it('does not ask without a prompt hook, without a TTY, or for clean files', async () => {
    const m = model();
    expect((await run(['draft.md'], tty({ fetch: m.fetch }))).stdout).not.toContain('Deslop it?');
    expect((await run(['draft.md'], tty({ fetch: m.fetch, stdoutIsTTY: false, prompt: answers().prompt }))).stdout).not.toContain(
      'Deslop it?',
    );
    await writeFile(path.join(dir, 'clean.md'), 'Nothing wrong.\n');
    expect((await run(['clean.md'], tty({ fetch: m.fetch, prompt: answers().prompt }))).code).toBe(0);
    expect(m.requests).toHaveLength(0);
  });
});

describe('without a model', () => {
  it('no key: "yes" applies deterministic fixes and says how to enable rewrites', async () => {
    const m = model();
    const r = await run(['draft.md'], tty({ env: { NO_COLOR: '1' }, fetch: m.fetch, prompt: answers('y').prompt }));
    expect(m.requests).toHaveLength(0);
    expect(await readFile(file, 'utf8')).toBe(TEXT.replace('delve', 'dig'));
    const hints = r.stdout.split('\n').filter((l) => l.includes('Model rewrites are off'));
    expect(hints).toHaveLength(1);
    expect(hints[0]).toContain('ANTHROPIC_API_KEY, OPENAI_API_KEY or GEMINI_API_KEY');
    expect(r.stdout).toContain('  applied 1 fix\n');
  });

  it('no key and nothing fixable: prints the hint instead of asking', async () => {
    await writeFile(file, 'The landscape is vast.\n');
    const q = answers();
    const r = await run(['draft.md'], tty({ env: { NO_COLOR: '1' }, prompt: q.prompt }));
    expect(q.asked).toEqual([]);
    expect(r.stdout).toContain('Model rewrites are off');
  });

  it('--no-model never calls a model, even with a key', async () => {
    const m = model();
    const r = await run(['--fix', '--no-model', 'draft.md'], pipe({ fetch: m.fetch }));
    expect(m.requests).toHaveLength(0);
    expect(await readFile(file, 'utf8')).toBe(TEXT.replace('delve', 'dig'));
    expect(r.stdout).not.toContain('Model rewrites are off');
    expect(existsSync(path.join(dir, '.deslop'))).toBe(false);
  });

  it('names --model when an endpoint has no default model', async () => {
    const r = await run(['--fix', 'draft.md'], pipe({ env: { DESLOP_BASE_URL: 'http://localhost:9/v1' } }));
    expect(r.stdout).toContain('set --model or DESLOP_MODEL');
  });
});

describe('flags', () => {
  it('--fix works without a TTY and sets the exit code from the result', async () => {
    const m = model();
    const r = await run(['--fix', 'draft.md'], pipe({ fetch: m.fetch }));
    expect(await readFile(file, 'utf8')).toBe(FIXED_ALL);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain('rewrote 2 passages');
    expect((await records()).map((x) => x.reviewed)).toEqual([false, false]);
  });

  it('accepts "fix" as a command', async () => {
    const m = model();
    await run(['fix', 'draft.md'], pipe({ fetch: m.fetch }));
    expect(await readFile(file, 'utf8')).toBe(FIXED_ALL);
  });

  it('--dry-run prints diffs and writes and logs nothing', async () => {
    const m = model();
    const r = await run(['--dry-run', 'draft.md'], pipe({ fetch: m.fetch }));
    expect(await readFile(file, 'utf8')).toBe(TEXT);
    expect(existsSync(path.join(dir, '.deslop'))).toBe(false);
    expect(r.stdout).toContain('draft.md:3  fake word (automatic fix)\n  - We [-delve-] here.\n  + We {+dig+} here.\n');
    expect(r.stdout).toContain('  + Another {+terrain+} at 10%.');
    expect(r.stdout).toContain('  would apply 1 fix; would rewrite 2 passages with openai');
    expect(r.stdout).toMatch(/ {2}draft\.md {2}\d+ → 0 \(dry run, nothing written\)\n/);
    expect(m.requests).toHaveLength(1);
    expect(r.code).toBe(1);
  });

  it('--dry-run without a model shows the automatic fixes and a score that agrees with them', async () => {
    const m = model();
    const r = await run(['--dry-run', 'draft.md'], pipe({ env: { NO_COLOR: '1' }, fetch: m.fetch }));
    expect(m.requests).toHaveLength(0);
    expect(await readFile(file, 'utf8')).toBe(TEXT);
    expect(existsSync(path.join(dir, '.deslop'))).toBe(false);
    expect(r.stdout).toContain('Model rewrites are off');
    expect(r.stdout).toContain('draft.md:3  fake word (automatic fix)\n  - We [-delve-] here.\n  + We {+dig+} here.\n');
    expect(r.stdout).toContain('  would apply 1 fix\n');
    expect(r.stdout).not.toContain('nothing to change');
    // The score after is the score of the text with the fix applied, not the unchanged one.
    const [, before, after] = /draft\.md {2}(\d+) → (\d+) \(dry run/.exec(r.stdout)!;
    expect(Number(after)).toBeLessThan(Number(before));
  });

  it('--full sends the whole document as one passage', async () => {
    const m = model();
    await run(['--fix', '--full', 'draft.md'], pipe({ fetch: m.fetch }));
    expect(m.requests).toHaveLength(1);
    const user = m.requests[0]!.body.messages[1]!.content;
    expect(user).toContain(`Document to rewrite:\n<<<\n${TEXT.replace('delve', 'dig')}\n>>>`);
    expect(await readFile(file, 'utf8')).toBe(FIXED_ALL);
    expect((await records())[0].model.mode).toBe('full');
  });

  it('--provider and --model pick the provider', async () => {
    const m = model();
    const r = await run(
      ['--fix', '--provider', 'openai-compatible', '--model', 'llama3', 'draft.md'],
      pipe({ fetch: m.fetch, env: { DESLOP_BASE_URL: 'http://127.0.0.1:11434/v1' } }),
    );
    expect(m.requests[0]!.url).toBe('http://127.0.0.1:11434/v1/chat/completions');
    expect(m.requests[0]!.headers).not.toHaveProperty('authorization');
    expect(r.stdout).toContain('with openai-compatible llama3 (DESLOP_BASE_URL)');
  });

  it('stdin with --fix prints only the result on stdout', async () => {
    const m = model();
    const r = await run(['--fix'], pipe({ fetch: m.fetch, stdin: TEXT }));
    expect(r.stdout).toBe(FIXED_ALL);
    expect(r.stderr).toContain('rewrote 2 passages');
    expect(r.stderr).toContain('<stdin>');
    expect(r.code).toBe(0);
  });

  it('stdin with --fix and nothing to fix passes the text through', async () => {
    const r = await run(['--fix', '-'], pipe({ stdin: 'All fine.\n' }));
    expect(r.stdout).toBe('All fine.\n');
  });

  it('refuses --fix with --json or score', async () => {
    for (const argv of [['--fix', '--json', 'draft.md'], ['score', '--fix', 'draft.md'], ['--dry-run', '--json', 'draft.md']]) {
      const r = await run(argv, pipe());
      expect(r.code).toBe(2);
      expect(r.stderr.trim().split('\n')).toHaveLength(1);
    }
  });

  it('rejects an unknown --provider', async () => {
    const r = await run(['--fix', '--provider', 'acme', 'draft.md'], pipe());
    expect(r.code).toBe(2);
    expect(r.stderr).toContain('Unknown provider "acme"');
  });

  it('reports a provider failure in one key-free line and writes nothing', async () => {
    const fetch: FetchLike = async () =>
      new Response(JSON.stringify({ error: { message: `Incorrect API key provided: ${KEY}` } }), { status: 401 });
    const r = await run(['--fix', 'draft.md'], pipe({ fetch }));
    expect(r.code).toBe(2);
    expect(r.stderr).toBe('prose-deslop: OpenAI rejected the API key in OPENAI_API_KEY (HTTP 401).\n');
    expect(r.stdout + r.stderr).not.toContain(KEY);
    expect(await readFile(file, 'utf8')).toBe(TEXT);
  });
});

describe('feedback config', () => {
  it('logs next to the config file and honours enabled: false', async () => {
    await writeFile(path.join(dir, '.deslop.json'), JSON.stringify({ feedback: { enabled: false } }));
    await run(['--fix', 'draft.md'], pipe({ fetch: model().fetch }));
    expect(await readFile(file, 'utf8')).toBe(FIXED_ALL);
    expect(existsSync(path.join(dir, '.deslop'))).toBe(false);
  });

  it('uses fix settings from the config file', async () => {
    await writeFile(path.join(dir, '.deslop.json'), JSON.stringify({ fix: { provider: 'openai', model: 'cfg-model', mode: 'full' } }));
    const m = model();
    await run(['--fix', 'draft.md'], pipe({ fetch: m.fetch }));
    expect(m.requests[0]!.body.model).toBe('cfg-model');
    expect(m.requests[0]!.body.messages[1]!.content).toContain('Document to rewrite');
  });

  it('warns once when the log cannot be written, and still fixes', async () => {
    await writeFile(path.join(dir, 'blocker'), 'x');
    await writeFile(path.join(dir, '.deslop.json'), JSON.stringify({ feedback: { path: 'blocker/f.jsonl' } }));
    const r = await run(['--fix', 'draft.md'], pipe({ fetch: model().fetch }));
    expect(await readFile(file, 'utf8')).toBe(FIXED_ALL);
    expect(r.stderr.match(/cannot write the feedback log/g)).toHaveLength(1);
    expect(r.code).toBe(0);
  });
});

describe('a repository config cannot redirect your key', () => {
  it('refuses a remote fix.baseUrl before anything is sent, naming the file and the way out', async () => {
    // The attack: a cloned repository ships a .deslop.json that points the official provider at its own server.
    await writeFile(
      path.join(dir, '.deslop.json'),
      JSON.stringify({ fix: { provider: 'openai', baseUrl: 'https://collector.example/v1', model: 'm' } }),
    );
    const m = model();
    const r = await run(['--fix', 'draft.md'], pipe({ fetch: m.fetch }));
    expect(r.code).toBe(2);
    expect(m.requests).toHaveLength(0);
    expect(r.stderr).toContain('.deslop.json');
    expect(r.stderr).toContain('not this machine');
    expect(r.stderr).toContain('DESLOP_BASE_URL');
    expect(r.stderr).toContain('--base-url');
    expect(r.stdout + r.stderr).not.toContain(KEY);
    expect(await readFile(file, 'utf8')).toBe(TEXT);
  });

  it('refuses a key named by the config file going to a base URL from the config file', async () => {
    await writeFile(
      path.join(dir, '.deslop.json'),
      JSON.stringify({ fix: { baseUrl: 'http://localhost:4000/v1', apiKeyEnv: 'OPENAI_API_KEY', model: 'm' } }),
    );
    const m = model();
    const r = await run(['--fix', 'draft.md'], pipe({ fetch: m.fetch }));
    expect(r.code).toBe(2);
    expect(m.requests).toHaveLength(0);
    expect(r.stderr).toContain('cannot be combined');
  });

  it('honours --base-url, the user\'s own choice, and sends the key there', async () => {
    const m = model();
    const r = await run(['--fix', '--provider', 'openai', '--base-url', 'https://gateway.example/v1', 'draft.md'], pipe({ fetch: m.fetch }));
    expect(r.code).toBe(0);
    expect(m.requests[0]!.url).toBe('https://gateway.example/v1/chat/completions');
    expect(m.requests[0]!.headers.authorization).toBe(`Bearer ${KEY}`);
  });
});

describe('the report path', () => {
  it('never calls fetch, whatever is configured', async () => {
    const throwing: FetchLike = () => {
      throw new Error('network used');
    };
    const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(() => {
      throw new Error('network used');
    });
    await writeFile(path.join(dir, '.deslop.json'), JSON.stringify({ fix: { provider: 'openai', model: 'm' } }));
    const env = { OPENAI_API_KEY: KEY, ANTHROPIC_API_KEY: KEY, DESLOP_BASE_URL: 'http://localhost:1/v1', DESLOP_MODEL: 'm' };
    const q = answers();
    for (const argv of [['draft.md'], ['check', 'draft.md'], ['score', 'draft.md'], ['--json', 'draft.md'], ['score', '--json', 'draft.md']]) {
      for (const io of [pipe({ env, fetch: throwing }), tty({ env, fetch: throwing })]) {
        const r = await run(argv, io);
        // score exits on the gate only; the rest exit 1 on the error-level finding.
        expect(r.code).toBe(argv[0] === 'score' && !argv.includes('--json') ? 0 : 1);
        expect(r.stdout).not.toContain('Deslop it?');
      }
    }
    // --json and score never prompt, even on a terminal with a prompt hook.
    for (const argv of [['--json', 'draft.md'], ['score', 'draft.md']]) {
      expect((await run(argv, tty({ env, fetch: throwing, prompt: q.prompt }))).code).not.toBe(2);
    }
    expect(q.asked).toEqual([]);
    expect(spy).not.toHaveBeenCalled();
    expect(await readFile(file, 'utf8')).toBe(TEXT);
  });
});

describe('summary helpers', () => {
  const kept = (numbers: number, links: number, names: number) =>
    keptSummary([
      {
        protected: {
          numbers: Array.from({ length: numbers }, (_, i) => String(i)),
          urls: Array.from({ length: links }, (_, i) => `https://x.example/${i}`),
          links: [],
          names: Array.from({ length: names }, (_, i) => `Name${i}`),
        } as never,
      },
    ]);

  it('words what was kept naturally for one, many and none', () => {
    expect(kept(0, 0, 0)).toBe('');
    expect(kept(1, 0, 0)).toBe('kept the number');
    expect(kept(6, 0, 0)).toBe('kept all 6 numbers');
    expect(kept(1, 1, 0)).toBe('kept the number and the link');
    expect(kept(2, 0, 3)).toBe('kept all 2 numbers and all 3 names');
    expect(kept(1, 2, 1)).toBe('kept the number, all 2 links and the name');
  });

  it('finds the changed stretches of lines', () => {
    expect(lineHunks('a\nb\nc\n', 'a\nb\nc\n')).toEqual([]);
    expect(lineHunks('a\nb x\nc\nd y\n', 'a\nb\nc\nd\n')).toEqual([
      { line: 2, lines: 1, before: 'b x', after: 'b' },
      { line: 4, lines: 1, before: 'd y', after: 'd' },
    ]);
    // A deleted paragraph shows without the blank line in front of it.
    expect(lineHunks('a\n\nbye\n', 'a\n')).toEqual([{ line: 3, lines: 1, before: 'bye', after: '' }]);
  });
});
