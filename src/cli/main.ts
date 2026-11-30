#!/usr/bin/env node
import { existsSync, realpathSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { lint } from '../core/linter.js';
import { NAME } from '../core/name.js';
import type { LintResult } from '../core/types.js';
import { formatJson } from '../formatters/json.js';
import { formatPretty } from '../formatters/pretty.js';
import { expandInputs, readStdin, readVersion } from '../node/files.js';

export interface RunIO {
  /** Piped input, already read. */
  stdin?: string;
  /** Reads stdin on demand when `stdin` is not given. */
  readStdin?: () => Promise<string>;
  /** Whether stdin is a terminal. */
  isTTY?: boolean;
  /** Whether stdout is a terminal; colour needs it. */
  stdoutIsTTY?: boolean;
  cwd?: string;
  env?: Record<string, string | undefined>;
}

export interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

const USAGE = `Usage: ${NAME} <files|globs|->

Finds AI slop in prose: stock phrases, filler, and other tells.
Reads Markdown or plain text files, directories, globs, or stdin ("-").

Options:
  --json                 print a JSON report
  --format pretty|json   output format (default: pretty)
  --max-warnings <n>     exit 1 when there are more than n warnings
  --lang <code>          language of the text (default: en)
  --no-color             plain output without colour
  -h, --help             show this help
  -v, --version          show the version
`;

export async function run(argv: string[], io: RunIO = {}): Promise<RunResult> {
  const cwd = io.cwd ?? process.cwd();
  const env = io.env ?? {};
  try {
    const { values, positionals } = parseArgs({
      args: argv,
      strict: true,
      allowPositionals: true,
      options: {
        json: { type: 'boolean' },
        format: { type: 'string' },
        'max-warnings': { type: 'string' },
        lang: { type: 'string' },
        'no-color': { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
        version: { type: 'boolean', short: 'v' },
      },
    });

    if (values.help) return { code: 0, stdout: USAGE, stderr: '' };
    if (values.version) return { code: 0, stdout: `${readVersion()}\n`, stderr: '' };

    const format = values.json ? 'json' : (values.format ?? 'pretty');
    if (format !== 'pretty' && format !== 'json') {
      throw new Error(`Unknown format "${format}"; use "pretty" or "json".`);
    }
    let maxWarnings: number | undefined;
    if (values['max-warnings'] !== undefined) {
      maxWarnings = Number(values['max-warnings']);
      if (!Number.isInteger(maxWarnings) || maxWarnings < 0) {
        throw new Error(`--max-warnings needs a whole number, got "${values['max-warnings']}".`);
      }
    }

    const inputs = [...positionals];
    if (inputs[0] === 'check' && !existsSync(path.resolve(cwd, 'check'))) inputs.shift();

    const getStdin = async () => io.stdin ?? (io.readStdin ? await io.readStdin() : '');
    const results: LintResult[] = [];
    const lintOptions = { lang: values.lang };

    if (inputs.length === 0) {
      if (io.isTTY) return { code: 2, stdout: '', stderr: USAGE };
      results.push(lint(await getStdin(), lintOptions));
    } else {
      const files = await expandInputs(
        inputs.filter((i) => i !== '-'),
        cwd,
      );
      if (inputs.includes('-')) results.push(lint(await getStdin(), lintOptions));
      for (const file of files) {
        let text: string;
        try {
          text = await readFile(path.resolve(cwd, file), 'utf8');
        } catch {
          throw new Error(`Cannot read "${file}".`);
        }
        results.push(lint(text, { ...lintOptions, filePath: file }));
      }
    }

    let errors = 0;
    let warnings = 0;
    for (const r of results) {
      for (const f of r.findings) {
        if (f.severity === 'error') errors++;
        else warnings++;
      }
    }

    let stdout: string;
    if (format === 'json') {
      stdout = formatJson(results, { name: NAME, version: readVersion() });
    } else {
      const force = env.FORCE_COLOR !== undefined && env.FORCE_COLOR !== '0';
      const color =
        !values['no-color'] && (force || (!env.NO_COLOR && Boolean(io.stdoutIsTTY)));
      stdout = formatPretty(results, { color });
    }
    const code = errors > 0 || (maxWarnings !== undefined && warnings > maxWarnings) ? 1 : 0;
    return { code, stdout, stderr: '' };
  } catch (error) {
    // Usage errors, ConfigError, unreadable input and runtime failures all exit 2 with one line.
    const message = error instanceof Error ? error.message : String(error);
    return { code: 2, stdout: '', stderr: `${NAME}: ${message}\n` };
  }
}

function isMain(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isMain()) {
  const result = await run(process.argv.slice(2), {
    readStdin,
    isTTY: Boolean(process.stdin.isTTY),
    stdoutIsTTY: Boolean(process.stdout.isTTY),
    cwd: process.cwd(),
    env: process.env,
  });
  process.stdout.write(result.stdout);
  process.stderr.write(result.stderr);
  process.exitCode = result.code;
}
