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
    fix: {
      type: 'object',
      additionalProperties: false,
      description: 'Model rewrites (bring your own model). API keys never go here: they come from environment variables.',
      properties: {
        provider: {
          enum: ['openai', 'anthropic', 'gemini', 'openai-compatible'],
          description: 'Which provider to call. Default: picked from the environment (DESLOP_BASE_URL, ANTHROPIC_API_KEY, OPENAI_API_KEY, GEMINI_API_KEY).',
        },
        model: { type: 'string', minLength: 1, description: 'Model id. --model and DESLOP_MODEL also set it.' },
        baseUrl: {
          type: 'string',
          pattern: '^https?://\\S+$',
          description:
            'Base URL of a model server on this machine, e.g. "http://localhost:11434/v1" for Ollama. A config file may only name localhost, 127.0.0.0/8, [::1] or a .localhost name; set DESLOP_BASE_URL or pass --base-url for any other address.',
        },
        apiKeyEnv: {
          type: 'string',
          pattern: '^[A-Za-z_][A-Za-z0-9_]*$',
          description:
            'The NAME of the environment variable holding the API key, e.g. "ANTHROPIC_API_KEY". Never the key itself. The key is only sent to the provider\'s own address or to a base URL from DESLOP_BASE_URL or --base-url.',
        },
        mode: {
          enum: ['spans', 'full'],
          default: 'spans',
          description: '"spans" rewrites only flagged sentences; "full" rewrites the whole document.',
        },
      },
    },
    feedback: {
      type: 'object',
      additionalProperties: false,
      description: 'The local log of accepted, rejected and edited rewrites.',
      properties: {
        enabled: { type: 'boolean', default: true, description: 'Append a record for each decision.' },
        path: {
          type: 'string',
          minLength: 1,
          default: '.deslop/feedback.jsonl',
          description: "Relative to this file's directory.",
        },
      },
    },
  },
};

const out = join(ROOT, 'schema.json');
writeFileSync(out, `${JSON.stringify(schema, null, 2)}\n`);
console.log(`wrote ${out} (${builtinRules.length} rules)`);
