// Starts the UI with its API, and the MCP server on separate ports, reachable only from this computer.
import { readFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { localhostHostValidation, localhostOriginValidation } from '@modelcontextprotocol/node';
import { apiHandler } from './api.ts';
import { openPool } from './db.ts';
import { mcpHandler } from './mcp.ts';

const hostIsLocal = localhostHostValidation();
const originIsLocal = localhostOriginValidation();

export function serve(handle: (req: IncomingMessage, res: ServerResponse) => unknown, port: number): Promise<{ port: number; close: () => Promise<void> }> {
  const server = createServer(async (req, res) => {
    try {
      if (hostIsLocal(req, res) && originIsLocal(req, res)) await handle(req, res);
    } catch (error) {
      // One bad request must not end Loom for everyone.
      console.error(error);
      if (!res.headersSent) res.writeHead(500);
      res.end();
    }
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve({
    port: (server.address() as { port: number }).port,
    close: () => new Promise((done) => { server.close(() => done()); server.closeAllConnections(); }),
  })));
}

const types: Record<string, string> = { html: 'text/html; charset=utf-8', js: 'text/javascript', css: 'text/css', woff2: 'font/woff2' };

/** The built UI. Only the page itself and files with plain names in its asset folder. */
export async function sendUi(req: IncomingMessage, res: ServerResponse) {
  const path = URL.parse(req.url!, 'http://localhost')?.pathname;
  const file = path === '/' ? 'index.html' : path?.match(/^\/(assets\/[\w-]+\.(js|css|woff2))$/)?.[1];
  const content = file && (await readFile(new URL(`../ui/dist/${file}`, import.meta.url)).catch(() => undefined));
  if (!content) return res.writeHead(404).end(file === 'index.html' ? 'The UI is not built. Run: npm run ui' : 'Not found');
  // The components for dialogs and messages add small style elements of their own. Scripts stay limited to our files.
  res.writeHead(200, {
    'content-type': types[file!.split('.').at(-1)!], 'content-security-policy': "default-src 'self'; img-src data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'",
  }).end(content);
}

if (import.meta.main) {
  const pool = openPool();
  const handleApi = apiHandler(pool);
  const api = await serve((req, res) => (req.url!.startsWith('/api/') ? handleApi(req, res) : sendUi(req, res)), Number(process.env.LOOM_API_PORT ?? 4100));
  const mcp = await serve(mcpHandler(pool), Number(process.env.LOOM_MCP_PORT ?? 4200));
  console.log(`UI:  http://127.0.0.1:${api.port}\nAPI: http://127.0.0.1:${api.port}/api\nMCP: http://127.0.0.1:${mcp.port}/mcp`);
}
