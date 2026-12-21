#!/usr/bin/env node
// Signed update metadata, protected trust roots, staging, activation and rollback.
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { mkdirSync } from 'node:fs';
import {
  activateStagedUpdate,
  buildReleaseMetadata,
  generateDisposableSigningKey,
  rollbackActivatedUpdate,
  signUpdateManifest,
  stageSignedUpdate,
  verifyUpdateManifest,
} from '../dist/core/updates.js';

const dir = mkdtempSync(join(tmpdir(), 'sorobox-update-smoke-'));
try {
  const artifactPath = join(dir, 'SoroBox-0.2.0.tar.gz');
  const artifact = Buffer.from('smoke release artifact');
  writeFileSync(artifactPath, artifact);
  const key = generateDisposableSigningKey('test-smoke-release');
  const signed = signUpdateManifest(
    buildReleaseMetadata({
      releaseVersion: '0.2.0',
      channel: 'beta',
      platform: 'linux',
      arch: 'x64',
      artifactPath,
      backendVersion: '0.1.0',
      maxProtocol: 30,
      notes: 'Smoke test artifact',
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
    channel: 'beta',
  };
  let productionRejectedTestRoot = false;
  try {
    verifyUpdateManifest(signed, options);
  } catch (error) {
    productionRejectedTestRoot = error.code === 'TEST_TRUST_ROOT_REJECTED';
  }
  if (!productionRejectedTestRoot) throw Error('Production verifier accepted a test trust root.');
  const testOptions = { ...options, allowTestTrustRoots: true };
  verifyUpdateManifest(signed, testOptions);
  const installDir = join(dir, 'install');
  const stateFile = join(dir, 'state.json');
  mkdirSync(installDir, { recursive: true });
  writeFileSync(join(installDir, 'package.bin'), 'previous version');
  writeFileSync(stateFile, JSON.stringify({ currentVersion: '0.1.0' }));
  const staged = stageSignedUpdate({
    metadata: signed,
    artifactBytes: artifact,
    stagingDirectory: join(dir, 'staging'),
    options: testOptions,
  });
  const activated = activateStagedUpdate({
    stagingDirectory: join(dir, 'staging'),
    installDirectory: installDir,
    stateFile,
    options: testOptions,
  });
  const rolledBack = rollbackActivatedUpdate({ installDirectory: installDir, stateFile });
  const summary = {
    format: 'sorobox-update-smoke',
    version: 1,
    disposableTestTrustRoot: true,
    productionRejectedTestTrustRoot: productionRejectedTestRoot,
    signedMetadataVerified: true,
    stagedInstalledFalseBeforeActivation: staged.installed === false,
    activationVersion: activated.version,
    rollbackVersion: rolledBack.version,
    restoredPreviousBytes: readFileSync(join(installDir, 'package.bin'), 'utf8') === 'previous version',
    publication: 'none (local verification only)',
  };
  mkdirSync('artifacts/repro', { recursive: true });
  const path = resolve('artifacts/repro', 'update-' + new Date().toISOString().replace(/[:.]/g, '-') + '.json');
  writeFileSync(path, JSON.stringify({ evidence: path, ...summary }, null, 2));
  console.log(JSON.stringify({ evidence: path, ...summary }, null, 2));
} finally {
  rmSync(dir, { recursive: true, force: true });
}
