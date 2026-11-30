import type { Finding } from '../../src/core/types.js';

/** A finding over text[start, end), with sensible defaults for the rest. */
export function finding(text: string, start: number, end: number, extra: Partial<Finding> = {}): Finding {
  return {
    ruleId: 'stock-phrases',
    category: 'phrases',
    severity: 'warn',
    label: 'stock phrase',
    message: 'm',
    explanation: 'Why it reads as machine-made.',
    line: 1,
    column: start + 1,
    endLine: 1,
    endColumn: end + 1,
    start,
    end,
    text: text.slice(start, end),
    ...extra,
  };
}

/** A finding over the first occurrence of `passage` in `text`. */
export function findingAt(text: string, passage: string, extra: Partial<Finding> = {}): Finding {
  const start = text.indexOf(passage);
  if (start < 0) throw new Error(`"${passage}" not in text`);
  return finding(text, start, start + passage.length, extra);
}
