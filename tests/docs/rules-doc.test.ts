import { describe, expect, it } from 'vitest';
import { validateConfig } from '../../src/core/config.js';
import { builtinRules } from '../../src/rules/index.js';
// @ts-ignore -- plain .mjs script without type declarations
import { configExample, EXAMPLES, OPTION_DOCS, renderRulesDoc } from '../../scripts/gen-rules-doc.mjs';
import { run } from '../rules/harness.js';
import { readDoc } from './helpers.js';

const optionDocs = OPTION_DOCS as Record<string, Record<string, string>>;
const examples = EXAMPLES as Record<string, { flagged: string; passes: string }>;

describe('docs/rules.md', () => {
  it('matches the generator (run `npm run docs:rules` after changing a rule)', () => {
    expect(readDoc('docs/rules.md')).toBe((renderRulesDoc as (rules: unknown) => string)(builtinRules));
  });

  it('describes every option of every rule, and nothing else', () => {
    expect(Object.keys(optionDocs).sort()).toEqual(builtinRules.map((r) => r.meta.id).sort());
    for (const rule of builtinRules) {
      const documented = Object.keys(optionDocs[rule.meta.id] ?? {}).sort();
      expect(documented, rule.meta.id).toEqual(Object.keys(rule.meta.defaultOptions ?? {}).sort());
      for (const text of Object.values(optionDocs[rule.meta.id] ?? {})) expect(text.trim(), rule.meta.id).not.toBe('');
    }
  });

  it('has a flagged and a passing example for every rule, and no example for a rule that is gone', () => {
    expect(Object.keys(examples).sort()).toEqual(builtinRules.map((r) => r.meta.id).sort());
  });

  // Run through the rule itself, as the rule tests do: minimum lengths are the
  // linter's job, and the doc marks those examples as excerpts.
  describe.each(builtinRules.map((r) => [r.meta.id, r] as const))('%s examples', (id, rule) => {
    it('flags the flagged example with the default options', () => {
      expect(run(rule, examples[id]!.flagged).length).toBeGreaterThan(0);
    });
    it('passes the passing example with the default options', () => {
      expect(run(rule, examples[id]!.passes)).toEqual([]);
    });
  });

  it('shows config snippets that a config file accepts', () => {
    for (const rule of builtinRules) {
      if (Object.keys(rule.meta.defaultOptions ?? {}).length === 0) continue;
      const snippet = (configExample as (meta: unknown) => unknown)(rule.meta);
      expect(() => validateConfig(snippet, builtinRules), rule.meta.id).not.toThrow();
      // The config check accepts any option names, so check them against the rule here.
      const [, options] = (snippet as { rules: Record<string, [string, Record<string, unknown>]> }).rules[rule.meta.id]!;
      for (const name of Object.keys(options)) expect(Object.keys(rule.meta.defaultOptions), rule.meta.id).toContain(name);
    }
  });
});
