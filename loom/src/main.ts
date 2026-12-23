// Starts the API and the MCP server on separate ports, reachable only from this computer.
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { localhostHostValidation, localhostOriginValidation } from '@modelcontextprotocol/node';
import { apiHandler } from './api.ts';
import { openPool } from './db.ts';
import { mcpHandler } from './mcp.ts';

const hostIsLocal = localhostHostValidation();
const originIsLocal = localhostOriginValidation();

export function serve(handle: (req: IncomingMessage, res: ServerResponse) => unknown, port: number): Promise<{ port: number; close: () => Promise<void> }> {
  const server = createServer((req, res) => {
    if (hostIsLocal(req, res) && originIsLocal(req, res)) handle(req, res);
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve({
    port: (server.address() as { port: number }).port,
    close: () => new Promise((done) => { server.close(() => done()); server.closeAllConnections(); }),
  })));
}

if (import.meta.main) {
  const pool = openPool();
  const api = await serve(apiHandler(pool), Number(process.env.LOOM_API_PORT ?? 4100));
  const mcp = await serve(mcpHandler(pool), Number(process.env.LOOM_MCP_PORT ?? 4200));
  console.log(`API: http://127.0.0.1:${api.port}/api\nMCP: http://127.0.0.1:${mcp.port}/mcp`);
}
