#!/usr/bin/env node
// Writes schema.json, the JSON Schema for config files, from the built rule registry.
// Run through `npm run schema`, which builds first, so the rule ids cannot drift.

import { writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(fileURLToPath(import.meta.url), '../..');
const { builtinRules, NAME } = await import(pathToFileURL(join(ROOT, 'dist/index.js')).href);

const severity = { enum: ['error', 'warn', 'off'] };
const ruleSetting = (rule) => ({
  description: `${rule.meta.description} Default: ${rule.meta.defaultSeverity}.`,
  anyOf: [
    severity,
    {
      type: 'array',
      prefixItems: [severity, { type: 'object', description: 'Rule options.' }],
      items: false,
      minItems: 1,
    },
  ],
});
const rules = {
  type: 'object',
  description: 'Rule settings by rule id: a severity, or [severity, options].',
  properties: Object.fromEntries(builtinRules.map((r) => [r.meta.id, ruleSetting(r)])),
  // Plugin rules add their own ids, which the schema cannot know.
  additionalProperties: {
    description: 'A rule from a plugin.',
    anyOf: [severity, { type: 'array', prefixItems: [severity, { type: 'object' }], items: false, minItems: 1 }],
  },
};
const globs = { type: 'array', items: { type: 'string', minLength: 1 } };

const schema = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $id: `https://unpkg.com/${NAME}/schema.json`,
  title: `${NAME} config`,
  description: 'Config for .deslop.json and deslop.config.json. Unknown keys are errors.',
  type: 'object',
  additionalProperties: false,
  properties: {
    $schema: { type: 'string', description: 'Editor hint; ignored.' },
    extends: {
      enum: ['recommended', 'strict', 'all', 'none'],
      default: 'recommended',
      description: 'Preset to start from.',
    },
    lang: { type: 'string', pattern: '^[A-Za-z]{2,3}([-_][A-Za-z0-9]+)*$', description: 'Language code, e.g. "en".' },
    rules,
    score: {
      type: 'object',
      additionalProperties: false,
      properties: {
        max: {
          type: 'integer',
          minimum: 0,
          maximum: 100,
          description: 'Exit 1 when a file scores above this. --max-score on the command line wins.',
        },
      },
    },
    ignore: { ...globs, description: "Globs relative to this file's directory; matching files are skipped." },
    overrides: {
      type: 'array',
      description: 'Rule settings for matching files, layered on top in order; later entries win.',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['files', 'rules'],
        properties: { files: { ...globs, description: "Globs relative to this file's directory." }, rules },
      },
    },
    plugins: {
      ...globs,
      description: 'Paths, relative to this file, of ES modules whose default export is a rule or a list of rules.',
    },
  },
};

const out = join(ROOT, 'schema.json');
writeFileSync(out, `${JSON.stringify(schema, null, 2)}\n`);
console.log(`wrote ${out} (${builtinRules.length} rules)`);
