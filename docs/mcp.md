# MCP server

`prose-deslop-mcp` runs the linter as a Model Context Protocol server over stdio, so Claude Code, Cursor and other MCP hosts can call it as tools. It makes no network calls and needs no API key: when a rewrite is needed, the host's own model writes it.

The commands below fetch the package with `npx`. They work once `prose-deslop` is published to npm. Until then, build the repository (`npm run build`) and point the host at `node /path/to/repo/dist/mcp/server.js` instead.

The server reads files relative to the folder the host starts it in, usually the project root, and picks up the project's `.deslop.json` from there.

## Tools

| Tool | What it does |
| --- | --- |
| `deslop_check` | Lists each flagged passage with its line, column and the reason, plus the score. Takes `text` or `path`. Read-only. |
| `deslop_score` | Returns the score alone (0 to 100, higher means more patterns). Read-only. |
| `deslop_fix` | Applies the automatic fixes and returns the fixed text, what is left, and instructions for the host to rewrite the rest. Writes no files. |
| `deslop_verify` | Checks a rewrite against its original: numbers, names, links and code kept, length in bounds, fewer patterns. Can log the user's decision to `.deslop/feedback.jsonl`, marked `reviewed: true` because the user judged that one rewrite. |

It is a style check for patterns common in machine-written prose. It cannot tell who wrote a text.

## Claude Code

```sh
claude mcp add prose-deslop -- npx -y -p prose-deslop prose-deslop-mcp
```

Add `--scope project` to save it in the repository's `.mcp.json` for everyone on the team.

## Cursor

Put the `mcpServers` block below in `.cursor/mcp.json` in the project, or in `~/.cursor/mcp.json` for every project.

## Any other host

Most hosts read the same `mcpServers` block:

```json
{
  "mcpServers": {
    "prose-deslop": {
      "command": "npx",
      "args": ["-y", "-p", "prose-deslop", "prose-deslop-mcp"]
    }
  }
}
```

## Example exchange

One message per line on stdin and stdout. A host using the 2026-07-28 revision sends its version with each request:

```json
{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"deslop_score","arguments":{"text":"Let's delve into the data."},"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28","io.modelcontextprotocol/clientCapabilities":{}}}}
```

The reply, shortened:

```json
{"jsonrpc":"2.0","id":1,"result":{"resultType":"complete","content":[{"type":"text","text":"Score 53 (sloppy). Low confidence: the text is short, so read the number loosely. 5 words."}],"structuredContent":{"score":{"value":53,"band":"sloppy","lowConfidence":true},"wordCount":5},"isError":false}}
```

Hosts on the 2025-11-25 or 2025-06-18 revisions open with `initialize` instead, and the server answers that too.
