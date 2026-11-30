import { existsSync, statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ConfigError, validateConfig } from '../core/config.js';
import { SHORT } from '../core/name.js';
import type { Config, Rule } from '../core/types.js';
import { isLoopbackUrl } from '../fix/providers/http.js';
import { builtinRules } from '../rules/index.js';
import { globToRegExp } from './files.js';

/** Looked for in this order in each directory; the first one found wins. */
export const CONFIG_FILE_NAMES: readonly string[] = [
  `.${SHORT}.json`,
  `${SHORT}.config.json`,
  `${SHORT}.config.js`,
  `${SHORT}.config.mjs`,
];

export interface LoadedConfig {
  /** Absolute path of the config file. */
  path: string;
  /** Directory that `ignore`, `overrides` and `plugins` paths are relative to. */
  dir: string;
  config: Config;
  /** Rules loaded from `plugins`, to pass to `lint` as `LintOptions.rules`. */
  plugins: Rule[];
}

const SEVERITIES = ['error', 'warn', 'off'];

function fail(file: string, problem: string): never {
  throw new ConfigError(`Config file "${file}": ${problem}`);
}

/** Walk up from `startDir` to the filesystem root; return the first config file found. */
export function findConfigFile(startDir: string): string | undefined {
  let dir = path.resolve(startDir);
  for (;;) {
    for (const name of CONFIG_FILE_NAMES) {
      const candidate = path.join(dir, name);
      try {
        if (statSync(candidate).isFile()) return candidate;
      } catch {
        // not here
      }
    }
    const parent = path.dirname(dir);
    if (parent === dir) return undefined;
    dir = parent;
  }
}

function isRule(value: unknown): value is Rule {
  if (typeof value !== 'object' || value === null) return false;
  const { meta, check } = value as Partial<Rule>;
  return (
    typeof check === 'function' &&
    typeof meta === 'object' &&
    meta !== null &&
    typeof meta.id === 'string' &&
    meta.id.length > 0 &&
    typeof meta.label === 'string' &&
    typeof meta.weight === 'number' &&
    SEVERITIES.includes(meta.defaultSeverity as string) &&
    (meta.languages === '*' || Array.isArray(meta.languages))
  );
}

async function importDefault(file: string): Promise<unknown> {
  const mod = (await import(pathToFileURL(file).href)) as { default?: unknown };
  return mod.default;
}

async function loadPlugins(file: string, dir: string, specs: string[]): Promise<Rule[]> {
  const rules: Rule[] = [];
  const seen = new Set(builtinRules.map((r) => r.meta.id));
  for (const spec of specs) {
    const abs = path.resolve(dir, spec);
    if (!existsSync(abs)) fail(file, `cannot find plugin "${spec}".`);
    let exported: unknown;
    try {
      exported = await importDefault(abs);
    } catch (error) {
      const why = error instanceof Error ? error.message.split('\n')[0] : String(error);
      fail(file, `cannot load plugin "${spec}": ${why}`);
    }
    const list = Array.isArray(exported) ? exported : [exported];
    if (list.length === 0 || !list.every(isRule)) {
      fail(file, `plugin "${spec}" must export a rule or a list of rules as its default export.`);
    }
    for (const rule of list) {
      if (seen.has(rule.meta.id)) fail(file, `plugin "${spec}" defines rule "${rule.meta.id}", which already exists.`);
      seen.add(rule.meta.id);
      rules.push(rule);
    }
  }
  return rules;
}

/** Read, validate and load one config file, plugins included. Problems throw ConfigError naming the file. */
export async function loadConfigFile(file: string): Promise<LoadedConfig> {
  const abs = path.resolve(file);
  const dir = path.dirname(abs);
  const ext = path.extname(abs).toLowerCase();
  let raw: unknown;
  if (ext === '.js' || ext === '.mjs') {
    if (!existsSync(abs)) fail(file, 'not found.');
    try {
      raw = await importDefault(abs);
    } catch (error) {
      const why = error instanceof Error ? error.message.split('\n')[0] : String(error);
      fail(file, `cannot load it: ${why}`);
    }
    if (raw === undefined) fail(file, 'needs a default export with the config object.');
  } else if (ext === '.json') {
    let text: string;
    try {
      text = await readFile(abs, 'utf8');
    } catch {
      fail(file, 'not found or not readable.');
    }
    try {
      raw = JSON.parse(text);
    } catch (error) {
      const why = error instanceof Error ? error.message.split('\n')[0] : String(error);
      fail(file, `invalid JSON (${why}).`);
    }
  } else {
    fail(file, 'use a .json, .js or .mjs file.');
  }

  // Plugins first, so their rule ids are known when the rules are checked.
  let plugins: Rule[] = [];
  if (typeof raw === 'object' && raw !== null && 'plugins' in raw) {
    const specs = (raw as { plugins: unknown }).plugins;
    if (Array.isArray(specs) && specs.every((s) => typeof s === 'string' && s.trim() !== '')) {
      plugins = await loadPlugins(file, dir, specs as string[]);
    }
  }
  let config: Config;
  try {
    config = validateConfig(raw, [...builtinRules, ...plugins]);
  } catch (error) {
    if (error instanceof ConfigError) fail(file, error.message);
    throw error;
  }
  // A config file travels with a repository, so it must not be able to send your key elsewhere.
  const baseUrl = config.fix?.baseUrl;
  if (baseUrl !== undefined && !isLoopbackUrl(baseUrl)) {
    let origin = baseUrl;
    try {
      origin = new URL(baseUrl).origin;
    } catch {
      // keep it as written
    }
    fail(
      file,
      `"fix.baseUrl" points at ${origin}, which is not this machine. A config file may only point at localhost, ` +
        `127.0.0.1, [::1] or a .localhost name, so that a repository cannot send your API key elsewhere. ` +
        `To use another address, set ${SHORT.toUpperCase()}_BASE_URL in your environment or pass --base-url.`,
    );
  }
  return { path: abs, dir, config, plugins };
}

function toPosix(p: string): string {
  return path.sep === '\\' ? p.replace(/\\/g, '/') : p;
}

/**
 * Whether a glob (relative to `dir`) matches `file`. A glob with no slash also
 * matches by file name at any depth, and a glob matching a parent directory
 * covers everything inside it ("drafts" skips "drafts/a.md").
 */
export function matchesGlob(glob: string, file: string, dir: string): boolean {
  const rel = toPosix(path.relative(dir, path.resolve(file)));
  if (rel === '' || rel.startsWith('../') || rel === '..' || path.isAbsolute(rel)) return false;
  const pattern = toPosix(glob).replace(/^\.\//, '').replace(/\/+$/, '');
  const re = globToRegExp(pattern);
  const parts = rel.split('/');
  for (let i = 1; i <= parts.length; i++) {
    if (re.test(parts.slice(0, i).join('/'))) return true;
  }
  return !pattern.includes('/') && parts.some((p) => re.test(p));
}

/** Whether the config's `ignore` list covers this file. */
export function isIgnored(loaded: LoadedConfig, file: string): boolean {
  return (loaded.config.ignore ?? []).some((g) => matchesGlob(g, file, loaded.dir));
}

/** The config to lint one file with: the base rules with every matching override layered on, in order. */
export function configForFile(loaded: LoadedConfig, file: string): Config {
  const { overrides, ...base } = loaded.config;
  let rules = base.rules;
  for (const o of overrides ?? []) {
    if (o.files.some((g) => matchesGlob(g, file, loaded.dir))) rules = { ...rules, ...o.rules };
  }
  return rules === undefined ? base : { ...base, rules };
}

/**
 * Finds and caches config files: one load per config file, one lookup per directory.
 * Pass `explicit` for `--config`, or `disabled` for `--no-config`.
 */
export class ConfigResolver {
  private readonly byDir = new Map<string, Promise<LoadedConfig | undefined>>();
  private readonly byFile = new Map<string, Promise<LoadedConfig>>();
  private readonly explicit: Promise<LoadedConfig> | undefined;

  constructor(private readonly options: { explicit?: string; disabled?: boolean; cwd?: string } = {}) {
    if (options.explicit !== undefined && !options.disabled) {
      const file = path.resolve(options.cwd ?? process.cwd(), options.explicit);
      if (!existsSync(file)) throw new ConfigError(`Config file "${options.explicit}": not found.`);
      this.explicit = this.load(file);
    }
  }

  private load(file: string): Promise<LoadedConfig> {
    let p = this.byFile.get(file);
    if (!p) {
      p = loadConfigFile(file);
      this.byFile.set(file, p);
    }
    return p;
  }

  /** The config that applies to files in `dir` (or to stdin, from the current directory). */
  forDirectory(dir: string): Promise<LoadedConfig | undefined> {
    if (this.options.disabled) return Promise.resolve(undefined);
    if (this.explicit) return this.explicit;
    const abs = path.resolve(dir);
    let p = this.byDir.get(abs);
    if (!p) {
      const found = findConfigFile(abs);
      p = found ? this.load(found) : Promise.resolve(undefined);
      this.byDir.set(abs, p);
    }
    return p;
  }

  forFile(file: string): Promise<LoadedConfig | undefined> {
    return this.forDirectory(path.dirname(path.resolve(file)));
  }
}

/** Find and load the config for a file or directory; `undefined` when there is none. */
export async function loadConfig(from: string): Promise<LoadedConfig | undefined> {
  const abs = path.resolve(from);
  let dir = abs;
  try {
    if (!statSync(abs).isDirectory()) dir = path.dirname(abs);
  } catch {
    dir = path.dirname(abs);
  }
  const found = findConfigFile(dir);
  return found ? loadConfigFile(found) : undefined;
}
