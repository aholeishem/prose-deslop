import { PassThrough } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SHORT } from '../../src/core/name.js';
import { connect, LIST_TTL_MS } from '../../src/mcp/mcp-server.js';
import { ErrorCode, LEGACY_VERSIONS, SUPPORTED_VERSIONS } from '../../src/mcp/protocol.js';
import { TOOL_NAMES } from '../../src/mcp/tools.js';
import { err, makeServer, meta, MODERN, ok, rpc } from './helpers.js';

const init = (protocolVersion: unknown = '2025-11-25') => ({
  protocolVersion,
  capabilities: {},
  clientInfo: { name: 'test-client', version: '1.0.0' },
});

describe('handshake revisions (initialize)', () => {
  it('answers initialize with the same version, tools capability only, and server info', async () => {
    const { server } = makeServer();
    const result = ok(await rpc(server, 'initialize', init('2025-11-25')));
    expect(result).toEqual({
      protocolVersion: '2025-11-25',
      capabilities: { tools: {} },
      serverInfo: { name: 'prose-deslop', title: 'prose-deslop prose linter', version: '9.9.9' },
      instructions: expect.stringContaining('not an AI detector'),
    });
    expect(server.negotiatedVersion).toBe('2025-11-25');
  });

  it('keeps an older supported version the client asks for', async () => {
    const { server } = makeServer();
    expect(ok(await rpc(server, 'initialize', init('2025-06-18'))).protocolVersion).toBe('2025-06-18');
  });

  it('answers an unsupported version with its latest handshake version', async () => {
    for (const v of ['2024-11-05', '2025-03-26', '2099-01-01', MODERN]) {
      const { server } = makeServer();
      expect(ok(await rpc(server, 'initialize', init(v))).protocolVersion).toBe(LEGACY_VERSIONS[0]);
    }
  });

  it('rejects initialize without a protocol version', async () => {
    const { server } = makeServer();
    const e = err(await rpc(server, 'initialize', { capabilities: {} }));
    expect(e.code).toBe(ErrorCode.InvalidParams);
  });

  it('takes notifications/initialized without replying, then serves tools', async () => {
    const { server } = makeServer();
    ok(await rpc(server, 'initialize', init()));
    expect(await server.handleMessage({ jsonrpc: '2.0', method: 'notifications/initialized' })).toBeUndefined();
    expect(server.initialized).toBe(true);
    const list = ok(await rpc(server, 'tools/list'));
    expect((list.tools as unknown[]).length).toBe(4);
    // Handshake-era results carry no 2026 fields.
    expect(list).not.toHaveProperty('resultType');
    expect(list).not.toHaveProperty('ttlMs');
  });

  it('answers ping before and after initialize', async () => {
    const { server } = makeServer();
    expect(ok(await rpc(server, 'ping'))).toEqual({});
    ok(await rpc(server, 'initialize', init()));
    expect(ok(await rpc(server, 'ping'))).toEqual({});
  });

  it('refuses tools before initialize when the request names no version', async () => {
    const { server } = makeServer();
    const e = err(await rpc(server, 'tools/list'));
    expect(e.code).toBe(ErrorCode.InvalidParams);
    expect(e.message).toContain('initialize');
    expect(e.message).toContain(MODERN);
  });
});

describe('stateless revision (2026-07-28)', () => {
  it('serves server/discover with versions, capabilities, identity and cache hints', async () => {
    const { server } = makeServer();
    const result = ok(await rpc(server, 'server/discover', { _meta: meta() }));
    expect(result).toEqual({
      resultType: 'complete',
      supportedVersions: SUPPORTED_VERSIONS,
      capabilities: { tools: {} },
      instructions: expect.any(String),
      _meta: { 'io.modelcontextprotocol/serverInfo': { name: 'prose-deslop', title: 'prose-deslop prose linter', version: '9.9.9' } },
      ttlMs: LIST_TTL_MS,
      cacheScope: 'public',
    });
  });

  it('serves tools/list with no handshake, with resultType and cache hints', async () => {
    const { server } = makeServer();
    const result = ok(await rpc(server, 'tools/list', { _meta: meta() }));
    expect(result.resultType).toBe('complete');
    expect(result.ttlMs).toBe(LIST_TTL_MS);
    expect(result.cacheScope).toBe('public');
    expect((result.tools as { name: string }[]).map((t) => t.name)).toEqual([
      `${SHORT}_check`,
      `${SHORT}_score`,
      `${SHORT}_fix`,
      `${SHORT}_verify`,
    ]);
  });

  it('returns UnsupportedProtocolVersion with the supported list for an unknown version', async () => {
    const { server } = makeServer();
    const e = err(await rpc(server, 'tools/list', { _meta: meta('1900-01-01') }));
    expect(e).toEqual({
      code: -32022,
      message: 'Unsupported protocol version',
      data: { supported: SUPPORTED_VERSIONS, requested: '1900-01-01' },
    });
  });

  it('rejects a request missing the required client capabilities with -32602', async () => {
    const { server } = makeServer();
    const e = err(
      await rpc(server, 'tools/list', { _meta: { 'io.modelcontextprotocol/protocolVersion': MODERN } }),
    );
    expect(e.code).toBe(ErrorCode.InvalidParams);
    expect(e.message).toContain('clientCapabilities');
  });

  it('rejects server/discover without metadata', async () => {
    const { server } = makeServer();
    expect(err(await rpc(server, 'server/discover')).code).toBe(ErrorCode.InvalidParams);
  });

  it('does not serve ping, which this revision removed', async () => {
    const { server } = makeServer();
    expect(err(await rpc(server, 'ping', { _meta: meta() })).code).toBe(ErrorCode.MethodNotFound);
  });

  it('ignores an earlier handshake: each request stands on its own', async () => {
    const { server } = makeServer();
    ok(await rpc(server, 'initialize', init('2025-06-18')));
    const result = ok(await rpc(server, 'tools/list', { _meta: meta() }));
    expect(result.resultType).toBe('complete');
  });
});

describe('JSON-RPC handling', () => {
  it('answers malformed JSON with a parse error and no id', async () => {
    const { server } = makeServer();
    const reply = await server.handleLine('{"jsonrpc": "2.0", "id": 1, "method": ');
    expect(reply).toEqual({ jsonrpc: '2.0', error: { code: ErrorCode.ParseError, message: expect.any(String) } });
  });

  it('answers an unknown method with -32601', async () => {
    const { server } = makeServer();
    expect(err(await rpc(server, 'resources/list', { _meta: meta() })).code).toBe(ErrorCode.MethodNotFound);
    ok(await rpc(server, 'initialize', init()));
    expect(err(await rpc(server, 'prompts/list')).code).toBe(ErrorCode.MethodNotFound);
  });

  it('never answers a notification, known or not', async () => {
    const { server } = makeServer();
    for (const method of ['notifications/initialized', 'notifications/cancelled', 'notifications/whatever', 'tools/list']) {
      expect(await server.handleMessage({ jsonrpc: '2.0', method, params: { requestId: 1 } })).toBeUndefined();
    }
  });

  it('ignores responses sent by the client', async () => {
    const { server } = makeServer();
    expect(await server.handleMessage({ jsonrpc: '2.0', id: 7, result: {} })).toBeUndefined();
  });

  it('rejects batches, since no supported revision allows them', async () => {
    const { server } = makeServer();
    const reply = await server.handleLine(
      JSON.stringify([{ jsonrpc: '2.0', id: 1, method: 'ping' }, { jsonrpc: '2.0', id: 2, method: 'ping' }]),
    );
    expect(err(reply!).code).toBe(ErrorCode.InvalidRequest);
  });

  it('rejects invalid requests: null id, wrong jsonrpc, non-string method, non-object params', async () => {
    const { server } = makeServer();
    expect(err((await server.handleMessage({ jsonrpc: '2.0', id: null, method: 'ping' }))!).code).toBe(ErrorCode.InvalidRequest);
    expect(await server.handleMessage({ jsonrpc: '2.0', id: 1.5, method: 'ping' })).toMatchObject({ error: { code: ErrorCode.InvalidRequest } });
    expect(await server.handleMessage({ jsonrpc: '1.0', id: 3, method: 'ping' })).toMatchObject({ id: 3, error: { code: ErrorCode.InvalidRequest } });
    expect(await server.handleMessage({ jsonrpc: '2.0', id: 4, method: 5 })).toMatchObject({ id: 4, error: { code: ErrorCode.InvalidRequest } });
    expect(await server.handleMessage({ jsonrpc: '2.0', id: 5, method: 'ping', params: [1] })).toMatchObject({
      id: 5,
      error: { code: ErrorCode.InvalidParams },
    });
    expect(await server.handleMessage('ping')).toMatchObject({ error: { code: ErrorCode.InvalidRequest } });
  });

  it('rejects a tools/call with no name, an unknown tool, or non-object arguments as protocol errors', async () => {
    const { server } = makeServer();
    expect(err(await rpc(server, 'tools/call', { _meta: meta() })).code).toBe(ErrorCode.InvalidParams);
    const unknown = err(await rpc(server, 'tools/call', { name: 'nope', arguments: {}, _meta: meta() }));
    expect(unknown).toMatchObject({ code: ErrorCode.InvalidParams, message: 'Unknown tool: nope' });
    expect(err(await rpc(server, 'tools/call', { name: TOOL_NAMES.score, arguments: 'x', _meta: meta() })).code).toBe(
      ErrorCode.InvalidParams,
    );
  });
});

describe('stdio framing', () => {
  const writes = vi.spyOn(process.stdout, 'write');
  afterEach(() => writes.mockClear());

  async function exchange(lines: string[]): Promise<Record<string, unknown>[]> {
    const { server } = makeServer();
    const input = new PassThrough();
    const output = new PassThrough();
    let out = '';
    output.on('data', (c: Buffer) => (out += c.toString('utf8')));
    const done = connect(server, { input, output });
    // Split a message across chunks and send CRLF, to check the framing.
    const joined = lines.join('\r\n') + '\n';
    const mid = Math.floor(joined.length / 2);
    input.write(joined.slice(0, mid));
    input.write(joined.slice(mid));
    input.end();
    await done;
    expect(out.endsWith('\n')).toBe(true);
    return out
      .trimEnd()
      .split('\n')
      .map((l) => JSON.parse(l) as Record<string, unknown>);
  }

  it('answers each request on its own line, in order, matching ids, and skips notifications', async () => {
    const replies = await exchange([
      JSON.stringify({ jsonrpc: '2.0', id: 'b', method: 'tools/list', params: { _meta: meta() } }),
      JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
      '',
      JSON.stringify({ jsonrpc: '2.0', id: 10, method: 'tools/call', params: { name: TOOL_NAMES.score, arguments: { text: 'We delve in.' }, _meta: meta() } }),
      JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'server/discover', params: { _meta: meta() } }),
      'not json',
    ]);
    expect(replies.map((r) => r.id)).toEqual(['b', 10, 2, undefined]);
    expect(replies.every((r) => r.jsonrpc === '2.0')).toBe(true);
    expect(replies[3]).toMatchObject({ error: { code: ErrorCode.ParseError } });
    // Nothing reached the real stdout.
    expect(writes).not.toHaveBeenCalled();
  });

  it('writes nothing but JSON-RPC messages, even when a tool fails', async () => {
    const replies = await exchange([
      JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: init() }),
      JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
      JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: TOOL_NAMES.check, arguments: { path: 'no/such/file.md' } } }),
      JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: TOOL_NAMES.check, arguments: { text: 'Plain words here.' } } }),
    ]);
    expect(replies).toHaveLength(3);
    for (const r of replies) expect('result' in r || 'error' in r).toBe(true);
    expect(replies[1]).toMatchObject({ id: 2, result: { isError: true } });
    expect(writes).not.toHaveBeenCalled();
  });
});
