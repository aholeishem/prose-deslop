# How it was tested

Deslop looks for habits, so the question we test is narrow: does a rule fire much more often on chatbot output than on human writing? A rule that fires on human writing gets switched off or made stricter, however famous the habit is. This page lists the text we test on, how it is split, the bar a rule has to clear, the current numbers and what they do not show.

The numbers below come from `node scripts/eval.mjs --tracked-only` on 2026-11-30, on the files committed to this repository plus the downloadable human corpus. `--tracked-only` leaves out any sample file git does not track, so a maintainer's private samples never leak into the published numbers.

## The text

### Chatbot output: 58 files in the repository

`fixtures/slop/` holds the unedited answers that chatbots gave to 30 everyday writing requests: a LinkedIn post about a first year as a product manager, the intro for a newsletter, a cover letter, product copy, a press release, a thread about founders. The models were not told what the answers were for and had not seen the rules. All were generated on 2026-11-30.

- 30 from Claude: 10 each from claude-haiku-5-5, claude-sonnet-5-5 and claude-opus-5-5.
- 28 from Gemini, in the web app's default "Auto" mode, one fresh chat per request.

Some files are the whole chat reply, including any opening line and sign-off; others are only the piece a person would paste. [fixtures/slop/PROMPTS.md](../fixtures/slop/PROMPTS.md) lists every file, model and prompt.

The maintainers also hold 30 ChatGPT replies to the same prompts, and two more Gemini replies, that are not in the repository. The ChatGPT replies came from an account with personalisation switched on, and the two Gemini replies mention account settings. They are used for tuning on a maintainer's machine only, and the numbers on this page leave them out, so anyone with a fresh copy of the repository gets the same results.

### Human writing: 29 excerpts in the repository

`fixtures/clean/` holds 29 excerpts of human-written English published before 2022-11-30, before chatbots were in wide use: essays, government and science blog posts, journalism, open-source documentation, and public-domain essays by Chesterton, Twain, Woolf, William James and Russell. Every one is public domain or under a licence that allows reuse here (CC BY, the UK Open Government Licence, MIT, Apache-2.0 or BSD). [fixtures/SOURCES.md](../fixtures/SOURCES.md) gives the source, licence and date of each.

### Human writing: 178 texts you download

`corpus/human-urls.tsv` lists about 180 longer pieces of pre-2022 English: literature, essays, blog posts, reviews, journalism, newsletters, technical docs and forum answers. The texts are not in the repository. `node scripts/fetch-corpus.mjs` downloads them into the git-ignored `corpus/cache/`, as plain text capped at 3,000 words each. Every entry proves its date with a Wayback Machine snapshot from before 2022-11-30, a Project Gutenberg text, or a file pinned to a pre-2022 commit. See [corpus/README.md](../corpus/README.md).

## Dev and held-out

The committed files are split by their number. Files whose number is divisible by 3 (03, 06, 09 and so on) are held out; the rest are dev. Rules are written and tuned by looking at dev files only. Nobody opens a held-out file or reads a rule's findings on one, and the eval script shows held-out files only as totals. That gives 39 dev and 19 held-out chatbot files, and 19 dev and 10 held-out human excerpts.

The downloaded human corpus is not split. It is used to see where a rule fires on human writing, so it is part of tuning.

## The bar for being on by default

A rule is on by default only when, on the dev files:

1. it fires on none of the 19 dev human excerpts;
2. it fires on few texts in the downloaded human corpus, at a rate per 1,000 words far below its rate on the dev chatbot files;
3. it does not push any dev human excerpt out of the clean band.

A document counts as flagged when its score is above 15, the top of the clean band.

Today every rule that is on by default meets the first and third points. Two do not meet the second on the committed files alone; see [what the numbers do not show](#what-the-numbers-do-not-show).

## The current numbers

Output of `node scripts/eval.mjs --tracked-only` after `npm run build` and `node scripts/fetch-corpus.mjs`:

```text
Settings: tracked sample files only

Document-level detection (flagged = isFlagged: slop score above 15, the clean band)

split     TP  FP  FN  TN  precision  recall
dev       32   0   7  19     100.0%   82.1%
held-out  11   1   8   9      91.7%   57.9%

Slop score distribution (0-15 clean, 16-40 mixed, 41+ sloppy)

set                 docs  min  median  p90  max   clean  mixed  sloppy
machine (dev)         39    0      46   77   82   17.9%  28.2%   53.8%
clean (dev)           19    0       0    0    0  100.0%   0.0%    0.0%
human corpus         178    0       0    2   15  100.0%   0.0%    0.0%
machine (held-out)    19    0      31   72   94   42.1%  15.8%   42.1%
clean (held-out)      10    0       0    9   37   90.0%  10.0%    0.0%

Per rule: documents hit, share of documents, findings per 1,000 words

rule                     slop (dev) docs  share   /1k  clean (dev) docs  share   /1k  human corpus docs  share   /1k
stock-phrases                          0   0.0%  0.00                 0   0.0%  0.00                  1   0.6%  0.00
filler-openers                         4  10.3%  0.32                 0   0.0%  0.00                  0   0.0%  0.00
contrast-construction                  8  20.5%  1.27                 0   0.0%  0.00                 20  11.2%  0.07
em-dash-density                        0   0.0%  0.00                 0   0.0%  0.00                  2   1.1%  0.01
hedging-stacks                         0   0.0%  0.00                 0   0.0%  0.00                  0   0.0%  0.00
filler-closers                        17  43.6%  1.43                 0   0.0%  0.00                  0   0.0%  0.00
empty-intensifiers                     0   0.0%  0.00                 0   0.0%  0.00                  0   0.0%  0.00
excessive-bold                        14  35.9%  1.11                 0   0.0%  0.00                  0   0.0%  0.00
emoji-bullets                          0   0.0%  0.00                 0   0.0%  0.00                  0   0.0%  0.00
hashtag-stacking                       4  10.3%  0.40                 0   0.0%  0.00                  0   0.0%  0.00
title-case-headings                    0   0.0%  0.00                 0   0.0%  0.00                  0   0.0%  0.00
rule-of-three                         10  25.6%  0.79                 0   0.0%  0.00                  0   0.0%  0.00
repetitive-openers                     0   0.0%  0.00                 0   0.0%  0.00                  0   0.0%  0.00
uniform-sentence-length                0   0.0%  0.00                 0   0.0%  0.00                  0   0.0%  0.00
vague-abstractions                     1   2.6%  0.08                 0   0.0%  0.00                  0   0.0%  0.00

Totals: slop 58 docs / 19476 words (39 dev, 19 held-out); clean 29 docs / 22423 words (19 dev, 10 held-out); human corpus 178 docs / 387878 words
```

In words:

- On the held-out files, 11 of 19 chatbot replies scored above the clean band (58% recall), and 1 of 10 human excerpts did: it scored 37, in the mixed band.
- On the dev files, 32 of 39 chatbot replies were flagged and none of the 19 human excerpts.
- Across 178 downloaded human texts, the median score was 0 and the highest was 15: every one stayed in the clean band.
- The rules that are off by default show zeros in the per-rule table because the eval runs the default settings. `--preset all` measures them too.

On a maintainer's machine, with the 32 private replies added (30 ChatGPT, 2 Gemini), held-out recall was 73% (22 of 30). Every one of the 10 held-out ChatGPT replies was flagged. Those files are not public, so treat that number as a hint, not a result.

## Tells that did not make the cut

We switched each off-by-default rule on and ran it over the same dev files and the human corpus. The em dash row uses a threshold of 5 per 1,000 words, the limit first planned for the rule; the shipped rule waits for 15.

| Habit | Dev chatbot files | Dev human excerpts | Human corpus |
| --- | --- | --- | --- |
| Em dashes, more than 5 per 1,000 words | 11 of 39 (28%) | 5 of 19 (26%) | 60 of 178 (34%) |
| Repeated sentence openings | 4 of 39 (10%) | 2 of 19 (11%) | 76 of 178 (43%) |
| Empty intensifiers | 0 of 39 | 0 of 19 | 8 of 178 (4%) |
| Sentences all the same length | 1 of 39 (3%) | 2 of 19 (11%) | 15 of 178 (8%) |
| Stacked hedges | 0 of 39 | 1 of 19 (5%) | 1 of 178 (1%) |
| Title Case headings | 6 of 39 (15%) | 0 of 19 | 0 of 178 |

Em dashes and repeated openings are at least as common in human writing as in these chatbot replies, so they cannot tell the two apart. Intensifiers, uniform sentence length and stacked hedges fired on human text and rarely or never on the chatbot replies. Title Case headings does separate the sets, but the downloaded corpus is plain text with no headings, so only the 19 dev human excerpts could test it. It stays off until it has been checked against more human Markdown.

## What the numbers do not show

- Polished chatbot output with no tells scores clean. Deslop finds habits, and many replies have none it knows: 7 of 39 dev and 8 of 19 held-out chatbot replies scored 15 or less. At least half of the held-out Claude replies scored 0.
- It is not an AI detector. A high score means the text has habits readers associate with chatbots. People write these patterns too, and a low score says nothing about who wrote a text.
- Two rules that are on by default do not earn their place on the committed files. Stock phrases fired on none of the 39 dev chatbot replies; the current Claude and Gemini models seldom use the classic phrases. It used to fire on 13 of the 178 human texts. The entries people plainly use too ("it's important to note", "treasure trove", "a testament to", "game-changer", "delve" and a few more) now count only when buzzwords pile up, which brought that down to 1 of 178, and the rule is a warning rather than an error. It stays on because text pasted from older and cheaper chatbots is full of these phrases. Too many em dashes fired on none of the dev chatbot replies and on 2 human texts. Both are still on by default. That is a judgement call by the maintainers, not something these numbers support, and it should be revisited as samples are added.
- The samples are small. One human excerpt is 10% of the held-out human set.
- The chatbot replies come from two products on one day, one reply per prompt, with default settings. Models change, and people prompt in many ways.
- The human corpus is plain text, so the formatting rules (bold, emoji bullets, headings) are measured against the 29 Markdown excerpts only.
- Everything here is English. Rules that depend on words are English-only.
- Texts under 100 words are scored as if they were 100 words long, and texts under 50 words are marked low-confidence.

## Rerun it

```bash
npm install
node scripts/fetch-corpus.mjs            # downloads the human corpus into corpus/cache/ (about 180 texts)
npm run build
node scripts/eval.mjs --tracked-only     # prints the tables above
```

`--tracked-only` uses `git ls-files` to skip sample files in `fixtures/` that git does not track. Outside a git checkout it says so and uses every file it finds. The downloaded corpus is never tracked, so it is always used. `npm run eval` builds and runs the script without `--tracked-only`, which is what you want while tuning with extra samples of your own.

Without the downloaded corpus, the human corpus row shows no documents and everything else is the same. The script's other modes:

```bash
node scripts/eval.mjs --json            # the same numbers as JSON
node scripts/eval.mjs --details <id>    # every finding of one rule (or "all") on the human dev files and the corpus
node scripts/eval.mjs --misses          # dev chatbot replies that scored clean
node scripts/eval.mjs --preset all      # every rule on, including the ones that are off by default
```

`--details` and `--misses` look at dev files only, so they are safe to use while tuning.
