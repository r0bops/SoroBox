import { defineConfig } from 'vite';
import { stage1Middleware } from './src/core/stage1-view.js';

export default defineConfig(({ mode }) => ({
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
      },
      configurePreviewServer(server) {
        server.middlewares.use(stage1Middleware());
      },
    },
  ],
}));
