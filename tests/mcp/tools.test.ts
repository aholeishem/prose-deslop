import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { lint } from '../../src/core/linter.js';
import { SERVER_INSTRUCTIONS } from '../../src/mcp/mcp-server.js';
import { TOOL_NAMES, TOOLS, rewriteGuidance } from '../../src/mcp/tools.js';
import { callTool, makeServer, meta, ok, rpc, tempDir, validate } from './helpers.js';

const SLOPPY = 'Great question! We take a deep dive into why Acme grew 42% in 2024 under Dana Lee.\n\nI hope this helps!\n';
const CLEAN = 'Acme grew 42% in 2024 under Dana Lee. The team shipped the release on time.\n';

let dir: string;
let cleanup: () => Promise<void>;
beforeAll(async () => {
  ({ dir, cleanup } = await tempDir({
    '.deslop.json': JSON.stringify({ ignore: ['drafts'] }),
    'post.md': SLOPPY,
    'clean.md': CLEAN,
    'drafts/wip.md': SLOPPY,
    'folder/inner.md': CLEAN,
  }));
});
afterAll(() => cleanup());

const server = () => makeServer({ cwd: dir }).server;

function schemaOf(name: string): Record<string, unknown> {
  return TOOLS.find((t) => t.definition.name === name)!.definition.outputSchema;
}

async function expectConforming(name: string, args: Record<string, unknown>) {
  const result = await callTool(server(), name, args);
  expect(result.isError).toBe(false);
  expect(result.resultType).toBe('complete');
  expect(validate(schemaOf(name), result.structuredContent)).toEqual([]);
  // Plain words first, then the same structured result as JSON text.
  expect(result.content).toHaveLength(2);
  expect(JSON.parse(result.content[1]!.text)).toEqual(result.structuredContent);
  return result;
}

describe('tools/list', () => {
  it('describes four prefixed tools with valid input and output schemas and annotations', async () => {
    const result = ok(await rpc(server(), 'tools/list', { _meta: meta() }));
    const tools = result.tools as Record<string, unknown>[];
    expect(tools.map((t) => t.name)).toEqual(Object.values(TOOL_NAMES));
    for (const t of tools) {
      expect(t.name).toMatch(/^[A-Za-z0-9_.-]{1,128}$/);
      expect(typeof t.title).toBe('string');
      const description = t.description as string;
      expect(description.length).toBeGreaterThan(200);
      expect(description).toContain('not an AI detector');
      const input = t.inputSchema as Record<string, unknown>;
      expect(input.type).toBe('object');
      expect(input.additionalProperties).toBe(false);
      // Some hosts reject composition keywords at the top level of a tool schema.
      for (const k of ['oneOf', 'anyOf', 'allOf']) expect(input).not.toHaveProperty(k);
      const props = input.properties as Record<string, Record<string, unknown>>;
      for (const [key, p] of Object.entries(props)) {
        expect(p.type, key).toBe('string');
        expect(typeof p.description, key).toBe('string');
      }
      for (const r of (input.required ?? []) as string[]) expect(props).toHaveProperty(r);
      const output = t.outputSchema as Record<string, unknown>;
      expect(output.type).toBe('object');
      for (const r of output.required as string[]) expect(output.properties).toHaveProperty(r);
      expect(t.annotations).toMatchObject({ openWorldHint: false });
    }
    const byName = Object.fromEntries(tools.map((t) => [t.name, t.annotations as Record<string, unknown>]));
    expect(byName[TOOL_NAMES.check]!.readOnlyHint).toBe(true);
    expect(byName[TOOL_NAMES.score]!.readOnlyHint).toBe(true);
    expect(byName[TOOL_NAMES.fix]!.readOnlyHint).toBe(true);
    expect(byName[TOOL_NAMES.verify]).toMatchObject({ readOnlyHint: false, destructiveHint: false });
  });

  it('keeps its own wording free of the patterns it flags', () => {
    expect(lint(SERVER_INSTRUCTIONS).findings.map((f) => f.text)).toEqual([]);
    for (const t of TOOLS) {
      const findings = lint(t.definition.description).findings.map((f) => `${f.label}: ${f.text}`);
      expect(findings, t.definition.name).toEqual([]);
      expect(t.definition.description).not.toContain('—');
    }
  });
});

describe(TOOL_NAMES.check, () => {
  it('lists findings in plain words with line and column for text', async () => {
    const r = await expectConforming(TOOL_NAMES.check, { text: SLOPPY });
    const s = r.structuredContent!;
    expect(s.score).toMatchObject({ band: 'sloppy', lowConfidence: true });
    const findings = s.findings as Record<string, unknown>[];
    expect(findings.map((f) => f.passage)).toEqual(['Great question!', 'take a deep dive into', 'I hope this helps!']);
    expect(findings[1]).toMatchObject({ label: 'stock phrase', rule: 'stock-phrases', line: 1, column: 20 });
    expect(typeof findings[1]!.why).toBe('string');
    expect(r.content[0]!.text).toContain('line 1, column 20: stock phrase: "take a deep dive into"');
    expect(r.content[0]!.text).toContain('Why: ');
  });

  it('reads a path relative to the working directory', async () => {
    const r = await expectConforming(TOOL_NAMES.check, { path: 'post.md' });
    expect(r.structuredContent!.file).toBe('post.md');
    expect((r.structuredContent!.findings as unknown[]).length).toBe(3);
  });

  it('says so when nothing is found', async () => {
    const r = await expectConforming(TOOL_NAMES.check, { path: 'clean.md' });
    expect(r.structuredContent!.findings).toEqual([]);
    expect(r.content[0]!.text).toMatch(/^No patterns found in clean\.md\. Score 0 \(clean\)/);
  });

  it.each([
    [{}, 'Give "text"'],
    [{ text: 'a', path: 'post.md' }, 'not both'],
    [{ path: 'missing.md' }, 'Cannot find "missing.md"'],
    [{ path: 'folder' }, 'is a folder'],
    [{ path: 'drafts/wip.md' }, 'matches "ignore"'],
    [{ text: 5 }, '"text" must be a string'],
    [{ text: 'a', colour: 'red' }, 'Unknown argument "colour"'],
  ])('reports bad input %j as a tool error', async (args, message) => {
    const r = await callTool(server(), TOOL_NAMES.check, args);
    expect(r.isError).toBe(true);
    expect(r.structuredContent).toBeUndefined();
    expect(r.content[0]!.text).toContain(message);
  });

  it('reports an unreadable file as a tool error', async () => {
    const r = await callTool(makeServer({ cwd: path.join(dir, 'post.md') }).server, TOOL_NAMES.check, { path: 'x.md' });
    expect(r.isError).toBe(true);
  });

  it('reports a broken config file as a tool error', async () => {
    const { dir: bad, cleanup: done } = await tempDir({ '.deslop.json': '{ nope' });
    try {
      const r = await callTool(makeServer({ cwd: bad }).server, TOOL_NAMES.check, { text: 'Hello.' });
      expect(r.isError).toBe(true);
      expect(r.content[0]!.text).toContain('invalid JSON');
    } finally {
      await done();
    }
  });
});

describe(TOOL_NAMES.score, () => {
  it('returns only the score', async () => {
    const r = await expectConforming(TOOL_NAMES.score, { path: 'post.md' });
    expect(Object.keys(r.structuredContent!).sort()).toEqual(['file', 'score', 'wordCount']);
    expect(r.content[0]!.text).toMatch(/^Score \d+ \(sloppy\)\./);
  });

  it('shares the input errors', async () => {
    const r = await callTool(server(), TOOL_NAMES.score, { text: 'a', path: 'b' });
    expect(r.isError).toBe(true);
  });
});

describe(TOOL_NAMES.fix, () => {
  it('applies the automatic fixes and asks the host to rewrite the rest, then verify', async () => {
    const r = await expectConforming(TOOL_NAMES.fix, { path: 'post.md' });
    const s = r.structuredContent!;
    expect(s.text).toBe('We take a deep dive into why Acme grew 42% in 2024 under Dana Lee.\n');
    expect(s).toMatchObject({ fixesApplied: 2, changed: true, needsRewrite: true });
    expect((s.findings as { passage: string }[]).map((f) => f.passage)).toEqual(['take a deep dive into']);
    const instructions = s.instructions as string;
    expect(instructions).toContain('stock phrase');
    expect(instructions).toContain('Keep every fact, number, name and link exactly as given.');
    expect(instructions).toContain('Change only what you need to change');
    expect(instructions).toContain(`call ${TOOL_NAMES.verify}`);
    expect(instructions).toContain('Nothing has been written to disk');
    expect(instructions).not.toContain('Reply with the rewritten text');
    // The wording around the quoted patterns is itself clean.
    const own = instructions.replace(rewriteGuidance(s.text as string, lint(s.text as string).findings), '');
    expect(lint(own).findings.map((f) => f.text)).toEqual([]);
    // The file itself is untouched.
    expect(await readFile(path.join(dir, 'post.md'), 'utf8')).toBe(SLOPPY);
    expect(r.content[0]!.text).toContain('"""\nWe take a deep dive into why');
  });

  it('needs no rewrite when the automatic fixes clear everything', async () => {
    const r = await expectConforming(TOOL_NAMES.fix, { text: 'Acme grew 42% in 2024.\n\nI hope this helps!\n' });
    expect(r.structuredContent).toMatchObject({ needsRewrite: false, fixesApplied: 1, findings: [] });
    expect(r.structuredContent!.instructions).toContain('no rewrite is needed');
  });

  it('has nothing to do on clean text', async () => {
    const r = await expectConforming(TOOL_NAMES.fix, { text: CLEAN });
    expect(r.structuredContent).toMatchObject({ needsRewrite: false, fixesApplied: 0, changed: false, text: CLEAN });
    expect(r.content[0]!.text).not.toContain('"""');
  });

  it('keeps its fixed wording free of the patterns it flags', () => {
    const findings = lint(SLOPPY).findings;
    const guidance = rewriteGuidance(SLOPPY, findings);
    expect(guidance).toMatch(/^A style checker flagged these patterns in it:/);
    expect(guidance).not.toContain(SLOPPY.trim());
  });

  it('shares the input errors', async () => {
    const r = await callTool(server(), TOOL_NAMES.fix, { path: 'drafts/wip.md' });
    expect(r.isError).toBe(true);
  });
});

describe(TOOL_NAMES.verify, () => {
  const original = 'We take a deep dive into why Acme grew 42% in 2024 under Dana Lee.\n';

  it('passes a faithful rewrite and reports the score before and after', async () => {
    const r = await expectConforming(TOOL_NAMES.verify, { original, rewrite: 'We look at why Acme grew 42% in 2024 under Dana Lee.\n' });
    expect(r.structuredContent).toMatchObject({ passed: true, reasons: [], failed: [], findings: [] });
    const score = r.structuredContent!.score as { before: { value: number }; after: { value: number } };
    expect(score.after.value).toBeLessThan(score.before.value);
    expect(r.content[0]!.text).toMatch(/^Passed\./);
    expect(r.structuredContent).not.toHaveProperty('feedback');
  });

  it.each([
    ['a dropped number', 'We look at why Acme grew in 2024 under Dana Lee.\n', 'numbers', 'the rewrite dropped the number "42%"'],
    ['a dropped name', 'We look at why Acme grew 42% in 2024 under her.\n', 'names', 'the rewrite dropped the names "Dana", "Lee"'],
    [
      'a much longer text',
      'We look at why Acme grew 42% in 2024 under Dana Lee, and we look at it slowly, with care, over many long and winding sentences that go on.\n',
      'length',
      'the rewrite grew the passage to',
    ],
    ['no lint gain', 'We take a deep dive into how Acme grew 42% in 2024 under Dana Lee.\n', 'lint', 'the rewrite did not remove the flagged patterns'],
    ['an unchanged text', original, 'identical', 'the rewrite changed nothing'],
    ['an empty rewrite', '   ', 'empty', 'the rewrite came back empty'],
    ['added em dashes', 'We look at why Acme grew 42% in 2024 — under Dana Lee.\n', 'em-dashes', 'the rewrite added em dashes'],
  ])('fails %s with a plain reason', async (_what, rewrite, guard, reason) => {
    const r = await expectConforming(TOOL_NAMES.verify, { original, rewrite });
    const s = r.structuredContent!;
    expect(s.passed).toBe(false);
    expect((s.failed as { guard: string }[]).map((f) => f.guard)).toContain(guard);
    expect((s.reasons as string[]).join('; ')).toContain(reason);
    expect(r.content[0]!.text).toMatch(/^Failed: /);
  });

  it('lets a clean original pass when the rewrite stays clean', async () => {
    const r = await expectConforming(TOOL_NAMES.verify, { original: CLEAN, rewrite: CLEAN.replace('on time', 'as planned') });
    expect(r.structuredContent!.passed).toBe(true);
  });

  it.each([
    [{ original }, '"rewrite" is required'],
    [{ original, rewrite: 'x', decision: 'maybe' }, '"decision" must be one of'],
    [{ original, rewrite: 'x', decision: 'edited' }, '"final" is required'],
    [{ original, rewrite: 'x', final: 'y' }, 'only makes sense with "decision"'],
    [{ original: ' ', rewrite: 'x' }, '"original" is empty'],
  ])('reports bad input %j as a tool error', async (args, message) => {
    const r = await callTool(server(), TOOL_NAMES.verify, args);
    expect(r.isError).toBe(true);
    expect(r.content[0]!.text).toContain(message);
  });

  describe('feedback', () => {
    const rewrite = 'We look at why Acme grew 42% in 2024 under Dana Lee.\n';

    it('appends an mcp record to the local log when given a decision', async () => {
      const { dir: root, cleanup: done } = await tempDir({ 'docs/post.md': original });
      try {
        const s = makeServer({ cwd: root }).server;
        const r = await callTool(s, TOOL_NAMES.verify, { original, rewrite, path: 'docs/post.md', decision: 'accepted' });
        expect(r.structuredContent!.feedback).toEqual({
          recorded: true,
          path: path.join('.deslop', 'feedback.jsonl'),
          note: `Feedback recorded (accepted) in ${path.join('.deslop', 'feedback.jsonl')}.`,
        });
        const edited = 'We study why Acme grew 42% in 2024 under Dana Lee.\n';
        await callTool(s, TOOL_NAMES.verify, { original, rewrite, decision: 'edited', final: edited });
        const lines = (await readFile(path.join(root, '.deslop', 'feedback.jsonl'), 'utf8')).trim().split('\n');
        expect(lines).toHaveLength(2);
        const first = JSON.parse(lines[0]!);
        expect(first).toMatchObject({
          schema: 'deslop.feedback/v1',
          source: 'mcp',
          tool: { version: '9.9.9' },
          doc: { file: 'docs/post.md', lang: 'en', format: 'markdown' },
          original,
          suggestion: rewrite,
          final: rewrite,
          decision: 'accepted',
          reviewed: true,
          model: { provider: null, model: null, mode: 'full', promptVersion: null },
          guards: { passed: true, failed: [] },
          rules: [{ id: 'stock-phrases', severity: expect.any(String), span: [3, 24], text: 'take a deep dive into' }],
        });
        expect(first.tool.rulesetHash).toMatch(/^fnv1a64:/);
        const second = JSON.parse(lines[1]!);
        expect(second).toMatchObject({ decision: 'edited', final: edited, doc: { file: null } });
        expect(await readFile(path.join(root, '.deslop', '.gitignore'), 'utf8')).toBe('*\n');
      } finally {
        await done();
      }
    });

    it('writes nothing when the config turns the log off', async () => {
      const { dir: root, cleanup: done } = await tempDir({ '.deslop.json': JSON.stringify({ feedback: { enabled: false } }) });
      try {
        const r = await callTool(makeServer({ cwd: root }).server, TOOL_NAMES.verify, { original, rewrite, decision: 'rejected' });
        expect(r.structuredContent!.feedback).toMatchObject({ recorded: false });
        await expect(readFile(path.join(root, '.deslop', 'feedback.jsonl'), 'utf8')).rejects.toThrow();
      } finally {
        await done();
      }
    });

    it('writes nothing without a decision', async () => {
      const { dir: root, cleanup: done } = await tempDir();
      try {
        await callTool(makeServer({ cwd: root }).server, TOOL_NAMES.verify, { original, rewrite });
        await expect(readFile(path.join(root, '.deslop', 'feedback.jsonl'), 'utf8')).rejects.toThrow();
      } finally {
        await done();
      }
    });
  });
});

describe('no network', () => {
  const fetchSpy = vi.fn(() => {
    throw new Error('network call');
  });
  beforeAll(() => vi.stubGlobal('fetch', fetchSpy));
  afterEach(() => fetchSpy.mockClear());
  afterAll(() => vi.unstubAllGlobals());

  it('never calls fetch from any tool', async () => {
    const { dir: root, cleanup: done } = await tempDir({ 'post.md': SLOPPY });
    try {
      const s = makeServer({ cwd: root }).server;
      const original = 'We take a deep dive into why Acme grew 42% in 2024 under Dana Lee.\n';
      const calls: [string, Record<string, unknown>][] = [
        [TOOL_NAMES.check, { path: 'post.md' }],
        [TOOL_NAMES.check, { text: SLOPPY }],
        [TOOL_NAMES.score, { text: SLOPPY }],
        [TOOL_NAMES.fix, { path: 'post.md' }],
        [TOOL_NAMES.verify, { original, rewrite: original.replace('take a deep dive into', 'look at'), decision: 'accepted' }],
        [TOOL_NAMES.verify, { original, rewrite: 'x' }],
      ];
      for (const [name, args] of calls) {
        const r = await callTool(s, name, args);
        expect(r.content.length, name).toBeGreaterThan(0);
      }
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      await done();
    }
  });
});
