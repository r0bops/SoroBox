import { localHeaders } from './src/core/local-api.js';
import { Lab } from './src/core/lab.js';
import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import { playgroundMiddleware } from './src/core/playground-view.js';
import { PlaygroundService } from './src/core/playground-service.js';
import { stage1Middleware } from './src/core/stage1-view.js';

export default defineConfig(({ mode }) => {
  const playground =
    mode === 'playground'
      ? new PlaygroundService({
          dataDir: resolve(process.cwd(), process.env.SOROBOX_PLAYGROUND_DATA ?? 'artifacts/playground'),
          tempRoot: process.env.SOROBOX_PLAYGROUND_TMP
            ? resolve(process.cwd(), process.env.SOROBOX_PLAYGROUND_TMP)
            : undefined,
        })
      : undefined;
  const lab = playground ? new Lab(playground.store) : undefined;
  return {
    root: 'web',
    cacheDir:
      process.env.SOROBOX_E2E === '1'
        ? '../node_modules/.vite-playwright'
        : mode === 'stage1' || mode === 'playground'
          ? '../node_modules/.vite-' + mode
          : undefined,
    build: { outDir: '../dist/web', emptyOutDir: true },
    server: { host: '127.0.0.1', headers: localHeaders, cors: false, fs: { allow: ['web', 'node_modules'] } },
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
          server.middlewares.use(playgroundMiddleware(playground, lab));
        },
        async closeBundle() {
          await lab?.close();
          playground?.close();
        },
        configurePreviewServer(server) {
          server.middlewares.use(stage1Middleware());
          server.middlewares.use(playgroundMiddleware());
        },
      },
    ],
  };
});
