# Privacy

Deslop has no telemetry and no account. Checking text, scoring it and showing the underlines all happen on your machine. Text leaves your machine only when you ask for a rewrite: from the terminal it goes to the model provider you chose, and from the Chrome extension it goes to the provider whose API key you saved in its settings. Deslop runs no server that receives your text.

This page says exactly what leaves your machine, when, and where it goes, for each way of using Deslop. It describes the code in this repository; nothing here is published yet.

## Summary

| Surface | What leaves your machine | When | Where it goes |
| --- | --- | --- | --- |
| Terminal, checking | Nothing | Never | Nowhere |
| Terminal, rewriting | Flagged passages and their paragraphs, or the whole document with `--full` | After you answer yes or review, or pass `--fix` or `--dry-run` (a dry run sends the same text; it only skips writing) | The model provider you configured |
| Chrome extension | The text of the one reply you clicked Deslop or Ask me on; with Ask me, then that text again with the answers you typed | When you click Deslop, or Ask me and then "Rewrite with my answers" | The provider whose key you saved: Anthropic, OpenAI or Google |
| Web page | Nothing | Never | Nowhere |
| MCP server | Nothing from Deslop itself | Never | Nowhere; your MCP host decides what its model sees |
| GitHub Action | A comment with scores and flagged passages, and a SARIF report if you turn it on | On each pull request run | GitHub, with the workflow's token |

Running `npx prose-deslop` for the first time downloads the package from the npm registry, as any `npx` command does. That download sends none of your text.

## Terminal: checking

`prose-deslop`, `prose-deslop score`, `--json` and `--sarif` read your files, check them and print the result. They make no network requests. The JSON and SARIF reports never prompt and never call a model, even with an API key set. The test suite replaces the network with a stub that fails on any call while checking, so a change that adds one would break the tests.

## Terminal: rewriting

A model is called only in these cases:

- you answer yes or review at the "Deslop it?" question;
- you pass `--fix`, or use the `fix` command;
- you pass `--dry-run`. A dry run sends exactly what a real run sends, because it needs the model's rewrites to show them as diffs; it then writes and records nothing. Add `--no-model` to a dry run to see only the automatic fixes and send nothing.

`--no-model` turns model calls off completely; you still get the automatic fixes.

What is sent, in one request per batch of up to six passages:

- each passage to rewrite: the flagged sentence or sentences, a heading, or a list item;
- for sentences inside a paragraph, that whole paragraph, marked as read-only context;
- the plain-words name of each pattern found in the passage and the flagged words;
- fixed instructions: remove those patterns and keep every fact, number, name, link and code span.

With `--full`, or `"mode": "full"` in the config, the whole document is sent instead.

Where it goes is the one provider Deslop picked from your flags, your config and your environment: Anthropic (`api.anthropic.com`), OpenAI (`api.openai.com`), Google Gemini (`generativelanguage.googleapis.com`), or the address in `--base-url`, `DESLOP_BASE_URL` or `fix.baseUrl`. A local model at a `localhost` address never leaves your machine. Each provider handles what you send under its own terms.

A config file can only name an address on this machine (`localhost`, a `.localhost` name, `127.x.x.x` or `[::1]`). Any other `fix.baseUrl` in a config file is an error, so a repository you clone cannot route your text and your key to a server of its choosing. A remote address has to come from you: `DESLOP_BASE_URL` in your environment or `--base-url` on the command line.

Your API key is read from an environment variable when the request is made. It goes only in the request header to that provider. A config file may choose which variable holds the key (`fix.apiKeyEnv`), but a key chosen that way is only sent to the provider's own address or to a base URL you set with `DESLOP_BASE_URL` or `--base-url`, never to one from a config file. It is never written to the config, the feedback log, the output or an error message, and the config refuses a value that looks like a key.

## The feedback log

When you apply rewrites in the terminal, Deslop appends one line per rewrite to a local file, by default `.deslop/feedback.jsonl` in the folder of your config file (or the current folder when there is no config). Its purpose is to let you, and nobody else, see which rewrites you kept.

Each line records:

- the time, a random id, the Deslop version and a fingerprint of the rule settings;
- the file path, relative to that folder, the language and whether it is Markdown or plain text;
- the original passage, the model's rewrite, the text you kept, and your decision (accepted, rejected or edited);
- whether you looked at that rewrite on its own before deciding (`reviewed`);
- up to 300 characters of the text before and after the passage;
- which rules fired and on which words;
- the provider and model names, the guard results and the scores before and after.

It never records your API key. A line is written when you accept, reject or edit a rewrite in review, with `reviewed: true`. Each rewrite applied by yes, `--fix` or "accept all" is recorded as accepted with `reviewed: false`, because nobody judged it on its own (the one on screen when you choose "accept all" counts as reviewed). If you use the log to build preference pairs, use only records with `reviewed: true`. `--dry-run` writes nothing, and neither do automatic fixes on their own.

When Deslop creates the `.deslop` folder, it puts a `.gitignore` containing `*` inside, so git leaves the log out of your commits unless you change that.

To turn the log off, add this to your config:

```json
{ "feedback": { "enabled": false } }
```

To delete it, delete the file, or the whole `.deslop` folder. Nothing else keeps a copy.

## Chrome extension

The extension runs on `chatgpt.com`, `gemini.google.com` and `claude.ai`. Besides those sites and local storage, it asks the browser for access to one provider's address (`api.anthropic.com`, `api.openai.com` or `generativelanguage.googleapis.com`), and only when you save a key for that provider.

- Checking: the extension reads each reply on the page and checks it inside your browser. Checking makes no network requests.
- The Deslop button: when you click it, the extension's background worker sends the text of that one reply to your provider, with your API key, and the provider sends the rewrite back. The rewrite is shown in place of the reply on your screen only; nothing is posted in the chat, and the chat's own copy is untouched. The first click asks you to confirm. Nothing is sent unless you click. The background worker is the only part of the extension that may connect anywhere, and its policy allows only the three provider addresses.
- The Ask me button: when you click it, the background worker sends the text of that one reply to the same provider, which is asked for up to three short questions about the vague parts and sends them back. The questions appear in the pill. If you answer and click "Rewrite with my answers", the worker sends the reply's text again, with each question and the answer you typed, to the same provider, which rewrites the reply using your answers. Questions you leave empty are not sent, and Cancel sends nothing more. The first click on either button asks you to confirm.
- Your API key: saved in the extension's local storage on this computer, not synced and not sent anywhere except to the provider you chose. The Remove key button on the settings page deletes it. What the provider does with the text is set by your account's terms with them.
- Ratings: the thumbs up and down after a rewrite save the reply, the rewrite and which button made it (Deslop or Ask me) to the extension's local storage in your browser, in the same format as the terminal's feedback log. Your answers to the questions are not saved. The toolbar popup can export them as a file, and its Clear feedback button deletes them after you confirm. They are never uploaded. Removing the extension deletes them too.
- Settings: the extension also stores your provider and model choice, which sites you switched it off on and whether you have confirmed the first-click note.

## Web page

The paste-and-score page (`site/` in this repository) checks your text with code that runs in the page. Its content security policy forbids network connections and form submissions, so the page cannot send what you paste anywhere. "Copy deslop prompt" puts a prompt on your clipboard for you to paste into a chatbot yourself, and "Copy result as image" draws the card in your browser.

## MCP server

`prose-deslop-mcp` makes no network calls and needs no API key. It reads a file only when your MCP host passes a path, and `deslop_verify` appends to the same local feedback log when the host passes a decision. The rewriting is done by your host's model, so what that model sees is up to the host. See [MCP](mcp.md).

## GitHub Action

The action runs on GitHub's machines inside your workflow. It downloads `prose-deslop` from npm, checks the prose files a pull request changes, and uses the workflow's token to post or update one comment on the pull request. The comment shows each file's score and its top findings, which quote the flagged words from your files. With `sarif: true` it also uploads a SARIF report, with the same findings, to GitHub code scanning. It never calls a model. See [GitHub Action](github-action.md).

## Questions

Open an issue at REPO_URL.
