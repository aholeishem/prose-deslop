import { StringDecoder } from 'node:string_decoder';
import { NAME } from '../core/name.js';
import { readVersion } from '../node/files.js';
import {
  ErrorCode,
  LEGACY_VERSIONS,
  META_CLIENT_CAPABILITIES,
  META_PROTOCOL_VERSION,
  META_SERVER_INFO,
  MODERN_VERSIONS,
  SUPPORTED_VERSIONS,
  errorResponse,
  isPlainObject,
  isRequestId,
} from './protocol.js';
import type { JsonRpcResponse, RequestId } from './protocol.js';
import { TOOLS, TOOL_NAMES, ToolError } from './tools.js';
import type { Tool, ToolContext } from './tools.js';

export interface McpServerOptions {
  /** Relative tool paths resolve against this. Default: process.cwd(). */
  cwd?: string;
  /** Default: the package version. */
  version?: string;
  /** Diagnostics. Default: stderr. Never stdout. */
  log?: (message: string) => void;
  /** Override the tool set (tests). */
  tools?: readonly Tool[];
}

/** How long a client may cache `tools/list` and `server/discover`: the set only changes with a new process. */
export const LIST_TTL_MS = 3_600_000;

export const SERVER_INSTRUCTIONS =
  `${NAME} checks prose for writing patterns common in machine-written text and helps remove them. ` +
  `It is a style check, not an AI detector. Use ${TOOL_NAMES.check} to list the patterns in a text or file, ` +
  `${TOOL_NAMES.score} for the number alone, ${TOOL_NAMES.fix} to get the text with automatic fixes and instructions ` +
  `for your own rewrite, and ${TOOL_NAMES.verify} on every rewrite before you show or save it. ` +
  'No tool writes files or makes network calls.';

type Era = 'modern' | 'legacy';

class RpcError extends Error {
  constructor(
    readonly code: number,
    message: string,
    readonly data?: unknown,
  ) {
    super(message);
  }
}

/**
 * A Model Context Protocol server for the linter's tools. Transport-free:
 * feed it parsed messages or raw lines and write what it returns; `connect`
 * wires it to a pair of streams.
 *
 * Dual era: requests carrying `_meta["io.modelcontextprotocol/protocolVersion"]`
 * are served statelessly (2026-07-28); a client that opens with `initialize`
 * gets the handshake revisions instead.
 */
export class McpServer {
  private readonly ctx: ToolContext;
  private readonly tools: readonly Tool[];
  private readonly info: { name: string; title: string; version: string };
  private readonly log: (message: string) => void;
  /** The revision agreed by `initialize`, if a handshake happened. */
  private legacyVersion: string | undefined;
  private initializedNotified = false;

  constructor(options: McpServerOptions = {}) {
    const version = options.version ?? readVersion();
    this.log = options.log ?? ((m) => process.stderr.write(`${m}\n`));
    this.ctx = { cwd: options.cwd ?? process.cwd(), version, warn: this.log };
    this.tools = options.tools ?? TOOLS;
    this.info = { name: NAME, title: `${NAME} prose linter`, version };
  }

  /** The handshake revision in use, or undefined before `initialize`. */
  get negotiatedVersion(): string | undefined {
    return this.legacyVersion;
  }

  /** Whether the client has sent `notifications/initialized`. */
  get initialized(): boolean {
    return this.initializedNotified;
  }

  /** Handle one line of input. Returns the response to write, or undefined for none. */
  async handleLine(line: string): Promise<JsonRpcResponse | undefined> {
    if (line.trim() === '') return undefined;
    let message: unknown;
    try {
      message = JSON.parse(line);
    } catch {
      return errorResponse(undefined, ErrorCode.ParseError, 'Parse error: each line must be one JSON-RPC message.');
    }
    return this.handleMessage(message);
  }

  /** Handle one parsed message. Returns the response to write, or undefined for none. */
  async handleMessage(message: unknown): Promise<JsonRpcResponse | undefined> {
    if (Array.isArray(message)) {
      return errorResponse(undefined, ErrorCode.InvalidRequest, 'Invalid Request: JSON-RPC batches are not supported; send one message per line.');
    }
    if (!isPlainObject(message)) {
      return errorResponse(undefined, ErrorCode.InvalidRequest, 'Invalid Request: a message must be a JSON object.');
    }
    const hasId = 'id' in message;
    const id = isRequestId(message.id) ? message.id : undefined;

    if (!('method' in message)) {
      // A response from the client. This server never sends requests, so there is nothing to match it to.
      if (hasId && ('result' in message || 'error' in message)) return undefined;
      return errorResponse(id, ErrorCode.InvalidRequest, 'Invalid Request: missing "method".');
    }
    if (message.jsonrpc !== '2.0') return errorResponse(id, ErrorCode.InvalidRequest, 'Invalid Request: "jsonrpc" must be "2.0".');
    if (typeof message.method !== 'string') return errorResponse(id, ErrorCode.InvalidRequest, 'Invalid Request: "method" must be a string.');
    if (hasId && id === undefined) {
      return errorResponse(undefined, ErrorCode.InvalidRequest, 'Invalid Request: "id" must be a string or an integer, not null.');
    }
    if ('params' in message && message.params !== undefined && !isPlainObject(message.params)) {
      if (!hasId) return undefined;
      return errorResponse(id, ErrorCode.InvalidParams, 'Invalid params: "params" must be an object.');
    }
    const params = (message.params ?? {}) as Record<string, unknown>;

    if (!hasId) {
      this.notify(message.method);
      return undefined;
    }
    try {
      const result = await this.request(message.method, params);
      return { jsonrpc: '2.0', id: id!, result };
    } catch (error) {
      if (error instanceof RpcError) return errorResponse(id, error.code, error.message, error.data);
      this.log(`${NAME}: internal error in ${message.method}: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
      return errorResponse(id, ErrorCode.InternalError, 'Internal error.');
    }
  }

  private notify(method: string): void {
    if (method === 'notifications/initialized') this.initializedNotified = true;
    // notifications/cancelled: requests are answered in order and fast; nothing to stop.
    // Anything else is ignored, as JSON-RPC requires.
  }

  private async request(method: string, params: Record<string, unknown>): Promise<Record<string, unknown>> {
    if (method === 'initialize') return this.initialize(params);

    const meta = isPlainObject(params._meta) ? params._meta : undefined;
    const requested = meta?.[META_PROTOCOL_VERSION];
    if (requested !== undefined) {
      if (typeof requested !== 'string') {
        throw new RpcError(ErrorCode.InvalidParams, `Invalid params: _meta "${META_PROTOCOL_VERSION}" must be a string.`);
      }
      if (!SUPPORTED_VERSIONS.includes(requested)) {
        throw new RpcError(ErrorCode.UnsupportedProtocolVersion, 'Unsupported protocol version', {
          supported: SUPPORTED_VERSIONS,
          requested,
        });
      }
      if (MODERN_VERSIONS.includes(requested)) {
        if (!isPlainObject(meta![META_CLIENT_CAPABILITIES])) {
          throw new RpcError(ErrorCode.InvalidParams, `Invalid params: _meta "${META_CLIENT_CAPABILITIES}" is required.`);
        }
        return this.dispatch('modern', method, params);
      }
      // A handshake-era version named per request: serve it statelessly with that era's shapes.
      return this.dispatch('legacy', method, params);
    }

    if (method === 'ping') return {};
    if (this.legacyVersion === undefined) {
      throw new RpcError(
        ErrorCode.InvalidParams,
        `Invalid params: missing _meta "${META_PROTOCOL_VERSION}". Send it on every request (supported: ${MODERN_VERSIONS.join(', ')}), ` +
          `or open with "initialize" (supported: ${LEGACY_VERSIONS.join(', ')}).`,
        { supported: SUPPORTED_VERSIONS },
      );
    }
    return this.dispatch('legacy', method, params);
  }

  private initialize(params: Record<string, unknown>): Record<string, unknown> {
    const requested = params.protocolVersion;
    if (typeof requested !== 'string') {
      throw new RpcError(ErrorCode.InvalidParams, 'Invalid params: "protocolVersion" must be a string.', { supported: LEGACY_VERSIONS });
    }
    // Same version back when supported; otherwise our latest handshake version, and the client decides.
    const version = LEGACY_VERSIONS.includes(requested) ? requested : LEGACY_VERSIONS[0]!;
    this.legacyVersion = version;
    this.initializedNotified = false;
    return {
      protocolVersion: version,
      capabilities: { tools: {} },
      serverInfo: this.info,
      instructions: SERVER_INSTRUCTIONS,
    };
  }

  private async dispatch(era: Era, method: string, params: Record<string, unknown>): Promise<Record<string, unknown>> {
    let result: Record<string, unknown>;
    let cacheable = false;
    switch (method) {
      case 'server/discover':
        if (era !== 'modern') throw new RpcError(ErrorCode.MethodNotFound, `Method not found: ${method}`);
        result = { supportedVersions: SUPPORTED_VERSIONS, capabilities: { tools: {} }, instructions: SERVER_INSTRUCTIONS };
        cacheable = true;
        break;
      case 'ping':
        // Removed in 2026-07-28; kept for the handshake revisions.
        if (era === 'modern') throw new RpcError(ErrorCode.MethodNotFound, `Method not found: ${method}`);
        return {};
      case 'tools/list':
        result = { tools: this.tools.map((t) => t.definition) };
        cacheable = true;
        break;
      case 'tools/call':
        result = await this.callTool(params);
        break;
      default:
        throw new RpcError(ErrorCode.MethodNotFound, `Method not found: ${method}`);
    }
    if (era === 'modern') {
      result = { resultType: 'complete', ...result, _meta: { [META_SERVER_INFO]: this.info } };
      if (cacheable) Object.assign(result, { ttlMs: LIST_TTL_MS, cacheScope: 'public' });
    }
    return result;
  }

  private async callTool(params: Record<string, unknown>): Promise<Record<string, unknown>> {
    const name = params.name;
    if (typeof name !== 'string') throw new RpcError(ErrorCode.InvalidParams, 'Invalid params: "name" must be a string.');
    const tool = this.tools.find((t) => t.definition.name === name);
    if (!tool) throw new RpcError(ErrorCode.InvalidParams, `Unknown tool: ${name}`);
    const args = params.arguments ?? {};
    if (!isPlainObject(args)) throw new RpcError(ErrorCode.InvalidParams, 'Invalid params: "arguments" must be an object.');
    try {
      const out = await tool.run(args, this.ctx);
      return {
        content: [
          { type: 'text', text: out.text },
          // Structured content serialised too, as the spec recommends for clients that ignore it.
          { type: 'text', text: JSON.stringify(out.structured) },
        ],
        structuredContent: out.structured,
        isError: false,
      };
    } catch (error) {
      if (!(error instanceof ToolError)) {
        this.log(`${NAME}: ${name} failed: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
      }
      const text = error instanceof ToolError ? error.message : `${name} failed: ${error instanceof Error ? error.message : String(error)}`;
      return { content: [{ type: 'text', text }], isError: true };
    }
  }
}

export interface Streams {
  input: NodeJS.ReadableStream;
  output: NodeJS.WritableStream;
}

/**
 * Serve newline-delimited JSON-RPC over a pair of streams. Messages are handled
 * one at a time, in arrival order; each reply is one line. Resolves once the
 * input ends and every reply has been written.
 */
export function connect(server: McpServer, { input, output }: Streams): Promise<void> {
  return new Promise((resolve, reject) => {
    const decoder = new StringDecoder('utf8');
    let buffer = '';
    let chain: Promise<void> = Promise.resolve();

    const write = (line: string) =>
      new Promise<void>((done, fail) => {
        output.write(`${line}\n`, (error) => (error ? fail(error) : done()));
      });
    const enqueue = (line: string) => {
      chain = chain.then(async () => {
        const reply = await server.handleLine(line.replace(/\r$/, ''));
        if (reply !== undefined) await write(JSON.stringify(reply));
      });
      chain.catch(reject);
    };
    const drain = () => {
      for (let i = buffer.indexOf('\n'); i !== -1; i = buffer.indexOf('\n')) {
        enqueue(buffer.slice(0, i));
        buffer = buffer.slice(i + 1);
      }
    };

    input.on('data', (chunk: Buffer | string) => {
      buffer += typeof chunk === 'string' ? chunk : decoder.write(chunk);
      drain();
    });
    input.on('end', () => {
      buffer += decoder.end();
      drain();
      if (buffer.trim() !== '') enqueue(buffer);
      buffer = '';
      chain.then(resolve, reject);
    });
    input.on('error', reject);
  });
}

export type { RequestId };
