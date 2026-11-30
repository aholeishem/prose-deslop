import { describe, expect, it } from 'vitest';
import { lint } from '../../src/core/linter.js';
import type { JsonReport } from '../../src/formatters/json.js';
import {
  LIMITS,
  MARKER,
  codeSpan,
  createClient,
  decideExit,
  findOwnComments,
  globToRegExp,
  parseInputs,
  removeComments,
  renderComment,
  selectChangedProse,
  summaryLine,
  upsertComment,
} from '../../scripts/pr-comment.mjs';
import type { Client, Comment, FailOn } from '../../scripts/pr-comment.mjs';

type ReportFile = JsonReport['files'][number];
type Finding = ReportFile['findings'][number];

let nextLine = 1;
function finding(extra: Partial<Finding> = {}): Finding {
  const line = extra.line ?? nextLine++;
  return {
    ruleId: 'stock-phrases',
    category: 'phrases',
    severity: 'warn',
    label: 'stock phrase',
    message: 'stock phrase',
    explanation: 'Explains.',
    line,
    column: 1,
    endLine: line,
    endColumn: 10,
    start: 0,
    end: 9,
    text: 'in today’s fast-paced world',
    ...extra,
  };
}

function file(filePath: string, value: number, findings: Finding[] = []): ReportFile {
  const band = value <= 15 ? 'clean' : value <= 40 ? 'mixed' : 'sloppy';
  return { filePath, wordCount: 300, sentenceCount: 20, score: { value, band, lowConfidence: false, byRule: {} }, findings };
}

function report(files: ReportFile[]): JsonReport {
  let errors = 0;
  let warnings = 0;
  for (const f of files) for (const x of f.findings) x.severity === 'error' ? errors++ : warnings++;
  return { tool: { name: 'prose-deslop', version: '1.2.3' }, files, summary: { files: files.length, findings: errors + warnings, errors, warnings } };
}

const clean = report([file('docs/a.md', 0), file('README.md', 4)]);
const mixed = report([
  file('docs/guide.md', 28, [finding(), finding({ ruleId: 'filler-openers', label: 'filler opener', text: 'Great question!' })]),
  file('notes.txt', 0),
]);
const sloppy = report([
  file('blog/post.md', 71, [
    ...Array.from({ length: 9 }, () => finding()),
    finding({ ruleId: 'em-dash-density', label: 'too many em dashes', summary: '9 em dashes in 400 words', severity: 'error' }),
  ]),
  file('blog/other | odd `name`.md', 45, Array.from({ length: 7 }, () => finding({ text: 'delve   into\nthe' }))),
]);

describe('renderComment', () => {
  it('starts with the hidden marker and shows each file in a table', () => {
    const body = renderComment(clean);
    expect(body.startsWith(`${MARKER}\n`)).toBe(true);
    expect(body).toContain('| `docs/a.md` | 0 | clean |');
    expect(body).toContain('| `README.md` | 4 | clean |');
    expect(body).toContain('Checked 2 changed prose files. Nothing to flag.');
    expect(body).not.toContain('<details>');
  });

  it('lists findings in plain words with the quoted passage', () => {
    const body = renderComment(mixed);
    expect(body).toContain('| `docs/guide.md` | 28 | mixed |');
    expect(body).toContain('`docs/guide.md`, 2 findings:');
    expect(body).toContain('- stock phrase: `in today’s fast-paced world` (line');
    expect(body).toContain('- filler opener: `Great question!`');
    expect(summaryLine(mixed)).toBe(
      'Checked 2 changed prose files; 1 file has 2 findings. Highest slop score: 28 (mixed) in `docs/guide.md`.',
    );
  });

  it('caps findings per file, puts errors first, and collapses the rest', () => {
    const body = renderComment(sloppy);
    const post = body.slice(body.indexOf('`blog/post.md`, 10 findings:'));
    const shown = post.slice(0, post.indexOf('<details>')).match(/^- /gm)!;
    expect(shown).toHaveLength(LIMITS.perFile);
    // The error-level finding comes first, as its count summary.
    expect(post).toMatch(/findings:\n\n- too many em dashes: 9 em dashes in 400 words/);
    expect(body).toContain('<summary>5 more findings in this file</summary>');
    expect(body).toContain('<summary>2 more findings in this file</summary>');
    // Passages are flattened onto one line.
    expect(body).toContain('`delve into the`');
  });

  it('escapes pipes and backticks in file names', () => {
    const body = renderComment(sloppy);
    expect(body).toContain('| ``blog/other \\| odd `name`.md`` | 45 | sloppy |');
    expect(codeSpan('a`b')).toBe('``a`b``');
    expect(codeSpan('`x`')).toBe('`` `x` ``');
  });

  it('honours the overall cap across files', () => {
    const body = renderComment(sloppy, { overall: 6 });
    // 5 open in the first file, 1 in the second, the rest collapsed.
    expect(body).toContain('<summary>6 more findings in this file</summary>');
    const many = renderComment(sloppy, { overall: 5 });
    expect(many).toContain('`blog/other \\| odd `');
    expect(many).toContain('<summary>7 findings in this file</summary>');
  });

  it('truncates long passages and long hidden lists, and stays under the size limit', () => {
    const long = 'word '.repeat(60);
    const huge = report([file('big.md', 90, Array.from({ length: 400 }, () => finding({ text: long })))]);
    const body = renderComment(huge);
    expect(body).toContain('…`');
    expect(body).toContain('- 355 more not listed here; run prose-deslop on the file to see every one.');
    const tiny = renderComment(huge, { maxLength: 3000 });
    expect(tiny.length).toBeLessThanOrEqual(3000);
    expect(tiny).toContain('<summary>395 more findings in this file</summary>');
  });

  it('summarises a long table in one row', () => {
    const many = report(Array.from({ length: 60 }, (_, i) => file(`f${String(i).padStart(2, '0')}.md`, 60 - i)));
    const body = renderComment(many);
    expect(body.match(/^\| `f\d\d\.md` \|/gm)).toHaveLength(LIMITS.tableRows);
    expect(body).toContain('| 10 more files | 10 or less | |');
  });

  it('writes comment text that the linter itself does not flag, and no em dashes', () => {
    for (const r of [clean, mixed, sloppy]) {
      const body = renderComment(r);
      expect(lint(body).findings.map((f) => `${f.ruleId}: ${f.text}`)).toEqual([]);
      expect(body).not.toContain('—');
    }
  });
});

describe('selectChangedProse', () => {
  const prFiles = [
    { filename: 'docs/a.md', status: 'modified' },
    { filename: 'docs/b.mdx', status: 'added' },
    { filename: 'docs/c.markdown', status: 'renamed' },
    { filename: 'NOTES.TXT', status: 'modified' },
    { filename: 'docs/gone.md', status: 'removed' },
    { filename: 'src/index.ts', status: 'modified' },
    { filename: 'docs/d.rst', status: 'added' },
  ];

  it('keeps prose files that exist at the head, sorted', () => {
    expect(selectChangedProse(prFiles)).toEqual(['NOTES.TXT', 'docs/a.md', 'docs/b.mdx', 'docs/c.markdown']);
  });

  it('uses the files globs instead of the extensions when given', () => {
    expect(selectChangedProse(prFiles, ['docs/*.{md,rst}'])).toEqual(['docs/a.md', 'docs/d.rst']);
    expect(selectChangedProse(prFiles, ['**/*.ts'])).toEqual(['src/index.ts']);
    expect(globToRegExp('./docs/**').test('docs/x/y.md')).toBe(true);
  });

  it('returns nothing when no prose file changed', () => {
    expect(selectChangedProse([{ filename: 'a.ts', status: 'modified' }, { filename: 'b.md', status: 'removed' }])).toEqual([]);
  });
});

describe('parseInputs', () => {
  it('has safe defaults: never fail, comment on, no SARIF', () => {
    expect(parseInputs({})).toEqual({ maxScore: undefined, failOn: 'never', sarif: false, comment: true, files: [], version: 'latest' });
  });

  it('reads every input', () => {
    expect(
      parseInputs({
        DESLOP_MAX_SCORE: ' 40 ',
        DESLOP_FAIL_ON: 'Warning',
        DESLOP_SARIF: 'TRUE',
        DESLOP_COMMENT: 'false',
        DESLOP_FILES: 'docs/**/*.md\n  , README.md',
        DESLOP_VERSION: '0.2.0',
      }),
    ).toEqual({ maxScore: 40, failOn: 'warning', sarif: true, comment: false, files: ['docs/**/*.md', 'README.md'], version: '0.2.0' });
  });

  it.each([
    [{ DESLOP_MAX_SCORE: '101' }, 'max-score'],
    [{ DESLOP_MAX_SCORE: 'high' }, 'max-score'],
    [{ DESLOP_FAIL_ON: 'always' }, 'fail-on'],
    [{ DESLOP_SARIF: 'yes' }, 'sarif'],
    [{ DESLOP_COMMENT: '1' }, 'comment'],
    [{ DESLOP_VERSION: '1.0.0; rm -rf /' }, 'version'],
  ])('rejects %j', (env, name) => {
    expect(() => parseInputs(env)).toThrow(name);
  });
});

describe('decideExit', () => {
  const warnOnly = report([file('w.md', 30, [finding(), finding()])]);
  const withError = report([file('e.md', 60, [finding({ severity: 'error' }), finding()])]);
  const empty = report([file('c.md', 0)]);
  const cases: [string, JsonReport | null, Record<FailOn, 0 | 1>, Record<string, 0 | 1>][] = [
    ['no prose files', null, { never: 0, error: 0, warning: 0 }, { none: 0, '0': 0, '40': 0, '100': 0 }],
    ['clean', empty, { never: 0, error: 0, warning: 0 }, { none: 0, '0': 0, '40': 0, '100': 0 }],
    ['warnings, score 30', warnOnly, { never: 0, error: 0, warning: 1 }, { none: 0, '0': 1, '40': 0, '100': 0 }],
    ['an error, score 60', withError, { never: 0, error: 1, warning: 1 }, { none: 0, '0': 1, '40': 1, '100': 0 }],
  ];
  for (const [name, r, byFailOn, byMax] of cases) {
    for (const failOn of ['never', 'error', 'warning'] as const) {
      for (const max of ['none', '0', '40', '100']) {
        const expected = byFailOn[failOn] || byMax[max] ? 1 : 0;
        it(`${name}, fail-on ${failOn}, max-score ${max} -> ${expected}`, () => {
          const decision = decideExit(r, { failOn, maxScore: max === 'none' ? undefined : Number(max) });
          expect(decision.code).toBe(expected);
          expect(decision.reasons.length > 0).toBe(expected === 1);
        });
      }
    }
  }

  it('explains every reason', () => {
    expect(decideExit(withError, { failOn: 'error', maxScore: 40 }).reasons).toEqual([
      '1 error-level finding (fail-on: error)',
      'e.md scores 60, above max-score 40',
    ]);
  });
});

// ---------------------------------------------------------------------------
// GitHub client and the sticky comment

const repo = { owner: 'acme', repo: 'docs' };
const TOKEN = 'ghs_secretTOKENvalue123';

interface Call {
  method: string;
  url: string;
  auth?: string;
  body?: unknown;
}

/** A fetch that answers like the GitHub REST API from an in-memory list of comments. */
function fakeGitHub(initial: Comment[], options: { pageSize?: number; userStatus?: number; login?: string; failWrites?: number } = {}) {
  const comments = initial.map((c) => ({ ...c }));
  const calls: Call[] = [];
  let nextId = 9000;
  const json = (status: number, data: unknown, headers: Record<string, string> = {}) =>
    new Response(status === 204 ? null : JSON.stringify(data), { status, headers });
  const fetch = async (url: string, init: { method: string; headers: Record<string, string>; body?: string }) => {
    const u = new URL(url);
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ method: init.method, url, auth: init.headers.authorization, body });
    const p = u.pathname;
    if (p === '/user') return options.userStatus === 200 ? json(200, { login: options.login }) : json(403, { message: 'Resource not accessible by integration' });
    if (init.method !== 'GET' && options.failWrites) return json(options.failWrites, { message: 'Resource not accessible by integration' });
    if (p.endsWith('/issues/7/comments') && init.method === 'GET') {
      const size = options.pageSize ?? 100;
      const page = Number(u.searchParams.get('page') ?? '1');
      const slice = comments.slice((page - 1) * size, page * size);
      const last = Math.ceil(comments.length / size);
      const headers: Record<string, string> = {};
      if (page < last) headers.link = `<https://api.github.com${p}?per_page=${size}&page=${page + 1}>; rel="next", <https://api.github.com${p}?page=${last}>; rel="last"`;
      return json(200, slice, headers);
    }
    if (p.endsWith('/issues/7/comments') && init.method === 'POST') {
      const c = { id: nextId++, body: body.body, user: { login: 'github-actions[bot]' } };
      comments.push(c);
      return json(201, c);
    }
    const m = /\/issues\/comments\/(\d+)$/.exec(p);
    if (m) {
      const i = comments.findIndex((c) => c.id === Number(m[1]));
      if (i === -1) return json(404, { message: 'Not Found' });
      if (init.method === 'PATCH') {
        comments[i]!.body = body.body;
        return json(200, comments[i]);
      }
      if (init.method === 'DELETE') {
        comments.splice(i, 1);
        return json(204, null);
      }
    }
    if (p.endsWith('/pulls/7/files')) {
      return json(200, [{ filename: 'a.md', status: 'modified' }]);
    }
    return json(404, { message: 'Not Found' });
  };
  return { fetch, calls, comments };
}

const bot = { login: 'github-actions[bot]' };
const human = { login: 'octocat' };
/** Recorded-style page of comments: chatter, a human quoting our marker, and (sometimes) ours. */
function history(withOurs: boolean): Comment[] {
  const list: Comment[] = Array.from({ length: 130 }, (_, i) => ({ id: i + 1, body: `Comment ${i + 1}`, user: i % 3 ? human : { login: 'renovate[bot]' } }));
  list.push({ id: 500, body: `${MARKER}\n### Prose check\n\nCopied from another PR by hand.`, user: human });
  list.push({ id: 501, body: `Quoting: ${MARKER}`, user: bot });
  if (withOurs) list.push({ id: 600, body: `${MARKER}\nold body`, user: bot });
  return list;
}

describe('createClient', () => {
  it('follows Link pagination and sends the token only as a header', async () => {
    const gh = fakeGitHub(history(false), { pageSize: 50 });
    const client = createClient({ token: TOKEN, fetch: gh.fetch });
    const all = await client.listComments(repo, 7);
    expect(all).toHaveLength(132);
    expect(gh.calls.map((c) => c.url)).toEqual([
      'https://api.github.com/repos/acme/docs/issues/7/comments?per_page=100',
      'https://api.github.com/repos/acme/docs/issues/7/comments?per_page=50&page=2',
      'https://api.github.com/repos/acme/docs/issues/7/comments?per_page=50&page=3',
    ]);
    expect(gh.calls.every((c) => c.auth === `Bearer ${TOKEN}` && !c.url.includes(TOKEN))).toBe(true);
  });

  it('refuses to follow a link to another host', async () => {
    const fetch = async () => new Response('[]', { status: 200, headers: { link: '<https://evil.example/next>; rel="next"' } });
    const client = createClient({ token: TOKEN, fetch });
    await expect(client.listComments(repo, 7)).rejects.toThrow('Refusing to follow a link');
  });

  it('reports API errors without the token, and whoami falls back to null', async () => {
    const gh = fakeGitHub([], { failWrites: 403 });
    const client = createClient({ token: TOKEN, fetch: gh.fetch });
    const error = await client.createComment(repo, 7, 'x').catch((e: Error) => e);
    expect(String(error)).toContain('POST /repos/acme/docs/issues/7/comments failed with 403: Resource not accessible');
    expect(String(error)).not.toContain(TOKEN);
    expect(await client.whoami()).toBeNull();
    const pat = createClient({ token: TOKEN, fetch: fakeGitHub([], { userStatus: 200, login: 'me' }).fetch });
    expect(await pat.whoami()).toBe('me');
  });

  it('uses a GitHub Enterprise API url', async () => {
    const urls: string[] = [];
    const client = createClient({
      apiUrl: 'https://ghe.example.com/api/v3/',
      fetch: async (url) => {
        urls.push(url);
        return new Response('[]', { status: 200 });
      },
    });
    await client.listPullFiles(repo, 7);
    expect(urls).toEqual(['https://ghe.example.com/api/v3/repos/acme/docs/pulls/7/files?per_page=100']);
  });
});

describe('sticky comment', () => {
  it('matches only our own login with the marker at the start', () => {
    expect(findOwnComments(history(true), 'github-actions[bot]').map((c) => c.id)).toEqual([600]);
    expect(findOwnComments(history(false), 'github-actions[bot]')).toEqual([]);
  });

  it('creates a comment when none of ours exists, even if someone else posted similar text', async () => {
    const gh = fakeGitHub(history(false), { pageSize: 50 });
    const result = await upsertComment(createClient({ token: TOKEN, fetch: gh.fetch }), repo, 7, `${MARKER}\nnew`, 'github-actions[bot]');
    expect(result.action).toBe('created');
    expect(gh.comments.find((c) => c.id === 500)!.body).toContain('Copied from another PR');
    expect(gh.calls.filter((c) => c.method !== 'GET')).toEqual([
      expect.objectContaining({ method: 'POST', body: { body: `${MARKER}\nnew` } }),
    ]);
  });

  it('updates our comment found on a later page', async () => {
    const gh = fakeGitHub(history(true), { pageSize: 50 });
    const result = await upsertComment(createClient({ token: TOKEN, fetch: gh.fetch }), repo, 7, `${MARKER}\nnew`, 'github-actions[bot]');
    expect(result).toEqual({ action: 'updated', id: 600 });
    expect(gh.comments.find((c) => c.id === 600)!.body).toBe(`${MARKER}\nnew`);
    expect(gh.calls.filter((c) => c.method === 'POST')).toEqual([]);
  });

  it('leaves an identical comment alone and deletes duplicates of ours', async () => {
    const list = [...history(true), { id: 601, body: `${MARKER}\nduplicate`, user: bot }];
    const gh = fakeGitHub(list);
    const client = createClient({ token: TOKEN, fetch: gh.fetch });
    expect(await upsertComment(client, repo, 7, `${MARKER}\nold body`, 'github-actions[bot]')).toEqual({ action: 'unchanged', id: 600 });
    expect(gh.comments.some((c) => c.id === 601)).toBe(false);
    expect(gh.calls.filter((c) => c.method === 'PATCH')).toEqual([]);
  });

  it('removes only our comments', async () => {
    const gh = fakeGitHub(history(true), { pageSize: 50 });
    expect(await removeComments(createClient({ token: TOKEN, fetch: gh.fetch }), repo, 7, 'github-actions[bot]')).toBe(1);
    expect(gh.comments.map((c) => c.id)).toContain(500);
    expect(gh.comments.map((c) => c.id)).not.toContain(600);
  });

  it('works against a hand-written fake client too', async () => {
    const log: string[] = [];
    const client: Client = {
      listPullFiles: async () => [],
      listComments: async () => [{ id: 1, body: `${MARKER}\nx`, user: { login: 'my-app[bot]' } }],
      createComment: async () => {
        log.push('create');
        return { id: 2 };
      },
      updateComment: async (_r, id) => log.push(`update ${id}`),
      deleteComment: async (_r, id) => {
        log.push(`delete ${id}`);
      },
      whoami: async () => 'my-app[bot]',
    };
    await upsertComment(client, repo, 7, 'y', 'my-app[bot]');
    await upsertComment(client, repo, 7, 'y', 'github-actions[bot]');
    expect(log).toEqual(['update 1', 'create']);
  });
});
