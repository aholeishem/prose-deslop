import { appendFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { FeedbackRecord } from '../core/feedback.js';
import { NAME, SHORT } from '../core/name.js';
import type { FeedbackConfig } from '../core/types.js';

/** Relative to the project root. */
export const DEFAULT_FEEDBACK_PATH = `.${SHORT}/feedback.jsonl`;

export interface FeedbackLogOptions {
  /** The project root: the discovered config file's directory, else the current directory. */
  root: string;
  config?: FeedbackConfig;
  /** Where the one warning goes when the log cannot be written. Default: stderr. */
  warn?: (message: string) => void;
}

/** The log file a config points at, resolved against the root. */
export function feedbackPath(root: string, config?: FeedbackConfig): string {
  return path.resolve(root, config?.path ?? DEFAULT_FEEDBACK_PATH);
}

/**
 * Appends one JSON line per decision. Creating the log's folder also creates a
 * `.gitignore` holding `*` inside it, so the log stays local unless you choose
 * to commit it. Failing to write never throws: it warns once and goes quiet.
 */
export class FeedbackLog {
  readonly path: string;
  readonly enabled: boolean;
  private warned = false;
  private readonly warnFn: (message: string) => void;

  constructor(options: FeedbackLogOptions) {
    this.enabled = options.config?.enabled !== false;
    this.path = feedbackPath(options.root, options.config);
    this.warnFn = options.warn ?? ((m) => process.stderr.write(`${m}\n`));
  }

  /** Returns whether the record was written. */
  append(record: FeedbackRecord): boolean {
    if (!this.enabled) return false;
    try {
      const dir = path.dirname(this.path);
      if (!existsSync(dir)) {
        mkdirSync(dir, { recursive: true });
        writeFileSync(path.join(dir, '.gitignore'), '*\n');
      }
      appendFileSync(this.path, `${JSON.stringify(record)}\n`, 'utf8');
      return true;
    } catch (error) {
      if (!this.warned) {
        this.warned = true;
        const why = error instanceof Error && 'code' in error ? ` (${String((error as NodeJS.ErrnoException).code)})` : '';
        this.warnFn(`${NAME}: cannot write the feedback log at ${this.path}${why}; decisions are not being recorded.`);
      }
      return false;
    }
  }
}
