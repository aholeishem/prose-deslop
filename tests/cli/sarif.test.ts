import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { run } from '../../src/cli/main.js';
import { validateSarif } from '../sarif/validate.js';

vi.mock('../../src/rules/index.js', async () => {
  const fake = await import('../engine/fake-rules.js');
  return { builtinRules: [fake.wordRule, fake.errorRule] };
});

let dir: string;

beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'deslop-cli-sarif-'));
  await mkdir(path.join(dir, 'docs'));
  await writeFile(path.join(dir, 'clean.md'), 'Plain words here.\n');
  await writeFile(path.join(dir, 'warn.md'), 'We delve.\nAnd delve again.\n');
  await writeFile(path.join(dir, 'docs', 'error.md'), 'The landscape.\n');
  await writeFile(path.join(dir, 'docs', 'odd name #1.md'), 'We delve.\n');
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

const io = (extra = {}) => ({ cwd: dir, isTTY: true, stdoutIsTTY: true, env: {}, prompt: async () => 'y', ...extra });

describe('--sarif', () => {
  it('prints the same SARIF for --sarif and --format sarif, and never prompts', async () => {
    const prompt = vi.fn(async () => 'y');
    const a = await run(['--sarif', 'warn.md', 'docs'], io({ prompt }));
    const b = await run(['--format', 'sarif', 'warn.md', 'docs'], io({ prompt }));
    expect(a).toEqual(b);
    expect(prompt).not.toHaveBeenCalled();
    const log = JSON.parse(a.stdout);
    expect(validateSarif(log)).toEqual([]);
    expect(log.runs[0].results.map((r: { ruleId: string }) => r.ruleId).sort()).toEqual([
      'fake-error',
      'fake-word',
      'fake-word',
      'fake-word',
    ]);
    const uris = log.runs[0].properties.scores.map((s: { uri: string }) => s.uri);
    expect(uris).toEqual(['docs/error.md', 'docs/odd%20name%20%231.md', 'warn.md']);
  });

  it('keeps the exit codes of the JSON output', async () => {
    for (const args of [['clean.md'], ['warn.md'], ['docs'], ['warn.md', '--max-warnings', '1'], ['warn.md', '--max-score', '0']]) {
      const json = await run(['--json', ...args], io());
      const sarif = await run(['--sarif', ...args], io());
      expect(sarif.code).toBe(json.code);
    }
    expect((await run(['--sarif', 'clean.md'], io())).code).toBe(0);
    expect((await run(['--sarif', 'docs'], io())).code).toBe(1);
  });

  it('reads stdin with a placeholder uri', async () => {
    const r = await run(['--sarif'], io({ isTTY: false, stdin: 'We delve.' }));
    const log = JSON.parse(r.stdout);
    expect(log.runs[0].results[0].locations[0].physicalLocation.artifactLocation.uri).toBe('stdin');
    expect(log.runs[0].results[0].locations[0].physicalLocation.region).toMatchObject({ startLine: 1, startColumn: 4 });
  });

  it('refuses --fix, --dry-run and --json alongside it', async () => {
    expect(await run(['--sarif', '--fix', 'warn.md'], io())).toMatchObject({ code: 2, stderr: expect.stringContaining('--fix cannot be combined with --sarif') });
    expect((await run(['--format', 'sarif', '--dry-run', 'warn.md'], io())).code).toBe(2);
    expect(await run(['--sarif', '--json', 'warn.md'], io())).toMatchObject({ code: 2, stderr: expect.stringContaining('either --json or --sarif') });
    expect((await run(['--format', 'xml', 'warn.md'], io())).stderr).toContain('"sarif"');
  });
});
