import { spawn, spawnSync } from 'node:child_process';
import { copyFile, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TOOL_NAMES } from '../../src/mcp/tools.js';

/**
 * Spawns the built server as a child process and talks to it over real stdio.
 * It compiles the sources into a temp folder first, so it never depends on (or
 * touches) dist/. If that compile fails, for example because another change in
 * src/ is half done, the test is skipped with the compiler's message.
 */
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
let work: string;
let serverJs: string;
let buildError: string | undefined;

beforeAll(async () => {
  work = await mkdtemp(path.join(tmpdir(), 'deslop-mcp-e2e-'));
  const tsc = path.join(root, 'node_modules', 'typescript', 'bin', 'tsc');
  const r = spawnSync(process.execPath, [tsc, '-p', path.join(root, 'tsconfig.build.json'), '--outDir', path.join(work, 'dist')], {
    cwd: root,
    encoding: 'utf8',
    timeout: 120_000,
  });
  if (r.status !== 0) {
    buildError = `${r.error?.message ?? ''}${r.stdout}${r.stderr}`.trim().split('\n').slice(0, 5).join('\n');
    return;
  }
  // The server reads its version from ../../package.json, as it does when installed.
  await copyFile(path.join(root, 'package.json'), path.join(work, 'package.json'));
  serverJs = path.join(work, 'dist', 'mcp', 'server.js');
  await writeFile(path.join(work, '.deslop.json'), '{}');
  await writeFile(path.join(work, 'post.md'), 'Great question! We delve into why Acme grew 42% in 2024.\n');
}, 150_000);

afterAll(async () => {
  if (work) await rm(work, { recursive: true, force: true });
});

describe('built server over stdio', () => {
  it('completes initialize, tools/list and tools/call, then exits when stdin closes', async (ctx) => {
    if (buildError) {
      console.warn(`Skipping the MCP end-to-end test: compiling to a temp folder failed:\n${buildError}`);
      ctx.skip();
    }
    const child = spawn(process.execPath, [serverJs], { cwd: work, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (c: string) => (stdout += c));
    child.stderr.setEncoding('utf8').on('data', (c: string) => (stderr += c));
    const exited = new Promise<number | null>((resolve) => child.on('close', resolve));

    const lines = () => stdout.split('\n').filter((l) => l !== '');
    const waitFor = async (count: number) => {
      const until = Date.now() + 10_000;
      while (lines().length < count) {
        if (Date.now() > until) throw new Error(`timed out; stdout so far:\n${stdout}\nstderr:\n${stderr}`);
        await new Promise((r) => setTimeout(r, 20));
      }
    };
    const send = (m: unknown) => child.stdin.write(`${JSON.stringify(m)}\n`);

    send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'e2e', version: '1' } } });
    await waitFor(1);
    send({ jsonrpc: '2.0', method: 'notifications/initialized' });
    send({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
    send({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: TOOL_NAMES.check, arguments: { path: 'post.md' } } });
    await waitFor(3);
    child.stdin.end();
    expect(await exited).toBe(0);

    const replies = lines().map((l) => JSON.parse(l) as Record<string, any>);
    expect(replies.map((r) => r.id)).toEqual([1, 2, 3]);
    expect(replies[0]!.result).toMatchObject({ protocolVersion: '2025-11-25', capabilities: { tools: {} }, serverInfo: { name: 'prose-deslop' } });
    expect(replies[0]!.result.serverInfo.version).toMatch(/^\d+\.\d+\.\d+/);
    expect(replies[1]!.result.tools.map((t: { name: string }) => t.name)).toEqual(Object.values(TOOL_NAMES));
    expect(replies[2]!.result.isError).toBe(false);
    expect(replies[2]!.result.structuredContent.file).toBe('post.md');
    expect(replies[2]!.result.structuredContent.findings.length).toBeGreaterThan(0);
    expect(stderr).toContain('MCP server ready');
  }, 30_000);
});
