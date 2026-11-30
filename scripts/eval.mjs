#!/usr/bin/env node
// Corpus evaluation: how well the linter separates machine-written from human-written prose.
//
//   node scripts/eval.mjs                 summary tables
//   node scripts/eval.mjs --json          the same data as JSON
//   node scripts/eval.mjs --details <id>  every finding of rule <id> (or "all") on the human sets
//   node scripts/eval.mjs --misses        slop documents with no findings
//
// Committed sets are split by file number: NN divisible by 3 is HELD-OUT, the rest DEV.
// Everything used for tuning (per-rule table, --details, --misses) looks at DEV only;
// held-out documents appear only in the held-out detection row.

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** The one place that decides whether a document counts as flagged. */
export function isFlagged(result) {
  return result.findings.length > 0;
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

function loadSet(lint, dir, test) {
  const docs = [];
  for (const path of listFiles(dir, test)) {
    let text;
    try {
      text = readFileSync(path, 'utf8');
    } catch {
      continue;
    }
    const r = lint(text);
    const name = path.slice(dir.length + 1);
    docs.push({ file: relative(ROOT, path), name, split: splitOf(name), wordCount: r.wordCount, findings: r.findings });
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
  const json = argv.includes('--json');
  const misses = argv.includes('--misses');
  const di = argv.indexOf('--details');
  const details = di >= 0 ? argv[di + 1] : undefined;
  if (di >= 0 && (!details || details.startsWith('--'))) {
    console.error('usage: eval.mjs [--json] [--details <ruleId>|all] [--misses]');
    process.exit(2);
  }

  const { lint, builtinRules } = await import(pathToFileURL(join(ROOT, 'dist/index.js')).href);
  const ruleIds = builtinRules.map((r) => r.meta.id);
  if (details && details !== 'all' && !ruleIds.includes(details)) {
    console.error(`unknown rule "${details}"; known: ${ruleIds.join(', ')}`);
    process.exit(2);
  }

  const numbered = (f) => f.endsWith('.md') && splitOf(f) !== null;
  const slop = loadSet(lint, join(ROOT, 'fixtures/slop'), numbered);
  const clean = loadSet(lint, join(ROOT, 'fixtures/clean'), numbered);
  const corpus = loadSet(lint, join(ROOT, 'corpus/cache/human'), (f) => f.endsWith('.txt'));
  const part = (docs, split) => docs.filter((d) => d.split === split);

  const detection = {};
  for (const split of ['dev', 'held-out']) {
    detection[split] = confusion(part(slop, split).map(isFlagged), part(clean, split).map(isFlagged));
  }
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
  const missRows = misses ? part(slop, 'dev').filter((d) => !isFlagged(d)).map((d) => ({ file: d.file, words: d.wordCount })) : [];

  if (json) {
    const out = { detection, perRule, totals };
    if (details) out.details = detailRows;
    if (misses) out.misses = missRows;
    console.log(JSON.stringify(out, null, 2));
    return;
  }

  console.log('Document-level detection (flagged = isFlagged: at least one finding)\n');
  const detRows = [['split', 'TP', 'FP', 'FN', 'TN', 'precision', 'recall']];
  for (const [split, c] of Object.entries(detection)) {
    detRows.push([split, c.tp, c.fp, c.fn, c.tn, fmtPct(c.precision), fmtPct(c.recall)]);
  }
  console.log(table(detRows));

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
    console.log(`\nSlop (dev) documents with no findings: ${missRows.length}\n`);
    for (const r of missRows) console.log(`${r.file}  (${r.words} words)`);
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
