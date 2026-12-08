# GitHub Action

The action checks the prose files a pull request changes (`.md`, `.mdx`,
`.markdown` and `.txt`) and keeps one comment on the pull request up to date:
each file's slop score and band, the top findings in plain words, and the rest
folded away. When a later push leaves no prose files changed, it deletes that
comment.

By default it never fails the check. Turn that on with `max-score` or
`fail-on`.

The action runs the linter with `npx --yes prose-deslop@<version>`, so it needs
no build step, but it only works once that version is published on npm.

## Comment only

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
```

## Score gate and code scanning

This variant fails the check when any changed file scores above 40 or has an
error-level finding, and uploads SARIF so findings show up as annotations in
the diff and under Security > Code scanning. The upload needs
`security-events: write`; on private repositories code scanning also needs
GitHub Advanced Security.

```yaml
name: Prose
on: pull_request

permissions:
  contents: read
  pull-requests: write
  security-events: write

jobs:
  deslop:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: aholeishem/prose-deslop@v0
        with:
          max-score: 40
          fail-on: error
          sarif: true
```

## Inputs

| Input | Default | What it does |
| --- | --- | --- |
| `max-score` | empty | Fail when any changed file scores above this (0 to 100). Empty never fails on score. |
| `fail-on` | `never` | `error` fails on error-level findings, `warning` on any finding, `never` on none. |
| `sarif` | `false` | Upload a SARIF report with `github/codeql-action/upload-sarif@v4`. |
| `files` | empty | Globs (one per line or comma separated) that replace the default extensions. Outside pull requests, every matching file is checked. |
| `version` | this release | The prose-deslop npm version to run. |
| `comment` | `true` | Post and update the pull request comment. |
| `github-token` | `${{ github.token }}` | Token for the GitHub API. |

Outputs: `files-checked`, `highest-score`, `sarif-file`, `failed`.

## Notes

- Run `actions/checkout` first; the linter reads files from the workspace. The
  changed-file list comes from the GitHub API, so a shallow checkout is fine.
- A `.deslop.json` or other config file in the repository applies, as it does
  on the command line.
- Pull requests from forks get a read-only token. The check still runs and can
  still fail, but the comment is skipped with a warning.
- The action needs Node 20 or later on the runner and a Linux or macOS runner.
