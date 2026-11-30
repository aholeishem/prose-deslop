# Config

Deslop works with no config at all: the `recommended` rules run, and nothing else changes. A config file lets you turn rules on or off, tune their options, skip files, set a score gate for CI, load your own rules, and set up model rewrites.

Unknown keys are errors, so a typo stops the run with a message that names the file and the key, and the command exits with code `2`.

## Where Deslop looks

For each file it checks, Deslop looks in the file's folder for these names, in this order, and takes the first one it finds:

1. `.deslop.json`
2. `deslop.config.json`
3. `deslop.config.js`
4. `deslop.config.mjs`

If the folder has none, it tries the parent folder, then the one above, up to the root of the file system. Only one config file applies to a file; configs in parent folders are not merged in. Text from stdin uses the config found from the current folder.

A `.js` or `.mjs` config is an ES module whose default export is the config object. Loading it runs its code:

```js
// deslop.config.mjs
export default {
  rules: { 'rule-of-three': 'off' },
};
```

Two flags change the search:

- `--config <path>` uses that one file for everything and skips the search. It can be a `.json`, `.js` or `.mjs` file.
- `--no-config` ignores config files and runs the defaults.

Paths in `ignore`, `overrides` and `plugins` are relative to the folder that holds the config file.

### Config files run with your permissions

A config file travels with the repository it sits in, so whoever wrote the repository wrote the config. Two parts of it run code: a `deslop.config.js` or `deslop.config.mjs` file is imported, and every file in `plugins` is imported, both with your permissions, as with ESLint, Prettier and any other tool whose config is JavaScript. Only run Deslop in repositories you trust, or pass `--no-config` (or `--config` with a file of your own) in one you do not.

A JSON config runs no code, and Deslop limits what it can do with your API key; see [`fix`](#fix).

## A full example

```json
{
  "$schema": "./node_modules/prose-deslop/schema.json",
  "extends": "recommended",
  "lang": "en",
  "rules": {
    "stock-phrases": ["error", { "ban": ["synergy"], "allow": ["game-changer"] }],
    "hedging-stacks": "warn",
    "rule-of-three": "off"
  },
  "score": { "max": 40 },
  "ignore": ["CHANGELOG.md", "vendor/**"],
  "overrides": [
    { "files": ["docs/**"], "rules": { "title-case-headings": "off" } }
  ],
  "plugins": ["./deslop-rules/no-synergy.mjs"],
  "fix": { "provider": "openai-compatible", "baseUrl": "http://localhost:11434/v1", "model": "llama3.2" },
  "feedback": { "enabled": true, "path": ".deslop/feedback.jsonl" }
}
```

## Keys

### `$schema`

Ignored by Deslop. Editors use it to offer completion and catch mistakes. See [JSON schema](#json-schema).

### `extends`

Default: `"recommended"`.

The preset to start from. Your `rules` are applied on top.

| Preset | What runs |
| --- | --- |
| `recommended` | Each rule at its default: on as an error or a warning, or off. See [rules](rules.md). |
| `strict` | As `recommended`, plus every rule that is off by default, as a warning. |
| `all` | The same as `strict` today. |
| `none` | Nothing. Only the rules you list in `rules` run. |

```json
{ "extends": "strict" }
```

### `lang`

Default: `"en"`.

The language of the text, as a code such as `"en"` or `"en-GB"`. Rules that list other languages are skipped. Today every rule is either English-only or works in any language, so for text in another language only the formatting rules run (too much bold, emoji bullets, hashtag pile). `--lang` on the command line wins over this key.

```json
{ "lang": "en-GB" }
```

### `rules`

Default: `{}`.

Each key is a rule id from [rules](rules.md). The value is a severity, or a severity and options:

- `"error"`: the finding is an error, and any error makes the command exit with code `1`.
- `"warn"`: the finding is a warning. Warnings alone exit with `0`, unless you pass `--max-warnings`.
- `"off"`: the rule does not run.

Options you give are merged over the rule's defaults, so you only list the ones you change. Both errors and warnings count toward the score.

```json
{
  "rules": {
    "em-dash-density": ["warn", { "maxPer1000Words": 10 }],
    "filler-closers": "warn",
    "vague-abstractions": "off"
  }
}
```

An unknown rule id is an error. Rules from `plugins` can be configured here too.

### `score`

Default: no gate.

`score.max` is a whole number from 0 to 100. When any file scores above it, the command exits with code `1`. `--max-score` on the command line wins over this key.

```json
{ "score": { "max": 40 } }
```

### `ignore`

Default: `[]`.

Globs, relative to the config file's folder, for files to skip. A glob with no slash also matches a file name at any depth, and a glob that matches a folder covers everything inside it. A file you name directly on the command line that matches `ignore` is skipped with a note on stderr.

```json
{ "ignore": ["CHANGELOG.md", "drafts", "vendor/**"] }
```

When you pass a folder, Deslop reads only `.md`, `.mdx`, `.markdown` and `.txt` files and skips `node_modules` and folders whose names start with a dot. A glob on the command line keeps the same four types, so `"docs/*"` skips the images in `docs/`. To check another type, end the glob in its extension (`"docs/**/*.rst"`) or name the file directly.

### `overrides`

Default: `[]`.

Rule settings for some files only. Each entry has `files` (globs, relative to the config file's folder) and `rules` (the same shape as the top-level `rules`). Every entry whose globs match a file is applied on top of the top-level rules, in order, so later entries win.

```json
{
  "overrides": [
    { "files": ["blog/**"], "rules": { "hashtag-stacking": "off" } },
    { "files": ["docs/**"], "rules": { "title-case-headings": "warn" } }
  ]
}
```

### `plugins`

Default: `[]`.

Paths, relative to the config file, of ES modules that add your own rules. Each module's default export is one rule or a list of rules. A plugin rule's id must not clash with a built-in rule or another plugin.

Plugins are ordinary JavaScript and run with your permissions, so only load files you trust.

A rule is an object with `meta` and a `check` function. `check` gets the parsed document and a context, and calls `ctx.report` for each passage it flags:

```js
// deslop-rules/no-synergy.mjs
export default {
  meta: {
    id: 'no-synergy',
    category: 'phrases',
    defaultSeverity: 'warn',
    label: 'corporate jargon',
    description: 'The word "synergy".',
    explanation: 'Readers skim past it; say what the teams will do together.',
    languages: ['en'],
    fixable: false,
    weight: 2,
    defaultOptions: {},
  },
  check(doc, ctx) {
    for (const m of doc.prose.matchAll(/\bsynerg(?:y|ies|istic)\b/gi)) {
      ctx.report({ start: m.index, end: m.index + m[0].length, message: `Jargon: "${m[0]}".` });
    }
  },
};
```

Match against `doc.prose`, not `doc.text`: `prose` is the same text with code, link addresses, HTML comments, blockquotes and Markdown markers blanked out with spaces, so offsets still line up. `label` is the plain-words name people see next to each finding, and `weight` is how much each flagged passage adds to the score (the built-in rules use 1 to 3). For a list of phrases, the helpers `defineRule`, `phraseRegExp` and `findAll` exported by `prose-deslop` save some work; [CONTRIBUTING.md](../CONTRIBUTING.md#how-to-add-a-rule) walks through a built-in rule.

### `fix`

Default: `{}`, which means the provider is picked from your environment (see the [README](../README.md#which-model)).

Settings for model rewrites. Your API key never goes in this file.

| Key | Default | What it does |
| --- | --- | --- |
| `provider` | from the environment | `"anthropic"`, `"openai"`, `"gemini"` or `"openai-compatible"`. |
| `model` | per provider | The model id. The defaults are `claude-sonnet-5-5` for Anthropic, `gpt-6.2-sol` for OpenAI and `gemini-3.8-flash` for Gemini. An OpenAI-compatible server has no default: set `model` or `DESLOP_MODEL`. |
| `baseUrl` | the provider's own API | The address of a model server on this machine: `localhost`, a `.localhost` name, `127.0.0.1` (any `127.x.x.x`) or `[::1]`, over `http` or `https`. For `openai-compatible` a base URL is required, here or from `DESLOP_BASE_URL` or `--base-url`; for the other providers it replaces the provider's own address. Any other address in a config file is an error. |
| `apiKeyEnv` | the provider's usual variable | The name of the environment variable that holds the key, such as `"MY_TEAM_ANTHROPIC_KEY"`. Deslop refuses a value that looks like a key. |
| `mode` | `"spans"` | `"spans"` rewrites only the flagged sentences. `"full"` rewrites the whole document and sends all of it to the provider, like `--full`. |

```json
{ "fix": { "provider": "anthropic", "apiKeyEnv": "MY_TEAM_ANTHROPIC_KEY" } }
```

The order of precedence is: `--provider`, `--model` and `--base-url` first, then this section, then the environment (`DESLOP_BASE_URL`, then `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY` or `GOOGLE_API_KEY`). `DESLOP_MODEL` sets the model when neither `--model` nor `fix.model` does. `DESLOP_BASE_URL` is the address of an OpenAI-compatible server; to send Anthropic, OpenAI or Gemini requests through a proxy, pass `--base-url`.

#### Where your key can go

A repository can ship a config file, and you may run Deslop in a repository you did not write. So a config file cannot send your key anywhere you did not choose:

- `fix.baseUrl` in a config file must point at this machine. Anything else, `https://llm.example.com` or a machine on your network, stops the run with an error that names the file. To use a remote server, set `DESLOP_BASE_URL` in your own environment or pass `--base-url`.
- `fix.apiKeyEnv` picks which variable the key is read from, but that key is only ever sent to the provider's own address (such as `api.anthropic.com`) or to a base URL from `DESLOP_BASE_URL` or `--base-url`. A config file that sets both `apiKeyEnv` and `baseUrl` is an error, unless `--base-url` overrides the base URL.
- A key from the usual variables (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`, `GOOGLE_API_KEY`, `DESLOP_API_KEY`) can be sent to a `fix.baseUrl` on this machine, to whatever server you run there.

This applies to every config file, including one you pass with `--config`.

### `feedback`

Default: `{ "enabled": true, "path": ".deslop/feedback.jsonl" }`.

The local log of rewrite decisions. `path` is relative to the folder of the config file in use, or to the current folder when there is none. When Deslop creates the log's folder it also puts a `.gitignore` containing `*` in it, so git ignores the log unless you change that. What a record holds is in [privacy](privacy.md#the-feedback-log).

```json
{ "feedback": { "enabled": false } }
```

## Turning rules off inside a file

In Markdown, use HTML comments:

```markdown
<!-- deslop-disable stock-phrases, rule-of-three -->
Text the two rules skip.
<!-- deslop-enable -->

<!-- deslop-disable-next-line -->
Every rule skips this line.

<!-- deslop-disable-file hashtag-stacking -->
```

- `deslop-disable` turns the listed rules off until `deslop-enable`, or all rules when none are listed.
- `deslop-disable-next-line` covers the line after the comment.
- `deslop-disable-file` covers the whole file, wherever the comment sits.

In a `.txt` file, write the same words on a line of their own, without the comment marks: `deslop-disable-next-line`.

## JSON schema

The package ships `schema.json`, which describes every key above. Point `$schema` at the copy in `node_modules`:

```json
{ "$schema": "./node_modules/prose-deslop/schema.json" }
```

The schema's own id is `https://unpkg.com/prose-deslop/schema.json`, which will resolve once the package is published to npm. The schema is generated from the code with `npm run schema`.
