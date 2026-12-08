# Deslop

Sound like yourself. Deslop underlines the habits that make writing read like a chatbot wrote it, gives the text a slop score from 0 to 100, and helps you rewrite it.

Try it without installing anything: [paste text into the web page](https://aholeishem.github.io/prose-deslop/).

Deslop is a style checker. It is not an AI detector: a score cannot prove who wrote something, people write these patterns too, and it will not help anyone get past a detector.

## Before and after

A post a chatbot drafted:

```text
Great question! I get asked this a lot.

After 10 years in sales, here's what I've learned: it's not about closing deals, it's about opening relationships. In today's fast-paced world, the best reps aren't the loudest. They're the ones who listen.

Let's dive in. 👇

🚀 Listen more than you talk
💡 Follow up within 24 hours
🤝 Treat every no as a not yet

Success isn't a destination, it's a journey.

#Sales #Leadership #Growth #Mindset

I hope this helps! Let me know if you'd like me to adjust the tone.
```

What Deslop says about it:

```console
$ npx prose-deslop post.md
post.md    slop score 100/100 (sloppy)
  1:1    Great question!                               filler opener
  3:52   it's not about closing deals, it's about op…  contrast framing
  3:116  In today's fast-paced world                   stock phrase
  3:145  the best reps aren't the loudest. They're t…  contrast framing
  5:1    Let's dive in                                 stock phrase
  7:1    🚀                                            emoji bullets
  8:1    💡                                            emoji bullets
  9:1    🤝                                            emoji bullets
  11:1   Success isn't a destination, it's a journey.  contrast framing
  13:1   4 hashtags in a row                           hashtag pile
  15:1   I hope this helps! Let me know if you'd lik…  filler closer

11 problems (2 errors, 9 warnings) in 1 file
```

The same post in the writer's own words:

```text
After 10 years in sales, the habit that paid off most was boring: I talk less than the buyer does.

Three things I still do every week:

- Listen more than I talk.
- Follow up within 24 hours.
- Treat every no as a not yet.

The deals I'm proudest of took two years. #Sales
```

```console
$ npx prose-deslop after.md
after.md    slop score 0/100 (clean)

No slop found in 1 file.
```

## Use it

You do not need a terminal for any of this.

### Chrome extension

The extension works on ChatGPT, Gemini and Claude. When a reply finishes, Deslop draws a wavy underline under each tell; hover one to see why it was flagged. Under the reply sits a small pill with the score and one **Deslop** button. Click it and the reply is rewritten in place, keeping every fact, number, name and link and the reply's own formatting. Nothing is posted in the chat: the rewrite comes from your own AI provider, shows where the reply was, and **Show original** switches back. The rewrite gets a score too, so you can compare the two, and a thumbs up or down tells Deslop whether the rewrite was better. The first click tells you that the reply's text goes to your provider.

Beside Deslop sits **Ask me**, an experiment. Vague writing is often missing facts that no rewrite can invent, so Ask me sends the reply's text to the same provider, which comes back with up to three short questions about the vague parts ("which customer?", "what number?"). Answer the ones you can and click **Rewrite with my answers**: the reply's text goes to the provider again with your answers, and the rewrite uses them. It still keeps every fact from the reply, and a rewrite that adds a number, name or link found in neither the reply nor your answers is thrown away. The thumbs record which button made each rewrite, so the two can be compared.

Checking and underlining need no setup. The Deslop and Ask me buttons use your own account: open **Rewrite settings** from the toolbar icon, pick Anthropic, OpenAI or Google, and paste your API key. The key stays in your browser and goes only to that provider, and you pay the provider for each rewrite. The toolbar icon opens a paste box for text that is not in a chatbot, a switch to turn Deslop off on the current site, and buttons to export or clear your ratings. You can also copy a before-and-after card as an image to share.

### Paste-and-score web page

Paste a draft, see the same underlines and score, then copy a ready-made prompt to ask any chatbot for a rewrite. The check runs in your browser; the page is built so it cannot send your text anywhere. The page lives in [`site/`](site/).

## Quickstart for the terminal

One command, no setup. It needs Node 20.12 or later.

```bash
npx prose-deslop draft.md
npx prose-deslop "posts/**/*.md" notes.txt
pbpaste | npx prose-deslop -
```

It reads Markdown and plain text: files, folders (every `.md`, `.mdx`, `.markdown` and `.txt` inside), globs (quote them; like a folder, a glob keeps only those four types unless it ends in an extension of its own, such as `"notes/*.rst"`) and stdin (`-`). A file you name directly is read whatever its type. Code, link addresses, HTML comments, front matter and blockquotes are skipped, because they are not your prose. The command is also installed as `deslop`.

What the score means:

| Score | Band | Reads as |
| --- | --- | --- |
| 0 to 15 | clean | no chatbot habits worth fixing |
| 16 to 40 | mixed | a few tells; worth a look |
| 41 and up | sloppy | a reader will notice |

The score counts the flagged passages, weighted by rule and scaled to the length of the text. It runs from 0 to 100, and only a text packed with tells reaches 100. Texts under 50 words are marked as too short to score reliably.

Exit codes, for scripts and CI:

| Code | When |
| --- | --- |
| `0` | No error-level findings, and every file is under the score gate |
| `1` | An error-level finding, a file above `--max-score`, or more warnings than `--max-warnings` |
| `2` | A usage, config or runtime error |

Other useful forms:

```bash
npx prose-deslop score draft.md          # only the number
npx prose-deslop --max-score 40 docs/    # fail when any file scores above 40
npx prose-deslop --json draft.md         # machine-readable report
```

Run `npx prose-deslop --help` for every option.

## Rewriting with your own model

When the terminal is interactive and there is something to fix, Deslop asks:

```console
Deslop it? [Y]es  [n]o  [r]eview one by one
```

- Yes applies the automatic fixes (deleting a filler opener, say) and every model rewrite that passed the guards.
- No leaves the file alone.
- Review shows each rewrite as a diff, and you accept, reject or edit it (edit opens `$EDITOR`), accept all the rest, or quit.

Outside an interactive terminal it never asks. Pass `--fix` to apply without asking (files are rewritten in place; with stdin the result goes to stdout), or `--dry-run` to see the automatic fixes and the rewrites as diffs, with the score the file would get, without writing or recording anything. `--dry-run` does call the model and send it the flagged passages: that is how it gets the rewrites to show you. Add `--no-model` to see only the automatic fixes and send nothing.

### Which model

Deslop uses the first of these it finds in your environment:

| Variable | Provider |
| --- | --- |
| `DESLOP_BASE_URL` | Any OpenAI-compatible server, including local models with Ollama (`http://localhost:11434/v1`). Set the model with `DESLOP_MODEL`, and `DESLOP_API_KEY` if the server needs a key. |
| `ANTHROPIC_API_KEY` | Anthropic |
| `OPENAI_API_KEY` | OpenAI |
| `GEMINI_API_KEY` or `GOOGLE_API_KEY` | Google Gemini |

`--provider` and `--model` pick one explicitly; the [config file](docs/config.md#fix) can too. `--base-url` (or `DESLOP_BASE_URL`) sends the requests to another address, such as a company gateway. A config file may only point at a server on your own machine, so a repository you clone cannot send your key somewhere else. With no key set, "yes" applies only the automatic fixes and prints one line on how to turn on model rewrites. `--no-model` never calls a model even when a key is set. By default only the flagged sentences are rewritten; `--full` rewrites the whole document under the same guards.

### The guards

Before a rewrite is shown or applied, Deslop checks that it kept every number, URL, link target, inline code span, email address and name from the original; that its length stays between 40% and 160% of the original; that it added no em dashes; and that the passage has fewer flagged patterns than before. A rewrite that fails gets one retry with the reason, and is then skipped and reported. Text outside the rewritten passages is never touched.

### What is sent, and to whom

Deslop sends the flagged passages, the paragraph around each one as read-only context, and the names of the patterns to remove, to the provider you configured and to no one else. With `--full` it sends the whole document. It sends nothing until you answer yes or review, or pass `--fix` or `--dry-run` (which sends the same passages, so it can show the rewrites). Your API key is read from the environment and is never written to a file or a log. It goes only to the provider's own address, to your machine, or to an address you set yourself with `DESLOP_BASE_URL` or `--base-url`.

## The rules

Each rule catches one habit. A rule is on by default only if it rarely fires on human writing (two current exceptions are explained in [how it was tested](docs/how-it-was-tested.md#what-the-numbers-do-not-show)). Several well-known tells did not survive that test. Em dashes, intensifiers such as "truly" and repeated sentence openings turned up as often in pre-2022 human writing as in chatbot output, or more often. So the em dash rule fires only at extreme density, and the other two are off by default.

| Rule | What it catches | Default |
| --- | --- | --- |
| Stock phrase | Clichés and buzzwords that chatbots overuse | on |
| Filler opener | Praise or throat-clearing at the start | on |
| Filler closer | A chatbot sign-off at the end, such as an offer to adjust the tone | on |
| Contrast framing | Knocking down a claim nobody made, when it becomes a habit | on |
| Too many em dashes | Far more em dashes than even heavy human users write | on |
| Too much bold | Bold on every line, a bold label on every bullet | on |
| Emoji bullets | An emoji at the start of every list item or line | on |
| Hashtag pile | Three or more hashtags in a row | on |
| Lists of three | Triplets, again and again | on |
| Vague abstractions | Sentences made of big abstract nouns with nothing concrete | on |
| Stacked hedges | Two hedges on one claim | off |
| Empty intensifiers | "Truly", "incredibly" and friends piled onto a text | off |
| Title Case headings | Every Word Of A Heading Capitalised | off |
| Repeated sentence openings | Several sentences in a row that start the same way | off |
| Sentences all the same length | Long stretches with no change in rhythm | off |

Every rule's options, examples and reasoning are in [docs/rules.md](docs/rules.md).

## Config

None is needed. To change the defaults, put a `.deslop.json` next to your files or at the project root:

```json
{
  "$schema": "./node_modules/prose-deslop/schema.json",
  "rules": {
    "stock-phrases": ["error", { "ban": ["synergy"], "allow": ["game-changer"] }],
    "hedging-stacks": "warn"
  },
  "score": { "max": 40 },
  "ignore": ["CHANGELOG.md"]
}
```

To switch a rule off for one passage, use an HTML comment in Markdown (or the same words on a line of their own in a `.txt` file):

```markdown
<!-- deslop-disable stock-phrases -->
This paragraph may say "game-changer".
<!-- deslop-enable -->
```

`deslop-disable-next-line` and `deslop-disable-file` work the same way. Presets, overrides per folder, plugins with your own rules and the `fix` and `feedback` sections are in [docs/config.md](docs/config.md).

## CI

A GitHub Action checks the prose files a pull request changes and keeps one comment on the pull request up to date with each file's score. This workflow also fails the check when a file scores above 40:

```yaml
# .github/workflows/prose.yml
name: Prose
on: pull_request
permissions:
  contents: read
  pull-requests: write
jobs:
  deslop:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: aholeishem/prose-deslop@v0
        with:
          max-score: 40
```

Inputs and the code scanning setup are in [docs/github-action.md](docs/github-action.md). For other CI systems, `npx prose-deslop --sarif` writes a SARIF 2.1.0 report.

## Library

```bash
npm install prose-deslop
```

```js
import { lint } from 'prose-deslop';

const result = lint("Great question! Let's delve into it.");
result.score;
// { value: 78, band: 'sloppy', lowConfidence: true,
//   byRule: { 'filler-openers': 39, 'stock-phrases': 39 } }

result.findings[0];
// { ruleId: 'filler-openers', label: 'filler opener', severity: 'error',
//   message: 'Filler opener: "Great question!". Start with the point.',
//   line: 1, column: 1, start: 0, end: 15, text: 'Great question!',
//   fix: { start: 0, end: 16, text: '' }, ... }

result.wordCount; // 6
```

`lint` runs in Node and in the browser and never touches the network. `lint(text, { config, lang, rules })` takes the same config object as a config file, plus your own rules. `prose-deslop/node` loads config files and `prose-deslop/fix` holds the rewrite engine and its guards.

There is also an MCP server, `prose-deslop-mcp`, so Claude Code, Cursor and other MCP hosts can check, score and verify rewrites; the host's own model writes the rewrite. See [docs/mcp.md](docs/mcp.md).

## Privacy

- No telemetry, no account, no sign-up.
- Checking never touches the network: the terminal tool, the library, the web page and the extension all score your text on your own machine.
- The terminal tool calls a model only when you ask for a rewrite, and only the provider you set up.
- The feedback log of accepted and rejected rewrites (`.deslop/feedback.jsonl`) stays on your machine, in a folder that tells git to ignore it. Turn it off with `"feedback": { "enabled": false }`.

What leaves your machine, surface by surface, is in [docs/privacy.md](docs/privacy.md).

## How it was tested

We ran every rule over two kinds of text: 58 chatbot replies to everyday writing requests (30 from Claude, 28 from Gemini) and human writing from before November 2022 (29 excerpts in the repo plus 178 longer texts you can download with one script). A third of each set is held out: no rule was tuned on those files. On the held-out files, Deslop scored 11 of 19 chatbot replies above the clean band (58% recall) and 1 of 10 human excerpts (it scored 37). Across all 178 downloaded human texts, the highest score was 15, so none left the clean band. Polished chatbot output with none of these habits scores clean: Deslop catches tells, and some replies have none. The method, the full numbers and how to rerun them are in [docs/how-it-was-tested.md](docs/how-it-was-tested.md).

## Contributing

New rules, phrases and false-positive reports are welcome, especially a sentence you wrote yourself that Deslop flagged. [CONTRIBUTING.md](CONTRIBUTING.md) walks through adding a rule, from the test cases to measuring it against the corpora.

The source lives at REPO_URL.

## Licence

[MIT](LICENSE)
