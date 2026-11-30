import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { McpServer } from '../../src/mcp/mcp-server.js';
import type { McpServerOptions } from '../../src/mcp/mcp-server.js';
import type { JsonRpcError, JsonRpcResponse, JsonRpcResult } from '../../src/mcp/protocol.js';

export const MODERN = '2026-07-28';

/** The per-request metadata a 2026-07-28 client sends. */
export function meta(version = MODERN): Record<string, unknown> {
  return {
    'io.modelcontextprotocol/protocolVersion': version,
    'io.modelcontextprotocol/clientInfo': { name: 'test-client', version: '1.0.0' },
    'io.modelcontextprotocol/clientCapabilities': {},
  };
}

export function makeServer(options: McpServerOptions = {}): { server: McpServer; logs: string[] } {
  const logs: string[] = [];
  const server = new McpServer({ version: '9.9.9', log: (m) => logs.push(m), ...options });
  return { server, logs };
}

let nextId = 1;

export async function rpc(server: McpServer, method: string, params?: Record<string, unknown>): Promise<JsonRpcResponse> {
  const message: Record<string, unknown> = { jsonrpc: '2.0', id: nextId++, method };
  if (params !== undefined) message.params = params;
  const reply = await server.handleMessage(message);
  if (reply === undefined) throw new Error(`no reply to ${method}`);
  return reply;
}

export function ok(reply: JsonRpcResponse): Record<string, unknown> {
  if ('error' in reply) throw new Error(`expected a result, got error ${reply.error.code}: ${reply.error.message}`);
  return (reply as JsonRpcResult).result;
}

export function err(reply: JsonRpcResponse): JsonRpcError['error'] {
  if (!('error' in reply)) throw new Error(`expected an error, got ${JSON.stringify(reply)}`);
  return reply.error;
}

export interface CallResult {
  content: { type: string; text: string }[];
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
  resultType?: string;
}

/** A modern (stateless) tools/call. */
export async function callTool(server: McpServer, name: string, args: Record<string, unknown>): Promise<CallResult> {
  return ok(await rpc(server, 'tools/call', { name, arguments: args, _meta: meta() })) as unknown as CallResult;
}

export async function tempDir(files: Record<string, string> = {}): Promise<{ dir: string; cleanup: () => Promise<void> }> {
  const dir = await mkdtemp(path.join(tmpdir(), 'deslop-mcp-'));
  // A config file at the root stops discovery from wandering into the machine's own folders.
  if (!('.deslop.json' in files)) files = { '.deslop.json': '{}', ...files };
  for (const [name, content] of Object.entries(files)) {
    const full = path.join(dir, name);
    await mkdir(path.dirname(full), { recursive: true });
    await writeFile(full, content);
  }
  return { dir, cleanup: () => rm(dir, { recursive: true, force: true }) };
}

/**
 * A small JSON Schema checker for the keywords these tools use (type, properties,
 * required, additionalProperties, items, enum, minimum, maximum). Returns problems.
 */
export function validate(schema: Record<string, unknown>, value: unknown, at = '$'): string[] {
  const problems: string[] = [];
  const type = schema.type as string | undefined;
  const typeOk = (t: string): boolean => {
    switch (t) {
      case 'object':
        return typeof value === 'object' && value !== null && !Array.isArray(value);
      case 'array':
        return Array.isArray(value);
      case 'string':
        return typeof value === 'string';
      case 'boolean':
        return typeof value === 'boolean';
      case 'integer':
        return Number.isInteger(value);
      case 'number':
        return typeof value === 'number';
      default:
        return false;
    }
  };
  if (type && !typeOk(type)) return [`${at}: expected ${type}, got ${JSON.stringify(value)}`];
  if (Array.isArray(schema.enum) && !schema.enum.includes(value)) problems.push(`${at}: ${JSON.stringify(value)} not in enum`);
  if (typeof value === 'number') {
    if (typeof schema.minimum === 'number' && value < schema.minimum) problems.push(`${at}: below minimum`);
    if (typeof schema.maximum === 'number' && value > schema.maximum) problems.push(`${at}: above maximum`);
  }
  if (type === 'object') {
    const obj = value as Record<string, unknown>;
    const props = (schema.properties ?? {}) as Record<string, Record<string, unknown>>;
    for (const key of (schema.required ?? []) as string[]) if (!(key in obj)) problems.push(`${at}.${key}: required`);
    for (const [key, v] of Object.entries(obj)) {
      if (props[key]) problems.push(...validate(props[key]!, v, `${at}.${key}`));
      else if (schema.additionalProperties === false) problems.push(`${at}.${key}: not allowed`);
    }
  }
  if (type === 'array' && schema.items) {
    (value as unknown[]).forEach((v, i) => problems.push(...validate(schema.items as Record<string, unknown>, v, `${at}[${i}]`)));
  }
  return problems;
}
