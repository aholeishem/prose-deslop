# Human reference corpus

`human-urls.tsv` lists about 180 pieces of human-written English prose: literature, essays, blog posts, reviews, journalism, newsletters, opinion columns, technical docs and forum answers. We use it to measure how often each unslop rule fires on real human writing.

The texts themselves are not committed and not redistributed. Only the list of URLs is in the repo. Each developer downloads the texts into the git-ignored `corpus/cache/` directory:

    node scripts/fetch-corpus.mjs              # fetch everything not yet cached (reruns are cheap)
    node scripts/fetch-corpus.mjs --only <id>  # re-fetch one entry
    node scripts/fetch-corpus.mjs --reextract  # rebuild the .txt files from cached raw downloads, offline

Each entry becomes plain text in `corpus/cache/human/<id>.txt`, capped at the first 3,000 words.

Rules for adding an entry:
1. The text must have existed before 2022-11-30, before chatbots were in wide use. Prove it with a Wayback Machine URL of the form `https://web.archive.org/web/<timestamp>id_/<original-url>` whose timestamp is earlier than `20221130` (the script refuses later snapshots), a Project Gutenberg text, or a GitHub file pinned to a pre-2022 commit.
2. Never fetch from sites that forbid automated access or need a login (Goodreads, Amazon, Medium, paywalled Substack posts, Reddit, X/Twitter, Facebook, LinkedIn, Quora). Keep at most 4 entries per site and at most 2 per Gutenberg author.
