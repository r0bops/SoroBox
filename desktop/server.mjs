// Child process owned by Electron. The stable origin keeps browser storage
// across launches. A new capability arrives over the parent pipe each time.
import { createServer } from 'node:http';
import { createInterface } from 'node:readline';
import { readFile, mkdir, readFile as readText, unlink, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, delimiter, dirname, extname, join, resolve } from 'node:path';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import diagnosticsModule from './diagnostics.cjs';
import { localHeaders, localRequest } from '../dist/core/local-api.js';
import { Projects } from '../dist/core/projects.js';
import { playgroundMiddleware } from '../dist/core/playground-view.js';
import { stage1Middleware } from '../dist/core/stage1-view.js';
import { backupWorkspace, listBackups, restoreBackup, validateBackup } from '../dist/core/backup.js';
import { existsSync, readdirSync } from 'node:fs';
import { workspaceRoute } from '../web/routes.ts';
import { guides } from '../web/docs-content.ts';

const moduleRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const runtime = join(moduleRoot, 'runtime');
const stellar = join(runtime, process.platform === 'win32' ? 'stellar.exe' : 'stellar');
if (existsSync(stellar)) process.env.SOROBOX_STELLAR_BIN ||= stellar;
process.env.PATH = [
  runtime,
  join(homedir(), '.cargo', 'bin'),
  join(homedir(), '.local', 'bin'),
  process.env.PATH,
].join(delimiter);
const root = resolve(moduleRoot, 'dist/web');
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
  '.json': 'application/json',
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
  (process.platform === 'win32'
    ? join(process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'), 'SoroBox', 'workspace')
    : join(process.env.XDG_DATA_HOME || join(homedir(), '.local', 'share'), 'sorobox', 'workspace'));
const index = await readFile(join(root, 'index.html'));

// Enforce a single writer for each profile directory. Stale locks are only
// cleared after validating their schema and confirming the owning PID is gone.
await mkdir(dataDir, { recursive: true, mode: 0o700 });
const lockPath = join(dataDir, 'backend.lock');
function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}
async function acquireLock() {
  const payload = JSON.stringify({ pid: process.pid, port, startedAt: new Date().toISOString(), format: 'sorobox-desktop-lock' });
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await writeFile(lockPath, payload, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
      return;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      let existing = null;
      try {
        existing = JSON.parse(await readText(lockPath, 'utf8'));
      } catch {}
      if (existing?.format === 'sorobox-desktop-lock' && pidAlive(Number(existing.pid)))
        throw Error(`Workspace profile is already open by SoroBox (pid ${existing.pid}). Close that window before launching another.`);
      await unlink(lockPath).catch(() => {});
    }
  }
  throw Error('Could not acquire the workspace profile lock.');
}
async function releaseLock() {
  try {
    const existing = JSON.parse(await readText(lockPath, 'utf8'));
    if (existing?.format === 'sorobox-desktop-lock' && Number(existing.pid) === process.pid)
      await unlink(lockPath);
  } catch {}
}
await acquireLock();
const backupsDir =
  process.env.SOROBOX_DESKTOP_BACKUPS || join(dirname(dataDir), basename(dataDir) + '-backups');
const BACKUP_INTERVAL_HOURS = 6;
const BACKUP_RETENTION = 7;
function workspaceHasData() {
  try {
    if (existsSync(join(dataDir, 'sessions.sqlite'))) return true;
    return existsSync(join(dataDir, 'projects')) && readdirSync(join(dataDir, 'projects')).length > 0;
  } catch {
    return false;
  }
}
function createBackup() {
  if (!workspaceHasData()) return null;
  return backupWorkspace(dataDir, backupsDir, BACKUP_RETENTION);
}
function ensureRecentBackup() {
  try {
    if (!workspaceHasData()) return;
    const existing = listBackups(backupsDir);
    const newest = existing[0]?.createdAt ? Date.parse(existing[0].createdAt) : 0;
    if (!newest || Date.now() - newest > 24 * 60 * 60 * 1000) createBackup();
  } catch (error) {
    console.error('Scheduled backup failed: ' + (error instanceof Error ? error.message : 'unknown error'));
  }
}
ensureRecentBackup();
const backupTimer = setInterval(() => {
  try {
    createBackup();
  } catch (error) {
    console.error('Scheduled backup failed: ' + (error instanceof Error ? error.message : 'unknown error'));
  }
}, BACKUP_INTERVAL_HOURS * 60 * 60 * 1000);
backupTimer.unref?.();
async function readSmallJson(req, limit = 64 * 1024) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > limit) throw Object.assign(Error('Request is too large.'), { status: 413, code: 'BAD_REQUEST' });
    chunks.push(chunk);
  }
  if (!total) return {};
  try {
    const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    throw Object.assign(Error('Invalid JSON.'), { status: 400, code: 'BAD_REQUEST' });
  }
}
function sendJson(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}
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
      if (path === '/api/desktop/diagnostics' && req.method === 'GET') {
        const report = await diagnosticsModule.collectDiagnostics({
          root: moduleRoot,
          dataDir,
          port,
          env: process.env,
          portOwnedByBackend: true,
        });
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(report));
        return;
      }
      if (path === '/api/desktop/backups' && req.method === 'GET') {
        const backups = listBackups(backupsDir).map((item) => ({
          name: item.name,
          createdAt: item.createdAt,
          files: item.files,
          totalBytes: item.totalBytes,
        }));
        sendJson(res, 200, {
          location: dataDir,
          backupLocation: backupsDir,
          retention: BACKUP_RETENTION,
          intervalHours: BACKUP_INTERVAL_HOURS,
          lastBackup: backups[0]?.createdAt ?? null,
          totalBackups: backups.length,
          backups,
          coverage:
            'Scheduled local backups include projects, environments, scenarios, fixtures, suites, pinned artifacts and reports using SQLite VACUUM INTO and SHA-256 manifests. Temporary worker runs, profile locks and SQLite sidecars are excluded. Browser Files and local calculations require a separate project export.',
          browserFilesNote:
            'Browser Files and local calculation records live in the Electron browser profile and are not part of workspace backups. Export the project to include them.',
          restoreNote:
            'Restore always validates every digest first and creates a new profile directory by default; the active profile stays untouched. Replacing an existing profile requires the CLI with an explicit --replace flag while SoroBox is closed.',
        });
        return;
      }
      if (path === '/api/desktop/backups/create' && req.method === 'POST') {
        try {
          const created = createBackup();
          if (!created) {
            sendJson(res, 200, { created: false, reason: 'Workspace is empty; nothing to back up yet.' });
          } else {
            const manifest = created.manifest;
            sendJson(res, 200, {
              created: true,
              name: created.directory.split('/').pop(),
              createdAt: manifest.createdAt,
              files: manifest.files.length,
              totalBytes: manifest.totalBytes,
            });
          }
        } catch (error) {
          sendJson(res, 409, { error: { code: error.code || 'BACKUP_FAILED', message: error instanceof Error ? error.message : 'Backup failed.' } });
        }
        return;
      }
      if (path === '/api/desktop/backups/validate' && req.method === 'POST') {
        try {
          const body = await readSmallJson(req);
          const known = listBackups(backupsDir).find((item) => item.name === body.name);
          if (!known) {
            sendJson(res, 404, { error: { code: 'BACKUP_NOT_FOUND', message: 'Choose a recognized backup from this profile.' } });
            return;
          }
          const manifest = validateBackup(known.directory);
          sendJson(res, 200, {
            valid: true,
            name: known.name,
            createdAt: manifest.createdAt,
            files: manifest.files.length,
            totalBytes: manifest.totalBytes,
            notes: manifest.notes,
          });
        } catch (error) {
          sendJson(res, 422, { error: { code: error.code || 'INVALID_BACKUP', message: error instanceof Error ? error.message : 'Backup validation failed.' } });
        }
        return;
      }
      if (path === '/api/desktop/backups/restore' && req.method === 'POST') {
        try {
          const body = await readSmallJson(req);
          const known = listBackups(backupsDir).find((item) => item.name === body.name);
          if (!known) {
            sendJson(res, 404, { error: { code: 'BACKUP_NOT_FOUND', message: 'Choose a recognized backup from this profile.' } });
            return;
          }
          // Always validate before any mutation, then restore into a new profile.
          validateBackup(known.directory);
          const stamp = new Date().toISOString().replace(/[:.]/g, '-');
          const target = join(dirname(dataDir), `${basename(dataDir)}-restored-${stamp}`);
          if (existsSync(target)) {
            sendJson(res, 409, { error: { code: 'CONFLICT', message: 'Restore target already exists. Retry to create another profile.' } });
            return;
          }
          const restored = restoreBackup(known.directory, target, {});
          sendJson(res, 200, {
            restoredToNewProfile: true,
            target,
            files: restored.restoredFiles,
            createdAt: restored.manifest.createdAt,
            activeProfileUntouched: true,
            next: `Close SoroBox and launch it with SOROBOX_DESKTOP_DATA=${target} to use the restored copy.`,
          });
        } catch (error) {
          sendJson(res, 422, { error: { code: error.code || 'RESTORE_FAILED', message: error instanceof Error ? error.message : 'Backup restore failed.' } });
        }
        return;
      }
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
  clearInterval(backupTimer);
  lines.close();
  process.stdin.destroy();
  const stopped = new Promise((done) => http.close(done));
  http.closeAllConnections();
  await stopped;
  try {
    await projects?.close();
  } finally {
    await releaseLock();
  }
}
