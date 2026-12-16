import { defineConfig, type Connect } from 'vite';
import { readFile } from 'node:fs/promises';

// Local, read-only projection. Never serve the artifact directory, machine paths or logs.
const evidence: Connect.NextHandleFunction = async (req, res, next) => {
  if (req.url !== '/api/checkpoint' || req.method !== 'GET') return next();
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  try {
    const report = JSON.parse(await readFile('artifacts/checkpoint1/report.json', 'utf8'));
    const { runId, disposition, finishedAt, checks, receipts } = report;
    const hashes: string[] = [];
    JSON.stringify(receipts, (key, value) => {
      if (key === 'hash' && /^[a-f0-9]{64}$/.test(value)) hashes.push(value);
      return value;
    });
    res.end(JSON.stringify({
      runId, disposition, finishedAt, hashes,
      checks: checks.map(({ description, pass }: { description: string; pass: boolean }) => ({ description, pass })),
    }));
  } catch {
    res.statusCode = 404;
    res.end('{}');
  }
};

export default defineConfig({
  root: 'web',
  base: './',
  build: { outDir: '../dist/web', emptyOutDir: true },
  server: { host: '127.0.0.1', cors: false, fs: { allow: ['web', 'node_modules'] } },
  preview: { host: '127.0.0.1', cors: false },
  plugins: [{
    name: 'sorobox-report',
    configureServer(server) { server.middlewares.use(evidence); },
    configurePreviewServer(server) { server.middlewares.use(evidence); },
  }],
});
