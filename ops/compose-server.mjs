import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import { prepareCompose } from './compose-runtime.mjs';
import { localRequest, localHeaders } from '../dist/core/local-api.js';
import { Projects } from '../dist/core/projects.js';
import { playgroundMiddleware } from '../dist/core/playground-view.js';
import { stage1Middleware } from '../dist/core/stage1-view.js';
import { workspaceRoute } from '../web/routes.ts';
import { guides } from '../web/docs-content.ts';

prepareCompose(true);
const projects = new Projects({ dataDir: '/runtime/projects', tempRoot: '/runtime/tmp' });
const playground = playgroundMiddleware(undefined, undefined, projects);
const stage = stage1Middleware();
const pages = new Set([
  '/',
  '/demo',
  '/sandbox',
  ...guides.map((g) => (g.slug ? '/docs/' + g.slug : '/docs')),
]);
const index = await readFile('dist/web/index.html');
const types = {
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
};
const server = createServer(async (req, res) => {
  const send = (status, type, body) => {
    res.writeHead(status, { ...localHeaders, 'Content-Type': type });
    res.end(req.method === 'HEAD' ? undefined : body);
  };
  try {
    if (!localRequest(req)) return send(403, 'text/plain', 'Use http://127.0.0.1:5191');
    const url = new URL(req.url, 'http://127.0.0.1:5191');
    const path = url.pathname.replace(/\/$/, '') || '/';
    if (path.startsWith('/api/')) {
      if (path.startsWith('/api/stage1'))
        return await stage(req, res, () => send(404, 'text/plain', 'Unknown API'));
      return await playground(req, res, () => send(404, 'text/plain', 'Unknown API'));
    }
    if (!['GET', 'HEAD'].includes(req.method)) return send(405, 'text/plain', 'Method not allowed');
    const type = types[extname(path)];
    if (type && /^\/[a-zA-Z0-9_./-]+$/.test(path) && !path.includes('..')) {
      return send(200, type, await readFile('dist/web' + path));
    }
    // workspaceRoute reads browser history on the sandbox root.
    send(pages.has(path) || workspaceRoute(url) ? 200 : 404, 'text/html; charset=utf-8', index);
  } catch (error) {
    if (!res.headersSent) send(error.code === 'ENOENT' ? 404 : 500, 'text/plain', 'Resource unavailable');
    else res.destroy();
  }
});
server.listen(5191, '0.0.0.0', () => console.log('SoroBox ready at http://127.0.0.1:5191/sandbox'));
for (const event of ['SIGINT', 'SIGTERM'])
  process.once(event, () => {
    server.close(async () => {
      await projects.close();
      process.exit(0);
    });
  });
