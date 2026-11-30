import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { run } from '../../src/cli/main.js';
import { errorRule, wordRule } from '../engine/fake-rules.js';

// The CLI runs the built-in registry; swap in fake rules so these tests do not depend on it.
vi.mock('../../src/rules/index.js', async () => {
  const fake = await import('../engine/fake-rules.js');
  return { builtinRules: [fake.wordRule, fake.errorRule] };
});

let dir: string;

beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'deslop-cli-'));
  await mkdir(path.join(dir, 'docs'));
  await writeFile(path.join(dir, 'clean.md'), 'Plain words here.\n');
  await writeFile(path.join(dir, 'warn.md'), 'We delve.\nAnd delve again.\n');
  await writeFile(path.join(dir, 'docs', 'error.md'), 'The landscape.\n');
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

const io = (extra = {}) => ({ cwd: dir, isTTY: true, env: {}, ...extra });

describe('run', () => {
  it('uses the fake registry', () => {
    expect([wordRule.meta.id, errorRule.meta.id]).toEqual(['fake-word', 'fake-error']);
  });

  it('exits 0 for clean files and says so', async () => {
    const r = await run(['clean.md'], io());
    // A single file always shows its score, even with nothing found.
    expect(r).toEqual({
      code: 0,
      stdout: 'clean.md    slop score 0/100 (clean, too short to score reliably)\n\nNo slop found in 1 file.\n',
      stderr: '',
    });
  });

  it('exits 0 with warnings only, and 1 over --max-warnings', async () => {
    const r = await run(['warn.md'], io());
    expect(r.code).toBe(0);
    expect(r.stdout).toContain('warn.md    slop score ');
    expect(r.stdout).toContain('2 problems (0 errors, 2 warnings) in 1 file');
    expect((await run(['warn.md', '--max-warnings', '2'], io())).code).toBe(0);
    expect((await run(['warn.md', '--max-warnings', '1'], io())).code).toBe(1);
  });

  it('exits 1 on error-level findings', async () => {
    const r = await run(['docs'], io());
    expect(r.code).toBe(1);
    expect(r.stdout).toContain('tired metaphor');
  });

  it('reads stdin for "-" and when piped with no files', async () => {
    const piped = await run([], io({ isTTY: false, stdin: 'delve' }));
    expect(piped.code).toBe(0);
    expect(piped.stdout).toContain('<stdin>');
    const dash = await run(['-', 'clean.md'], io({ readStdin: async () => 'landscape' }));
    expect(dash.code).toBe(1);
  });

  it('prints usage and exits 2 with no input on a TTY', async () => {
    const r = await run([], io());
    expect(r.code).toBe(2);
    expect(r.stderr).toContain('Usage:');
  });

  it('exits 2 on unknown options, bad values and missing files, with one plain line', async () => {
    for (const argv of [['--nope'], ['--format', 'xml', 'clean.md'], ['--max-warnings', 'x', 'clean.md'], ['gone.md']]) {
      const r = await run(argv, io());
      expect(r.code).toBe(2);
      expect(r.stdout).toBe('');
      expect(r.stderr.trim().split('\n')).toHaveLength(1);
      expect(r.stderr).not.toContain('    at ');
    }
    expect((await run(['gone.md'], io())).stderr).toContain('gone.md');
    expect((await run(['*.nothing'], io())).code).toBe(2);
  });

  it('prints help and version', async () => {
    expect((await run(['--help'], io())).stdout).toContain('--max-warnings');
    expect((await run(['--version'], io())).stdout).toMatch(/^\d+\.\d+\.\d+/);
  });

  it('prints the JSON report', async () => {
    for (const argv of [['--json'], ['--format', 'json']]) {
      const r = await run([...argv, 'warn.md', 'docs/error.md'], io());
      expect(r.code).toBe(1);
      const report = JSON.parse(r.stdout);
      expect(report.tool.name).toBe('prose-deslop');
      expect(report.files.map((f: { filePath: string }) => f.filePath)).toEqual([
        path.join('docs', 'error.md'),
        'warn.md',
      ]);
      expect(report.summary).toEqual({ files: 2, findings: 3, errors: 1, warnings: 2 });
      expect(report.files[1].findings[0]).toMatchObject({ ruleId: 'fake-word', line: 1, column: 4 });
    }
  });

  it('accepts check as an alias unless a file of that name exists', async () => {
    expect(await run(['check', 'clean.md'], io())).toEqual(await run(['clean.md'], io()));
    await writeFile(path.join(dir, 'check'), 'delve');
    try {
      const r = await run(['check'], io());
      expect(r.stdout).toContain('check    slop score ');
    } finally {
      await rm(path.join(dir, 'check'));
    }
  });

  it('colours only on a TTY without NO_COLOR or --no-color, unless FORCE_COLOR', async () => {
    const esc = '\x1b[';
    expect((await run(['warn.md'], io({ stdoutIsTTY: true }))).stdout).toContain(esc);
    expect((await run(['warn.md'], io({ stdoutIsTTY: false }))).stdout).not.toContain(esc);
    expect((await run(['warn.md'], io({ stdoutIsTTY: true, env: { NO_COLOR: '1' } }))).stdout).not.toContain(esc);
    expect((await run(['warn.md', '--no-color'], io({ stdoutIsTTY: true }))).stdout).not.toContain(esc);
    expect((await run(['warn.md'], io({ env: { FORCE_COLOR: '1' } }))).stdout).toContain(esc);
  });

  it('never touches the network while reporting', async () => {
    const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(() => {
      throw new Error('network used');
    });
    try {
      expect((await run(['warn.md', 'docs'], io())).code).toBe(1);
      expect(spy).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });
});
