import { localHeaders } from './src/core/local-api.js';
import { Projects } from './src/core/projects.js';
import { resolve } from 'node:path';
import { defineConfig, type Connect } from 'vite';
import { readFile } from 'node:fs/promises';
import { guides } from './web/docs-content.ts';
import { workspaceRoute } from './web/routes.ts';

const pages = new Set([
  '/',
  '/demo',
  '/sandbox',
  ...guides.map((g) => (g.slug ? '/docs/' + g.slug : '/docs')),
]);

// Preserve the app's recovery links on direct visits while returning a real 404.
function notFoundPage(
  index: string,
  transform?: (path: string, html: string) => Promise<string>,
): Connect.NextHandleFunction {
  return async (req, res, next) => {
    if (!['GET', 'HEAD'].includes(req.method ?? '') || !req.url?.startsWith('/')) return next();
    try {
      const url = new URL('http://localhost' + req.url);
      url.pathname = url.pathname.replace(/\/$/, '') || '/';
      const path = url.pathname;
      if (/^\/(api\/|@|node_modules\/|__vite)/.test(path) || pages.has(path) || workspaceRoute(url))
        return next();
      if (
        !req.headers.accept?.includes('text/html') &&
        (path.includes('.') || (req.headers.accept && !req.headers.accept.includes('*/*')))
      )
        return next();
      const html = await readFile(index, 'utf8');
      const body = transform ? await transform(path, html) : html;
      res.writeHead(404, { ...localHeaders, 'Content-Type': 'text/html; charset=utf-8' });
      res.end(req.method === 'HEAD' ? undefined : body);
    } catch (error) {
      next(error);
    }
  };
}
import { playgroundMiddleware } from './src/core/playground-view.js';
import { stage1Middleware } from './src/core/stage1-view.js';

export default defineConfig(({ mode }) => {
  const projects =
    mode === 'playground'
      ? new Projects({
          dataDir: resolve(process.cwd(), process.env.SOROBOX_PLAYGROUND_DATA ?? 'artifacts/playground'),
          tempRoot: process.env.SOROBOX_PLAYGROUND_TMP
            ? resolve(process.cwd(), process.env.SOROBOX_PLAYGROUND_TMP)
            : undefined,
        })
      : undefined;
  return {
    root: 'web',
    cacheDir:
      process.env.SOROBOX_E2E === '1'
        ? '../node_modules/.vite-playwright'
        : mode === 'stage1' || mode === 'playground'
          ? '../node_modules/.vite-' + mode
          : undefined,
    build: { outDir: '../dist/web', emptyOutDir: true },
    server: {
      // Long-running worker tests must keep the same server and project lifetime.
      ...(process.env.SOROBOX_E2E === '1' ? { watch: null } : {}),
      host: '127.0.0.1',
      headers: localHeaders,
      cors: false,
      fs: { allow: ['web', 'node_modules', 'src/core/example-catalog.ts'] },
    },
    preview: { host: '127.0.0.1', headers: localHeaders, cors: false },
    plugins: [
      {
        name: 'sorobox-report',
        configureServer(server) {
          server.middlewares.use(
            stage1Middleware(
              mode === 'stage1'
                ? async (onEvent, manual) => {
                    const { runCheckpoint1 } = await import('./src/core/checkpoint1.js');
                    return runCheckpoint1({ onEvent, manual });
                  }
                : undefined,
            ),
          );
          server.middlewares.use(playgroundMiddleware(undefined, undefined, projects));
          server.middlewares.use(
            notFoundPage(resolve(server.config.root, 'index.html'), (path, html) =>
              server.transformIndexHtml(path, html),
            ),
          );
        },
        async closeBundle() {
          await projects?.close();
        },
        configurePreviewServer(server) {
          server.middlewares.use(stage1Middleware());
          server.middlewares.use(playgroundMiddleware());
          server.middlewares.use(
            notFoundPage(resolve(server.config.root, server.config.build.outDir, 'index.html')),
          );
        },
      },
    ],
  };
});
