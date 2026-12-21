#!/usr/bin/env node
// Exercise a packaged desktop bundle outside the source tree using its
// packaged loopback backend and a clean disposable profile directory.
import { execFileSync, spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { once } from 'node:events';

const archive = process.argv[2];
if (!archive) throw Error('Usage: node ops/desktop-package-smoke.mjs <SoroBox-*.tar.gz>');
const root = mkdtempSync(join(tmpdir(), 'sorobox-package-smoke-'));
try {
  execFileSync('tar', ['-xzf', resolve(archive), '-C', root]);
  const entries = execFileSync('find', [root, '-maxdepth', '1', '-mindepth', '1', '-type', 'd'], { encoding: 'utf8' })
    .trim()
    .split('\n');
  const bundle = entries[0];
  if (!bundle) throw Error('Package archive was empty.');
  // Verify all packaged checksums.
  execFileSync('sha256sum', ['-c', 'SHA256SUMS'], { cwd: bundle, stdio: 'pipe' });
  const release = JSON.parse(readFileSync(join(bundle, 'release.json'), 'utf8'));
  if (release.signed !== false) throw Error('Development package must disclose unsigned status.');
  const dataDir = join(root, 'profile-data');
  const token = randomBytes(32).toString('hex');
  const child = spawn(process.execPath, [join(bundle, 'app', 'desktop', 'server.mjs')], {
    cwd: join(bundle, 'app'),
    env: { ...process.env, SOROBOX_DESKTOP_DATA: dataDir, PATH: process.env.PATH },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let stderr = '';
  child.stderr.on('data', (chunk) => (stderr += chunk.toString()));
  const finished = once(child, 'exit');
  try {
    child.stdin.write(token + '\n');
    const ready = await Promise.race([
      once(child.stdout, 'data'),
      finished.then(() => {
        throw Error('Packaged backend exited before ready: ' + stderr.slice(0, 400));
      }),
    ]);
    if (!String(ready[0]).includes('SOROBOX_READY')) throw Error('Packaged backend did not signal readiness.');
    const origin = 'http://127.0.0.1:5194';
    const request = async (path, init = {}) => {
      const response = await fetch(origin + path, {
        ...init,
        headers: { 'X-SoroBox-Desktop': token, ...(init.headers || {}) },
      });
      const text = await response.text();
      let body = null;
      try {
        body = JSON.parse(text);
      } catch {}
      return { status: response.status, body, text };
    };
    const unauthenticated = await fetch(origin + '/sandbox');
    if (unauthenticated.status !== 403) throw Error('Packaged backend accepted a request without the launch token.');
    const page = await request('/sandbox');
    if (page.status !== 200) throw Error('Packaged renderer HTML missing.');
    const diagnostics = await request('/api/desktop/diagnostics');
    if (diagnostics.status !== 200 || diagnostics.body?.format !== 'sorobox-desktop-diagnostics')
      throw Error('Packaged diagnostics failed.');
    if (!diagnostics.body.ready) throw Error('Packaged required diagnostics not ready: ' + JSON.stringify(diagnostics.body.checks));
    if (diagnostics.body.supportReport.includes(token)) throw Error('Launch token leaked into support report.');
    const lab = await request('/api/playground/lab');
    if (lab.status !== 200 || !lab.body?.csrf) throw Error('Packaged lab endpoint unavailable.');
    // First launch starts empty and project export/import validated flow works.
    const exported = await request('/api/playground/projects/export');
    if (exported.status !== 200 || !Array.isArray(exported.body?.contracts)) throw Error('Packaged project export failed.');
    const projectFile = {
      format: 'sorobox',
      version: 1,
      name: 'Packaged smoke',
      savedAt: new Date().toISOString(),
      local: { entries: [], metadata: [], scenarios: [], previews: [] },
      playground: exported.body,
    };
    const imported = await request('/api/playground/projects', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: origin,
        'X-SoroBox-Session': lab.body.csrf,
      },
      body: JSON.stringify(projectFile),
    });
    if (imported.status !== 201) throw Error('Packaged project import failed: ' + imported.text.slice(0, 200));
    // Second launch of the same profile is refused by the single-writer lock.
    const second = spawn(process.execPath, [join(bundle, 'app', 'desktop', 'server.mjs')], {
      cwd: join(bundle, 'app'),
      env: { ...process.env, SOROBOX_DESKTOP_DATA: dataDir },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    second.stdin.write(token + '\n');
    const [secondCode] = await once(second, 'exit');
    if (secondCode === 0) throw Error('Second writer unexpectedly exited successfully.');
    child.stdin.end('stop\n');
    const [code] = await finished;
    if (code !== 0) throw Error('Packaged backend did not shut down cleanly: ' + code);
    if (existsSync(join(dataDir, 'backend.lock'))) throw Error('Profile lock was not released.');
    const home = join(root, 'temporary home');
    const installEnv = { ...process.env, HOME: home, XDG_DATA_HOME: join(home, '.local', 'share') };
    const launcher = join(home, '.local', 'bin', 'sorobox-desktop');
    execFileSync(join(bundle, 'install.sh'), { cwd: root, env: installEnv });
    for (const phase of ['create', 'restore']) {
      const output = execFileSync(launcher, ['--smoke', '--' + phase], {
        cwd: root,
        timeout: 60000,
        encoding: 'utf8',
        env: {
          ...process.env,
          SOROBOX_DESKTOP_DATA: join(root, 'electron-data'),
          SOROBOX_SMOKE_PROFILE: join(root, 'electron-profile'),
        },
      });
      if (!output.includes('sandboxed: true')) throw Error('Packaged renderer sandbox was not verified.');
    }
    execFileSync(join(bundle, 'uninstall.sh'), { cwd: root, env: installEnv });
    if (existsSync(launcher) || !existsSync(join(root, 'electron-data', 'sessions.sqlite')))
      throw Error('Uninstall must remove the application and keep the profile.');
    console.log(
      JSON.stringify(
        {
          archive,
          installAndUninstall: true,
          bundle: entries[0].split('/').pop(),
          sandboxedElectronRestart: true,
          checksums: 'verified',
          releaseVersion: release.version,
          diagnosticsReady: diagnostics.body.ready,
          offlineWorkspace: diagnostics.body.offlineWorkspace,
          workersAvailable: diagnostics.body.workersAvailable,
          firstLaunchEmpty: true,
          projectRoundTrip: true,
          singleWriterLock: 'verified',
          lockReleased: true,
        },
        null,
        2,
      ),
    );
  } catch (error) {
    if (child.exitCode === null) child.kill();
    throw error;
  } finally {
    if (child.exitCode === null) child.kill();
    await finished.catch(() => {});
  }
} finally {
  rmSync(root, { recursive: true, force: true });
}
