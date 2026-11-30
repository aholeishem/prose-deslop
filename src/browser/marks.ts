import type { Finding } from '../core/types.js';
import { segmentText } from './segments.js';

/** "label: explanation" for each distinct label, one per line. */
export function describeFindings(findings: readonly Finding[]): string {
  const lines: string[] = [];
  for (const f of findings) {
    const line = `${f.label}: ${f.explanation}`;
    if (!lines.includes(line)) lines.push(line);
  }
  return lines.join('\n');
}

/** Append `text` to `parent`, turning each newline into a <br>. */
function appendLines(parent: Node, text: string): void {
  const doc = parent.ownerDocument ?? document;
  const lines = text.split('\n');
  lines.forEach((line, i) => {
    if (i > 0) parent.appendChild(doc.createElement('br'));
    if (line) parent.appendChild(doc.createTextNode(line));
  });
}

/**
 * Fill `container` with `text`, wrapping each flagged run in a <mark>.
 *
 * Marks get the class `deslop-mark` plus `deslop-error` or `deslop-warn` (the
 * worst severity covering the run), and `title` / `aria-label` reading
 * "label: explanation". User text only ever enters the page as text nodes.
 */
export function renderMarked(container: HTMLElement, text: string, findings: Finding[]): void {
  const doc = container.ownerDocument;
  const fragment = doc.createDocumentFragment();
  for (const segment of segmentText(text, findings)) {
    if (segment.findings.length === 0) {
      appendLines(fragment, segment.text);
      continue;
    }
    const mark = doc.createElement('mark');
    const severity = segment.findings.some((f) => f.severity === 'error') ? 'error' : 'warn';
    mark.className = `deslop-mark deslop-${severity}`;
    const why = describeFindings(segment.findings);
    mark.title = why;
    mark.setAttribute('aria-label', why);
    appendLines(mark, segment.text);
    fragment.appendChild(mark);
  }
  container.replaceChildren(fragment);
}
