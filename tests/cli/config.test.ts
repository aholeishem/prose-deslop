import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { run } from '../../src/cli/main.js';

vi.mock('../../src/rules/index.js', async () => {
  const fake = await import('../engine/fake-rules.js');
  return { builtinRules: [fake.wordRule, fake.errorRule] };
});

let dir: string;

async function put(rel: string, content: string): Promise<void> {
  const file = path.join(dir, rel);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, content);
}

const PLUGIN = `export default {
  meta: {
    id: 'zebra', category: 'phrases', defaultSeverity: 'error', label: 'striped animal', description: 'd',
    explanation: 'e', languages: '*', fixable: false, weight: 2, defaultOptions: {},
  },
  check(doc, ctx) {
    for (const m of doc.text.matchAll(/zebra/g)) ctx.report({ start: m.index, end: m.index + 5, message: 'zebra' });
  },
};
`;

beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'deslop-cli-config-'));
  // project/: fake-word raised to error, some files ignored, docs/ relaxed by an override.
  await put(
    'project/.deslop.json',
    JSON.stringify({
      $schema: './schema.json',
      rules: { 'fake-word': 'error' },
      ignore: ['drafts/**', 'skip.md'],
      overrides: [
        { files: ['docs/**'], rules: { 'fake-word': 'off' } },
        { files: ['docs/strict/**'], rules: { 'fake-word': 'warn' } },
      ],
    }),
  );
  await put('project/a.md', 'We delve.\n');
  await put('project/skip.md', 'We delve.\n');
  await put('project/drafts/x.md', 'We delve.\n');
  await put('project/docs/d.md', 'We delve.\n');
  await put('project/docs/strict/s.md', 'We delve.\n');
  // A nearer config wins for files below it.
  await put('project/sub/deslop.config.json', '{ "extends": "none" }');
  await put('project/sub/deep/b.md', 'The landscape. We delve.\n');
  // Plugins from an .mjs config.
  await put('plugged/rules/zebra.mjs', PLUGIN);
  await put('plugged/deslop.config.mjs', 'export default { plugins: ["./rules/zebra.mjs"], rules: { "fake-word": "off" } };');
  await put('plugged/z.md', 'A zebra and a delve.\n');
  // Score gate from config.
  await put('gated/.deslop.json', '{ "score": { "max": 5 } }');
  await put('gated/g.md', 'We delve.\n');
  await put('broken/.deslop.json', '{ "rules": { "fake-word": "loud" } }');
  await put('broken/x.md', 'Words.\n');
  await put('alt.json', '{ "extends": "none" }');
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

const io = (cwd: string, extra = {}) => ({ cwd: path.join(dir, cwd), isTTY: true, env: {}, ...extra });

describe('config discovery in the CLI', () => {
  it('applies the nearest config to each file', async () => {
    const r = await run(['a.md'], io('project'));
    expect(r.code).toBe(1);
    expect(r.stdout).toContain('1 problem (1 error, 0 warnings)');
    const deep = await run(['sub/deep/b.md'], io('project'));
    expect(deep.code).toBe(0);
    expect(deep.stdout).toContain('No slop found');
  });

  it('starts from the current directory for stdin', async () => {
    const r = await run([], io('project', { isTTY: false, stdin: 'We delve.' }));
    expect(r.code).toBe(1);
    const nested = await run([], io('project/sub', { isTTY: false, stdin: 'The landscape.' }));
    expect(nested.code).toBe(0);
  });

  it('--config overrides discovery and --no-config disables it', async () => {
    expect((await run(['a.md', '--config', '../alt.json'], io('project'))).code).toBe(0);
    const none = await run(['a.md', '--no-config'], io('project'));
    expect(none.code).toBe(0);
    expect(none.stdout).toContain('1 problem (0 errors, 1 warning)');
    // --no-config also stops ignore lists.
    expect((await run(['skip.md', '--no-config'], io('project'))).stdout).toContain('skip.md');
  });

  it('refuses --config together with --no-config, and a missing --config file', async () => {
    const both = await run(['a.md', '--config', '../alt.json', '--no-config'], io('project'));
    expect(both.code).toBe(2);
    const gone = await run(['a.md', '--config', 'gone.json'], io('project'));
    expect(gone).toMatchObject({ code: 2, stdout: '' });
    expect(gone.stderr).toBe('prose-deslop: Config file "gone.json": not found.\n');
  });
});

describe('ignore', () => {
  it('skips matching files found by a directory walk or a glob, silently', async () => {
    for (const input of ['.', '**/*.md']) {
      const r = await run(['score', input], io('project'));
      expect(r.stderr).toBe('');
      const files = r.stdout.trim().split('\n').map((l) => l.split('\t')[1]);
      expect(files).not.toContain('skip.md');
      expect(files).not.toContain(path.join('drafts', 'x.md'));
      expect(files).toContain('a.md');
    }
  });

  it('skips a file named explicitly too, with a note on stderr', async () => {
    const r = await run(['skip.md', 'a.md'], io('project'));
    expect(r.stderr).toBe('prose-deslop: Skipped "skip.md": it matches "ignore" in .deslop.json.\n');
    expect(r.stdout).not.toContain('skip.md');
    expect(r.stdout).toContain('a.md');
  });
});

describe('overrides', () => {
  it('layers rule settings for matching files, later entries winning', async () => {
    const r = await run(['--json', 'docs'], io('project'));
    const report = JSON.parse(r.stdout);
    const byFile = Object.fromEntries(
      report.files.map((f: { filePath: string; findings: { severity: string }[] }) => [
        f.filePath,
        f.findings.map((x) => x.severity),
      ]),
    );
    expect(byFile[path.join('docs', 'd.md')]).toEqual([]);
    expect(byFile[path.join('docs', 'strict', 's.md')]).toEqual(['warn']);
    expect(r.code).toBe(0);
  });
});

describe('plugins', () => {
  it('loads rules from a real .mjs file and runs them', async () => {
    const r = await run(['z.md'], io('plugged'));
    expect(r.code).toBe(1);
    expect(r.stdout).toContain('striped animal');
    expect(r.stdout).not.toContain('fake word');
    const json = JSON.parse((await run(['--json', 'z.md'], io('plugged'))).stdout);
    expect(json.files[0].findings.map((f: { ruleId: string }) => f.ruleId)).toEqual(['zebra']);
    expect(json.files[0].score.byRule).toHaveProperty('zebra');
  });
});

describe('score gate from config', () => {
  it('uses score.max, and --max-score on the command line wins', async () => {
    expect((await run(['g.md'], io('gated'))).code).toBe(1);
    expect((await run(['g.md', '--max-score', '99'], io('gated'))).code).toBe(0);
    expect((await run(['score', 'g.md'], io('gated'))).code).toBe(1);
  });
});

describe('config errors', () => {
  it('exit 2 with one line naming the file', async () => {
    const r = await run(['x.md'], io('broken'));
    expect(r.code).toBe(2);
    expect(r.stdout).toBe('');
    expect(r.stderr.trim().split('\n')).toHaveLength(1);
    expect(r.stderr).toContain(path.join(dir, 'broken', '.deslop.json'));
    expect(r.stderr).toContain('invalid severity "loud"');
  });
});
