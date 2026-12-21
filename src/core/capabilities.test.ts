import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  capabilityMatrix,
  checkRequirements,
  expectedWorkerFeatures,
  staticCapabilityMatrix,
  unknownFeatures,
} from './capabilities.js';

const context = {
  protocol: 30,
  networkPassphrase: 'Test SDF Network ; September 2015',
  networkId: 'd9e4c6b1c5e1c8b8f0ae9a5d7b8f0b5f9a0a4c4e0b8b5c5d6a7e8f9a0b1c2d3',
  backendVersion: '0.9.5',
};

test('handshake capability matrix is versioned and treats unknown features as unavailable', () => {
  const raw = { ...expectedWorkerFeatures(false), futureFeature: { enabled: true } };
  const matrix = capabilityMatrix(raw, context);
  assert.equal(matrix.version, 1);
  assert.equal(matrix.handshakeVersion, 2);
  assert.equal(matrix.host.protocol, 30);
  assert.equal(matrix.stateModes['live-lazy-reads'], true);
  assert.equal(matrix.stateModes['captured-observations'], true);
  assert.equal(matrix.stateModes['restorable-checkpoint'], true);
  assert.equal(matrix.ttl.fidelity, 'metadata_only');
  assert.equal(matrix.ttl.expiryEnforcement, false);
  assert.equal(matrix.tracing.nestedCalls, false);
  assert.equal(matrix.authorization.thresholds, false);
  assert.equal(matrix.authorization.customWalletCredentials, false);
  assert.ok(matrix.unknownFrontendFeatures.includes('futureFeature'));
  assert.deepEqual(unknownFeatures(raw), ['futureFeature', 'futureFeature.enabled']);
});

test('missing handshake fields fail closed instead of assuming support', () => {
  const matrix = capabilityMatrix({ version: 2, signed: false }, context);
  assert.equal(matrix.stateModes['captured-observations'], false);
  assert.equal(matrix.stateModes['restorable-checkpoint'], false);
  assert.equal(matrix.overrides.storage, false);
  assert.equal(matrix.snapshots.durableExportImport, false);
  assert.equal(checkRequirements(matrix, ['state.captured-offline']).supported, false);
  assert.equal(checkRequirements(matrix, ['unknown.feature']).supported, false);
});

test('signed handshake selects verified-signatures and exposes only source admission', () => {
  const matrix = capabilityMatrix(expectedWorkerFeatures(true), context);
  assert.equal(matrix.authorization.selected, 'verified-signatures');
  assert.equal(matrix.admission.coverage, 'source-signature-only');
  assert.deepEqual(matrix.authorization.modes, ['verified-signatures']);
  assert.equal(checkRequirements(matrix, ['auth.verified-signatures']).supported, true);
  assert.equal(checkRequirements(matrix, ['auth.thresholds']).supported, false);
  assert.equal(checkRequirements(matrix, ['tracing.nestedCalls']).supported, false);
  assert.equal(staticCapabilityMatrix(false).overrides.tokenBalance, true);
});

test('credential and signer coverage must match the live worker handshake', () => {
  const raw = expectedWorkerFeatures(true);
  const adm = raw.capabilities!.admission!;
  adm.addressCredentials = adm.customWalletCredentials = true;
  const matrix = capabilityMatrix(raw, context);
  assert.equal(matrix.authorization.contractCredentials, true);
  const requirements = ['auth.addressCredentials', 'auth.customWalletCredentials'];
  assert.equal(checkRequirements(matrix, requirements).supported, true);
  adm.addressCredentials = adm.customWalletCredentials = false;
  adm.multipleSigners = adm.thresholds = true;
  const weighted = capabilityMatrix(raw, context);
  assert.equal(weighted.admission.coverage, 'weighted');
  assert.equal(checkRequirements(weighted, requirements).supported, false);
  assert.equal(checkRequirements(weighted, ['auth.thresholds', 'auth.multipleSigners']).supported, true);
});

test('the active read transport determines reachability even on dual-mode workers', () => {
  for (const signed of [true, false]) {
    const handshake = expectedWorkerFeatures(signed);
    for (const transport of ['live-relay', 'offline-fixture'] as const) {
      const caps = capabilityMatrix(handshake, { ...context, transport });
      assert.equal(caps.snapshots.uncachedReadsCanReachLiveSource, transport === 'live-relay');
      assert.equal(caps.stateModes['captured-observations'], true);
    }
  }
});
