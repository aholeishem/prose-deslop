import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeFeedbackRecord } from '../../src/core/feedback.js';
import { DEFAULT_FEEDBACK_PATH, FeedbackLog, feedbackPath } from '../../src/feedback/log.js';
import * as node from '../../src/node/index.js';

let root: string;
beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'deslop-feedback-'));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const record = (n: number) =>
  makeFeedbackRecord({
    version: '0.0.1',
    rulesetHash: 'fnv1a64:1',
    source: 'cli',
    text: `Passage ${n}.`,
    unit: { start: 0, end: 10 },
    suggestion: `Rewrite ${n}.`,
    decision: 'accepted',
    reviewed: true,
  });

describe('FeedbackLog', () => {
  it('appends one JSON line per record under .deslop, with its own .gitignore', async () => {
    const log = new FeedbackLog({ root });
    expect(log.path).toBe(path.join(root, '.deslop', 'feedback.jsonl'));
    expect(log.append(record(1))).toBe(true);
    expect(log.append(record(2))).toBe(true);
    const lines = (await readFile(log.path, 'utf8')).split('\n');
    expect(lines).toHaveLength(3);
    expect(lines[2]).toBe('');
    expect(JSON.parse(lines[0]!).suggestion).toBe('Rewrite 1.');
    expect(JSON.parse(lines[1]!).suggestion).toBe('Rewrite 2.');
    expect(await readFile(path.join(root, '.deslop', '.gitignore'), 'utf8')).toBe('*\n');
    expect(DEFAULT_FEEDBACK_PATH).toBe('.deslop/feedback.jsonl');
  });

  it('honours a custom path relative to the root', async () => {
    const log = new FeedbackLog({ root, config: { path: 'logs/deslop/decisions.jsonl' } });
    log.append(record(1));
    expect(existsSync(path.join(root, 'logs', 'deslop', 'decisions.jsonl'))).toBe(true);
    expect(existsSync(path.join(root, 'logs', 'deslop', '.gitignore'))).toBe(true);
    expect(feedbackPath(root, { path: 'x.jsonl' })).toBe(path.join(root, 'x.jsonl'));
  });

  it('leaves an existing folder\'s .gitignore choice alone', async () => {
    const log = new FeedbackLog({ root, config: { path: 'f.jsonl' } });
    log.append(record(1));
    expect(existsSync(path.join(root, '.gitignore'))).toBe(false);
  });

  it('writes nothing when disabled', () => {
    const log = new FeedbackLog({ root, config: { enabled: false } });
    expect(log.enabled).toBe(false);
    expect(log.append(record(1))).toBe(false);
    expect(existsSync(path.join(root, '.deslop'))).toBe(false);
  });

  it('warns once and never throws when the log cannot be written', async () => {
    await writeFile(path.join(root, 'blocker'), 'a file, not a folder');
    const warnings: string[] = [];
    const log = new FeedbackLog({ root, config: { path: 'blocker/feedback.jsonl' }, warn: (m) => warnings.push(m) });
    expect(log.append(record(1))).toBe(false);
    expect(log.append(record(2))).toBe(false);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('cannot write the feedback log');
  });

  it('is exported from the node entry', () => {
    expect(node.FeedbackLog).toBe(FeedbackLog);
  });
});
