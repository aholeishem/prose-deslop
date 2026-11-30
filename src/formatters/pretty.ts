import type { Score } from '../core/score.js';
import type { Finding, LintResult } from '../core/types.js';

export interface PrettyOptions {
  color: boolean;
}

const PASSAGE_WIDTH = 44;

function ansi(enabled: boolean) {
  const wrap = (code: number) => (s: string) => (enabled ? `\x1b[${code}m${s}\x1b[0m` : s);
  return { red: wrap(31), yellow: wrap(33), green: wrap(32), dim: wrap(2), bold: wrap(1) };
}

/** "slop score 62/100 (sloppy)", with a plain warning when the text is too short to judge. */
export function describeScore(score: Score): string {
  const note = score.lowConfidence ? ', too short to score reliably' : '';
  return `slop score ${score.value}/100 (${score.band}${note})`;
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

function passage(finding: Finding): string {
  if (finding.summary) return finding.summary;
  const flat = finding.text.replace(/\s+/g, ' ').trim();
  return flat.length > PASSAGE_WIDTH ? `${flat.slice(0, PASSAGE_WIDTH - 1)}…` : flat;
}

export function formatPretty(results: LintResult[], options: PrettyOptions): string {
  const c = ansi(options.color);
  const lines: string[] = [];
  let errors = 0;
  let warnings = 0;
  let filesWithFindings = 0;

  const paintBand = (s: Score) => (s.band === 'sloppy' ? c.red : s.band === 'mixed' ? c.yellow : c.green);
  const header = (result: LintResult) => {
    const name = c.bold(result.filePath ?? '<stdin>');
    return result.score ? `${name}    ${paintBand(result.score)(describeScore(result.score))}` : name;
  };

  for (const result of results) {
    if (result.findings.length === 0) {
      // A single file always gets its score, even a clean one.
      if (results.length === 1) lines.push(header(result));
      continue;
    }
    filesWithFindings++;
    if (lines.length > 0) lines.push('');
    lines.push(header(result));
    const rows = result.findings.map((f) => ({ f, pos: `${f.line}:${f.column}`, text: passage(f) }));
    const posWidth = Math.max(...rows.map((r) => r.pos.length));
    const textWidth = Math.max(...rows.map((r) => r.text.length));
    for (const { f, pos, text } of rows) {
      const paint = f.severity === 'error' ? c.red : c.yellow;
      if (f.severity === 'error') errors++;
      else warnings++;
      lines.push(`  ${c.dim(pos.padEnd(posWidth))}  ${text.padEnd(textWidth)}  ${paint(f.label)}`);
    }
  }

  if (filesWithFindings === 0) {
    const none = `No slop found in ${plural(results.length, 'file')}.`;
    return lines.length > 0 ? `${lines.join('\n')}\n\n${none}\n` : `${none}\n`;
  }
  const total = errors + warnings;
  const footer =
    `${plural(total, 'problem')} (${plural(errors, 'error')}, ${plural(warnings, 'warning')})` +
    ` in ${plural(filesWithFindings, 'file')}`;
  lines.push('', errors > 0 ? c.red(footer) : c.yellow(footer));
  return `${lines.join('\n')}\n`;
}
