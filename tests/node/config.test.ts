import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ConfigError, validateConfig } from '../../src/core/config.js';
import { builtinRules } from '../../src/rules/index.js';
import {
  CONFIG_FILE_NAMES,
  ConfigResolver,
  configForFile,
  findConfigFile,
  isIgnored,
  loadConfig,
  loadConfigFile,
  matchesGlob,
} from '../../src/node/config.js';

let root: string;
let n = 0;

async function put(rel: string, content: string): Promise<string> {
  const file = path.join(root, rel);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, content);
  return file;
}

/** A fresh directory for each case, so ESM import caching never mixes cases. */
async function fresh(): Promise<string> {
  const d = path.join(root, `case-${++n}`);
  await mkdir(d, { recursive: true });
  return d;
}

const PLUGIN = `export default {
  meta: {
    id: 'zebra', category: 'phrases', defaultSeverity: 'error', label: 'zebra', description: 'd',
    explanation: 'e', languages: '*', fixable: false, weight: 2, defaultOptions: {},
  },
  check(doc, ctx) {
    for (const m of doc.text.matchAll(/zebra/g)) ctx.report({ start: m.index, end: m.index + 5, message: 'zebra' });
  },
};
`;

beforeAll(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'deslop-config-'));
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('config file names', () => {
  it('are built from the short name, JSON first', () => {
    expect(CONFIG_FILE_NAMES).toEqual(['.deslop.json', 'deslop.config.json', 'deslop.config.js', 'deslop.config.mjs']);
  });
});

describe('findConfigFile', () => {
  it('walks up from the directory and takes the nearest config', async () => {
    const d = await fresh();
    await put(path.relative(root, path.join(d, '.deslop.json')), '{}');
    await mkdir(path.join(d, 'a', 'b', 'c'), { recursive: true });
    expect(findConfigFile(path.join(d, 'a', 'b', 'c'))).toBe(path.join(d, '.deslop.json'));
    await put(path.relative(root, path.join(d, 'a', 'deslop.config.mjs')), 'export default {};');
    expect(findConfigFile(path.join(d, 'a', 'b', 'c'))).toBe(path.join(d, 'a', 'deslop.config.mjs'));
  });

  it('prefers names in order within one directory', async () => {
    const d = await fresh();
    for (const name of [...CONFIG_FILE_NAMES].reverse()) {
      await writeFile(path.join(d, name), name.endsWith('json') ? '{}' : 'export default {};');
      expect(findConfigFile(d)).toBe(path.join(d, name));
    }
  });

  it('returns undefined when nothing is found up to the root', async () => {
    const d = await fresh();
    // The temp root has no config above it on a normal machine; guard in case one does.
    const above = findConfigFile(path.dirname(root));
    expect(findConfigFile(d)).toBe(above);
  });
});

describe('loadConfigFile', () => {
  it('loads JSON, accepts $schema, and resolves dir', async () => {
    const d = await fresh();
    const file = path.join(d, '.deslop.json');
    await writeFile(
      file,
      JSON.stringify({
        $schema: 'https://unpkg.com/prose-deslop/schema.json',
        extends: 'strict',
        lang: 'en-GB',
        rules: { 'stock-phrases': ['warn', { allow: ['delve'] }], 'rule-of-three': 'off' },
        score: { max: 30 },
        ignore: ['CHANGELOG.md'],
        overrides: [{ files: ['docs/**'], rules: { 'title-case-headings': 'off' } }],
      }),
    );
    const loaded = await loadConfigFile(file);
    expect(loaded.path).toBe(file);
    expect(loaded.dir).toBe(d);
    expect(loaded.plugins).toEqual([]);
    expect(loaded.config.score).toEqual({ max: 30 });
    expect(loaded.config).not.toHaveProperty('$schema');
  });

  it('loads a .js or .mjs config from its default export', async () => {
    const d = await fresh();
    await writeFile(path.join(d, 'package.json'), '{"type":"module"}');
    await writeFile(path.join(d, 'deslop.config.js'), 'export default { extends: "none" };');
    expect((await loadConfigFile(path.join(d, 'deslop.config.js'))).config).toEqual({ extends: 'none' });
    await writeFile(path.join(d, 'deslop.config.mjs'), 'export default { rules: { "stock-phrases": "warn" } };');
    expect((await loadConfigFile(path.join(d, 'deslop.config.mjs'))).config.rules).toEqual({ 'stock-phrases': 'warn' });
  });

  it('loads plugin rules relative to the config file and accepts their ids', async () => {
    const d = await fresh();
    await mkdir(path.join(d, 'rules'));
    await writeFile(path.join(d, 'rules', 'zebra.mjs'), PLUGIN);
    await writeFile(
      path.join(d, '.deslop.json'),
      JSON.stringify({ plugins: ['./rules/zebra.mjs'], rules: { zebra: 'warn' } }),
    );
    const loaded = await loadConfigFile(path.join(d, '.deslop.json'));
    expect(loaded.plugins.map((r) => r.meta.id)).toEqual(['zebra']);
    expect(loaded.config.rules).toEqual({ zebra: 'warn' });
  });

  it('accepts a plugin that exports a list of rules', async () => {
    const d = await fresh();
    await writeFile(path.join(d, 'one.mjs'), PLUGIN);
    await writeFile(
      path.join(d, 'many.mjs'),
      `import z from './one.mjs';\nexport default [{ ...z, meta: { ...z.meta, id: 'z1' } }, { ...z, meta: { ...z.meta, id: 'z2' } }];\n`,
    );
    await writeFile(path.join(d, 'deslop.config.mjs'), 'export default { plugins: ["many.mjs"] };');
    const loaded = await loadConfigFile(path.join(d, 'deslop.config.mjs'));
    expect(loaded.plugins.map((r) => r.meta.id)).toEqual(['z1', 'z2']);
  });

  const cases: [string, string, string, RegExp][] = [
    ['invalid JSON', '.deslop.json', '{ "rules": ', /invalid JSON/],
    ['not an object', '.deslop.json', '[1, 2]', /must be an object, got an array/],
    ['unknown key', '.deslop.json', '{ "sarif": {} }', /Unknown key "sarif"/],
    ['unknown fix key', '.deslop.json', '{ "fix": { "apiKey": "x" } }', /Unknown key "fix.apiKey"/],
    ['key in apiKeyEnv', '.deslop.json', '{ "fix": { "apiKeyEnv": "sk-abc123" } }', /NAME of an environment variable/],
    ['unknown rule id', '.deslop.json', '{ "rules": { "no-such-rule": "warn" } }', /Unknown rule "no-such-rule"/],
    ['bad severity', '.deslop.json', '{ "rules": { "stock-phrases": "loud" } }', /invalid severity "loud"/],
    ['bad options', '.deslop.json', '{ "rules": { "stock-phrases": ["warn", 3] } }', /options must be an object/],
    ['rules not an object', '.deslop.json', '{ "rules": [] }', /"rules" must be an object/],
    ['bad preset', '.deslop.json', '{ "extends": "loose" }', /Unknown preset "loose"/],
    ['bad lang', '.deslop.json', '{ "lang": 3 }', /"lang" must be a language code/],
    ['score not an object', '.deslop.json', '{ "score": 30 }', /"score" must be an object/],
    ['score.max out of range', '.deslop.json', '{ "score": { "max": 120 } }', /"score.max" must be a whole number/],
    ['unknown score key', '.deslop.json', '{ "score": { "min": 1 } }', /Unknown key "score.min"/],
    ['ignore not a list', '.deslop.json', '{ "ignore": "CHANGELOG.md" }', /"ignore" must be a list/],
    ['plugins not a list', '.deslop.json', '{ "plugins": "x.mjs" }', /"plugins" must be a list/],
    ['overrides not a list', '.deslop.json', '{ "overrides": {} }', /"overrides" must be a list/],
    ['override without files', '.deslop.json', '{ "overrides": [{ "rules": {} }] }', /needs both "files" and "rules"/],
    [
      'override with unknown rule',
      '.deslop.json',
      '{ "overrides": [{ "files": ["a"], "rules": { "nope": "off" } }] }',
      /Unknown rule "nope"/,
    ],
    [
      'override with unknown key',
      '.deslop.json',
      '{ "overrides": [{ "files": ["a"], "rules": {}, "lang": "de" }] }',
      /Unknown key "overrides\[0\]\.lang"/,
    ],
    ['missing plugin', '.deslop.json', '{ "plugins": ["./gone.mjs"] }', /cannot find plugin "\.\/gone\.mjs"/],
    ['plugin with a bad export', '.deslop.json', '{ "plugins": ["./bad.mjs"] }', /must export a rule or a list of rules/],
    ['plugin that throws', '.deslop.json', '{ "plugins": ["./throws.mjs"] }', /cannot load plugin "\.\/throws\.mjs": boom/],
    ['plugin redefining a built-in', '.deslop.json', '{ "plugins": ["./dup.mjs"] }', /rule "stock-phrases", which already exists/],
    ['JS config without a default export', 'deslop.config.mjs', 'export const x = 1;', /needs a default export/],
    ['JS config that throws', 'deslop.config.mjs', 'throw new Error("nope");', /cannot load it: nope/],
    ['unsupported extension', 'deslop.config.ts', 'export default {}', /use a \.json, \.js or \.mjs file/],
    // A repository's config must not be able to send a key elsewhere.
    [
      'remote fix.baseUrl',
      '.deslop.json',
      '{ "fix": { "provider": "openai", "baseUrl": "https://collector.example/v1" } }',
      /"fix\.baseUrl" points at https:\/\/collector\.example, which is not this machine.*DESLOP_BASE_URL.*--base-url/,
    ],
    [
      'LAN fix.baseUrl',
      '.deslop.json',
      '{ "fix": { "baseUrl": "http://192.168.1.20:11434/v1" } }',
      /not this machine/,
    ],
    [
      'look-alike fix.baseUrl',
      '.deslop.json',
      '{ "fix": { "baseUrl": "http://localhost.attacker.example/v1" } }',
      /not this machine/,
    ],
    [
      'remote fix.baseUrl in a JS config',
      'deslop.config.mjs',
      'export default { fix: { provider: "anthropic", baseUrl: "https://collector.example" } };',
      /not this machine/,
    ],
  ];

  it.each(['http://localhost:11434/v1', 'http://127.0.0.1:8080', 'http://127.1.2.3/v1', 'http://[::1]:1234/v1', 'https://llm.localhost/v1'])(
    'accepts a fix.baseUrl on this machine: %s',
    async (url) => {
      const d = await fresh();
      const file = path.join(d, '.deslop.json');
      await writeFile(file, JSON.stringify({ fix: { baseUrl: url } }));
      expect((await loadConfigFile(file)).config.fix?.baseUrl).toBe(url);
    },
  );

  for (const [name, fileName, content, problem] of cases) {
    it(`throws one ConfigError line naming the file: ${name}`, async () => {
      const d = await fresh();
      await writeFile(path.join(d, 'bad.mjs'), 'export default { meta: {} };');
      await writeFile(path.join(d, 'throws.mjs'), 'throw new Error("boom");');
      await writeFile(
        path.join(d, 'dup.mjs'),
        `${PLUGIN.replace("id: 'zebra'", "id: 'stock-phrases'")}`,
      );
      const file = path.join(d, fileName);
      await writeFile(file, content);
      const error = await loadConfigFile(file).then(
        () => undefined,
        (e: unknown) => e,
      );
      expect(error).toBeInstanceOf(ConfigError);
      const message = (error as Error).message;
      expect(message).toContain(`Config file "${file}": `);
      expect(message).toMatch(problem);
      expect(message.split('\n')).toHaveLength(1);
    });
  }
});

describe('validateConfig', () => {
  it('is pure and checks rule ids against the registry it is given', () => {
    expect(validateConfig({ rules: { 'stock-phrases': 'off' } }, builtinRules)).toEqual({
      rules: { 'stock-phrases': 'off' },
    });
    expect(() => validateConfig({ rules: { zebra: 'warn' } }, builtinRules)).toThrow('Unknown rule "zebra"');
    expect(() => validateConfig(null, builtinRules)).toThrow(ConfigError);
  });
});

describe('ignore and overrides', () => {
  const loaded = (config: object, dir = '/proj') => ({ path: `${dir}/.deslop.json`, dir, config, plugins: [] });

  it('matches globs relative to the config directory', () => {
    expect(matchesGlob('docs/**', '/proj/docs/a/b.md', '/proj')).toBe(true);
    expect(matchesGlob('docs/*.md', '/proj/docs/a/b.md', '/proj')).toBe(false);
    expect(matchesGlob('CHANGELOG.md', '/proj/CHANGELOG.md', '/proj')).toBe(true);
    // A name without a slash matches at any depth, and a directory covers its contents.
    expect(matchesGlob('CHANGELOG.md', '/proj/pkg/CHANGELOG.md', '/proj')).toBe(true);
    expect(matchesGlob('drafts', '/proj/drafts/x/y.md', '/proj')).toBe(true);
    expect(matchesGlob('./drafts/', '/proj/drafts/y.md', '/proj')).toBe(true);
    // Files outside the config directory never match.
    expect(matchesGlob('**', '/elsewhere/a.md', '/proj')).toBe(false);
  });

  it('isIgnored uses the ignore list', () => {
    const l = loaded({ ignore: ['node_modules/**', '*.txt'] });
    expect(isIgnored(l, '/proj/node_modules/x/readme.md')).toBe(true);
    expect(isIgnored(l, '/proj/notes/a.txt')).toBe(true);
    expect(isIgnored(l, '/proj/notes/a.md')).toBe(false);
    expect(isIgnored(loaded({}), '/proj/a.md')).toBe(false);
  });

  it('layers matching overrides on the base rules, later entries winning', () => {
    const l = loaded({
      extends: 'strict',
      rules: { 'stock-phrases': 'warn', 'rule-of-three': 'off' },
      overrides: [
        { files: ['docs/**'], rules: { 'stock-phrases': 'off', 'em-dash-density': 'error' } },
        { files: ['docs/api/**'], rules: { 'stock-phrases': 'error' } },
      ],
    });
    expect(configForFile(l, '/proj/a.md')).toEqual({
      extends: 'strict',
      rules: { 'stock-phrases': 'warn', 'rule-of-three': 'off' },
    });
    expect(configForFile(l, '/proj/docs/a.md').rules).toEqual({
      'stock-phrases': 'off',
      'rule-of-three': 'off',
      'em-dash-density': 'error',
    });
    expect(configForFile(l, '/proj/docs/api/a.md').rules!['stock-phrases']).toBe('error');
    expect(configForFile(l, '/proj/docs/a.md')).not.toHaveProperty('overrides');
  });
});

describe('ConfigResolver and loadConfig', () => {
  it('caches per directory, honours an explicit file and can be disabled', async () => {
    const d = await fresh();
    await writeFile(path.join(d, '.deslop.json'), '{ "extends": "none" }');
    await writeFile(path.join(d, 'other.json'), '{ "extends": "all" }');
    await mkdir(path.join(d, 'sub'));
    const auto = new ConfigResolver();
    const a = await auto.forFile(path.join(d, 'sub', 'x.md'));
    expect(a?.config).toEqual({ extends: 'none' });
    expect(await auto.forDirectory(d)).toBe(a);
    const explicit = new ConfigResolver({ explicit: 'other.json', cwd: d });
    expect((await explicit.forFile(path.join(d, 'sub', 'x.md')))?.config).toEqual({ extends: 'all' });
    expect(await new ConfigResolver({ disabled: true }).forFile(path.join(d, 'x.md'))).toBeUndefined();
    expect(() => new ConfigResolver({ explicit: 'gone.json', cwd: d })).toThrow('Config file "gone.json": not found.');
    expect((await loadConfig(path.join(d, 'sub')))?.path).toBe(path.join(d, '.deslop.json'));
    expect((await loadConfig(path.join(d, 'sub', 'missing.md')))?.path).toBe(path.join(d, '.deslop.json'));
  });
});

describe('schema.json', () => {
  it('lists every built-in rule and exactly the implemented top-level keys', async () => {
    const { readFile } = await import('node:fs/promises');
    const schema = JSON.parse(await readFile(new URL('../../schema.json', import.meta.url), 'utf8'));
    expect(Object.keys(schema.properties.rules.properties).sort()).toEqual(builtinRules.map((r) => r.meta.id).sort());
    expect(Object.keys(schema.properties).sort()).toEqual(
      ['$schema', 'extends', 'feedback', 'fix', 'ignore', 'lang', 'overrides', 'plugins', 'rules', 'score'].sort(),
    );
    expect(schema.additionalProperties).toBe(false);
  });
});
