import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  activateStagedUpdate,
  buildReleaseMetadata,
  generateDisposableSigningKey,
  rollbackActivatedUpdate,
  signUpdateManifest,
  stageSignedUpdate,
  verifyUpdateArtifact,
  verifyUpdateManifest,
} from './updates.js';

test('signed update metadata verifies trust, channel, platform, version and compatibility', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'sorobox-update-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const artifactPath = join(dir, 'SoroBox-0.2.0.AppImage');
  const artifact = Buffer.from('release artifact bytes');
  await writeFile(artifactPath, artifact);
  const key = generateDisposableSigningKey('test-release-key');
  const unsigned = buildReleaseMetadata({
    releaseVersion: '0.2.0',
    channel: 'beta',
    platform: 'linux',
    arch: 'x64',
    artifactPath,
    backendVersion: '0.1.0',
    maxProtocol: 30,
    notes: 'Beta build',
  });
  const signed = signUpdateManifest(unsigned, key.privateKeyPem, key.keyId);
  const options = {
    trustedKeys: { [key.keyId]: key.publicKeyPem },
    currentVersion: '0.1.0',
    currentBackendVersion: '0.1.0',
    supportedProtocol: 30,
    currentPlatform: 'linux',
    currentArch: 'x64',
    channel: 'beta' as const,
    allowTestTrustRoots: true,
  };
  const verified = verifyUpdateManifest(signed, options);
  assert.equal(verified.manifest.releaseVersion, '0.2.0');
  assert.equal(verifyUpdateArtifact(signed, artifact), true);
  assert.throws(() => verifyUpdateArtifact(signed, Buffer.from('tampered')), /size|digest/);
  // Production rejects disposable test trust roots.
  assert.throws(() => verifyUpdateManifest(signed, { ...options, allowTestTrustRoots: false }), /test trust roots/i);
  // Tampered metadata rejected.
  const tampered = { ...signed, releaseVersion: '9.9.9' };
  assert.throws(() => verifyUpdateManifest(tampered, options), /signature verification failed/i);
  // Unsigned and unknown key rejected.
  const { signature: _drop, ...unsignedAgain } = signed;
  assert.throws(() => verifyUpdateManifest(unsignedAgain, options), /unsigned/i);
  assert.throws(
    () => verifyUpdateManifest(signed, { ...options, trustedKeys: { other: key.publicKeyPem } }),
    /not in the trusted key set/i,
  );
  assert.throws(() => verifyUpdateManifest(signed, { ...options, channel: 'stable' }), /channel/i);
  assert.throws(
    () => verifyUpdateManifest(signed, { ...options, currentPlatform: 'win32' }),
    /targets linux/i,
  );
  assert.throws(
    () => verifyUpdateManifest(signed, { ...options, currentVersion: '0.2.0' }),
    /not newer/i,
  );
  assert.throws(
    () => verifyUpdateManifest(signed, { ...options, currentBackendVersion: '0.0.1' }),
    /requires backend/i,
  );
  assert.throws(
    () => verifyUpdateManifest(signed, { ...options, supportedProtocol: 31 }),
    /supports protocol/i,
  );
});

test('staged updates remain inert until activation and roll back to the previous version', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'sorobox-update-stage-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const artifactPath = join(dir, 'artifact.appimage');
  const artifact = Buffer.from('new version bytes');
  await writeFile(artifactPath, artifact);
  const key = generateDisposableSigningKey('test-stage-key');
  const signed = signUpdateManifest(
    buildReleaseMetadata({
      releaseVersion: '0.3.0',
      channel: 'stable',
      platform: 'linux',
      arch: 'x64',
      artifactPath,
      backendVersion: '0.1.0',
      maxProtocol: 30,
      notes: 'Stable update',
    }),
    key.privateKeyPem,
    key.keyId,
  );
  const options = {
    trustedKeys: { [key.keyId]: key.publicKeyPem },
    currentVersion: '0.1.0',
    currentBackendVersion: '0.1.0',
    supportedProtocol: 30,
    currentPlatform: 'linux',
    currentArch: 'x64',
    channel: 'stable' as const,
    allowTestTrustRoots: true,
  };
  const installDir = join(dir, 'install');
  const stateFile = join(dir, 'update-state.json');
  await writeFile(join(dir, 'placeholder'), '');
  const { mkdir, writeFile: write } = await import('node:fs/promises');
  await mkdir(installDir, { recursive: true });
  await write(join(installDir, 'package.bin'), 'old version bytes');
  await write(stateFile, JSON.stringify({ currentVersion: '0.1.0' }));
  const staged = stageSignedUpdate({
    metadata: signed,
    artifactBytes: artifact,
    stagingDirectory: join(dir, 'staging'),
    options,
  });
  assert.equal(staged.installed, false);
  assert.equal((await readFile(join(installDir, 'package.bin'), 'utf8')), 'old version bytes');
  assert.throws(
    () =>
      stageSignedUpdate({
        metadata: signed,
        artifactBytes: Buffer.from('tampered'),
        stagingDirectory: join(dir, 'staging2'),
        options,
      }),
    /size|digest/,
  );
  const activated = activateStagedUpdate({
    stagingDirectory: join(dir, 'staging'),
    installDirectory: installDir,
    stateFile,
    options,
  });
  assert.equal(activated.activated, true);
  assert.equal(await readFile(join(installDir, 'package.bin'), 'utf8'), 'new version bytes');
  const rolledBack = rollbackActivatedUpdate({ installDirectory: installDir, stateFile });
  assert.equal(rolledBack.rolledBack, true);
  assert.equal(await readFile(join(installDir, 'package.bin'), 'utf8'), 'old version bytes');
  assert.throws(() => rollbackActivatedUpdate({ installDirectory: installDir, stateFile }), /No authorized previous/);
});
