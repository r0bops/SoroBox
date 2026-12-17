import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import { playgroundMiddleware } from './src/core/playground-view.js';
import { PlaygroundService } from './src/core/playground-service.js';
import { stage1Middleware } from './src/core/stage1-view.js';

export default defineConfig(({ mode }) => {
  const playground =
    mode === 'playground'
      ? new PlaygroundService({
          dataDir: resolve(
            process.cwd(),
            process.env.SOROBOX_PLAYGROUND_DATA ?? 'artifacts/playground',
          ),
          tempRoot: process.env.SOROBOX_PLAYGROUND_TMP
            ? resolve(process.cwd(), process.env.SOROBOX_PLAYGROUND_TMP)
            : undefined,
        })
      : undefined;
  return {
    root: 'web',
    cacheDir: mode === 'stage1' ? '../node_modules/.vite-stage1' : undefined,
    base: './',
    build: { outDir: '../dist/web', emptyOutDir: true },
    server: { host: '127.0.0.1', cors: false, fs: { allow: ['web', 'node_modules'] } },
    preview: { host: '127.0.0.1', cors: false },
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
          server.middlewares.use(playgroundMiddleware(playground));
          server.httpServer?.once('close', () => playground?.close());
        },
        configurePreviewServer(server) {
          server.middlewares.use(stage1Middleware());
          server.middlewares.use(playgroundMiddleware());
        },
      },
    ],
  };
});
