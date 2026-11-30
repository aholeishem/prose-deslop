import type { Span } from '../core/types.js';

export interface Replacement extends Span {
  text: string;
}

/**
 * Splice replacements into `text` by offset. Everything outside the replaced
 * spans is copied byte for byte. Replacements must not overlap.
 */
export function applyRewrites(text: string, replacements: readonly Replacement[]): string {
  const sorted = [...replacements].sort((a, b) => a.start - b.start);
  let out = '';
  let pos = 0;
  for (const r of sorted) {
    if (r.start < pos || r.end < r.start || r.end > text.length) {
      throw new RangeError(`Rewrites overlap or fall outside the text (at ${r.start}-${r.end}).`);
    }
    out += text.slice(pos, r.start) + r.text;
    pos = r.end;
  }
  return out + text.slice(pos);
}

export type DiffOp = { type: 'same' | 'removed' | 'added'; text: string };

const tokenize = (s: string) => s.match(/\s+|[\p{L}\p{N}'’_-]+|[^\s\p{L}\p{N}]/gu) ?? [];

/** Word-level diff (longest common subsequence over words, spaces and punctuation). */
export function diffWords(before: string, after: string): DiffOp[] {
  const a = tokenize(before);
  const b = tokenize(after);
  // Trim the common head and tail so the table stays small.
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const midA = a.slice(head, a.length - tail);
  const midB = b.slice(head, b.length - tail);

  const n = midA.length;
  const m = midB.length;
  if (n * m > 4_000_000) {
    // Too big to align word by word (a long --full rewrite): show the changed middle as a whole.
    const ops: DiffOp[] = [];
    if (head > 0) ops.push({ type: 'same', text: a.slice(0, head).join('') });
    if (n > 0) ops.push({ type: 'removed', text: midA.join('') });
    if (m > 0) ops.push({ type: 'added', text: midB.join('') });
    if (tail > 0) ops.push({ type: 'same', text: a.slice(a.length - tail).join('') });
    return ops;
  }
  const table: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      table[i]![j] = midA[i] === midB[j] ? table[i + 1]![j + 1]! + 1 : Math.max(table[i + 1]![j]!, table[i]![j + 1]!);
    }
  }
  const ops: DiffOp[] = [];
  const push = (type: DiffOp['type'], text: string) => {
    const last = ops[ops.length - 1];
    if (last && last.type === type) last.text += text;
    else ops.push({ type, text });
  };
  if (head > 0) push('same', a.slice(0, head).join(''));
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (midA[i] === midB[j]) {
      push('same', midA[i]!);
      i++;
      j++;
    } else if (table[i + 1]![j]! >= table[i]![j + 1]!) push('removed', midA[i++]!);
    else push('added', midB[j++]!);
  }
  while (i < n) push('removed', midA[i++]!);
  while (j < m) push('added', midB[j++]!);
  if (tail > 0) push('same', a.slice(a.length - tail).join(''));
  return coalesce(ops);
}

/** Read "delve into" -> "look at" as one change, not two: absorb lone spaces between changes. */
function coalesce(ops: DiffOp[]): DiffOp[] {
  const out: DiffOp[] = [];
  let removed = '';
  let added = '';
  const flush = () => {
    if (removed) out.push({ type: 'removed', text: removed });
    if (added) out.push({ type: 'added', text: added });
    removed = '';
    added = '';
  };
  ops.forEach((op, k) => {
    const inChange = removed !== '' || added !== '';
    const next = ops[k + 1];
    if (op.type === 'removed') removed += op.text;
    else if (op.type === 'added') added += op.text;
    else if (inChange && /^\s+$/.test(op.text) && next && next.type !== 'same') {
      removed += op.text;
      added += op.text;
    } else {
      flush();
      out.push({ ...op });
    }
  });
  flush();
  return out;
}

export interface DiffFormatOptions {
  color?: boolean;
  /** Prefix for each line, e.g. two spaces. */
  indent?: string;
}

/**
 * Two lines, old and new, with the changed words highlighted: red and green
 * when colour is on, otherwise [-removed-] and {+added+}.
 */
export function formatDiff(before: string, after: string, options: DiffFormatOptions = {}): string {
  const color = options.color ?? false;
  const indent = options.indent ?? '';
  const ops = diffWords(before, after);
  const mark = (type: 'removed' | 'added', s: string) => {
    if (color) return type === 'removed' ? `\x1b[31;9m${s}\x1b[0m` : `\x1b[32;1m${s}\x1b[0m`;
    return type === 'removed' ? `[-${s}-]` : `{+${s}+}`;
  };
  let oldLine = '';
  let newLine = '';
  for (const op of ops) {
    if (op.type === 'same') {
      oldLine += op.text;
      newLine += op.text;
    } else if (op.type === 'removed') oldLine += mark('removed', op.text);
    else newLine += mark('added', op.text);
  }
  const label = (sign: string, paint: number) => (color ? `\x1b[${paint}m${sign}\x1b[0m` : sign);
  const block = (sign: string, s: string) =>
    s
      .split('\n')
      .map((line, k) => `${indent}${k === 0 ? sign : ' '} ${line}`)
      .join('\n');
  return `${block(label('-', 31), oldLine)}\n${block(label('+', 32), newLine)}\n`;
}
