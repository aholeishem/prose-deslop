#!/usr/bin/env node
// Corpus evaluation: how well the linter separates machine-written from human-written prose.
//
//   node scripts/eval.mjs                 summary tables
//   node scripts/eval.mjs --json          the same data as JSON
//   node scripts/eval.mjs --details <id>  every finding of rule <id> (or "all") on the human sets
//   node scripts/eval.mjs --misses        slop documents that are not flagged
//   node scripts/eval.mjs --tracked-only  use only the sample files git tracks (how the published numbers are made)
//   node scripts/eval.mjs --preset <name> run a preset other than "recommended", e.g. "all" to measure off-by-default rules
//
// Committed sets are split by file number: NN divisible by 3 is HELD-OUT, the rest DEV.
// Everything used for tuning (per-rule table, --details, --misses) looks at DEV only;
// held-out documents appear only in the held-out detection row.

import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** Highest score in the clean band; must match BANDS in src/core/score.ts. */
export const CLEAN_MAX = 15;

/** The one place that decides whether a document counts as flagged: its score is above the clean band. */
export function isFlagged(result) {
  return result.score.value > CLEAN_MAX;
}

/** Nearest-rank percentile (p in 0..1) of an ascending list; null when empty. */
export function percentile(sorted, p) {
  if (sorted.length === 0) return null;
  const rank = Math.max(1, Math.ceil(p * sorted.length));
  return sorted[Math.min(rank, sorted.length) - 1];
}

/** Score distribution of a set: min, median, 90th percentile, max, and the share in each band. */
export function distribution(scores) {
  const values = scores.map((s) => s.value).sort((a, b) => a - b);
  const n = values.length;
  const share = (band) => ratio(scores.filter((s) => s.band === band).length, n);
  return {
    docs: n,
    min: n ? values[0] : null,
    median: percentile(values, 0.5),
    p90: percentile(values, 0.9),
    max: n ? values[n - 1] : null,
    clean: share('clean'),
    mixed: share('mixed'),
    sloppy: share('sloppy'),
  };
}

/** 'dev' | 'held-out' | null (null: the name does not start with two digits). */
export function splitOf(name) {
  const m = /^(\d{2})-/.exec(name);
  if (!m) return null;
  return Number(m[1]) % 3 === 0 ? 'held-out' : 'dev';
}

/** Ratio, or null when the denominator is zero. */
export function ratio(num, den) {
  return den === 0 ? null : num / den;
}

/** Document-level confusion counts: slop is the positive class, clean the negative. */
export function confusion(slopFlags, cleanFlags) {
  const tp = slopFlags.filter(Boolean).length;
  const fn = slopFlags.length - tp;
  const fp = cleanFlags.filter(Boolean).length;
  const tn = cleanFlags.length - fp;
  return { tp, fp, fn, tn, precision: ratio(tp, tp + fp), recall: ratio(tp, tp + fn) };
}

/**
 * Per-rule statistics for one set of documents.
 * docs: [{ wordCount, findings: [{ ruleId }] }]; ruleIds: rules to report (zero rows included).
 */
export function ruleStats(docs, ruleIds) {
  const words = docs.reduce((n, d) => n + d.wordCount, 0);
  const out = {};
  for (const id of ruleIds) {
    let docsHit = 0;
    let findings = 0;
    for (const d of docs) {
      const k = d.findings.filter((f) => f.ruleId === id).length;
      findings += k;
      if (k > 0) docsHit++;
    }
    out[id] = { docs: docsHit, share: ratio(docsHit, docs.length), per1k: ratio(findings * 1000, words) };
  }
  return out;
}

/** One-line passage for --details: the summary if there is one, else the text collapsed and cut at 100. */
export function passage(finding) {
  if (finding.summary) return finding.summary;
  const t = finding.text.replace(/\s+/g, ' ').trim();
  return t.length > 100 ? `${t.slice(0, 99)}…` : t;
}

export const PRESETS = ['recommended', 'strict', 'all', 'none'];

/**
 * Parse the command line. Returns { json, misses, details, trackedOnly, preset }
 * or { error } with a one-line message.
 */
export function parseArgs(argv) {
  const out = { json: false, misses: false, details: undefined, trackedOnly: false, preset: 'recommended' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') out.json = true;
    else if (a === '--misses') out.misses = true;
    else if (a === '--tracked-only') out.trackedOnly = true;
    else if (a === '--details' || a === '--preset') {
      const v = argv[++i];
      if (!v || v.startsWith('--')) return { error: `${a} needs a value` };
      if (a === '--details') out.details = v;
      else if (!PRESETS.includes(v)) return { error: `unknown preset "${v}"; use one of ${PRESETS.join(', ')}` };
      else out.preset = v;
    } else return { error: `unknown option "${a}"` };
  }
  return out;
}

/**
 * The files under `dirs` that git tracks, as absolute paths, or null when git
 * cannot say (not a git repository, or no git). Read-only: runs `git ls-files`.
 */
export function trackedFiles(root, dirs) {
  try {
    const out = execFileSync('git', ['ls-files', '-z', '--', ...dirs], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    return new Set(out.split('\0').filter(Boolean).map((f) => resolve(root, f)));
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- CLI

const ROOT = resolve(fileURLToPath(import.meta.url), '../..');

function listFiles(dir, test) {
  try {
    if (!statSync(dir).isDirectory()) return [];
    return readdirSync(dir).filter(test).sort().map((f) => join(dir, f));
  } catch {
    return [];
  }
}

function loadSet(lint, dir, test, options = {}) {
  const docs = [];
  for (const path of listFiles(dir, test)) {
    if (options.keep && !options.keep.has(resolve(path))) continue;
    let text;
    try {
      text = readFileSync(path, 'utf8');
    } catch {
      continue;
    }
    const r = lint(text, options.lintOptions);
    const name = path.slice(dir.length + 1);
    docs.push({
      file: relative(ROOT, path),
      name,
      split: splitOf(name),
      wordCount: r.wordCount,
      findings: r.findings,
      score: r.score,
    });
  }
  return docs;
}

const fmtPct = (x) => (x === null ? 'n/a' : `${(x * 100).toFixed(1)}%`);
const fmtNum = (x) => (x === null ? 'n/a' : x.toFixed(2));

function table(rows) {
  const widths = rows[0].map((_, i) => Math.max(...rows.map((r) => String(r[i]).length)));
  return rows
    .map((r) => r.map((c, i) => (i === 0 ? String(c).padEnd(widths[i]) : String(c).padStart(widths[i]))).join('  '))
    .join('\n');
}

async function main(argv) {
  const args = parseArgs(argv);
  if (args.error) {
    console.error(`eval.mjs: ${args.error}`);
    console.error('usage: eval.mjs [--json] [--details <ruleId>|all] [--misses] [--tracked-only] [--preset <name>]');
    process.exit(2);
  }
  const { json, misses, details, trackedOnly, preset } = args;

  const { lint, builtinRules } = await import(pathToFileURL(join(ROOT, 'dist/index.js')).href);
  const ruleIds = builtinRules.map((r) => r.meta.id);
  if (details && details !== 'all' && !ruleIds.includes(details)) {
    console.error(`unknown rule "${details}"; known: ${ruleIds.join(', ')}`);
    process.exit(2);
  }

  // The committed samples. --tracked-only drops files git does not track, such as private samples.
  let keep;
  if (trackedOnly) {
    keep = trackedFiles(ROOT, ['fixtures/slop', 'fixtures/clean']);
    if (keep === null) {
      console.error(
        'eval.mjs: --tracked-only needs git, and this is not a git repository (or git is not installed). ' +
          'Using every sample file found instead; the numbers may differ from the published ones if you added files.',
      );
      keep = undefined;
    }
  }
  const lintOptions = preset === 'recommended' ? undefined : { config: { extends: preset } };
  const numbered = (f) => f.endsWith('.md') && splitOf(f) !== null;
  const slop = loadSet(lint, join(ROOT, 'fixtures/slop'), numbered, { keep, lintOptions });
  const clean = loadSet(lint, join(ROOT, 'fixtures/clean'), numbered, { keep, lintOptions });
  // The downloaded corpus is never tracked; it is the same for everyone who runs fetch-corpus.mjs.
  const corpus = loadSet(lint, join(ROOT, 'corpus/cache/human'), (f) => f.endsWith('.txt'), { lintOptions });
  const part = (docs, split) => docs.filter((d) => d.split === split);

  const detection = {};
  for (const split of ['dev', 'held-out']) {
    detection[split] = confusion(part(slop, split).map(isFlagged), part(clean, split).map(isFlagged));
  }
  // Held-out sets appear here only as aggregate numbers.
  const scoreSets = {
    'machine (dev)': part(slop, 'dev'),
    'clean (dev)': part(clean, 'dev'),
    'human corpus': corpus,
    'machine (held-out)': part(slop, 'held-out'),
    'clean (held-out)': part(clean, 'held-out'),
  };
  const scores = Object.fromEntries(
    Object.entries(scoreSets).map(([k, docs]) => [k, distribution(docs.map((d) => d.score))]),
  );
  const sets = { 'slop (dev)': part(slop, 'dev'), 'clean (dev)': part(clean, 'dev'), 'human corpus': corpus };
  const perRule = Object.fromEntries(Object.entries(sets).map(([k, docs]) => [k, ruleStats(docs, ruleIds)]));
  const totals = {};
  for (const [k, docs] of [['slop', slop], ['clean', clean], ['human corpus', corpus]]) {
    totals[k] = {
      docs: docs.length,
      dev: docs.filter((d) => d.split === 'dev').length,
      heldOut: docs.filter((d) => d.split === 'held-out').length,
      words: docs.reduce((n, d) => n + d.wordCount, 0),
    };
  }

  const ids = details === 'all' ? ruleIds : details ? [details] : [];
  const detailRows = [];
  for (const docs of [part(clean, 'dev'), corpus]) {
    for (const d of docs) {
      for (const f of d.findings) {
        if (ids.includes(f.ruleId)) detailRows.push({ ruleId: f.ruleId, file: d.file, line: f.line, passage: passage(f) });
      }
    }
  }
  const missRows = misses
    ? part(slop, 'dev')
        .filter((d) => !isFlagged(d))
        .map((d) => ({ file: d.file, words: d.wordCount, score: d.score.value }))
    : [];

  const settings = { preset, trackedOnly: keep !== undefined };
  if (json) {
    const out = { settings, detection, scores, perRule, totals };
    if (details) out.details = detailRows;
    if (misses) out.misses = missRows;
    console.log(JSON.stringify(out, null, 2));
    return;
  }

  const notes = [];
  if (preset !== 'recommended') notes.push(`preset "${preset}"`);
  if (keep !== undefined) notes.push('tracked sample files only');
  if (notes.length) console.log(`Settings: ${notes.join(', ')}\n`);
  console.log(`Document-level detection (flagged = isFlagged: slop score above ${CLEAN_MAX}, the clean band)\n`);
  const detRows = [['split', 'TP', 'FP', 'FN', 'TN', 'precision', 'recall']];
  for (const [split, c] of Object.entries(detection)) {
    detRows.push([split, c.tp, c.fp, c.fn, c.tn, fmtPct(c.precision), fmtPct(c.recall)]);
  }
  console.log(table(detRows));

  console.log('\nSlop score distribution (0-15 clean, 16-40 mixed, 41+ sloppy)\n');
  const scoreRows = [['set', 'docs', 'min', 'median', 'p90', 'max', 'clean', 'mixed', 'sloppy']];
  const fmtInt = (x) => (x === null ? 'n/a' : x);
  for (const [k, d] of Object.entries(scores)) {
    scoreRows.push([k, d.docs, fmtInt(d.min), fmtInt(d.median), fmtInt(d.p90), fmtInt(d.max), fmtPct(d.clean), fmtPct(d.mixed), fmtPct(d.sloppy)]);
  }
  console.log(table(scoreRows));

  console.log('\nPer rule: documents hit, share of documents, findings per 1,000 words\n');
  const setNames = Object.keys(sets);
  const head = ['rule'];
  for (const s of setNames) head.push(`${s} docs`, 'share', '/1k');
  const ruleRows = [head];
  for (const id of ruleIds) {
    const row = [id];
    for (const s of setNames) {
      const st = perRule[s][id];
      row.push(st.docs, fmtPct(st.share), fmtNum(st.per1k));
    }
    ruleRows.push(row);
  }
  console.log(table(ruleRows));

  if (details) {
    console.log(`\nFindings on human sets (clean dev + human corpus) for ${details}: ${detailRows.length}\n`);
    let last;
    for (const r of detailRows) {
      if (details === 'all' && r.ruleId !== last) console.log(`[${(last = r.ruleId)}]`);
      console.log(`${r.file}:${r.line}  ${r.passage}`);
    }
  }
  if (misses) {
    console.log(`\nSlop (dev) documents not flagged (score ${CLEAN_MAX} or less): ${missRows.length}\n`);
    for (const r of missRows) console.log(`${r.file}  (${r.words} words, score ${r.score})`);
  }

  const t = (k) => `${k} ${totals[k].docs} docs / ${totals[k].words} words`;
  const split = (k) => ` (${totals[k].dev} dev, ${totals[k].heldOut} held-out)`;
  console.log(`\nTotals: ${t('slop')}${split('slop')}; ${t('clean')}${split('clean')}; ${t('human corpus')}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
