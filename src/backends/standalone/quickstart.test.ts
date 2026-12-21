import { test } from 'node:test';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import {
  DEFAULT_STANDALONE_QUALIFICATION,
  StandaloneBackend,
  imageProvenance,
  qualifyStandalone,
} from './quickstart.js';

const goodChecks = {
  immutableDigest: true,
  isolatedNetwork: true,
  readiness: true,
  boundedStartup: true,
  signatureEnforcement: true,
  deterministicTeardown: true,
  admissionParity: true,
};

test('unqualified standalone Quickstart profile stays unselectable and refuses every operation', async () => {
  assert.equal(StandaloneBackend.selectable(), false);
  const backend = new StandaloneBackend(DEFAULT_STANDALONE_QUALIFICATION);
  for (const call of [
    () => backend.start(),
    () => backend.fund('G' + 'A'.repeat(55), '1'),
    () => backend.deploy(Buffer.from('x'), Buffer.alloc(32)),
    () => backend.simulate('C', 'f', []),
    () => backend.apply('C', 'f', []),
    () => backend.inspect(),
    () => backend.dispose(),
  ])
    await assert.rejects(call, /not selectable|unqualified/i);
});

test('qualification requires immutable digest, protocol and every evidence check', () => {
  const unqualified = qualifyStandalone({ imageDigest: 'latest', hostProtocol: 30, checks: goodChecks });
  assert.equal(unqualified.status, 'unqualified');
  assert.match(unqualified.reason, /immutable sha256/);
  const failed = qualifyStandalone({
    imageDigest: 'sha256:' + 'a'.repeat(64),
    hostProtocol: 30,
    checks: { ...goodChecks, signatureEnforcement: false, deterministicTeardown: false },
  });
  assert.equal(failed.status, 'unqualified');
  assert.match(failed.reason, /signatureEnforcement, deterministicTeardown/);
  assert.equal(StandaloneBackend.selectable(failed), false);
  const qualified = qualifyStandalone({
    imageDigest: 'sha256:' + 'a'.repeat(64),
    hostProtocol: 30,
    checks: goodChecks,
  });
  assert.equal(qualified.status, 'qualified');
  assert.equal(StandaloneBackend.selectable(qualified), true);
  assert.deepEqual(imageProvenance('stellar/quickstart@sha256:' + 'b'.repeat(64), Buffer.from('archive')), {
    reference: 'stellar/quickstart@sha256:' + 'b'.repeat(64),
    archiveSha256: createHash('sha256').update('archive').digest('hex'),
    immutableReference: true,
  });
  assert.throws(() => imageProvenance('bad ref with spaces', Buffer.from('x')), /Invalid image reference/);
});
