import assert from 'node:assert/strict';
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import {
  FolderGrantStore,
  WorkspaceBuildWatcher,
  discoverCargoWorkspace,
  planBuildRegistration,
  prepareRustDependencies,
  readGrantedSource,
  resolveContainedPath,
  reviewGrantConfiguration,
  startRustBuild,
  type RustBuildResult,
} from './rust-project.js';

function tempDir(prefix: string) {
  return mkdtempSync(join(tmpdir(), prefix));
}

function fixtureCopy(prefix = 'sorobox-rust-') {
  const dir = tempDir(prefix);
  const source = resolve('fixtures/rust-project');
  const copy = join(dir, 'workspace space Ω');
  cpSync(source, copy, { recursive: true });
  return { dir, workspace: copy, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

test('Cargo discovery is read-only, bounded, handles spaces/Unicode roots and detects Soroban crates', () => {
  const { dir, workspace, cleanup } = fixtureCopy();
  try {
    const discovery = discoverCargoWorkspace(workspace);
    assert.equal(discovery.workspace, true);
    assert.equal(discovery.lockfilePresent, true);
    assert.equal(discovery.members.length, 2);
    assert.deepEqual(discovery.candidates.map((crate) => crate.name).sort(), ['alpha-fixture', 'beta-fixture']);
    assert.equal(discovery.candidates.find((crate) => crate.name === 'alpha-fixture')?.soroban, false);
    assert.match(discovery.configurationDigest, /^[a-f0-9]{64}$/);
    assert.ok(discovery.configurationFiles.some((file) => file.relativePath === 'Cargo.lock'));
    assert.ok(discovery.warnings.some((warning) => /build scripts|procedural macros/i.test(warning)));
    const review = reviewGrantConfiguration(discovery);
    assert.equal(review.requiresExplicitTrust, true);
    assert.ok(review.candidates.length === 2);
    // Spaces and Unicode survive discovery and containment checks.
    assert.equal(resolveContainedPath(workspace, 'crates/alpha/src/lib.rs').endsWith('lib.rs'), true);
  } finally {
    cleanup();
  }
  const soroban = discoverCargoWorkspace(resolve('contracts'));
  assert.ok(soroban.candidates.some((crate) => crate.name === 'sorobox-statebox' && crate.soroban));
  assert.ok(soroban.candidates.some((crate) => crate.name === 'sorobox-deposit' && crate.soroban));
  assert.ok(soroban.warnings.some((warning) => /execute local code/i.test(warning)));
});

test('folder trust binds to the reviewed configuration digest and revokes on changes', () => {
  const { dir, workspace, cleanup } = fixtureCopy();
  try {
    const store = new FolderGrantStore(join(dir, 'grants.json'));
    const discovery = discoverCargoWorkspace(workspace);
    const grant = store.grantFolder(workspace, 'Fixture workspace');
    assert.equal(store.list().length, 1);
    assert.equal(store.get(grant.id)?.trustedAt, undefined);
    assert.equal(store.trustState(grant.id).trusted, false);
    assert.throws(() => store.approve(grant.id, 'f'.repeat(64)), /changed after review/i);
    const approved = store.approve(grant.id, discovery.configurationDigest);
    assert.ok(approved.trustedAt);
    assert.equal(store.trustState(grant.id).trusted, true);
    // Changing any manifest/lockfile revokes trust until reviewed again.
    const manifest = join(workspace, 'Cargo.toml');
    writeFileSync(manifest, readFileSync(manifest, 'utf8') + '\n# reviewed change\n');
    const changed = store.trustState(grant.id);
    assert.equal(changed.trusted, false);
    assert.ok(changed.reasons.some((reason) => /changed since trust/i.test(reason)));
    store.approve(grant.id, changed.discovery!.configurationDigest);
    assert.equal(store.trustState(grant.id).trusted, true);
    const revoked = store.revoke(grant.id);
    assert.ok(revoked.revokedAt);
    assert.equal(store.trustState(grant.id).trusted, false);
    assert.equal(store.forget(grant.id).removed, true);
    assert.equal(store.list().length, 0);
    // Restarting with another store instance keeps persisted grants.
    const second = new FolderGrantStore(join(dir, 'grants.json'));
    const again = second.grantFolder(workspace);
    second.approve(again.id, discoverCargoWorkspace(workspace).configurationDigest);
    assert.equal(new FolderGrantStore(join(dir, 'grants.json')).trustState(again.id).trusted, true);
  } finally {
    cleanup();
  }
});

test('source access rejects traversal, absolute paths and symlink escapes', () => {
  const { dir, workspace, cleanup } = fixtureCopy();
  try {
    const outside = join(dir, 'outside.txt');
    writeFileSync(outside, 'secret');
    symlinkSync(outside, join(workspace, 'crates/alpha/escape.txt'));
    assert.throws(() => resolveContainedPath(workspace, '../outside.txt'), /traversal|outside/i);
    assert.throws(() => resolveContainedPath(workspace, '/etc/passwd'), /Absolute/i);
    assert.throws(() => resolveContainedPath(workspace, 'file:///etc/passwd'), /Absolute/i);
    assert.throws(() => resolveContainedPath(workspace, 'crates/alpha/escape.txt'), /symlink/i);
    const store = new FolderGrantStore(join(dir, 'grants.json'));
    const grant = store.grantFolder(workspace);
    const source = readGrantedSource(grant, 'crates/alpha/src/lib.rs');
    assert.match(source.text, /sorobox_fixture_add/);
    assert.throws(() => readGrantedSource(grant, '../outside.txt'));
  } finally {
    cleanup();
  }
});

test('trusted builds use a fixed argument vector, isolated target, report diagnostics and dedupe digests', async () => {
  const { dir, workspace, cleanup } = fixtureCopy();
  try {
    const store = new FolderGrantStore(join(dir, 'grants.json'));
    const discovery = discoverCargoWorkspace(workspace);
    const grant = store.grantFolder(workspace);
    const targetDir = join(dir, 'isolated-target');
    // Untrusted builds are refused before any process starts.
    assert.throws(
      () => startRustBuild({ grant, discovery, contract: 'alpha-fixture', targetDir }),
      (error: Error & { code?: string }) => error.code === 'UNTRUSTED_PROJECT',
    );
    const approved = store.approve(grant.id, discovery.configurationDigest);
    const controller = startRustBuild({
      grant: approved,
      discovery,
      contract: 'alpha-fixture',
      targetDir,
      env: { ...process.env, SOROBOX_SECRET_TOKEN: 'must-not-leak', RUSTFLAGS: '--bad-flag' },
    });
    const result = await controller.result;
    assert.equal(result.ok, true, result.error);
    assert.equal(result.diagnostics.length, 0);
    assert.ok(result.argv.includes('--locked') && result.argv.includes('--release'));
    assert.ok(result.argv.includes('wasm32v1-none'));
    assert.ok(result.wasm);
    assert.equal(result.wasm!.sha256, result.wasm!.sha256.toLowerCase());
    assert.equal(result.wasm!.bytes.subarray(0, 4).toString('hex'), '0061736d');
    const plan = planBuildRegistration({ discovery, contract: 'alpha-fixture', result, previousSha256: null });
    assert.equal(plan.changed, true);
    assert.equal(plan.register, true);
    const same = await startRustBuild({ grant: approved, discovery, contract: 'alpha-fixture', targetDir }).result;
    assert.equal(same.ok, true);
    assert.equal(same.wasm!.sha256, result.wasm!.sha256);
    const unchanged = planBuildRegistration({ discovery, contract: 'alpha-fixture', result: same, previousSha256: result.wasm!.sha256 });
    assert.equal(unchanged.changed, false);
    assert.equal(unchanged.register, false);

    // Changing source bytes changes the digest.
    const sourcePath = join(workspace, 'crates/alpha/src/lib.rs');
    writeFileSync(sourcePath, readFileSync(sourcePath, 'utf8').replace('a.wrapping_add(b)', 'a.wrapping_sub(b)'));
    const changed = await startRustBuild({ grant: approved, discovery, contract: 'alpha-fixture', targetDir }).result;
    assert.equal(changed.ok, true);
    assert.notEqual(changed.wasm!.sha256, result.wasm!.sha256);

    // Compilation errors preserve diagnostics with crate/file/line/column and leave the last good artifact alone.
    writeFileSync(sourcePath, readFileSync(sourcePath, 'utf8').replace('a.wrapping_sub(b)', 'a + "bad"'));
    const broken = await startRustBuild({ grant: approved, discovery, contract: 'alpha-fixture', targetDir }).result;
    assert.equal(broken.ok, false);
    assert.ok(broken.diagnostics.some((item) => item.level === 'error'));
    const located = broken.diagnostics.find((item) => item.level === 'error' && item.file);
    assert.ok(located?.file?.includes('crates/alpha/src/lib.rs'));
    assert.ok((located?.line ?? 0) > 0);
    assert.ok(!JSON.stringify(broken).includes(workspace), 'diagnostics do not leak absolute local paths');
    assert.ok(!broken.logTail.includes('SOROBOX_SECRET_TOKEN'));

    // Missing toolchain is reported clearly and network preparation requires separate approval.
    const missing = await startRustBuild({
      grant: approved,
      discovery,
      contract: 'alpha-fixture',
      targetDir,
      cargoBin: join(dir, 'no-such-cargo'),
    }).result;
    assert.equal(missing.ok, false);
    assert.equal(missing.errorCode, 'MISSING_TOOLCHAIN');
    await assert.rejects(
      prepareRustDependencies({ grant: approved, discovery, allowNetwork: false }),
      (error: Error & { code?: string }) => error.code === 'NETWORK_PREPARATION_REQUIRES_APPROVAL',
    );
  } finally {
    cleanup();
  }
});

test('build cancellation stops the process tree promptly', async () => {
  const { dir, workspace, cleanup } = fixtureCopy();
  try {
    const store = new FolderGrantStore(join(dir, 'grants.json'));
    const discovery = discoverCargoWorkspace(workspace);
    const grant = store.approve(store.grantFolder(workspace).id, discovery.configurationDigest);
    const slow = join(dir, 'slow-cargo.sh');
    writeFileSync(slow, '#!/bin/sh\nsleep 30\n');
    chmodSync(slow, 0o755);
    const started = Date.now();
    const controller = startRustBuild({
      grant,
      discovery,
      contract: 'alpha-fixture',
      targetDir: join(dir, 'target-cancel'),
      cargoBin: slow,
    });
    setTimeout(() => controller.cancel(), 120);
    const result: RustBuildResult = await controller.result;
    assert.equal(result.cancelled, true);
    assert.equal(result.errorCode, 'BUILD_CANCELLED');
    assert.ok(Date.now() - started < 5000, 'cancel must not wait for the full command');
  } finally {
    cleanup();
  }
});

test('watch queue debounces, coalesces one rerun and suppresses stale completions', async () => {
  const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
  const releases: Array<(outcome: { generation: number; ok: boolean; sha256?: string }) => void> = [];
  const settled: Array<{ generation: number; latest: boolean; ok: boolean }> = [];
  const successes: number[] = [];
  const watcher = new WorkspaceBuildWatcher({
    debounceMs: 15,
    run: (generation) =>
      new Promise((resolve) => {
        releases.push((outcome) => resolve(outcome));
        void generation;
      }),
    onSettled: (outcome, info) => settled.push({ generation: outcome.generation, latest: info.latest, ok: outcome.ok }),
    onSuccessfulBuild: (outcome) => {
      successes.push(outcome.generation);
    },
  });
  assert.equal(watcher.notify('target/debug/foo.rs'), false);
  assert.equal(watcher.notify('.git/index'), false);
  assert.equal(watcher.notify('crates/alpha/src/lib.rs'), true);
  watcher.notify('crates/alpha/src/lib.rs');
  watcher.notify('crates/beta/src/lib.rs');
  await wait(60);
  assert.equal(watcher.builds, 1, 'rapid edits debounce into one build');
  // Notify while running: one coalesced rerun, first completion is stale.
  watcher.notify('crates/alpha/src/lib.rs');
  watcher.notify('crates/alpha/src/lib.rs');
  assert.equal(watcher.builds, 1);
  releases.shift()!({ generation: 2, ok: true, sha256: 'a'.repeat(64) });
  await wait(50);
  assert.equal(watcher.builds, 2, 'at most one queued rerun after rapid edits during a build');
  assert.deepEqual(successes, [], 'stale completion must not trigger success hooks');
  assert.equal(settled[0]?.latest, false);
  releases.shift()!({ generation: 5, ok: true, sha256: 'b'.repeat(64) });
  await wait(30);
  assert.deepEqual(successes, [5]);
  assert.equal(settled[1]?.latest, true);
  // A failed latest build reports failure and never runs success hooks.
  watcher.notify('crates/alpha/src/lib.rs');
  await wait(50);
  releases.shift()!({ generation: 6, ok: false });
  await wait(20);
  assert.equal(watcher.builds, 3);
  assert.deepEqual(successes, [5]);
  watcher.stop();
  assert.equal(watcher.notify('crates/alpha/src/lib.rs'), false);
});
