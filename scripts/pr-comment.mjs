#!/usr/bin/env node
// The GitHub Action's runner: finds the prose files a pull request changes,
// runs prose-deslop on them, keeps one sticky PR comment up to date, and
// decides whether the check fails. Node 20+, no dependencies.
//
// The pure parts (inputs, file selection, comment Markdown, exit decision)
// are exported for tests. GitHub API calls go through a small client that
// tests replace. Importing this file runs nothing.

import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const NAME = 'prose-deslop';
/** Hidden first line of the sticky comment. Only comments by this action's own login that start with it are touched. */
export const MARKER = '<!-- prose-deslop:pr-comment -->';
export const DEFAULT_LOGIN = 'github-actions[bot]';
export const PROSE_EXTENSIONS = ['.md', '.mdx', '.markdown', '.txt'];
/** Pull request file statuses whose file exists at the head commit. "removed" is left out. */
const PRESENT_STATUSES = new Set(['added', 'modified', 'renamed', 'copied', 'changed']);

export const LIMITS = {
  /** Findings shown openly per file. */
  perFile: 5,
  /** Findings shown openly across the whole comment. */
  overall: 25,
  /** Findings listed inside each file's collapsed section. */
  hiddenPerFile: 40,
  /** GitHub rejects comments over 65536 characters; stay well under. */
  maxLength: 60000,
  /** Files listed in the score table; the rest are counted in one row. */
  tableRows: 50,
  /** Width of a quoted passage. */
  passageWidth: 80,
};

// ---------------------------------------------------------------------------
// Inputs

export class InputError extends Error {}

function bool(name, value, fallback) {
  const v = (value ?? '').trim().toLowerCase();
  if (v === '') return fallback;
  if (v === 'true') return true;
  if (v === 'false') return false;
  throw new InputError(`Input "${name}" must be true or false, got "${value}".`);
}

/** Read the action's inputs from the environment variables action.yml sets. */
export function parseInputs(env) {
  const rawMax = (env.DESLOP_MAX_SCORE ?? '').trim();
  let maxScore;
  if (rawMax !== '') {
    const n = Number(rawMax);
    if (!Number.isInteger(n) || n < 0 || n > 100) throw new InputError(`Input "max-score" must be a whole number from 0 to 100, got "${rawMax}".`);
    maxScore = n;
  }
  let failOn = (env.DESLOP_FAIL_ON ?? '').trim().toLowerCase() || 'never';
  if (failOn === 'warn') failOn = 'warning';
  if (!['error', 'warning', 'never'].includes(failOn)) {
    throw new InputError(`Input "fail-on" must be error, warning or never, got "${env.DESLOP_FAIL_ON}".`);
  }
  const version = (env.DESLOP_VERSION ?? '').trim() || 'latest';
  if (!/^[A-Za-z0-9][A-Za-z0-9.+\-_^~<>=| ]*$/.test(version)) throw new InputError(`Input "version" is not an npm version: "${version}".`);
  const files = (env.DESLOP_FILES ?? '')
    .split(/[\n,]/)
    .map((s) => s.trim())
    .filter(Boolean);
  return {
    maxScore,
    failOn,
    sarif: bool('sarif', env.DESLOP_SARIF, false),
    comment: bool('comment', env.DESLOP_COMMENT, true),
    files,
    version,
  };
}

// ---------------------------------------------------------------------------
// File selection

/** Compile a glob (forward slashes, `*`, `**`, `?`, `[...]`, `{a,b}`) into an anchored regular expression. */
export function globToRegExp(glob) {
  let re = '';
  let braces = 0;
  const g = glob.replace(/^\.\//, '');
  for (let i = 0; i < g.length; i++) {
    const ch = g[i];
    if (ch === '*') {
      if (g[i + 1] === '*' && (i === 0 || g[i - 1] === '/') && (i + 2 === g.length || g[i + 2] === '/')) {
        if (i + 2 === g.length) re += '.*';
        else {
          re += '(?:[^/]+/)*';
          i++;
        }
        i++;
        continue;
      }
      re += '[^/]*';
    } else if (ch === '?') re += '[^/]';
    else if (ch === '[') {
      const close = g.indexOf(']', i + 1);
      if (close === -1) re += '\\[';
      else {
        re += `[${g.slice(i + 1, close).replace(/^!/, '^').replace(/\\/g, '\\\\')}]`;
        i = close;
      }
    } else if (ch === '{') {
      braces++;
      re += '(?:';
    } else if (ch === '}' && braces > 0) {
      braces--;
      re += ')';
    } else if (ch === ',' && braces > 0) re += '|';
    else re += ch.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
  }
  return new RegExp(`^${re}$`);
}

/** Does this repository-relative path count as prose, by extension or by the `files` globs? */
export function isProse(file, globs = []) {
  if (globs.length > 0) return globs.some((g) => globToRegExp(g).test(file));
  return PROSE_EXTENSIONS.includes(path.posix.extname(file).toLowerCase());
}

/** From the pull request's file list, the prose files that exist at the head (added, modified, renamed; not deleted). */
export function selectChangedProse(prFiles, globs = []) {
  const out = [];
  for (const f of prFiles) {
    if (!PRESENT_STATUSES.has(f.status)) continue;
    if (isProse(f.filename, globs) && !out.includes(f.filename)) out.push(f.filename);
  }
  return out.sort();
}

/** Walk the workspace for files matching the globs (used outside pull requests). */
export function findFiles(root, globs) {
  const out = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) {
        const rel = path.relative(root, full).split(path.sep).join('/');
        if (isProse(rel, globs)) out.push(rel);
      }
    }
  };
  walk(root);
  return out.sort();
}

// ---------------------------------------------------------------------------
// Comment Markdown

/** Inline code that survives backticks and pipes in the text. */
export function codeSpan(text, inTable = false) {
  let s = text.replace(/\s+/g, ' ').trim();
  if (inTable) s = s.replace(/\|/g, '\\|');
  const longest = Math.max(0, ...[...s.matchAll(/`+/g)].map((m) => m[0].length));
  const fence = '`'.repeat(longest + 1);
  const pad = s.startsWith('`') || s.endsWith('`') ? ' ' : '';
  return `${fence}${pad}${s}${pad}${fence}`;
}

function plural(n, one, many = `${one}s`) {
  return `${n} ${n === 1 ? one : many}`;
}

/** The words shown for one finding: its label and the quoted passage, or its count. */
export function describeFinding(f, width = LIMITS.passageWidth) {
  const where = f.line ? ` (line ${f.line})` : '';
  if (f.summary) return `${f.label}: ${f.summary}${where}`;
  let passage = (f.text ?? '').replace(/\s+/g, ' ').trim();
  if (passage.length > width) passage = `${passage.slice(0, width - 1).trimEnd()}…`;
  return `${f.label}: ${codeSpan(passage)}${where}`;
}

/** Findings in the order worth reading: errors first, then the rules that cost the most score, then by line. */
export function rankFindings(file) {
  const weight = file.score?.byRule ?? {};
  return [...file.findings].sort(
    (a, b) =>
      (b.severity === 'error') - (a.severity === 'error') ||
      (weight[b.ruleId] ?? 0) - (weight[a.ruleId] ?? 0) ||
      a.line - b.line ||
      a.column - b.column,
  );
}

function bandWords(score) {
  return score.lowConfidence ? `${score.band} (short text)` : score.band;
}

/** One line that sums up the report. */
export function summaryLine(report) {
  const files = report.files;
  const total = files.reduce((n, f) => n + f.findings.length, 0);
  const checked = `Checked ${plural(files.length, 'changed prose file')}`;
  if (total === 0) return `${checked}. Nothing to flag.`;
  const worst = [...files].sort((a, b) => b.score.value - a.score.value)[0];
  const flagged = files.filter((f) => f.findings.length > 0).length;
  return `${checked}; ${plural(flagged, 'file has', 'files have')} ${plural(total, 'finding')}. Highest slop score: ${worst.score.value} (${worst.score.band}) in ${codeSpan(worst.filePath ?? 'stdin')}.`;
}

/**
 * Build the sticky comment from the linter's JSON report.
 * Openly shows up to `perFile` findings per file and `overall` in total;
 * the rest of each file's findings go in a collapsed section, itself capped.
 */
export function renderComment(report, options = {}) {
  const limits = { ...LIMITS, ...options };
  const lines = [MARKER, '### Prose check', '', summaryLine(report), ''];
  lines.push('| File | Slop score | Band |', '| --- | ---: | --- |');
  const byScore = [...report.files].sort((a, b) => b.score.value - a.score.value || String(a.filePath).localeCompare(String(b.filePath)));
  for (const f of byScore.slice(0, limits.tableRows)) {
    lines.push(`| ${codeSpan(f.filePath ?? 'stdin', true)} | ${f.score.value} | ${bandWords(f.score)} |`);
  }
  const unlisted = byScore.slice(limits.tableRows);
  if (unlisted.length > 0) lines.push(`| ${plural(unlisted.length, 'more file')} | ${unlisted[0].score.value} or less | |`);

  let shownOverall = 0;
  for (const f of byScore) {
    if (f.findings.length === 0) continue;
    const ranked = rankFindings(f);
    const open = Math.max(0, Math.min(limits.perFile, limits.overall - shownOverall, ranked.length));
    shownOverall += open;
    const name = codeSpan(f.filePath ?? 'stdin');
    lines.push('', `${name}, ${plural(f.findings.length, 'finding')}:`);
    if (open > 0) lines.push('');
    for (const finding of ranked.slice(0, open)) lines.push(`- ${describeFinding(finding, limits.passageWidth)}`);
    const rest = ranked.slice(open);
    if (rest.length === 0) continue;
    const listed = rest.slice(0, limits.hiddenPerFile);
    const label = open === 0 ? plural(rest.length, 'finding') : plural(rest.length, 'more finding');
    lines.push('', '<details>', `<summary>${label} in this file</summary>`, '');
    for (const finding of listed) lines.push(`- ${describeFinding(finding, limits.passageWidth)}`);
    if (rest.length > listed.length) lines.push(`- ${rest.length - listed.length} more not listed here; run ${NAME} on the file to see every one.`);
    lines.push('', '</details>');
  }

  lines.push(
    '',
    `<sub>Slop scores run from 0 to 100: up to 15 is clean, up to 40 is mixed, above 40 is sloppy. Checked by ${NAME} ${report.tool?.version ?? ''}.</sub>`.replace(' .', '.'),
    '',
  );
  const body = lines.join('\n');
  if (body.length > limits.maxLength && limits.hiddenPerFile > 0) {
    return renderComment(report, { ...options, hiddenPerFile: Math.floor(limits.hiddenPerFile / 2) });
  }
  if (body.length > limits.maxLength && limits.passageWidth > 20) {
    return renderComment(report, { ...options, hiddenPerFile: 0, passageWidth: 20, perFile: Math.min(limits.perFile, 2) });
  }
  return body;
}

// ---------------------------------------------------------------------------
// Exit decision

/**
 * Decide whether the check fails. `report` is null when no prose file changed.
 * Fails (code 1) when fail-on is "error" and there are error findings, when it
 * is "warning" and there are any findings, or when a file scores above max-score.
 */
export function decideExit(report, { maxScore, failOn = 'never' } = {}) {
  const reasons = [];
  if (report) {
    let errors = 0;
    let warnings = 0;
    for (const f of report.files) {
      for (const finding of f.findings) {
        if (finding.severity === 'error') errors++;
        else warnings++;
      }
    }
    if (failOn === 'error' && errors > 0) reasons.push(`${plural(errors, 'error-level finding')} (fail-on: error)`);
    if (failOn === 'warning' && errors + warnings > 0) reasons.push(`${plural(errors + warnings, 'finding')} (fail-on: warning)`);
    if (maxScore !== undefined) {
      for (const f of report.files) {
        if (f.score.value > maxScore) reasons.push(`${f.filePath ?? 'stdin'} scores ${f.score.value}, above max-score ${maxScore}`);
      }
    }
  }
  return { code: reasons.length > 0 ? 1 : 0, reasons };
}

// ---------------------------------------------------------------------------
// GitHub API

export class GitHubError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

function nextLink(header) {
  if (!header) return undefined;
  for (const part of header.split(',')) {
    const m = /<([^>]+)>\s*;\s*rel="?next"?/.exec(part);
    if (m) return m[1];
  }
  return undefined;
}

/** A minimal REST client on the built-in fetch. The token goes in one header and is never logged. */
export function createClient({ token, apiUrl = 'https://api.github.com', fetch: fetchImpl = globalThis.fetch }) {
  const base = apiUrl.replace(/\/+$/, '');
  const origin = new URL(base).origin;
  async function request(method, url, body) {
    const full = url.startsWith('http') ? url : `${base}${url}`;
    // Never send the token anywhere but the API host, even if a Link header says so.
    if (new URL(full).origin !== origin) throw new GitHubError(`Refusing to follow a link off ${origin}.`, 0);
    const headers = {
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
      'user-agent': NAME,
    };
    if (token) headers.authorization = `Bearer ${token}`;
    if (body !== undefined) headers['content-type'] = 'application/json';
    const res = await fetchImpl(full, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = text;
    }
    if (!res.ok) {
      const detail = data && typeof data === 'object' && data.message ? `: ${data.message}` : '';
      throw new GitHubError(`${method} ${new URL(full).pathname} failed with ${res.status}${detail}`, res.status);
    }
    return { data, link: res.headers.get('link') };
  }
  async function paginate(url) {
    const out = [];
    let next = `${url}${url.includes('?') ? '&' : '?'}per_page=100`;
    while (next) {
      const { data, link } = await request('GET', next);
      if (Array.isArray(data)) out.push(...data);
      next = nextLink(link);
    }
    return out;
  }
  const repoPath = (repo) => `/repos/${repo.owner}/${repo.repo}`;
  return {
    listPullFiles: (repo, number) => paginate(`${repoPath(repo)}/pulls/${number}/files`),
    listComments: (repo, number) => paginate(`${repoPath(repo)}/issues/${number}/comments`),
    createComment: async (repo, number, body) => (await request('POST', `${repoPath(repo)}/issues/${number}/comments`, { body })).data,
    updateComment: async (repo, id, body) => (await request('PATCH', `${repoPath(repo)}/issues/comments/${id}`, { body })).data,
    deleteComment: async (repo, id) => {
      await request('DELETE', `${repoPath(repo)}/issues/comments/${id}`);
    },
    /** The token's login, or null when the token cannot ask (the workflow's GITHUB_TOKEN cannot). */
    whoami: async () => {
      try {
        return (await request('GET', '/user')).data?.login ?? null;
      } catch {
        return null;
      }
    },
  };
}

/** This action's earlier comments: written by `login` and starting with the marker. Others' comments are never matched. */
export function findOwnComments(comments, login) {
  return comments.filter((c) => c.user?.login === login && typeof c.body === 'string' && c.body.trimStart().startsWith(MARKER));
}

/** Create the sticky comment, or update the existing one (and delete any duplicates). */
export async function upsertComment(client, repo, number, body, login) {
  const own = findOwnComments(await client.listComments(repo, number), login);
  if (own.length === 0) {
    const created = await client.createComment(repo, number, body);
    return { action: 'created', id: created?.id };
  }
  const [keep, ...extra] = own;
  for (const c of extra) await client.deleteComment(repo, c.id);
  if (keep.body === body) return { action: 'unchanged', id: keep.id };
  await client.updateComment(repo, keep.id, body);
  return { action: 'updated', id: keep.id };
}

/** Delete this action's comments; returns how many went. */
export async function removeComments(client, repo, number, login) {
  const own = findOwnComments(await client.listComments(repo, number), login);
  for (const c of own) await client.deleteComment(repo, c.id);
  return own.length;
}

// ---------------------------------------------------------------------------
// Running the linter

/** Run `npx --yes prose-deslop@<version> --format <format> <files>` in `cwd`. */
export function npxLinter({ version, format, files, cwd, env }) {
  const childEnv = { ...env };
  // The linter needs no GitHub credentials.
  for (const key of Object.keys(childEnv)) if (/TOKEN/i.test(key)) delete childEnv[key];
  const res = spawnSync('npx', ['--yes', `${NAME}@${version}`, '--format', format, ...files.map((f) => `./${f}`)], {
    cwd,
    env: childEnv,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  });
  return { status: res.status, stdout: res.stdout ?? '', stderr: res.stderr ?? (res.error ? String(res.error.message) : '') };
}

function lastLines(text, n = 15) {
  return text.trim().split('\n').slice(-n).join('\n');
}

/** The linter exits 0 or 1 with a report; anything else (2, or npx failing to fetch the package) is a failure to run. */
async function lintOrThrow(runLinter, args) {
  const res = await runLinter(args);
  if (res.status === 0 || res.status === 1) {
    try {
      return { parsed: args.format === 'json' ? JSON.parse(res.stdout) : undefined, stdout: res.stdout };
    } catch {
      // fall through
    }
  }
  const why = lastLines(res.stderr || res.stdout || '') || 'no output';
  throw new Error(`Could not run ${NAME}@${args.version} (exit ${res.status}). Is that version published on npm?\n${why}`);
}

// ---------------------------------------------------------------------------
// Main

function pullNumber(event) {
  if (event?.pull_request?.number) return event.pull_request.number;
  if (event?.issue?.pull_request && event.issue.number) return event.issue.number;
  return undefined;
}

/**
 * Everything the action does. Returns the exit code: 0 pass, 1 gate failed,
 * 2 could not run. All side effects come through `deps` so tests can fake them.
 */
export async function main(deps = {}) {
  const env = deps.env ?? process.env;
  const log = deps.log ?? ((line) => process.stdout.write(`${line}\n`));
  const runLinter = deps.runLinter ?? npxLinter;
  const workspace = env.GITHUB_WORKSPACE || deps.cwd || process.cwd();
  const output = (key, value) => {
    if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `${key}=${value}\n`);
  };
  const warn = (msg) => log(`::warning::${msg.replace(/\n/g, '%0A')}`);

  let inputs;
  try {
    inputs = parseInputs(env);
  } catch (error) {
    log(`::error::${error.message}`);
    return 2;
  }

  try {
    const event = env.GITHUB_EVENT_PATH && existsSync(env.GITHUB_EVENT_PATH) ? JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, 'utf8')) : {};
    const [owner, repoName] = (env.GITHUB_REPOSITORY ?? '/').split('/');
    const repo = { owner, repo: repoName };
    const number = pullNumber(event);
    const client = deps.client ?? createClient({ token: env.DESLOP_GITHUB_TOKEN, apiUrl: env.GITHUB_API_URL || undefined });
    let login;
    const me = async () => (login ??= (await client.whoami()) ?? DEFAULT_LOGIN);

    let files;
    if (number !== undefined) {
      const changed = selectChangedProse(await client.listPullFiles(repo, number), inputs.files);
      files = changed.filter((f) => existsSync(path.join(workspace, f)));
      if (changed.length > 0 && files.length === 0) {
        throw new Error('The changed files are not on disk. Add actions/checkout before this action.');
      }
      if (files.length < changed.length) warn(`Skipped ${changed.length - files.length} changed file(s) missing from the checkout.`);
    } else if (inputs.files.length > 0) {
      files = findFiles(workspace, inputs.files);
    } else {
      log(`Not a pull request and no "files" input, so there is nothing to check.`);
      files = [];
    }
    output('files-checked', files.length);

    if (files.length === 0) {
      log('No changed prose files.');
      if (number !== undefined && inputs.comment) {
        try {
          const removed = await removeComments(client, repo, number, await me());
          if (removed > 0) log(`Removed ${plural(removed, 'earlier comment')}.`);
        } catch (error) {
          warn(`Could not remove the earlier comment: ${error.message}`);
        }
      }
      output('failed', 'false');
      return 0;
    }

    log(`Checking ${plural(files.length, 'file')} with ${NAME}@${inputs.version}.`);
    const report = (await lintOrThrow(runLinter, { version: inputs.version, format: 'json', files, cwd: workspace, env })).parsed;
    const highest = Math.max(0, ...report.files.map((f) => f.score.value));
    output('highest-score', highest);

    if (inputs.sarif) {
      try {
        const { stdout } = await lintOrThrow(runLinter, { version: inputs.version, format: 'sarif', files, cwd: workspace, env });
        const sarifPath = path.join(env.RUNNER_TEMP || workspace, `${NAME}.sarif`);
        (deps.writeFile ?? writeFileSync)(sarifPath, stdout);
        output('sarif-file', sarifPath);
        log(`Wrote SARIF to ${sarifPath}.`);
      } catch (error) {
        warn(`SARIF output failed, so nothing will be uploaded: ${error.message}`);
      }
    }

    const body = renderComment(report);
    if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, body.replace(MARKER, ''));
    if (number !== undefined && inputs.comment) {
      try {
        const result = await upsertComment(client, repo, number, body, await me());
        log(`Comment ${result.action}.`);
      } catch (error) {
        // Pull requests from forks get a read-only token; the check itself still runs.
        warn(`Could not write the PR comment: ${error.message}`);
      }
    } else {
      log(summaryLine(report));
    }

    const decision = decideExit(report, inputs);
    output('failed', decision.code === 0 ? 'false' : 'true');
    for (const reason of decision.reasons) log(`::error::${reason}`);
    return decision.code;
  } catch (error) {
    log(`::error::${String(error.message).replace(/\n/g, '%0A')}`);
    return 2;
  }
}

function isMain() {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isMain()) {
  process.exitCode = await main();
}
