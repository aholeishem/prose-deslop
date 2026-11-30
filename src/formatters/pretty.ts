import type { Finding, LintResult } from '../core/types.js';

export interface PrettyOptions {
  color: boolean;
}

const PASSAGE_WIDTH = 44;

function ansi(enabled: boolean) {
  const wrap = (code: number) => (s: string) => (enabled ? `\x1b[${code}m${s}\x1b[0m` : s);
  return { red: wrap(31), yellow: wrap(33), dim: wrap(2), bold: wrap(1) };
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

  for (const result of results) {
    if (result.findings.length === 0) continue;
    filesWithFindings++;
    if (lines.length > 0) lines.push('');
    lines.push(c.bold(result.filePath ?? '<stdin>'));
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
    return `No slop found in ${plural(results.length, 'file')}.\n`;
  }
  const total = errors + warnings;
  const footer =
    `${plural(total, 'problem')} (${plural(errors, 'error')}, ${plural(warnings, 'warning')})` +
    ` in ${plural(filesWithFindings, 'file')}`;
  lines.push('', errors > 0 ? c.red(footer) : c.yellow(footer));
  return `${lines.join('\n')}\n`;
}
