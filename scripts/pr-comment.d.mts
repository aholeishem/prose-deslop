// Types for scripts/pr-comment.mjs, so the TypeScript tests can import it.
import type { JsonReport } from '../src/formatters/json.js';

export const NAME: string;
export const MARKER: string;
export const DEFAULT_LOGIN: string;
export const PROSE_EXTENSIONS: string[];
export const LIMITS: {
  perFile: number;
  overall: number;
  hiddenPerFile: number;
  maxLength: number;
  tableRows: number;
  passageWidth: number;
};
export type FailOn = 'error' | 'warning' | 'never';
export interface Inputs {
  maxScore?: number;
  failOn: FailOn;
  sarif: boolean;
  comment: boolean;
  files: string[];
  version: string;
}
export class InputError extends Error {}
export function parseInputs(env: Record<string, string | undefined>): Inputs;
export function globToRegExp(glob: string): RegExp;
export function isProse(file: string, globs?: string[]): boolean;
export function selectChangedProse(prFiles: { filename: string; status: string }[], globs?: string[]): string[];
export function findFiles(root: string, globs: string[]): string[];
export function codeSpan(text: string, inTable?: boolean): string;
type ReportFile = JsonReport['files'][number];
type ReportFinding = ReportFile['findings'][number];
export function describeFinding(f: ReportFinding, width?: number): string;
export function rankFindings(file: ReportFile): ReportFinding[];
export function summaryLine(report: JsonReport): string;
export function renderComment(report: JsonReport, options?: Partial<typeof LIMITS>): string;
export function decideExit(
  report: JsonReport | null,
  options?: { maxScore?: number; failOn?: FailOn },
): { code: 0 | 1; reasons: string[] };

export class GitHubError extends Error {
  status: number;
}
export interface Repo {
  owner: string;
  repo: string;
}
export interface Comment {
  id: number;
  body?: string;
  user?: { login: string } | null;
}
export interface Client {
  listPullFiles(repo: Repo, number: number): Promise<{ filename: string; status: string }[]>;
  listComments(repo: Repo, number: number): Promise<Comment[]>;
  createComment(repo: Repo, number: number, body: string): Promise<Comment>;
  updateComment(repo: Repo, id: number, body: string): Promise<unknown>;
  deleteComment(repo: Repo, id: number): Promise<void>;
  whoami(): Promise<string | null>;
}
export function createClient(options: {
  token?: string;
  apiUrl?: string;
  fetch?: (url: string, init: { method: string; headers: Record<string, string>; body?: string }) => Promise<Response>;
}): Client;
export function findOwnComments(comments: Comment[], login: string): Comment[];
export function upsertComment(
  client: Client,
  repo: Repo,
  number: number,
  body: string,
  login: string,
): Promise<{ action: 'created' | 'updated' | 'unchanged'; id: number }>;
export function removeComments(client: Client, repo: Repo, number: number, login: string): Promise<number>;
export interface LinterArgs {
  version: string;
  format: 'json' | 'sarif';
  files: string[];
  cwd: string;
  env: Record<string, string | undefined>;
}
export function npxLinter(args: LinterArgs): { status: number | null; stdout: string; stderr: string };
export function main(deps?: {
  env?: Record<string, string | undefined>;
  log?: (line: string) => void;
  runLinter?: (
    args: LinterArgs,
  ) => { status: number | null; stdout: string; stderr: string } | Promise<{ status: number | null; stdout: string; stderr: string }>;
  client?: Client;
  cwd?: string;
  writeFile?: (file: string, data: string) => void;
}): Promise<number>;
