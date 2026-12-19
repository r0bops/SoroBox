import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { once } from 'node:events';
import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { backend } from './backend.cjs';

test('Windows starts Node directly in a WSL checkout and Linux uses local Node', () => {
  const root = '/home/me/my sandbox';
  assert.deepEqual(backend('linux', { SOROBOX_NODE: '/opt/node' }, root), {
    command: '/opt/node',
    args: ['desktop/server.mjs'],
    cwd: root,
  });
  assert.throws(() => backend('win32', {}, root), /SOROBOX_WSL_ROOT/);
  const spec = backend(
    'win32',
    {
      SystemRoot: 'C:\\Windows',
      SOROBOX_WSL_ROOT: root,
      SOROBOX_WSL_DISTRO: 'Ubuntu',
      SOROBOX_WSL_NODE: '/opt/node',
    },
    'C:\\app',
  );
  assert.equal(spec.command, 'C:\\Windows\\System32\\wsl.exe');
  assert.deepEqual(spec.args, [
    '--distribution',
    'Ubuntu',
    '--cd',
    root,
    '--exec',
    '/opt/node',
    'desktop/server.mjs',
  ]);
});

test(
  'loopback backend requires the launch capability and closes on parent disconnect',
  { timeout: 30000, skip: process.platform !== 'linux' },
  async (t) => {
    const dir = await mkdtemp(join(tmpdir(), 'sorobox-desktop-test-'));
    const token = randomBytes(32).toString('hex');
    const child = spawn(process.execPath, ['desktop/server.mjs'], {
      env: { ...process.env, SOROBOX_DESKTOP_DATA: dir },
      stdio: ['pipe', 'pipe', 'inherit'],
    });
    const finished = once(child, 'exit');
    t.after(async () => {
      if (child.exitCode === null) child.kill();
      await finished;
      await rm(dir, { recursive: true, force: true });
    });
    child.stdin.write(token + '\n');
    const ready = await Promise.race([once(child.stdout, 'data'), finished]);
    assert.match(String(ready[0]), /SOROBOX_READY/);
    const url = 'http://127.0.0.1:5194';
    const request = (path, extra = {}) =>
      fetch(url + path, { headers: { 'X-SoroBox-Desktop': token, ...extra } });
    assert.equal((await fetch(url + '/sandbox')).status, 403);
    assert.equal((await request('/api/playground/artifacts', { Origin: 'https://example.org' })).status, 403);
    assert.equal((await request('/sandbox/playground')).status, 200);
    assert.equal((await request('/docs')).status, 200);
    assert.equal((await request('/nope')).status, 404);
    assert.equal((await request('/../package.json')).status, 404);
    const response = await request('/api/playground/artifacts');
    assert.equal(response.status, 200);
    assert.deepEqual((await response.json()).artifacts, []);
    child.stdin.end();
    assert.equal((await finished)[0], 0);
  },
);
