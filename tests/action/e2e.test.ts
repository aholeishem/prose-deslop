import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { run } from '../../src/cli/main.js';
import { lint } from '../../src/core/linter.js';
import { MARKER, main } from '../../scripts/pr-comment.mjs';
import type { Client, Comment, LinterArgs } from '../../scripts/pr-comment.mjs';
import { validateSarif } from '../sarif/validate.js';

const fixtures = path.resolve(__dirname, '../../fixtures');
let dir: string;
let tmp: string;

const prFiles = [
  { filename: 'docs/01-linkedin.md', status: 'modified' },
  { filename: 'docs/14-blog.md', status: 'added' },
  { filename: 'docs/human essay.md', status: 'renamed' },
  { filename: 'docs/removed.md', status: 'removed' },
  { filename: 'src/app.ts', status: 'modified' },
];

beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'deslop-action-'));
  tmp = await mkdtemp(path.join(tmpdir(), 'deslop-runner-'));
  await mkdir(path.join(dir, 'docs'));
  await mkdir(path.join(dir, 'src'));
  await copyFile(path.join(fixtures, 'slop/01-linkedin-first-year-pm.md'), path.join(dir, 'docs/01-linkedin.md'));
  await copyFile(path.join(fixtures, 'slop/14-blog-intro-ai-healthcare.md'), path.join(dir, 'docs/14-blog.md'));
  await copyFile(path.join(fixtures, 'clean/22-django-design-philosophies.md'), path.join(dir, 'docs/human essay.md'));
  await writeFile(path.join(dir, 'src/app.ts'), 'export {};\n');
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
  await rm(tmp, { recursive: true, force: true });
});

/** The real linter, in process: what `npx prose-deslop@x --format <f> <files>` prints. */
const realLinter = async ({ format, files, cwd }: LinterArgs) => {
  const r = await run(['--format', format, ...files.map((f) => `./${f}`)], { cwd, env: {} });
  return { status: r.code, stdout: r.stdout, stderr: r.stderr };
};

function fakeClient(files: { filename: string; status: string }[], existing: Comment[] = []) {
  const comments = existing.map((c) => ({ ...c }));
  const writes: string[] = [];
  const client: Client = {
    listPullFiles: async () => files,
    listComments: async () => comments,
    createComment: async (_r, _n, body) => {
      writes.push('create');
      const c = { id: 100 + comments.length, body, user: { login: 'github-actions[bot]' } };
      comments.push(c);
      return c;
    },
    updateComment: async (_r, id, body) => {
      writes.push(`update ${id}`);
      comments.find((c) => c.id === id)!.body = body;
    },
    deleteComment: async (_r, id) => {
      writes.push(`delete ${id}`);
      comments.splice(
        comments.findIndex((c) => c.id === id),
        1,
      );
    },
    whoami: async () => null,
  };
  return { client, comments, writes };
}

let caseNo = 0;
async function setup(event: unknown, inputs: Record<string, string> = {}) {
  caseNo++;
  const eventPath = path.join(tmp, `event-${caseNo}.json`);
  const outputPath = path.join(tmp, `output-${caseNo}.txt`);
  const summaryPath = path.join(tmp, `summary-${caseNo}.md`);
  await writeFile(eventPath, JSON.stringify(event));
  await writeFile(outputPath, '');
  await writeFile(summaryPath, '');
  const env = {
    GITHUB_EVENT_PATH: eventPath,
    GITHUB_OUTPUT: outputPath,
    GITHUB_STEP_SUMMARY: summaryPath,
    GITHUB_REPOSITORY: 'acme/docs',
    GITHUB_WORKSPACE: dir,
    RUNNER_TEMP: tmp,
    DESLOP_VERSION: '0.0.1',
    DESLOP_GITHUB_TOKEN: 'ghs_neverPrintMe',
    ...inputs,
  };
  const lines: string[] = [];
  const outputs = async () =>
    Object.fromEntries(
      (await readFile(outputPath, 'utf8'))
        .split('\n')
        .filter(Boolean)
        .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]),
    );
  return { env, lines, log: (l: string) => lines.push(l), outputs, summaryPath };
}

const pr = { pull_request: { number: 7 } };

describe('the action script end to end', () => {
  it('lints the changed prose files with the real linter and posts one comment', async () => {
    const s = await setup(pr);
    const gh = fakeClient(prFiles, [{ id: 1, body: `${MARKER}\nby hand`, user: { login: 'octocat' } }]);
    const code = await main({ env: s.env, log: s.log, client: gh.client, runLinter: realLinter });
    expect(code).toBe(0);
    expect(gh.writes).toEqual(['create']);
    const body = gh.comments.at(-1)!.body!;
    expect(body.startsWith(MARKER)).toBe(true);
    expect(body).toContain('Checked 3 changed prose files');
    for (const f of ['docs/01-linkedin.md', 'docs/14-blog.md', 'docs/human essay.md']) expect(body).toContain(`| \`${f}\` |`);
    expect(body).not.toContain('removed.md');
    expect(body).not.toContain('app.ts');
    // Our own words in the comment are clean; strip the quoted passages and file names (inline code) first.
    const ours = body.replace(/`[^`\n]*`/g, 'x');
    expect(lint(ours).findings).toEqual([]);
    expect(ours).not.toContain('—');

    const out = await s.outputs();
    expect(out['files-checked']).toBe('3');
    expect(Number(out['highest-score'])).toBeGreaterThan(15);
    expect(out.failed).toBe('false');
    expect(await readFile(s.summaryPath, 'utf8')).toContain('### Prose check');
    expect(s.lines.join('\n')).not.toContain('ghs_neverPrintMe');
  });

  it('updates its comment on the next run instead of adding another', async () => {
    const s = await setup(pr);
    const gh = fakeClient(prFiles, [{ id: 42, body: `${MARKER}\nold`, user: { login: 'github-actions[bot]' } }]);
    await main({ env: s.env, log: s.log, client: gh.client, runLinter: realLinter });
    expect(gh.writes).toEqual(['update 42']);
    expect(gh.comments).toHaveLength(1);
  });

  it('fails the check over max-score and writes SARIF when asked', async () => {
    const s = await setup(pr, { DESLOP_MAX_SCORE: '10', DESLOP_SARIF: 'true' });
    const gh = fakeClient(prFiles);
    const code = await main({ env: s.env, log: s.log, client: gh.client, runLinter: realLinter });
    expect(code).toBe(1);
    expect(s.lines.some((l) => /^::error::docs\/.* scores \d+, above max-score 10$/.test(l))).toBe(true);
    const out = await s.outputs();
    expect(out.failed).toBe('true');
    expect(out['sarif-file']).toBe(path.join(tmp, 'prose-deslop.sarif'));
    const sarif = JSON.parse(await readFile(out['sarif-file']!, 'utf8'));
    expect(validateSarif(sarif)).toEqual([]);
    expect(sarif.runs[0].properties.scores.map((x: { uri: string }) => x.uri)).toEqual([
      'docs/01-linkedin.md',
      'docs/14-blog.md',
      'docs/human%20essay.md',
    ]);
  });

  it('removes its old comment and passes when no prose file changed', async () => {
    const s = await setup(pr, { DESLOP_FAIL_ON: 'warning', DESLOP_MAX_SCORE: '0' });
    const gh = fakeClient(
      [{ filename: 'src/app.ts', status: 'modified' }, { filename: 'docs/removed.md', status: 'removed' }],
      [
        { id: 5, body: `${MARKER}\nold`, user: { login: 'github-actions[bot]' } },
        { id: 6, body: `${MARKER}\nquoted by a person`, user: { login: 'octocat' } },
      ],
    );
    let ran = false;
    const code = await main({ env: s.env, log: s.log, client: gh.client, runLinter: () => ((ran = true), { status: 0, stdout: '', stderr: '' }) });
    expect(code).toBe(0);
    expect(ran).toBe(false);
    expect(gh.writes).toEqual(['delete 5']);
    expect((await s.outputs())['files-checked']).toBe('0');
  });

  it('does not touch comments when comment is false', async () => {
    const s = await setup(pr, { DESLOP_COMMENT: 'false', DESLOP_FAIL_ON: 'warning' });
    const gh = fakeClient(prFiles);
    expect(await main({ env: s.env, log: s.log, client: gh.client, runLinter: realLinter })).toBe(1);
    expect(gh.writes).toEqual([]);
  });

  it('exits 2 with a clear message when the package cannot be fetched from npm', async () => {
    const s = await setup(pr);
    const gh = fakeClient(prFiles);
    const npm404 = () => ({
      status: 1,
      stdout: '',
      stderr: 'npm error code E404\nnpm error 404 Not Found - GET https://registry.npmjs.org/prose-deslop - Not found\n',
    });
    expect(await main({ env: s.env, log: s.log, client: gh.client, runLinter: npm404 })).toBe(2);
    expect(gh.writes).toEqual([]);
    const error = s.lines.find((l) => l.startsWith('::error::'))!;
    expect(error).toContain('Could not run prose-deslop@0.0.1 (exit 1). Is that version published on npm?');
    expect(error).toContain('404 Not Found');
  });

  it('keeps going with a warning when the token cannot comment (fork pull requests)', async () => {
    const s = await setup(pr);
    const gh = fakeClient(prFiles);
    gh.client.createComment = async () => {
      throw new Error('POST /repos/acme/docs/issues/7/comments failed with 403: Resource not accessible by integration');
    };
    expect(await main({ env: s.env, log: s.log, client: gh.client, runLinter: realLinter })).toBe(0);
    expect(s.lines.some((l) => l.startsWith('::warning::Could not write the PR comment'))).toBe(true);
  });

  it('asks for a checkout when the changed files are not on disk', async () => {
    const s = await setup(pr);
    const gh = fakeClient([{ filename: 'elsewhere/x.md', status: 'added' }]);
    expect(await main({ env: s.env, log: s.log, client: gh.client, runLinter: realLinter })).toBe(2);
    expect(s.lines.join('\n')).toContain('actions/checkout');
  });

  it('outside a pull request, checks the files globs and posts nothing', async () => {
    const s = await setup({ ref: 'refs/heads/main' }, { DESLOP_FILES: 'docs/*.md' });
    const gh = fakeClient([]);
    const seen: string[][] = [];
    const code = await main({
      env: s.env,
      log: s.log,
      client: gh.client,
      runLinter: (args) => (seen.push(args.files), realLinter(args)),
    });
    expect(code).toBe(0);
    expect(seen[0]).toEqual(['docs/01-linkedin.md', 'docs/14-blog.md', 'docs/human essay.md']);
    expect(gh.writes).toEqual([]);
  });

  it('outside a pull request with no files input, does nothing', async () => {
    const s = await setup({ ref: 'refs/heads/main' });
    expect(await main({ env: s.env, log: s.log, client: fakeClient([]).client, runLinter: realLinter })).toBe(0);
  });

  it('rejects bad inputs with exit 2', async () => {
    const s = await setup(pr, { DESLOP_FAIL_ON: 'sometimes' });
    expect(await main({ env: s.env, log: s.log, client: fakeClient(prFiles).client, runLinter: realLinter })).toBe(2);
    expect(s.lines[0]).toContain('fail-on');
  });
});
