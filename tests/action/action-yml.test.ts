import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const root = path.resolve(__dirname, '../..');
const yml = readFileSync(path.join(root, 'action.yml'), 'utf8');
const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')) as { version: string };

/** The `default:` of one input, read without a YAML parser (the file is ours and simple). */
function inputDefault(name: string): string | undefined {
  const m = new RegExp(`\\n  ${name}:\\n(?:    .*\\n)*?    default: (.*)\\n`).exec(yml);
  return m?.[1]?.replace(/^'(.*)'$/, '$1');
}

describe('action.yml', () => {
  it('is a composite action that runs the script', () => {
    expect(yml).toMatch(/\n {2}using: composite\n/);
    expect(yml).toContain('node "$GITHUB_ACTION_PATH/scripts/pr-comment.mjs"');
  });

  it('declares every input with the agreed defaults', () => {
    expect(inputDefault('max-score')).toBe('');
    expect(inputDefault('fail-on')).toBe('never');
    expect(inputDefault('sarif')).toBe('false');
    expect(inputDefault('files')).toBe('');
    expect(inputDefault('comment')).toBe('true');
    expect(inputDefault('github-token')).toBe('${{ github.token }}');
  });

  it('runs the same linter version as this package.json', () => {
    expect(inputDefault('version')).toBe(pkg.version);
  });

  it('passes inputs through env, never interpolated into the shell script', () => {
    const runLines = yml.split('\n').filter((l) => /^\s+run: /.test(l));
    expect(runLines.length).toBeGreaterThan(0);
    for (const l of runLines) expect(l).not.toContain('${{');
    for (const input of ['max-score', 'fail-on', 'sarif', 'files', 'version', 'comment', 'github-token']) {
      expect(yml).toContain(`\${{ inputs.${input} }}`);
    }
  });

  it('documents the permissions it needs and uploads SARIF only when asked', () => {
    expect(yml).toContain('pull-requests: write');
    expect(yml).toContain('contents: read');
    expect(yml).toContain('security-events: write');
    expect(yml).toContain("inputs.sarif == 'true'");
    expect(yml).toContain('github/codeql-action/upload-sarif@v4');
    expect(yml).not.toContain('—');
  });
});
