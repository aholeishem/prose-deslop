#!/usr/bin/env node
/**
 * Entry point for the MCP server binary: JSON-RPC on stdin and stdout,
 * diagnostics on stderr. The logic lives in ./mcp-server.ts.
 */
import { NAME } from '../core/name.js';
import { McpServer, connect } from './mcp-server.js';

// stdout carries protocol messages only; anything a config plugin logs goes to stderr instead.
const toStderr = (...args: unknown[]) => console.error(...args);
console.log = toStderr;
console.info = toStderr;
console.debug = toStderr;

const server = new McpServer();
process.stderr.write(`${NAME}: MCP server ready on stdio\n`);
connect(server, { input: process.stdin, output: process.stdout }).then(
  () => {
    // stdin closed: the client is done. Exit once the event loop drains.
    process.exitCode = 0;
  },
  (error: unknown) => {
    process.stderr.write(`${NAME}: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  },
);
