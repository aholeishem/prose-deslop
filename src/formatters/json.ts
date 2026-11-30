import type { Score } from '../core/score.js';
import type { Finding, LintResult } from '../core/types.js';

export interface JsonReport {
  tool: { name: string; version: string };
  files: { filePath: string | null; wordCount: number; sentenceCount: number; score: Score; findings: Finding[] }[];
  summary: { files: number; findings: number; errors: number; warnings: number };
}

export function toJsonReport(results: LintResult[], tool: { name: string; version: string }): JsonReport {
  let errors = 0;
  let warnings = 0;
  for (const r of results) {
    for (const f of r.findings) {
      if (f.severity === 'error') errors++;
      else warnings++;
    }
  }
  return {
    tool,
    files: results.map((r) => ({
      filePath: r.filePath ?? null,
      wordCount: r.wordCount,
      sentenceCount: r.sentenceCount,
      score: r.score,
      findings: r.findings,
    })),
    summary: { files: results.length, findings: errors + warnings, errors, warnings },
  };
}

export function formatJson(results: LintResult[], tool: { name: string; version: string }): string {
  return `${JSON.stringify(toJsonReport(results, tool), null, 2)}\n`;
}
