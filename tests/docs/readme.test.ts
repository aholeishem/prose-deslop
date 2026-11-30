import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { run } from '../../src/cli/main.js';
import { fences, readDoc } from './helpers.js';

const readme = readDoc('README.md');
const blocks = fences(readme);

/** Flags the help text lists, short and long. */
async function helpFlags(): Promise<Set<string>> {
  const { stdout, code } = await run(['--help']);
  expect(code).toBe(0);
  return new Set([...stdout.matchAll(/(?:^|[\s,])(--[a-z][a-z-]*|-[a-z])\b/gm)].map((m) => m[1]!));
}

/** Each `prose-deslop` or `npx prose-deslop` command in a shell line, split on pipes and `&&`, comments dropped. */
function commands(line: string): string[][] {
  const out: string[][] = [];
  const code = line.replace(/^\$\s*/, '').replace(/\s#.*$/, '');
  for (const part of code.split(/\|\||&&|\||;/)) {
    const words = part.trim().split(/\s+/).filter(Boolean);
    const start = words[0] === 'npx' ? 1 : 0;
    if (words[start] === 'prose-deslop') out.push(words.slice(start + 1));
  }
  return out;
}

describe('README commands', () => {
  const shellLines = blocks
    .filter((b) => b.lang === 'bash' || b.lang === 'sh' || b.lang === 'console')
    .flatMap((b) => b.body.split('\n').filter((l) => b.lang !== 'console' || l.startsWith('$ ')));
  const used = shellLines.flatMap(commands);

  it('shows several commands to check', () => {
    expect(used.length).toBeGreaterThanOrEqual(5);
  });

  it('uses only flags that --help lists', async () => {
    const known = await helpFlags();
    const unknown = used.flatMap((args) => args.filter((a) => /^-./.test(a) && !known.has(a.split('=')[0]!)));
    expect(unknown).toEqual([]);
  });
});

describe('README before and after', () => {
  let dir: string;
  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'deslop-readme-'));
  });
  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  // The first four blocks: the sloppy post, its report, the rewrite, its report.
  const [post, postReport, after, afterReport] = blocks;

  it.each([
    ['post.md', post, postReport, 1],
    ['after.md', after, afterReport, 0],
  ] as const)('shows the real output for %s', async (name, text, report, code) => {
    expect(text?.lang).toBe('text');
    expect(report?.lang).toBe('console');
    const [command, ...expected] = report!.body.split('\n');
    expect(command).toBe(`$ npx prose-deslop ${name}`);
    await writeFile(path.join(dir, name), `${text!.body}\n`);
    // No config and no keys: the output a first-time user sees.
    const result = await run(['--no-config', name], { cwd: dir, env: {}, isTTY: false, stdoutIsTTY: false });
    expect(result.code).toBe(code);
    expect(result.stdout.trimEnd()).toBe(expected.join('\n').trimEnd());
  });
});
