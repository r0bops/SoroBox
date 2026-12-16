import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { assertCompatible, inspectArtifact, type ArtifactInfo } from './artifacts.js';
import { ArtifactCompatibilityError } from './errors.js';

function info(protocol: number): ArtifactInfo {
  return {
    path: '/tmp/fixture.wasm',
    fileName: 'fixture.wasm',
    sha256: 'a'.repeat(64),
    bytes: 100,
    protocol,
    preRelease: 0,
    envMetaRaw: '[]',
  };
}

test('accepts an artifact at the backend protocol ceiling', () => {
  assert.doesNotThrow(() => assertCompatible(info(25), 25, 'soroban-fork 0.9.5'));
});

test('rejects a newer artifact with required/backend protocol and remediation', () => {
  assert.throws(
    () => assertCompatible(info(28), 25, 'soroban-fork 0.9.5'),
    (error: unknown) => {
      assert.ok(error instanceof ArtifactCompatibilityError);
      assert.equal(error.requiredProtocol, 28);
      assert.equal(error.backendProtocol, 25);
      assert.match(error.message, /requires Soroban protocol 28/);
      assert.match(error.message, /Rebuild with soroban-sdk 25\.3\.2/);
      return true;
    },
  );
});

test('inspects the built fixture when setup has run', (t) => {
  const path = resolve(process.cwd(), 'artifacts/checkpoint1/sorobox_statebox.wasm');
  if (!existsSync(path)) {
    t.skip('run npm run setup first');
    return;
  }
  const artifact = inspectArtifact(path);
  assert.equal(artifact.protocol, 25);
  assert.equal(artifact.sha256.length, 64);
});
