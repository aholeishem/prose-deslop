import { existsSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { anchors, OWN_DOCS, proseOnly, readDoc, ROOT } from './helpers.js';

/**
 * Files that other work in progress is creating. A link to one of these may
 * point at nothing yet; everything else must exist.
 */
const PENDING = new Set(['docs/github-action.md', 'action.yml', 'extension/store/listing.md']);

interface Link {
  file: string;
  line: number;
  target: string;
}

/** Inline links and images, outside code blocks and inline code. */
function links(file: string): Link[] {
  const out: Link[] = [];
  const lines = proseOnly(readDoc(file)).split('\n');
  lines.forEach((raw, i) => {
    const line = raw.replace(/`[^`]*`/g, '');
    for (const m of line.matchAll(/!?\[[^\]]*\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g)) {
      out.push({ file, line: i + 1, target: m[1]! });
    }
  });
  return out;
}

const isExternal = (target: string) => /^[a-z][a-z0-9+.-]*:/i.test(target);

describe('links in the docs', () => {
  const all = OWN_DOCS.flatMap(links);

  it('finds links to check', () => {
    expect(all.length).toBeGreaterThan(20);
  });

  it.each(OWN_DOCS)('%s links only to paths that exist', (file) => {
    const broken: string[] = [];
    for (const link of links(file).filter((l) => !isExternal(l.target))) {
      const [path] = link.target.split('#');
      if (!path) continue;
      const repoPath = relative(ROOT, join(ROOT, dirname(file), decodeURI(path))).replace(/\\/g, '/');
      if (PENDING.has(repoPath)) continue;
      if (!existsSync(join(ROOT, repoPath))) broken.push(`${file}:${link.line} -> ${link.target}`);
    }
    expect(broken).toEqual([]);
  });

  it.each(OWN_DOCS)('%s links to headings that exist', (file) => {
    const broken: string[] = [];
    for (const link of links(file).filter((l) => !isExternal(l.target) && l.target.includes('#'))) {
      const [path, anchor] = link.target.split('#') as [string, string];
      const repoPath = path ? relative(ROOT, join(ROOT, dirname(file), decodeURI(path))).replace(/\\/g, '/') : file;
      if (!repoPath.endsWith('.md') || !existsSync(join(ROOT, repoPath))) continue;
      if (!anchors(readDoc(repoPath)).has(anchor)) broken.push(`${file}:${link.line} -> ${link.target}`);
    }
    expect(broken).toEqual([]);
  });

  it('uses no web address for the repository other than the REPO_URL placeholder', () => {
    for (const file of OWN_DOCS) {
      expect(readDoc(file), file).not.toMatch(/github\.com\/[^\s/)]+\/prose-deslop/i);
    }
  });
});
