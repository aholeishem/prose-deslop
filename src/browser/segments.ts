import type { Finding, Span } from '../core/types.js';

export interface Segment {
  text: string;
  /** Findings that cover this run, in the order they were given. Empty for plain text. */
  findings: Finding[];
}

/** Every passage a finding covers: its `spans` when it has them, else its own range. */
export function spansOf(finding: Finding): Span[] {
  return finding.spans && finding.spans.length > 0 ? finding.spans : [{ start: finding.start, end: finding.end }];
}

/**
 * Split `text` into consecutive runs, each tagged with the findings covering it.
 *
 * Joining the runs' text gives back `text` exactly. A run boundary falls at every
 * span start and end, and neighbouring runs covered by the same set of findings
 * are merged, so two different findings that touch stay separate while one
 * finding never gets split for no reason. Spans outside the text are clipped,
 * empty spans are ignored.
 */
export function segmentText(text: string, findings: readonly Finding[]): Segment[] {
  if (text.length === 0) return [];
  const ranges: { start: number; end: number; index: number }[] = [];
  findings.forEach((finding, index) => {
    for (const span of spansOf(finding)) {
      const start = Math.max(0, Math.min(span.start, text.length));
      const end = Math.max(0, Math.min(span.end, text.length));
      if (end > start) ranges.push({ start, end, index });
    }
  });

  const cuts = new Set<number>([0, text.length]);
  for (const r of ranges) {
    cuts.add(r.start);
    cuts.add(r.end);
  }
  const points = [...cuts].sort((a, b) => a - b);

  const out: Segment[] = [];
  let previousKey = '';
  for (let i = 0; i < points.length - 1; i++) {
    const from = points[i]!;
    const to = points[i + 1]!;
    const covering = new Set<number>();
    for (const r of ranges) if (r.start <= from && r.end >= to) covering.add(r.index);
    const indexes = [...covering].sort((a, b) => a - b);
    const key = indexes.join(',');
    const last = out[out.length - 1];
    if (last && key === previousKey) {
      last.text += text.slice(from, to);
      continue;
    }
    out.push({ text: text.slice(from, to), findings: indexes.map((n) => findings[n]!) });
    previousKey = key;
  }
  return out;
}
