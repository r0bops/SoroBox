import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canonicalHash } from './fixture.js';
import { sealBranch, parseBranch, previewBranch, BRANCH_LIMITS } from './branch.js';
import type { CheckpointBody } from './lab-store.js';
import { ensureFixtures, fixtureBytes, FIXTURE_PATHS } from './playground-test-helpers.js';
import { staticCapabilityMatrix } from './capabilities.js';

function checkpointBody(signed = false): CheckpointBody {
  const actor = { name: 'Alice', address: 'GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7', xlm: '1000' };
  const setup = {
    environment: { id: '22222222-2222-4222-8222-222222222222', name: 'Branch env', actors: [actor], ...(signed ? { signed: true } : {}) },
    artifactId: 'art_' + 'a'.repeat(64),
    file: 'statebox.wasm',
    deployer: 'Alice',
    constructorArgs: [],
  };
  return {
    version: 2,
    worker: { opaque: 'state-snapshot', cells: 3 },
    run: {
      setup,
      entries: [{ step: { id: 'one', kind: 'read', actor: 'Alice', fn: 'get', args: [] }, at: new Date().toISOString(), duration: 1, result: { type: 'u64', value: '0' } }],
      logs: ['branch log'],
      clock: { sequence: 100, timestamp: '1700000000' },
      ledger: 100,
      protocol: 30,
      backend: '0.9.5',
      authorizationMode: signed ? 'verified-signatures' : 'trusted-local',
      revision: 2,
    },
    meta: {
      signed,
      protocol: 30,
      networkPassphrase: 'Test SDF Network ; September 2015',
      runId: 'lab-' + 'a'.repeat(32),
      sequence: 100,
      timestamp: '1700000000',
      steps: 1,
      uncachedReadsReachable: true,
    },
  };
}

test('portable branch seals, validates hashes, rejects secrets and keeps signer requirements explicit', async () => {
  ensureFixtures();
  const bytes = fixtureBytes(FIXTURE_PATHS.statebox);
  const sha = 'aa41fcb44d42e440199645c4f593fe60d2874d9e31370dcaef36f44e0c4ec7f2';
  const body = checkpointBody();
  const branch = sealBranch({
    name: 'Balance 80',
    parentCheckpointId: 'cp-original',
    body,
    checkpointContentHash: canonicalHash(body),
    artifacts: [{ fileName: 'statebox.wasm', sha256: sha, bytes, requiredProtocol: 25 }],
  });
  assert.equal(branch.format, 'sorobox-branch');
  const parsed = parseBranch(branch);
  assert.equal(parsed.name, 'Balance 80');
  const preview = previewBranch(branch);
  assert.equal(preview.compatibility.supported, true);
  assert.equal(preview.rebindRequired, false);
  assert.equal(preview.counts.entries, 1);
  assert.equal(preview.counts.actors, 1);
  assert.match(preview.notes.join(' '), /never included/);

  // Tamper detection covers both manifest content and embedded checkpoint.
  assert.throws(() => parseBranch({ ...branch, name: 'Changed' }), /content hash/);
  const tamperedBody = structuredClone(branch);
  (tamperedBody.checkpoint.body.worker as { cells: number }).cells = 99;
  assert.throws(() => parseBranch(tamperedBody), /content hash/);
  const { contentHash: _oldHash, ...tamperedRest } = tamperedBody;
  tamperedBody.contentHash = canonicalHash(tamperedRest);
  assert.throws(() => parseBranch(tamperedBody), /Embedded checkpoint content hash/);
  // Secret seed forbidden even if hash were recomputed.
  assert.throws(
    () => parseBranch({ ...branch, provenance: { ...branch.provenance, note: 'S' + 'A'.repeat(55) } }),
    /secret keys/,
  );
  // Oversize is refused.
  assert.throws(
    () => parseBranch({ ...branch, description: 'x'.repeat(BRANCH_LIMITS.bytes) }),
    /32 MiB|limit/,
  );
  // Wrong version/network.
  assert.throws(() => parseBranch({ ...branch, version: 99 }), /newer than supported/);
  const wrongNetwork = structuredClone(branch);
  wrongNetwork.source.networkPassphrase = 'Public Global Stellar Network ; September 2015';
  assert.throws(() => parseBranch(wrongNetwork), /content hash/);
});

test('signed branches require explicit rebinding and unsupported profiles fail closed', () => {
  const body = checkpointBody(true);
  const branch = sealBranch({
    name: 'Signed branch',
    parentCheckpointId: 'cp-signed',
    body,
    checkpointContentHash: canonicalHash(body),
    artifacts: [],
  });
  const preview = previewBranch(branch);
  assert.equal(preview.signed, true);
  assert.equal(preview.rebindRequired, true);
  assert.equal(preview.compatibility.supported, true);
  assert.match(preview.notes.join(' '), /rebinding/);
  const { contentHash: _ignored, ...forged } = structuredClone(branch);
  forged.source.signed = false;
  assert.throws(() => parseBranch({ ...forged, contentHash: canonicalHash(forged) }), /disagrees/);
  // Trusted-local matrix cannot restore a signed branch.
  const trustedLocal = previewBranch(branch, { matrix: staticCapabilityMatrix(false) });
  assert.equal(trustedLocal.compatibility.supported, false);
  assert.ok(trustedLocal.compatibility.reasons.some((reason) => /rebind|signature/i.test(reason)));
  // Artifact digest mismatch rejected.
  assert.throws(
    () =>
      sealBranch({
        name: 'Bad digest',
        parentCheckpointId: 'cp-x',
        body,
        checkpointContentHash: canonicalHash(body),
        artifacts: [{ fileName: 'bad.wasm', sha256: 'b'.repeat(64), bytes: Buffer.from('not wasm'), requiredProtocol: 25 }],
      }),
    /digest mismatch/,
  );
});

test('frozen transport requires the exact sealed source and cannot switch to live reads', async () => {
  const { checkpointTransport } = await import('./checkpoint-source.js');
  const { readFile } = await import('node:fs/promises');
  const fixture = JSON.parse(await readFile('web/public/offline-deposits.sorobox.json', 'utf8')).playground.fixtures[0];
  const body = checkpointBody();
  body.meta.uncachedReadsReachable = false;
  assert.throws(() => checkpointTransport(body), /no captured source/);
  body.frozenSource = { kind:'fixture',fixture };
  body.meta.sourceHash = fixture.contentHash;
  assert.equal(checkpointTransport(body).offlineFixture?.contentHash, fixture.contentHash);
  body.meta.uncachedReadsReachable = true;
  assert.throws(() => checkpointTransport(body), /live relay/);
  body.meta.uncachedReadsReachable = false;
  body.meta.sourceHash = '0'.repeat(64);
  assert.throws(() => checkpointTransport(body), /disagree/);
});
