#!/usr/bin/env node
import { existsSync, realpathSync, statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { lint } from '../core/linter.js';
import { NAME } from '../core/name.js';
import type { Config, LintResult, Rule } from '../core/types.js';
import { ENV, selectProvider } from '../fix/providers/index.js';
import type { FetchLike } from '../fix/providers/index.js';
import { formatJson } from '../formatters/json.js';
import { formatPretty } from '../formatters/pretty.js';
import { formatSarif } from '../formatters/sarif.js';
import { ConfigResolver, configForFile, isIgnored } from '../node/config.js';
import type { LoadedConfig } from '../node/config.js';
import { expandInputs, readStdin, readVersion } from '../node/files.js';
import { runFixFlow } from './fix-flow.js';
import type { FixChoice, FixTarget } from './fix-flow.js';
import { spawnEditor, terminalPrompt } from './interactive.js';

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
  /** Used for model calls only; the report path never calls it. Default: global fetch. */
  fetch?: FetchLike;
  /** Ask the user one question. Required for the interactive "Deslop it?" flow. */
  prompt?: (question: string) => Promise<string>;
  /** Open a file in the user's editor and resolve when it closes. Default: $EDITOR, else vi. */
  openEditor?: (file: string) => Promise<void>;
  /** Write stdout now (before a question). Without it, everything is returned in `stdout`. */
  write?: (chunk: string) => void;
  /** Delay before a provider retry, for tests. */
  retryDelayMs?: number;
}

export interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

const USAGE = `Usage: ${NAME} [check|score|fix] <files|globs|->

Finds AI slop in prose: stock phrases, filler, and other tells.
Reads Markdown or plain text files, directories, globs, or stdin ("-").
Directories and globs keep .md, .mdx, .markdown and .txt files; name a file,
or end a glob in its own extension ("*.rst"), to check another type.
Each file gets a slop score from 0 to 100: 0-15 clean, 16-40 mixed, 41+ sloppy.

On a terminal, it then asks "Deslop it?": yes applies the safe fixes and model
rewrites that pass the checks, review steps through them one by one.

Commands:
  check                  check and report (the default; same as no command)
  score                  print only the score of each file ("<score><tab><file>")
  fix                    same as --fix

Options:
  --json                 print a JSON report
  --sarif                print a SARIF 2.1.0 report (for code scanning)
  --format pretty|json|sarif
                         output format (default: pretty)
  --max-score <n>        exit 1 when any file scores above n
  --max-warnings <n>     exit 1 when there are more than n warnings
  --lang <code>          language of the text (default: en)
  --fix                  deslop without asking (needed outside a terminal);
                         files are rewritten in place, stdin goes to stdout
  --dry-run              show the fixes and rewrites as diffs; writes and
                         records nothing, but DOES call the model and send it
                         the flagged passages, to get the rewrites it shows
                         (add --no-model to send nothing)
  --no-model             deterministic fixes only; never call a model
  --provider <name>      anthropic, openai, gemini or openai-compatible
  --model <id>           model to use (or set ${ENV.model})
  --base-url <url>       send model requests to this address (or set
                         ${ENV.baseUrl}); a config file may only name one on
                         this machine
  --full                 rewrite the whole document, not just flagged sentences
  --config <path>        use this config file instead of looking for one
  --no-config            ignore config files
  --no-color             plain output without colour
  -h, --help             show this help
  -v, --version          show the version
`;

function wholeNumber(flag: string, value: string, max = Infinity): number {
  const n = Number(value);
  if (value.trim() === '' || !Number.isInteger(n) || n < 0 || n > max) {
    throw new Error(`${flag} needs a whole number${max === Infinity ? '' : ` from 0 to ${max}`}, got "${value}".`);
  }
  return n;
}

interface Target extends FixTarget {
  /** The score gate that applies to this file, if any. */
  maxScore?: number;
}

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
        sarif: { type: 'boolean' },
        format: { type: 'string' },
        'max-warnings': { type: 'string' },
        'max-score': { type: 'string' },
        config: { type: 'string' },
        'no-config': { type: 'boolean' },
        lang: { type: 'string' },
        'no-color': { type: 'boolean' },
        fix: { type: 'boolean' },
        'dry-run': { type: 'boolean' },
        'no-model': { type: 'boolean' },
        provider: { type: 'string' },
        model: { type: 'string' },
        'base-url': { type: 'string' },
        full: { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
        version: { type: 'boolean', short: 'v' },
      },
    });

    if (values.help) return { code: 0, stdout: USAGE, stderr: '' };
    if (values.version) return { code: 0, stdout: `${readVersion()}\n`, stderr: '' };

    if (values.json && values.sarif) throw new Error('Use either --json or --sarif, not both.');
    const format = values.json ? 'json' : values.sarif ? 'sarif' : (values.format ?? 'pretty');
    if (format !== 'pretty' && format !== 'json' && format !== 'sarif') {
      throw new Error(`Unknown format "${format}"; use "pretty", "json" or "sarif".`);
    }
    const machine = format === 'json' || format === 'sarif';
    const maxWarnings =
      values['max-warnings'] === undefined ? undefined : wholeNumber('--max-warnings', values['max-warnings']);
    const cliMaxScore =
      values['max-score'] === undefined ? undefined : wholeNumber('--max-score', values['max-score'], 100);
    if (values.config !== undefined && values['no-config']) {
      throw new Error('Use either --config or --no-config, not both.');
    }

    const inputs = [...positionals];
    let scoreOnly = false;
    let fixFlag = values.fix ?? false;
    if ((inputs[0] === 'check' || inputs[0] === 'score' || inputs[0] === 'fix') && !existsSync(path.resolve(cwd, inputs[0]))) {
      const command = inputs.shift();
      scoreOnly = command === 'score';
      if (command === 'fix') fixFlag = true;
    }
    const dryRun = values['dry-run'] ?? false;
    if ((fixFlag || dryRun) && (machine || scoreOnly)) {
      throw new Error(`${fixFlag ? '--fix' : '--dry-run'} cannot be combined with ${scoreOnly ? 'score' : `--${format}`}.`);
    }

    const resolver = new ConfigResolver({ explicit: values.config, disabled: values['no-config'], cwd });
    const getStdin = async () => io.stdin ?? (io.readStdin ? await io.readStdin() : '');
    const targets: Target[] = [];
    const notes: string[] = [];

    const lintWith = (text: string, loaded: LoadedConfig | undefined, config: Config | undefined, filePath?: string) => {
      const plugins: Rule[] = loaded?.plugins ?? [];
      const result = lint(text, { config, rules: plugins, lang: values.lang, filePath });
      targets.push({
        result,
        maxScore: cliMaxScore ?? config?.score?.max,
        text,
        display: filePath,
        abs: filePath === undefined ? undefined : path.resolve(cwd, filePath),
        config,
        plugins,
        loaded,
      });
    };
    const lintStdin = async () => {
      // Stdin has no path, so discovery starts from the current directory.
      const loaded = await resolver.forDirectory(cwd);
      lintWith(await getStdin(), loaded, loaded?.config);
    };

    if (inputs.length === 0) {
      if (io.isTTY) return { code: 2, stdout: '', stderr: USAGE };
      await lintStdin();
    } else {
      const patterns = inputs.filter((i) => i !== '-');
      const files = await expandInputs(patterns, cwd);
      // Files named on the command line, as opposed to found by a glob or a directory walk.
      const named = new Set(
        patterns
          .filter((p) => !/[*?[{]/.test(p))
          .map((p) => path.resolve(cwd, p))
          .filter((abs) => {
            try {
              return statSync(abs).isFile();
            } catch {
              return false;
            }
          }),
      );
      if (inputs.includes('-')) await lintStdin();
      for (const file of files) {
        const abs = path.resolve(cwd, file);
        const loaded = await resolver.forFile(abs);
        if (loaded && isIgnored(loaded, abs)) {
          if (named.has(abs)) notes.push(`Skipped "${file}": it matches "ignore" in ${path.relative(cwd, loaded.path) || loaded.path}.`);
          continue;
        }
        let text: string;
        try {
          text = await readFile(abs, 'utf8');
        } catch {
          throw new Error(`Cannot read "${file}".`);
        }
        lintWith(text, loaded, loaded && configForFile(loaded, abs), file);
      }
    }
    const results = targets.map((t) => t.result);
    let stderr = notes.map((n) => `${NAME}: ${n}\n`).join('');
    const exitCode = (finals: LintResult[]) => {
      let errors = 0;
      let warnings = 0;
      for (const r of finals) {
        for (const f of r.findings) {
          if (f.severity === 'error') errors++;
          else warnings++;
        }
      }
      const overGate = targets.some((t, i) => t.maxScore !== undefined && finals[i]!.score.value > t.maxScore);
      return errors > 0 || overGate || (maxWarnings !== undefined && warnings > maxWarnings) ? 1 : 0;
    };
    const overGate = targets.some((t) => t.maxScore !== undefined && t.result.score.value > t.maxScore);

    if (scoreOnly && format === 'pretty') {
      const lonelyStdin = results.length === 1 && results[0]!.filePath === undefined;
      const stdout = lonelyStdin
        ? `${results[0]!.score.value}\n`
        : results.map((r) => `${r.score.value}\t${r.filePath ?? '-'}\n`).join('');
      // Only the score decides the exit code here.
      return { code: overGate ? 1 : 0, stdout, stderr };
    }

    if (format === 'json') {
      // Machine output never prompts and never calls a model.
      return { code: exitCode(results), stdout: formatJson(results, { name: NAME, version: readVersion() }), stderr };
    }
    if (format === 'sarif') {
      // Same as JSON: never prompts, never calls a model.
      const stdout = formatSarif(results, {
        tool: { name: NAME, version: readVersion() },
        rules: [...new Set(targets.flatMap((t) => t.plugins))],
        sources: targets.map((t) => t.text),
      });
      return { code: exitCode(results), stdout, stderr };
    }
    const force = env.FORCE_COLOR !== undefined && env.FORCE_COLOR !== '0';
    const color = !values['no-color'] && (force || (!env.NO_COLOR && Boolean(io.stdoutIsTTY)));
    const report = formatPretty(results, { color });
    const hasFindings = results.some((r) => r.findings.length > 0);
    const fromStdin = targets.some((t) => t.abs === undefined);

    let choice: FixChoice | undefined = dryRun ? 'dry-run' : fixFlag ? 'yes' : undefined;
    // The question needs a person at both ends, and stdin free for their answer.
    const canAsk = Boolean(io.isTTY && io.stdoutIsTTY && io.prompt) && !fromStdin && hasFindings;
    if (choice === undefined && !canAsk) return { code: exitCode(results), stdout: report, stderr };

    // Fixing stdin prints the result to stdout, so everything a person reads goes to stderr.
    let stdout = '';
    const toStderr = choice === 'yes' && fromStdin;
    const say = (text: string) => {
      if (toStderr) stderr += text;
      else stdout += text;
    };
    const flush = () => {
      if (io.write && stdout) {
        io.write(stdout);
        stdout = '';
      }
    };
    say(report);
    if (!hasFindings) {
      if (toStderr) stdout += targets.map((t) => t.text).join('');
      return { code: exitCode(results), stdout, stderr };
    }

    if (choice === undefined) {
      const fixable = results.some((r) => r.findings.some((f) => f.fix));
      // Selection only reads config and the environment; nothing is sent anywhere.
      const selections = values['no-model']
        ? []
        : targets.map((t) => selectProvider({ config: t.config?.fix, provider: values.provider, model: values.model, baseUrl: values['base-url'], env }));
      const modelAvailable = selections.some((sel) => sel.provider !== null);
      if (!fixable && !modelAvailable) {
        const hint = selections.find((sel) => sel.provider === null);
        if (hint && hint.provider === null) say(`\n${hint.reason}\n`);
        return { code: exitCode(results), stdout, stderr };
      }
      say('\nDeslop it? [Y]es  [n]o  [r]eview one by one\n');
      flush();
      const answer = (await io.prompt!('> ')).trim().toLowerCase();
      if (answer === '' || answer === 'y' || answer === 'yes') choice = 'yes';
      else if (answer === 'r' || answer === 'review') choice = 'review';
      else return { code: exitCode(results), stdout, stderr };
    }

    const flow = await runFixFlow(targets, {
      choice,
      noModel: values['no-model'] ?? false,
      provider: values.provider,
      model: values.model,
      baseUrl: values['base-url'],
      full: values.full ?? false,
      lang: values.lang,
      color,
      cwd,
      env,
      version: readVersion(),
      fetch: io.fetch,
      retryDelayMs: io.retryDelayMs,
      say,
      flush,
      prompt: io.prompt,
      openEditor: io.openEditor ?? ((file) => spawnEditor(env.EDITOR || 'vi', file)),
      warn: (message) => {
        stderr += `${message}\n`;
      },
    });
    if (flow.error !== undefined) {
      return { code: 2, stdout: toStderr ? '' : stdout, stderr: `${stderr}${NAME}: ${flow.error}\n` };
    }
    if (toStderr && flow.stdinText !== undefined) stdout += flow.stdinText;
    return { code: exitCode(choice === 'dry-run' ? results : flow.finals), stdout, stderr };
  } catch (error) {
    // Usage errors, ConfigError, unreadable input and runtime failures all exit 2 with one line.
    // Node's parseArgs can explain itself over several lines; the first one says what went wrong.
    const message = (error instanceof Error ? error.message : String(error)).split('\n')[0];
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
    prompt: terminalPrompt,
    write: (chunk) => process.stdout.write(chunk),
  });
  process.stdout.write(result.stdout);
  process.stderr.write(result.stderr);
  process.exitCode = result.code;
}
