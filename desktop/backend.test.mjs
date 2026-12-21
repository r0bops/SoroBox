import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { once } from 'node:events';
import { randomBytes, randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import { existsSync } from 'node:fs';
const require = createRequire(import.meta.url);
import { backend } from './backend.cjs';

test('Windows starts Node directly in a WSL checkout and Linux uses local Node', () => {
  const root = '/home/me/my sandbox';
  assert.deepEqual(backend('linux', { SOROBOX_NODE: '/opt/node' }, root), {
    command: '/opt/node',
    args: ['desktop/server.mjs'],
    cwd: root,
  });
  assert.throws(() => backend('win32', {}, root), /SOROBOX_WSL_ROOT/);
  assert.throws(() => backend('win32', { SOROBOX_WSL_ROOT: '/home/../bad' }, root), /parent/);
  assert.throws(() => backend('win32', { SOROBOX_WSL_ROOT: root, SOROBOX_WSL_DISTRO: '-bad' }, root), /distro|distribution/i);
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
    const diagnostics = await request('/api/desktop/diagnostics');
    assert.equal(diagnostics.status, 200);
    const diagBody = await diagnostics.json();
    assert.equal(diagBody.format, 'sorobox-desktop-diagnostics');
    assert.equal(diagBody.ready, true);
    assert.ok(!JSON.stringify(diagBody.supportReport).includes(token));
    const second = spawn(process.execPath, ['desktop/server.mjs'], {
      env: { ...process.env, SOROBOX_DESKTOP_DATA: dir },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    second.stdin.write(token + '\n');
    const [secondCode] = await once(second, 'exit');
    assert.notEqual(secondCode, 0);
    assert.equal((await request('/nope')).status, 404);
    child.stdin.end();
    assert.equal((await finished)[0], 0);
  },
);

test('WSL helpers validate paths, distros, decode lists and plan onboarding with argument arrays', async () => {
  const wsl = require('./wsl.cjs');
  const { backend } = require('./backend.cjs');
  assert.equal(wsl.validateWslRoot('/home/ユーザー/my sandbox'), '/home/ユーザー/my sandbox');
  assert.throws(() => wsl.validateWslRoot('relative/path'), /absolute Linux path/);
  assert.throws(() => wsl.validateWslRoot('/home/../etc'), /parent-directory/);
  assert.throws(() => wsl.validateWslRoot('/home/a\nb'), /control characters/);
  assert.throws(() => wsl.validateDistro('--evil'), /valid WSL distribution/);
  assert.throws(() => wsl.validateWslNode('node'), /absolute Linux path/);
  assert.equal(wsl.validateWslNode(undefined), 'node');
  const encoded = Buffer.from('Ubuntu\r\n* Debian\r\n', 'utf16le');
  assert.deepEqual(wsl.decodeWslList(encoded), ['Ubuntu', 'Debian']);
  const spec = backend('win32', { SystemRoot: 'C:\\Windows', SOROBOX_WSL_ROOT: '/home/u/my sandbox', SOROBOX_WSL_DISTRO: 'Ubuntu', SOROBOX_WSL_NODE: '/usr/bin/node' }, 'C:\\app');
  assert.equal(spec.command, 'C:\\Windows\\System32\\wsl.exe');
  assert.deepEqual(spec.args, ['--distribution', 'Ubuntu', '--cd', '/home/u/my sandbox', '--exec', '/usr/bin/node', 'desktop/server.mjs']);
  assert.equal(wsl.discoverDistros({ platform: 'linux' }).available, false);
  const calls = [];
  const runner = (_cmd, args) => {
    calls.push(args);
    if (args.includes('--list')) return Buffer.from('Ubuntu\r\n', 'utf16le');
    if (args.includes('--version')) return 'v24.16.0\n';
    if (args.includes('sh')) return 'ok\n';
    if (args.includes('docker')) return '27.1.0\n';
    return '';
  };
  const plan = wsl.onboardingPlan({
    platform: 'win32',
    env: { SOROBOX_WSL_ROOT: '/home/u/SoroBox', SOROBOX_WSL_DISTRO: 'Ubuntu' },
    runner,
  });
  assert.equal(plan.ok, true);
  assert.equal(plan.selectedDistro, 'Ubuntu');
  assert.ok(plan.steps.some((s) => /Node backend verified/.test(s)));
  assert.ok(calls.every((args) => Array.isArray(args) && !args.some((a) => typeof a !== 'string')));
  const missing = wsl.onboardingPlan({
    platform: 'win32',
    env: { SOROBOX_WSL_DISTRO: 'Ghost', SOROBOX_WSL_ROOT: '/home/u/SoroBox' },
    runner,
  });
  assert.equal(missing.ok, false);
  assert.ok(missing.repairs.some((r) => /SOROBOX_WSL_DISTRO/.test(r)));
});

test('desktop diagnostics distinguish required checks, offline workspace and redacted support reports', async () => {
  const { collectDiagnostics, redact } = require('./diagnostics.cjs');
  const dir = await mkdtemp(join(tmpdir(), 'sorobox-diagnostics-test-'));
  try {
    const report = await collectDiagnostics({
      root: resolve(import.meta.dirname, '..'),
      dataDir: join(dir, 'workspace'),
      platform: 'linux',
      arch: 'x64',
      nodeVersion: '24.16.0',
      portOwnedByBackend: true,
      skipCommands: true,
      env: { HOME: dir, XDG_DATA_HOME: dir },
    });
    assert.equal(report.format, 'sorobox-desktop-diagnostics');
    assert.equal(report.ready, true);
    assert.equal(report.offlineWorkspace, true);
    assert.ok(report.checks.some((c) => c.id === 'docker' && c.status === 'warn' && c.required === false));
    assert.ok(report.checks.some((c) => c.id === 'worker-build' && ['ok', 'warn'].includes(c.status) && c.required === false));
    assert.ok(!report.supportReport.includes(dir));
    const redacted = redact(`path ${dir}/secret token=abcdef S${'A'.repeat(55)}`, [[dir, '~']]);
    assert.ok(redacted.includes('~/secret'));
    assert.ok(!redacted.includes('abcdef'));
    assert.ok(!redacted.includes(`S${'A'.repeat(55)}`));
    const badPlatform = await collectDiagnostics({
      root: resolve(import.meta.dirname, '..'),
      dataDir: join(dir, 'workspace2'),
      platform: 'darwin',
      arch: 'x64',
      nodeVersion: '20.0.0',
      portOwnedByBackend: true,
      skipCommands: true,
      env: { HOME: dir },
    });
    assert.equal(badPlatform.ready, false);
    assert.ok(badPlatform.checks.some((c) => c.id === 'node' && c.status === 'fail'));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('desktop IPC helpers enforce sender origin, project IDs, API paths and headers', () => {
  const ipc = require('./ipc.cjs');
  const origin = 'http://127.0.0.1:5194';
  const token = 'a'.repeat(64);
  const frame = { url: origin + '/sandbox' };
  const sender = { id: 7, mainFrame: frame };
  assert.equal(ipc.isAllowedSender({ sender, senderFrame: frame }, origin, 7), true);
  assert.equal(ipc.isAllowedSender({ sender, senderFrame: { url: 'https://evil.test' } }, origin, 7), false);
  assert.equal(ipc.isAllowedSender({ sender, senderFrame: frame }, origin, 8), false);
  assert.equal(ipc.validateProjectId(''), '');
  assert.equal(ipc.validateProjectId('demo'), '');
  assert.throws(() => ipc.validateProjectId('../evil'), /Invalid project/);
  assert.throws(() => ipc.validatedApiPath('/api/other'), /Invalid backend/);
  assert.throws(() => ipc.validatedApiPath('/api/playground/../x'), /Invalid backend/);
  const headers = ipc.backendHeaders(origin, token, {
    'Content-Type': 'application/json',
    'X-SoroBox-Session': 'abc',
    Authorization: 'Bearer sneaky',
  });
  assert.equal(headers['X-SoroBox-Desktop'], token);
  assert.equal(headers.Origin, origin);
  assert.equal(headers['X-SoroBox-Session'], 'abc');
  assert.equal(headers.Authorization, undefined);
  assert.equal(ipc.safeExportName('My project / v2'), 'My-project-v2.sorobox.json');
});

test('desktop IPC validates folder grant IDs, relative source paths and build payloads', () => {
  const ipc = require('./ipc.cjs');
  const grantId = 'grant-0123456789abcdef';
  const reviewedConfigDigest = 'b'.repeat(64);
  assert.equal(ipc.validateGrantId(grantId), grantId);
  for (const value of [
    undefined,
    null,
    '',
    'grant-',
    'grant-0123456789ABCDEF',
    'grant-0123456789abcde',
    'grant-0123456789abcdef0',
    'grant-../../etc',
    'grant-0123456789abcdef/../x',
    123,
    {},
  ])
    assert.throws(() => ipc.validateGrantId(value), /Invalid folder grant identifier/);

  for (const value of ['Cargo.toml', 'contracts/hello/src/lib.rs', 'docs/README.md'])
    assert.equal(ipc.validatedRelativeSourcePath(value), value);
  for (const value of [
    undefined,
    null,
    '',
    42,
    {},
    'Cargo.toml\0x',
    'contracts\\hello\\src\\lib.rs',
    '/etc/passwd',
    'C:/Windows/win.ini',
    'c:\\windows\\win.ini',
    'file:///etc/passwd',
    'https://example.com/Cargo.toml',
    '../secret',
    'contracts/../secret',
    'a/./b',
    './Cargo.toml',
    'contracts//lib.rs',
    'contracts/',
    '.',
    '..',
    '.sorobox',
    '.sorobox/state.json',
    'target',
    'target/wasm32/release',
    '.git',
    '.git/config',
    'node_modules',
    'node_modules/pkg/index.js',
    'a'.repeat(513),
  ])
    assert.throws(
      () => ipc.validatedRelativeSourcePath(value),
      /Invalid relative source path|relative to the granted folder|traversal|Generated or ignored/,
    );

  assert.deepEqual(
    ipc.validateBuildPayload({ grantId, contract: 'hello_world-1', reviewedConfigDigest, ignored: true }),
    { grantId, contract: 'hello_world-1', reviewedConfigDigest },
  );
  for (const payload of [undefined, null, {}, { ...{ grantId: 'bad' }, contract: 'hello', reviewedConfigDigest }])
    assert.throws(() => ipc.validateBuildPayload(payload), /Invalid folder grant identifier/);
  for (const contract of [undefined, null, '', 42, 'bad crate', '../hello', 'hello/world', 'a'.repeat(65)])
    assert.throws(
      () => ipc.validateBuildPayload({ grantId, contract, reviewedConfigDigest }),
      /Choose a discovered Cargo crate name/,
    );
  for (const digest of [undefined, null, '', 123, 'a'.repeat(63), 'A'.repeat(64), 'g'.repeat(64)])
    assert.throws(
      () => ipc.validateBuildPayload({ grantId, contract: 'hello_world', reviewedConfigDigest: digest }),
      /Reviewed configuration digest is required/,
    );
});

test(
  'desktop backup endpoints create, validate and restore into a new profile without touching active workspace',
  { timeout: 30000, skip: process.platform !== 'linux' },
  async (t) => {
    const root = await mkdtemp(join(tmpdir(), 'sorobox-desktop-backup-test-'));
    const dataDir = join(root, 'workspace');
    const backupsDir = join(root, 'workspace-backups');
    const token = randomBytes(32).toString('hex');
    const origin = 'http://127.0.0.1:5194';
    const child = spawn(process.execPath, [resolve(import.meta.dirname, 'server.mjs')], {
      env: {
        ...process.env,
        SOROBOX_DESKTOP_DATA: dataDir,
        SOROBOX_DESKTOP_BACKUPS: '',
      },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stderr = '';
    child.stderr.on('data', (chunk) => (stderr += chunk));
    const finished = once(child, 'exit');
    t.after(async () => {
      if (child.exitCode === null) child.kill();
      await finished;
      await rm(backupsDir, { recursive: true, force: true });
      await rm(root, { recursive: true, force: true });
    });
    child.stdin.write(token + '\n');
    const ready = await Promise.race([
      once(child.stdout, 'data'),
      finished.then(([code]) => {
        throw Error(`Backend exited before ready (${code}): ${stderr.slice(0, 400)}`);
      }),
    ]);
    assert.match(String(ready[0]), /SOROBOX_READY/);
    const request = async (path, { method = 'GET', body, headers = {} } = {}) => {
      const response = await fetch(origin + path, {
        method,
        headers: {
          'X-SoroBox-Desktop': token,
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
          ...headers,
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const text = await response.text();
      let parsed = null;
      try {
        parsed = JSON.parse(text);
      } catch {}
      return { status: response.status, body: parsed, text };
    };

    const lab = await request('/api/playground/lab');
    assert.equal(lab.status, 200);
    assert.ok(lab.body?.csrf);
    const saved = await request('/api/playground/lab', {
      method: 'POST',
      headers: { Origin: origin, 'X-SoroBox-Session': lab.body.csrf },
      body: {
        action: 'environment',
        requestId: randomUUID(),
        environment: { name: 'Backup test', signed: true, actors: [{ name: 'Alice', xlm: '10' }] },
      },
    });
    assert.equal(saved.status, 200, saved.text.slice(0, 200));
    assert.equal(saved.body?.environment?.name, 'Backup test');
    assert.ok(existsSync(join(dataDir, 'sessions.sqlite')));

    const empty = await request('/api/desktop/backups');
    assert.equal(empty.status, 200);
    assert.equal(empty.body.location, dataDir);
    assert.equal(empty.body.backupLocation, backupsDir);
    assert.equal(empty.body.intervalHours, 6);
    assert.equal(empty.body.retention, 7);
    assert.equal(empty.body.totalBackups, 0);
    assert.deepEqual(empty.body.backups, []);
    assert.equal(empty.body.lastBackup, null);

    const created = await request('/api/desktop/backups/create', { method: 'POST' });
    assert.equal(created.status, 200, created.text.slice(0, 200));
    assert.equal(created.body.created, true);
    assert.match(created.body.name, /^backup-/);
    assert.ok(created.body.files >= 1);
    assert.ok(created.body.totalBytes > 0);
    const backupName = created.body.name;
    assert.ok(existsSync(join(backupsDir, backupName, 'manifest.json')));

    const listed = await request('/api/desktop/backups');
    assert.equal(listed.status, 200);
    assert.equal(listed.body.totalBackups, 1);
    assert.equal(listed.body.lastBackup, created.body.createdAt);
    assert.equal(listed.body.backups[0].name, backupName);
    assert.equal(listed.body.backups[0].createdAt, created.body.createdAt);
    assert.equal(listed.body.backups[0].files, created.body.files);
    assert.equal(listed.body.backups[0].totalBytes, created.body.totalBytes);

    const validated = await request('/api/desktop/backups/validate', {
      method: 'POST',
      body: { name: backupName },
    });
    assert.equal(validated.status, 200, validated.text.slice(0, 200));
    assert.equal(validated.body.valid, true);
    assert.equal(validated.body.name, backupName);
    assert.equal(validated.body.files, created.body.files);
    assert.equal(validated.body.totalBytes, created.body.totalBytes);

    const activeBefore = await readFile(join(dataDir, 'sessions.sqlite'));
    const restored = await request('/api/desktop/backups/restore', {
      method: 'POST',
      body: { name: backupName },
    });
    assert.equal(restored.status, 200, restored.text.slice(0, 200));
    assert.equal(restored.body.restoredToNewProfile, true);
    assert.equal(restored.body.activeProfileUntouched, true);
    assert.equal(restored.body.files, created.body.files);
    const target = restored.body.target;
    assert.notEqual(target, dataDir);
    assert.equal(resolve(target, '..'), resolve(dataDir, '..'));
    assert.ok(target.startsWith(dataDir + '-restored-'));
    assert.ok(existsSync(join(target, 'sessions.sqlite')));
    assert.deepEqual(await readFile(join(dataDir, 'sessions.sqlite')), activeBefore);
    const restoredDb = new DatabaseSync(join(target, 'sessions.sqlite'), { readOnly: true });
    let restoredEnvironments;
    try {
      restoredEnvironments = restoredDb
        .prepare("SELECT body FROM configs WHERE kind = 'environment'")
        .all()
        .map((row) => JSON.parse(row.body));
    } finally {
      restoredDb.close();
    }
    assert.ok(restoredEnvironments.some((env) => env.name === 'Backup test'));

    for (const path of ['/api/desktop/backups/validate', '/api/desktop/backups/restore']) {
      for (const name of ['../etc/passwd', 'not-a-backup', 'backup-0000-00-00T00-00-00-000Z-0000-dead', undefined]) {
        const rejected = await request(path, { method: 'POST', body: name === undefined ? {} : { name } });
        assert.equal(rejected.status, 404, `${path} accepted invalid backup name ${JSON.stringify(name)}`);
        assert.equal(rejected.body?.error?.code, 'BACKUP_NOT_FOUND');
      }
    }

    child.stdin.end();
    assert.equal((await finished)[0], 0);
  },
);

test('packaged launchers use bundled Node for Linux, native Windows and optional WSL2', () => {
  const root = 'C:\\Users\\Test User\\Local & Private\\SoroBox';
  assert.equal(backend('linux', {}, '/my app', true).command, '/my app/runtime/node');
  assert.deepEqual(backend('win32', {}, root, true), {
    command: root + '\\runtime\\node.exe', args: ['desktop/server.mjs'], cwd: root,
  });
  const wsl = { SOROBOX_USE_WSL: '1', SOROBOX_WSL_DISTRO: 'Ubuntu' };
  assert.deepEqual(backend('win32', wsl, root, true).args,
    ['--distribution', 'Ubuntu', '--cd', root, '--exec', './runtime/node', 'desktop/server.mjs']);
  assert.throws(() => backend('win32', wsl, 'relative', true), /local Windows drive/);
  assert.throws(() => backend('win32', { ...wsl, SOROBOX_WSL_DISTRO: '--bad' }, root, true), /distribution/);
});

test('native Windows diagnostics keep the Linux binary out of worker readiness', async () => {
  const { collectDiagnostics } = require('./diagnostics.cjs');
  const dir = await mkdtemp(join(tmpdir(), 'sorobox-win-diag-'));
  try {
    const report = await collectDiagnostics({
      root: resolve(import.meta.dirname, '..'),
      dataDir: dir,
      platform: 'win32',
      portOwnedByBackend: true,
      skipCommands: true,
      env: { HOME: dir, SOROBOX_PLAYGROUND_FORK_BIN: process.execPath },
    });
    const worker = report.checks.find((check) => check.id === 'worker-build');
    assert.equal(report.offlineWorkspace, true);
    assert.equal(report.workersAvailable, false);
    assert.equal(worker.status, 'warn');
    assert.match(worker.repair, /WSL2/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('Linux installer verifies upgrades, rolls back and preserves workspace data',
  { skip: process.platform !== 'linux' }, async () => {
    const { cp, mkdir, writeFile } = await import('node:fs/promises');
    const { execFileSync } = await import('node:child_process');
    const dir = await mkdtemp(join(tmpdir(), 'sorobox installer '));
    const src = join(dir, 'release');
    const data = join(dir, 'user data');
    const workspace = join(data, 'sorobox/workspace');
    const launcher = join(dir, '.local/bin/sorobox-desktop');
    const run = (path) => execFileSync(join(src, path), [], {
      env: { ...process.env, HOME: dir, XDG_DATA_HOME: data }, stdio: 'pipe',
    });
    try {
      await cp(join(import.meta.dirname, 'packaging'), src, { recursive: true });
      await mkdir(workspace, { recursive: true });
      await writeFile(join(workspace, 'keep'), 'saved');
      await writeFile(join(src, 'release.json'), '{}');
      const prepare = async (version) => {
        await writeFile(join(src, 'sorobox-desktop'), version);
        const sums = execFileSync('sha256sum', ['sorobox-desktop', 'release.json'], { cwd: src });
        await writeFile(join(src, 'SHA256SUMS'), sums);
      };
      await prepare('first');
      run('install.sh');
      await writeFile(join(src, 'sorobox-desktop'), 'corrupt');
      assert.throws(() => run('install.sh'));
      assert.equal(await readFile(launcher, 'utf8'), 'first');
      await prepare('second');
      run('install.sh');
      assert.equal(await readFile(launcher, 'utf8'), 'second');
      run('rollback.sh');
      assert.equal(await readFile(launcher, 'utf8'), 'first');
      run('uninstall.sh');
      assert.equal(existsSync(launcher), false);
      assert.equal(await readFile(join(workspace, 'keep'), 'utf8'), 'saved');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

test('native update checks both files, preserves the old AppImage and rejects tampering', async () => {
  const {reviewUpdate} = await import('./update.mjs');
  const {writeFile} = await import('node:fs/promises');
  const {buildReleaseMetadata, generateDisposableSigningKey, signUpdateManifest} = await import('../dist/core/updates.js');
  const folder = await mkdtemp(join(tmpdir(), 'sorobox-install-test-'));
  try {
    const key = generateDisposableSigningKey();
    const options = {
      currentVersion:'0.1.0', channel:'beta', currentPlatform:'linux', currentArch:'x64',
      trustedKeys:{[key.keyId]: key.publicKeyPem}, allowTestTrustRoots:true,
    };
    const image = join(folder, 'Current.AppImage');
    const artifactPath = join(folder,'SoroBox-0.2.0-linux-x64.AppImage');
    const file = join(folder,'update.json');
    await writeFile(image,'original');
    await writeFile(artifactPath,'upgrade');
    const metadata = buildReleaseMetadata({releaseVersion:'0.2.0',channel:'beta',platform:'linux',
      arch:'x64',artifactPath,backendVersion:'0.2.0',maxProtocol:30,notes:''});
    await writeFile(file, JSON.stringify(signUpdateManifest(metadata,key.privateKeyPem,key.keyId)));
    await assert.rejects(reviewUpdate(file, {...options,allowTestTrustRoots:false},image),/disposable/);
    const review = await reviewUpdate(file,options,image);
    await writeFile(artifactPath,'changed');
    await assert.rejects(reviewUpdate(file,options,image),/digest/);
    assert.equal(await readFile(image,'utf8'),'original');
    await review.install(folder, () => assert.fail('Unexpected installer launch'));
    assert.equal(await readFile(image,'utf8'),'upgrade');
    assert.equal(await readFile(image+'.previous','utf8'),'original');
  } finally { await rm(folder,{recursive:true,force:true}); }
});
