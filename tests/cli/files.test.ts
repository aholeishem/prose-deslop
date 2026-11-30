import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { expandInputs, globNamesExtension, globToRegExp, readVersion } from '../../src/node/files.js';

let dir: string;

beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'deslop-files-'));
  const files = [
    'a.md',
    'b.txt',
    'c.js',
    'docs/intro.md',
    'docs/guide.mdx',
    'docs/deep/note.markdown',
    'docs/deep/x.md',
    'docs/diagram.png',
    'docs/notes.rst',
    'images/logo.svg',
    'node_modules/pkg/readme.md',
    '.git/notes.md',
    '.hidden/secret.md',
  ];
  for (const f of files) {
    await mkdir(path.dirname(path.join(dir, f)), { recursive: true });
    await writeFile(path.join(dir, f), 'text');
  }
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

const p = (...parts: string[]) => path.join(...parts);

describe('globToRegExp', () => {
  it('supports **, *, ?, {a,b} and classes', () => {
    expect(globToRegExp('**/*.md').test('a.md')).toBe(true);
    expect(globToRegExp('**/*.md').test('x/y/a.md')).toBe(true);
    expect(globToRegExp('*.md').test('x/a.md')).toBe(false);
    expect(globToRegExp('?.md').test('a.md')).toBe(true);
    expect(globToRegExp('*.{md,txt}').test('b.txt')).toBe(true);
    expect(globToRegExp('[ab].md').test('c.md')).toBe(false);
    expect(globToRegExp('docs/**').test('docs/a/b.md')).toBe(true);
  });
});

describe('expandInputs', () => {
  it('expands globs from the static prefix, skipping ignored folders', async () => {
    expect(await expandInputs(['**/*.md'], dir)).toEqual(
      ['a.md', p('docs', 'deep', 'x.md'), p('docs', 'intro.md')].sort(),
    );
    expect(await expandInputs(['docs/*.{md,mdx}'], dir)).toEqual([p('docs', 'guide.mdx'), p('docs', 'intro.md')]);
    expect(await expandInputs(['?.txt'], dir)).toEqual(['b.txt']);
  });

  it('walks directories for prose extensions only', async () => {
    expect(await expandInputs(['.'], dir)).toEqual(
      [
        'a.md',
        'b.txt',
        p('docs', 'deep', 'note.markdown'),
        p('docs', 'deep', 'x.md'),
        p('docs', 'guide.mdx'),
        p('docs', 'intro.md'),
      ].sort(),
    );
  });

  it('keeps only prose files from a glob that does not name an extension, like a folder walk', async () => {
    expect(await expandInputs(['docs/*'], dir)).toEqual([p('docs', 'guide.mdx'), p('docs', 'intro.md')]);
    expect(await expandInputs(['docs/**'], dir)).toEqual(
      [p('docs', 'deep', 'note.markdown'), p('docs', 'deep', 'x.md'), p('docs', 'guide.mdx'), p('docs', 'intro.md')].sort(),
    );
    expect(await expandInputs(['docs/*.*'], dir)).toEqual([p('docs', 'guide.mdx'), p('docs', 'intro.md')]);
  });

  it('takes a glob that ends in its own extension at its word, and a named file whatever its type', async () => {
    expect(await expandInputs(['docs/*.rst'], dir)).toEqual([p('docs', 'notes.rst')]);
    expect(await expandInputs(['docs/*.{rst,md}'], dir)).toEqual([p('docs', 'intro.md'), p('docs', 'notes.rst')]);
    expect(await expandInputs([p('docs', 'notes.rst')], dir)).toEqual([p('docs', 'notes.rst')]);
  });

  it('says why when a glob matched only files that are not prose', async () => {
    await expect(expandInputs(['images/*'], dir)).rejects.toThrow(/No prose files match "images\/\*".*ends in an extension/);
  });

  it('tells a glob that names an extension from one that does not', () => {
    for (const g of ['*.md', 'docs/*.rst', '**/*.{md,txt}', 'a/b.c/*.txt']) expect(globNamesExtension(g)).toBe(true);
    for (const g of ['*', 'docs/*', 'docs/**', '*.*', 'docs.d/*', 'x/*.{md,*}']) expect(globNamesExtension(g)).toBe(false);
  });

  it('returns plain files as given, sorted and de-duplicated', async () => {
    expect(await expandInputs(['c.js', 'a.md', './a.md', '*.md'], dir)).toEqual(['a.md', 'c.js']);
  });

  it('throws naming a missing path or an unmatched glob', async () => {
    await expect(expandInputs(['missing.md'], dir)).rejects.toThrow('missing.md');
    await expect(expandInputs(['nothing/*.md'], dir)).rejects.toThrow('nothing/*.md');
  });
});

describe('readVersion', () => {
  it('reads the package version', () => {
    expect(readVersion()).toMatch(/^\d+\.\d+\.\d+/);
  });
});
