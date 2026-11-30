import { readFileSync } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';

/** What a folder walk or a glob keeps, unless the glob names an extension itself. */
export const TEXT_EXTENSIONS: ReadonlySet<string> = new Set(['.md', '.mdx', '.markdown', '.txt']);
const GLOB_CHARS = /[*?[{]/;

const isProseFile = (file: string) => TEXT_EXTENSIONS.has(path.extname(file).toLowerCase());

/**
 * Whether a glob ends in an extension of its own ("*.rst", "notes/*.{md,txt}"),
 * in which case it means what it says. Other globs ("docs/*", "**") keep prose files only.
 */
export function globNamesExtension(pattern: string): boolean {
  const last = toPosix(pattern).split('/').pop() ?? '';
  return /\.(?:[\p{L}\p{N}_-]+|\{[\p{L}\p{N}_.,-]+\})$/u.test(last);
}

function skipDir(name: string): boolean {
  return name === 'node_modules' || name.startsWith('.');
}

async function walk(dir: string, out: string[]): Promise<void> {
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!skipDir(entry.name)) await walk(full, out);
    } else if (entry.isFile()) {
      out.push(full);
    }
  }
}

/** Compile a glob (posix separators) into an anchored regular expression. */
export function globToRegExp(glob: string): RegExp {
  let re = '';
  let braces = 0;
  for (let i = 0; i < glob.length; i++) {
    const ch = glob[i]!;
    if (ch === '*') {
      if (glob[i + 1] === '*') {
        const atStart = i === 0 || glob[i - 1] === '/';
        const atEnd = i + 2 === glob.length || glob[i + 2] === '/';
        if (atStart && atEnd) {
          // "**/" matches zero or more whole directories; a trailing "**" matches everything below.
          if (i + 2 === glob.length) re += '.*';
          else {
            re += '(?:[^/]+/)*';
            i++;
          }
          i++;
          continue;
        }
      }
      re += '[^/]*';
    } else if (ch === '?') {
      re += '[^/]';
    } else if (ch === '[') {
      const close = glob.indexOf(']', i + 1);
      if (close === -1) re += '\\[';
      else {
        const body = glob.slice(i + 1, close).replace(/^!/, '^').replace(/\\/g, '\\\\');
        re += `[${body}]`;
        i = close;
      }
    } else if (ch === '{') {
      braces++;
      re += '(?:';
    } else if (ch === '}' && braces > 0) {
      braces--;
      re += ')';
    } else if (ch === ',' && braces > 0) {
      re += '|';
    } else {
      re += ch.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
    }
  }
  return new RegExp(`^${re}$`);
}

function toPosix(p: string): string {
  return path.sep === '\\' ? p.replace(/\\/g, '/') : p;
}

function display(abs: string, cwd: string): string {
  const rel = path.relative(cwd, abs);
  return rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? rel : abs;
}

async function expandGlob(pattern: string, cwd: string): Promise<string[]> {
  const segments = toPosix(pattern).split('/');
  const firstGlob = segments.findIndex((s) => GLOB_CHARS.test(s));
  const prefix = segments.slice(0, firstGlob).join('/');
  const base = path.resolve(cwd, prefix || '.');
  const matcher = globToRegExp(segments.slice(firstGlob).join('/'));
  const files: string[] = [];
  try {
    await walk(base, files);
  } catch {
    return [];
  }
  return files.filter((f) => matcher.test(toPosix(path.relative(base, f))));
}

/**
 * Expand files, directories and globs into a sorted, de-duplicated list of
 * paths. Folders and globs keep prose files (`TEXT_EXTENSIONS`); a file named
 * directly, or a glob ending in its own extension, is taken as asked.
 */
export async function expandInputs(patterns: string[], cwd: string): Promise<string[]> {
  const found = new Set<string>();
  for (const pattern of patterns) {
    if (GLOB_CHARS.test(pattern)) {
      const all = await expandGlob(pattern, cwd);
      if (all.length === 0) throw new Error(`No files match "${pattern}".`);
      const matches = globNamesExtension(pattern) ? all : all.filter(isProseFile);
      if (matches.length === 0) {
        throw new Error(
          `No prose files match "${pattern}": a glob keeps only ${[...TEXT_EXTENSIONS].join(', ')} files unless it ends in an extension, such as "*.rst".`,
        );
      }
      for (const m of matches) found.add(display(m, cwd));
      continue;
    }
    const abs = path.resolve(cwd, pattern);
    let info;
    try {
      info = await stat(abs);
    } catch {
      throw new Error(`Cannot find "${pattern}".`);
    }
    if (info.isDirectory()) {
      const files: string[] = [];
      await walk(abs, files);
      for (const f of files) {
        if (isProseFile(f)) found.add(display(f, cwd));
      }
    } else {
      // A file named directly is read whatever its type.
      found.add(display(abs, cwd));
    }
  }
  return [...found].sort();
}

export async function readStdin(): Promise<string> {
  let data = '';
  process.stdin.setEncoding('utf8');
  for await (const chunk of process.stdin) data += chunk;
  return data;
}

/** The package version, read relative to this file (dist/node/files.js or src/node/files.ts). */
export function readVersion(): string {
  const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as {
    version?: string;
  };
  return pkg.version ?? '0.0.0';
}
