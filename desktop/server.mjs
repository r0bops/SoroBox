// Child process owned by Electron. The stable origin keeps browser storage
// across launches. A new capability arrives over the parent pipe each time.
import { createServer } from 'node:http';
import { createInterface } from 'node:readline';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { once } from 'node:events';
import { localHeaders, localRequest } from '../dist/core/local-api.js';
import { Projects } from '../dist/core/projects.js';
import { playgroundMiddleware } from '../dist/core/playground-view.js';
import { stage1Middleware } from '../dist/core/stage1-view.js';
import { workspaceRoute } from '../web/routes.ts';
import { guides } from '../web/docs-content.ts';

process.env.PATH = [
  join(homedir(), '.cargo', 'bin'),
  join(homedir(), '.local', 'bin'),
  process.env.PATH,
].join(':');
const root = resolve('dist/web');
const pages = new Set([
  '/',
  '/sandbox',
  '/demo',
  ...guides.map((g) => (g.slug ? '/docs/' + g.slug : '/docs')),
]);
const types = {
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
};
const headers = {
  ...localHeaders,
  'Cache-Control': 'no-store',
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'none'",
};
const port = 5194;
const lines = createInterface({ input: process.stdin });
const closed = once(lines, 'close');
const [token] = await once(lines, 'line');
if (!/^[a-f0-9]{64}$/.test(token)) throw Error('Launch through the desktop app.');
const dataDir =
  process.env.SOROBOX_DESKTOP_DATA ||
  join(process.env.XDG_DATA_HOME || join(homedir(), '.local', 'share'), 'sorobox', 'workspace');
const index = await readFile(join(root, 'index.html'));
let projects, playground;
const stage1 = stage1Middleware();
const http = createServer(async (req, res) => {
  for (const [key, value] of Object.entries(headers)) res.setHeader(key, value);
  if (!localRequest(req) || req.headers['x-sorobox-desktop'] !== token) {
    req.resume();
    res.writeHead(403).end();
    return;
  }
  try {
    const url = new URL(req.url, 'http://127.0.0.1:' + port);
    const path = url.pathname.replace(/\/$/, '') || '/';
    if (path.startsWith('/api/')) {
      const missing = () => res.writeHead(404).end();
      if (path.startsWith('/api/playground')) await playground(req, res, missing);
      else await stage1(req, res, missing);
      return;
    }
    if (!['HEAD', 'GET'].includes(req.method)) {
      res.writeHead(405).end();
      return;
    }
    const type = types[extname(path)];
    if (type && /^\/(?:assets\/|demo\/)?[\w.-]+$/.test(path)) {
      const bytes = await readFile(join(root, path.slice(1)));
      res.writeHead(200, { 'Content-Type': type }).end(bytes);
      return;
    }
    const known = pages.has(path) || workspaceRoute(url);
    res.writeHead(known ? 200 : 404, { 'Content-Type': 'text/html; charset=utf-8' }).end(index);
  } catch (error) {
    if (!res.headersSent) res.writeHead(error.code === 'ENOENT' ? 404 : 500);
    res.end();
  }
});
http.listen(port, '127.0.0.1');
await once(http, 'listening');
try {
  projects = new Projects({ dataDir });
  playground = playgroundMiddleware(undefined, undefined, projects);
  console.log('SOROBOX_READY');
  await Promise.race([closed, once(lines, 'line'), once(process, 'SIGTERM'), once(process, 'SIGINT')]);
} finally {
  lines.close();
  process.stdin.destroy();
  const stopped = new Promise((done) => http.close(done));
  http.closeAllConnections();
  await stopped;
  await projects?.close();
}
