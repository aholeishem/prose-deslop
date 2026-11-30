/**
 * The slice of the Model Context Protocol this server speaks, written by hand
 * so the package keeps zero runtime dependencies.
 *
 * Implemented against revision 2026-07-28 (stateless: every request carries
 * its protocol version in `_meta`, `server/discover` replaces the handshake)
 * and, for hosts that still open with `initialize`, the handshake revisions
 * 2025-11-25 and 2025-06-18. JSON-RPC batches are not part of any of these.
 */

/** Revisions served statelessly, from per-request `_meta`. Latest first. */
export const MODERN_VERSIONS: readonly string[] = ['2026-07-28'];
/** Revisions served after an `initialize` handshake. Latest first. */
export const LEGACY_VERSIONS: readonly string[] = ['2025-11-25', '2025-06-18'];
export const SUPPORTED_VERSIONS: readonly string[] = [...MODERN_VERSIONS, ...LEGACY_VERSIONS];

export const META_PROTOCOL_VERSION = 'io.modelcontextprotocol/protocolVersion';
export const META_CLIENT_CAPABILITIES = 'io.modelcontextprotocol/clientCapabilities';
export const META_SERVER_INFO = 'io.modelcontextprotocol/serverInfo';

export const ErrorCode = {
  ParseError: -32700,
  InvalidRequest: -32600,
  MethodNotFound: -32601,
  InvalidParams: -32602,
  InternalError: -32603,
  UnsupportedProtocolVersion: -32022,
} as const;

export type RequestId = string | number;

export interface JsonRpcError {
  jsonrpc: '2.0';
  /** Absent when the request's id could not be read. */
  id?: RequestId;
  error: { code: number; message: string; data?: unknown };
}

export interface JsonRpcResult {
  jsonrpc: '2.0';
  id: RequestId;
  result: Record<string, unknown>;
}

export type JsonRpcResponse = JsonRpcError | JsonRpcResult;

export function errorResponse(id: RequestId | undefined, code: number, message: string, data?: unknown): JsonRpcError {
  const error: JsonRpcError['error'] = { code, message };
  if (data !== undefined) error.data = data;
  return id === undefined ? { jsonrpc: '2.0', error } : { jsonrpc: '2.0', id, error };
}

export function isRequestId(value: unknown): value is RequestId {
  return typeof value === 'string' || (typeof value === 'number' && Number.isInteger(value));
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
