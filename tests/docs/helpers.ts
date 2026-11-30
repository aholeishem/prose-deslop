import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

export const ROOT = resolve(import.meta.dirname, '../..');

/** The Markdown files the docs tests cover. Other agents' docs (mcp.md, github-action.md) are not listed. */
export const OWN_DOCS = [
  'README.md',
  'CONTRIBUTING.md',
  'docs/rules.md',
  'docs/config.md',
  'docs/privacy.md',
  'docs/how-it-was-tested.md',
] as const;

export function readDoc(file: string): string {
  return readFileSync(join(ROOT, file), 'utf8');
}

export interface Fence {
  lang: string;
  body: string;
  /** 1-based line of the opening fence. */
  line: number;
}

/** Every fenced code block (``` or ~~~), with its info string's first word. */
export function fences(markdown: string): Fence[] {
  const out: Fence[] = [];
  const lines = markdown.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const open = /^ {0,3}(`{3,}|~{3,})\s*([^\s`]*)/.exec(lines[i]!);
    if (!open) continue;
    const marker = open[1]!;
    const body: string[] = [];
    let j = i + 1;
    for (; j < lines.length; j++) {
      if (new RegExp(`^ {0,3}${marker[0]}{${marker.length},}\\s*$`).test(lines[j]!)) break;
      body.push(lines[j]!);
    }
    out.push({ lang: open[2]!.toLowerCase(), body: body.join('\n'), line: i + 1 });
    i = j;
  }
  return out;
}

/**
 * The prose of a Markdown file: fenced code blocks and blockquotes replaced by
 * empty lines, so line numbers in lint findings still match the file.
 */
export function proseOnly(markdown: string): string {
  const lines = markdown.split('\n');
  const out: string[] = [];
  let marker: string | null = null;
  for (const line of lines) {
    if (marker) {
      if (new RegExp(`^ {0,3}${marker[0]}{${marker.length},}\\s*$`).test(line)) marker = null;
      out.push('');
      continue;
    }
    const open = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (open) {
      marker = open[1]!;
      out.push('');
      continue;
    }
    out.push(/^ {0,3}>/.test(line) ? '' : line);
  }
  return out.join('\n');
}

/** GitHub's anchor for a heading: lower case, punctuation dropped except hyphens, spaces to hyphens. */
export function slug(heading: string): string {
  return heading
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/\s/g, '-');
}

/** Anchors of every heading in a Markdown file, outside code blocks. Repeated headings get -1, -2... */
export function anchors(markdown: string): Set<string> {
  const seen = new Map<string, number>();
  const out = new Set<string>();
  for (const line of proseOnly(markdown).split('\n')) {
    const m = /^ {0,3}#{1,6}\s+(.*?)\s*#*\s*$/.exec(line);
    if (!m) continue;
    const base = slug(m[1]!);
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    out.add(n === 0 ? base : `${base}-${n}`);
  }
  return out;
}
