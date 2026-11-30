# Contributing

Thanks for helping. Rules, phrases and false-positive reports from people who write for a living are the most useful contributions, and you do not need to write code for the last two.

The source lives at REPO_URL. Nothing is published yet, so everything below works from a copy of the repository.

## Setup

You need Node 20.12 or later. The package has no runtime dependencies; the development tools are TypeScript, Vitest and esbuild.

```bash
npm install
npm run build
npm test
```

| Command | What it does |
| --- | --- |
| `npm run build` | Compiles `src/` to `dist/`. The command-line tool, the eval and the doc generator run from `dist/`. |
| `npm test` | Runs every test once with Vitest. |
| `npm run typecheck` | Type-checks the source, the tests and the web page. |
| `npm run eval` | Builds, then measures every rule on the chatbot and human samples. See [how it was tested](docs/how-it-was-tested.md). |
| `npm run docs:rules` | Builds, then rewrites [docs/rules.md](docs/rules.md) from the rule registry. |
| `npm run schema` | Builds, then rewrites `schema.json` from the rule registry. |
| `npm run build:site` | Bundles the paste-and-score page in `site/`. |
| `npm run build:extension` | Bundles the Chrome extension in `extension/`. |
| `node scripts/fetch-corpus.mjs` | Downloads the larger human corpus into `corpus/cache/` (git-ignored). |

To try your change on a file:

```bash
npm run build
node dist/cli/main.js path/to/draft.md
```

## Where things live

| Path | What |
| --- | --- |
| `src/core/` | The engine. It runs in Node and in the browser, so it imports nothing from `node:`. |
| `src/rules/` | One file per rule, and `index.ts`, the registry. |
| `src/lang/<code>/` | Phrase and word lists, kept apart from the code. Only `en` exists today. |
| `src/fix/` | Model rewrites: planning, prompts, guards and providers. |
| `src/node/`, `src/cli/` | Config files, file walking and the command-line tool. |
| `tests/rules/` | One test file per rule, plus `harness.ts`. |
| `fixtures/slop/`, `fixtures/clean/` | Chatbot replies and human excerpts for the eval. |
| `corpus/` | The list of downloadable human texts. |

## The held-out rule

Files in `fixtures/` whose number is divisible by 3 (`03-`, `06-`, `09-` and so on) are held out. Never open them, read a rule's findings on them, or tune anything with them in mind. They are the only honest check that a rule works on text nobody tuned it on. `scripts/eval.mjs` reports them only as totals, and its `--details` and `--misses` modes skip them, so use those freely.

If you add samples, keep the numbering: the next free number decides whether a file is dev or held-out, and you should not pick numbers to steer that.

## How to add a rule

This walks through `hedging-stacks`, one of the smallest rules. It flags two hedges on one claim, such as `may potentially`, and its automatic fix keeps one of them. It is off by default, for reasons that come up in step 5.

### 1. The data file

Words and phrases go in `src/lang/<code>/`, not in the rule, so a new language can bring its own list. [`src/lang/en/hedges.ts`](src/lang/en/hedges.ts) is a list of pairs:

```ts
export const HEDGE_PAIRS: readonly HedgePair[] = [
  { first: 'may', second: '(?:potentially|possibly|perhaps)', keep: 1 },
  { first: 'might', second: '(?:potentially|possibly|perhaps)', keep: 1 },
  { first: '(?:generally|typically|usually)', second: TEND, keep: 2 },
  // ...
];
```

Each pattern uses `phraseRegExp` syntax: a regular expression in which a space matches any whitespace (so a phrase survives a line break) and a straight apostrophe also matches a curly one. `keep` says which half the fix keeps.

Write down what you left out and why. The top of `hedges.ts` explains that "could possibly" is missing because "What could possibly go wrong?" is an idiom, and that "could potentially" is missing because human technical writers use it all the time. The next person to touch the list needs that.

### 2. The rule file

[`src/rules/hedging-stacks.ts`](src/rules/hedging-stacks.ts) has two parts. `meta` describes the rule:

```ts
meta: {
  id: 'hedging-stacks',          // used in config and inline comments; never change it once released
  category: 'tone',              // phrases, tone, structure, formatting or rhythm
  defaultSeverity: 'off',        // 'error', 'warn' or 'off'
  label: 'stacked hedges',       // plain words people see next to each finding
  description: 'Two hedges on one claim ("may potentially").',
  explanation: 'Chatbots are trained to qualify everything, so they double up hedges that a person would use once.',
  languages: ['en'],             // or '*' when the rule does not depend on words
  fixable: true,                 // it can attach a deterministic fix
  weight: 2,                     // what each flagged passage adds to the score
  defaultOptions: {},
},
```

`check(doc, ctx)` finds the passages and reports them:

```ts
check(doc, ctx) {
  for (const { keep, re } of PAIRS) {
    for (const m of doc.prose.matchAll(re)) {
      // ... skip "in May potentially", work out which word to keep ...
      ctx.report({
        start, end,
        message: `Two hedges on one claim: "${text}". "${kept}" is enough.`,
        fix: { start, end, text: kept },
      });
    }
  }
},
```

A few things every rule should do:

- Match against `doc.prose`. It is the text with code, link addresses, HTML comments, blockquotes and Markdown markers blanked out, with every offset unchanged. Matching `doc.text` flags code samples and quotations.
- Report offsets into the original text. The engine works out lines and columns, applies inline disable comments and sorts the findings.
- Write the `label`, `description`, `explanation` and `message` for a writer, not a developer: no rule ids, no jargon. The explanation is shown next to each finding, so it says why a reader would notice the habit.
- Add a `fix` only when the change is safe without reading the sentence, such as deleting "Great question!" or keeping one of two hedges. Everything else is left to the model rewrite.
- If the rule only means something in longer texts, set `minWords`, and count against density (per 1,000 words) rather than single hits. Single uses of most habits are normal human writing.

Then register it: import the rule in [`src/rules/index.ts`](src/rules/index.ts), add it to the exports, and add it to the `builtinRules` array. The order of that array is the order of the rule list in the docs and in SARIF output.

### 3. The tests

[`tests/rules/hedging-stacks.test.ts`](tests/rules/hedging-stacks.test.ts) uses the helpers in [`tests/rules/harness.ts`](tests/rules/harness.ts), which run one rule on a text without the rest of the linter:

```ts
const valid = [
  'This may help if the build is slow.',
  'What could possibly go wrong?',
  // news
  'Officials said the bridge may reopen in May, potentially ahead of schedule.',
  'Caching can potentially improve load times.',
];

const invalid: [string, string[]][] = [
  ['This may potentially reduce costs.', ['may potentially']],
  ['Users generally tend to skip long forms.', ['generally tend to']],
];

const fixes: [string, string][] = [
  ['This may potentially reduce costs.', 'This may reduce costs.'],
];

describe('hedging-stacks', () => {
  it.each(valid)('passes: %s', (text) => {
    expect(run(hedgingStacks, text)).toEqual([]);
  });
  it.each(invalid)('flags: %s', (text, expected) => {
    expect(passages(hedgingStacks, text)).toEqual(expected);
  });
  it.each(fixes)('fixes: %s', (text, expected) => {
    expect(applyFixes(text, run(hedgingStacks, text))).toBe(expected);
  });
});
```

The `valid` list matters most. Fill it with real human writing that comes close to the pattern: an email, a news sentence, a line of technical docs, a sentence from an essay. Every near miss you think of belongs there, and every false positive anyone reports gets added there before it is fixed. `invalid` lists texts with the exact passages the rule should report, and `fixes` shows what the automatic fix produces.

`run(rule, text, options)` takes options as a third argument, so you can test thresholds without writing long texts.

### 4. The docs

Add an entry for the rule to `OPTION_DOCS` and `EXAMPLES` in [`scripts/gen-rules-doc.mjs`](scripts/gen-rules-doc.mjs): one line per option, one text the rule flags and one it passes. Then regenerate the rule reference and the config schema:

```bash
npm run docs:rules
npm run schema
```

The tests check that `docs/rules.md` matches the generator, that every option is described, and that the examples behave as the doc says.

### 5. Measure it

Build, then run the eval:

```bash
npm run eval
node scripts/eval.mjs --details hedging-stacks
```

The per-rule table shows, for the dev chatbot replies, the dev human excerpts and the downloaded human corpus, how many documents the rule fired on and how often per 1,000 words. Run `node scripts/fetch-corpus.mjs` once first, or the corpus column stays empty. `--details` prints every passage the rule flagged in human writing, with file and line. Read each one: either it is a real false positive (add it to `valid` and tighten the rule) or the human writer really did stack two hedges, which still counts against the rule. `--misses` lists dev chatbot replies that scored clean, which is where to look for habits nobody covers yet.

To measure a rule that is off by default, add `--preset all`, which runs every rule. To get the numbers exactly as [how it was tested](docs/how-it-was-tested.md) publishes them, add `--tracked-only`, which leaves out sample files git does not track.

The bar for being on by default, on dev files:

1. it fires on none of the dev human excerpts;
2. it fires on few texts in the downloaded human corpus, at a rate per 1,000 words far below its rate on the dev chatbot replies;
3. no dev human excerpt leaves the clean band.

`hedging-stacks` fired on 1 of 19 dev human excerpts and 1 of 178 corpus texts, and on none of the dev chatbot replies. It is precise when it fires, but it catches nothing the current models do, so it stays off. A rule that fails the bar can still ship off by default, for people who turn on `strict`.

Say in your pull request what the eval showed, before and after.

## Adding phrases to an existing list

Most lists live in `src/lang/en/`: `stock-phrases.ts`, `openers.ts`, `closers.ts`, `hedges.ts`, `intensifiers.ts`, `abstractions.ts`, `contrast.ts`, `triads.ts`. To add a phrase:

1. Add it to the list, covering its inflections in one pattern ("unlock", "unlocks", "unlocked" and "unlocking" as `unlock(?:s|ed|ing)?`).
2. Add a sentence that uses it to the rule's `invalid` tests, and a human sentence that comes close but should pass to `valid`.
3. Run `node scripts/eval.mjs --details <rule-id>` and check the phrase does not fire on human writing. A phrase that shows up in pre-2022 essays and news is a normal phrase, not a chatbot habit, however tired it sounds.

In `stock-phrases.ts`, phrases in `PHRASES` and `STRONG_WORDS` are always flagged, and words in `WEAK_WORDS` are flagged only when several pile up. When a word or phrase is common in ordinary writing (the eval's `--details` shows it in the human corpus), it belongs in the weak list.

## Reporting a false positive

If Deslop flagged something a person wrote, open an issue at REPO_URL with:

- the sentence, or the paragraph if the rule looks at more than one sentence (a summary of the text is not enough to reproduce it);
- what it was flagged as (the words shown next to the finding);
- where the text comes from, if you can say: your own writing, a published article, a document at work;
- the output of `npx prose-deslop --version`, or the extension version.

Only share text you are allowed to share. If the text is private, write a sentence of your own that triggers the same finding.

## Adding a language

The engine was built so other languages can follow English:

- Each rule declares `languages`. A rule that depends on English words lists `['en']`; a rule about formatting that works anywhere, such as hashtag piles, uses `'*'`. The engine skips rules that do not match the text's `lang`.
- Phrase and word lists go in `src/lang/<code>/`, next to `en`. A language usually needs its own rule file only when the habit itself is different.
- Avoid ASCII-only word boundaries. `\b` and `[A-Za-z]` do not see letters outside English, so use `phraseRegExp` (its word edges use Unicode letter classes) or `\p{L}` with the `u` flag.
- Sentences and words come from `Intl.Segmenter`, which knows the text's language. Use `doc.sentences` and `doc.wordCount` rather than splitting on spaces and full stops.
- Rules about capital letters, such as Title Case headings, make sense only for some scripts; leave them English-only.
- Right-to-left text needs nothing special: findings use logical offsets, and the terminal handles display.

A new language also needs human samples from before 2022-11-30 and chatbot samples, kept apart in the same dev and held-out split, so its rules can clear the same bar.

## Pull requests

- Run `npm test` and `npm run typecheck` before you push.
- Keep one rule or one change per pull request.
- Lint your own Markdown with the tool: `node dist/cli/main.js README.md CONTRIBUTING.md docs/*.md`.

By contributing you agree that your work is released under the [MIT licence](LICENSE).
