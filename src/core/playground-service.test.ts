import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, symlinkSync, unlinkSync, statSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { PlaygroundError } from './playground-errors.js';
import { inspectWasmBytes } from './playground-inspect.js';
import { PlaygroundService } from './playground-service.js';
import { sanitizeDisplayFileName } from './playground-store.js';
import {
  ensureFixtures,
  brokenCode,
  FIXTURE_PATHS,
  fixtureBytes,
  makeTempDir,
  removeTempDir,
  stripCustomSection,
} from './playground-test-helpers.js';
import { PLAYGROUND_MAX_BYTES } from './playground-types.js';

const expectedHashes = {
  statebox: 'aa41fcb44d42e440199645c4f593fe60d2874d9e31370dcaef36f44e0c4ec7f2',
  protocol28: '3a9180bc8ea351bdae44cb23a730cd9bb76777d4d1dec3503219e3c957f55495',
  isAbove: 'dd6db049ee13469610c4f7dc97fd6c4f6c08000d74105b3e2139af78de486430',
  playgroundEdge: 'cadcc3e1b39004825278e430dbefec46be974b3638dfd03cc91c369ea0d15796',
} as const;

function tempWorkspace(t: { after: (fn: () => void) => void }) {
  ensureFixtures();
  const root = makeTempDir('sorobox-playground-test-');
  const dataDir = join(root, 'data');
  const tempRoot = join(root, 'tmp');
  mkdirSync(tempRoot, { recursive: true });
  t.after(() => removeTempDir(root));
  return { root, dataDir, tempRoot };
}

function expectError(error: unknown, code: string): PlaygroundError {
  assert.ok(error instanceof PlaygroundError);
  assert.equal(error.code, code);
  return error;
}

test('inspects real Statebox and independent fixtures without executing them', async (t) => {
  const { tempRoot } = tempWorkspace(t);
  const statebox = await inspectWasmBytes(fixtureBytes(FIXTURE_PATHS.statebox), { tempRoot });
  assert.equal(statebox.sha256, expectedHashes.statebox);
  assert.equal(statebox.sizeBytes, 2111);
  assert.equal(statebox.requiredProtocol, 25);
  assert.equal(statebox.compatibility, 'compatible');
  assert.deepEqual(
    statebox.spec.functions.map((fn) => fn.signature),
    ['add(delta: u64) -> u64', 'get() -> u64', 'set(value: u64) -> void'],
  );
  assert.equal(statebox.spec.constructor.present, false);
  assert.equal(statebox.spec.status, 'ready');
  assert.deepEqual(readdirSync(tempRoot), []);

  const isAbove = await inspectWasmBytes(fixtureBytes(FIXTURE_PATHS.isAbove), { tempRoot });
  assert.equal(isAbove.sha256, expectedHashes.isAbove);
  assert.deepEqual(
    isAbove.spec.functions.map((fn) => fn.signature),
    ['is_above(value: i64, limit: i64) -> bool'],
  );
  assert.equal(isAbove.spec.functions[0]?.callable, true);

  const edge = await inspectWasmBytes(fixtureBytes(FIXTURE_PATHS.playgroundEdge), { tempRoot });
  assert.equal(edge.sha256, expectedHashes.playgroundEdge);
  assert.equal(edge.spec.status, 'ready');
  assert.equal(edge.spec.constructor.present, true);
  assert.equal(edge.spec.constructor.supported, true);
  assert.equal(edge.spec.deployment.ready, true);
  const echo = edge.spec.functions.find((fn) => fn.name === 'echo');
  assert.equal(echo?.callable, true);
  assert.equal(edge.spec.functions.find((fn) => fn.name === 'echo')?.signature, 'echo(data: bytes) -> bytes');
  const ping = edge.spec.functions.find((fn) => fn.name === 'ping');
  assert.equal(ping?.callable, true);
  assert.deepEqual(readdirSync(tempRoot), []);
});

test('rejects incompatible protocol, malformed, missing-spec and oversizedWASM without leftovers', async (t) => {
  const { tempRoot } = tempWorkspace(t);
  await assert.rejects(
    () => inspectWasmBytes(fixtureBytes(FIXTURE_PATHS.protocol28), { tempRoot, backendCeiling: 25 }),
    (error: unknown) => {
      const failure = expectError(error, 'UNSUPPORTED_PROTOCOL');
      assert.equal(failure.status, 422);
      assert.equal(failure.details?.requiredProtocol, 28);
      assert.equal(failure.details?.backendProtocol, 25);
      assert.match(failure.message, /Protocol 28/);
      assert.match(failure.message, /Protocol 25/);
      assert.match(failure.recovery, /Rebuild for Protocol 25/);
      return true;
    },
  );
  await assert.rejects(
    () => inspectWasmBytes(Buffer.from('not a wasm module'), { tempRoot }),
    (error: unknown) => {
      const failure = expectError(error, 'INVALID_ARTIFACT');
      assert.match(failure.message, /valid compiled WASM/);
      return true;
    },
  );
  await assert.rejects(
    () => inspectWasmBytes(Buffer.from('\0asm\x01\0\0\0', 'latin1'), { tempRoot }),
    (error: unknown) => {
      const failure = expectError(error, 'INVALID_ARTIFACT');
      assert.match(failure.message, /metadata/);
      return true;
    },
  );
  const missingSpec = stripCustomSection(fixtureBytes(FIXTURE_PATHS.statebox), 'contractspecv0');
  await assert.rejects(
    () => inspectWasmBytes(missingSpec, { tempRoot }),
    (error: unknown) => {
      const failure = expectError(error, 'INVALID_ARTIFACT');
      assert.match(failure.message, /interface spec/);
      return true;
    },
  );
  await assert.rejects(
    () => inspectWasmBytes(Buffer.alloc(PLAYGROUND_MAX_BYTES + 1), { tempRoot }),
    (error: unknown) => {
      const failure = expectError(error, 'ARTIFACT_TOO_LARGE');
      assert.equal(failure.status, 413);
      return true;
    },
  );
  assert.deepEqual(readdirSync(tempRoot), []);
});

test('persists deduplicated digest-addressed artifacts across service restarts', async (t) => {
  const { dataDir, tempRoot } = tempWorkspace(t);
  const stateboxBytes = fixtureBytes(FIXTURE_PATHS.statebox);
  const isAboveBytes = fixtureBytes(FIXTURE_PATHS.isAbove);
  const edgeBytes = fixtureBytes(FIXTURE_PATHS.playgroundEdge);
  const service = new PlaygroundService({ dataDir, tempRoot });
  let stateboxId = '';
  try {
    const first = await service.saveArtifact(stateboxBytes, 'sorobox_statebox.wasm');
    assert.equal(first.created, true);
    stateboxId = first.artifact.id;
    assert.equal(first.artifact.id, `art_${expectedHashes.statebox}`);
    assert.equal(first.artifact.fileName, 'sorobox_statebox.wasm');
    assert.equal(first.artifact.sizeBytes, 2111);
    assert.equal(first.artifact.requiredProtocol, 25);
    assert.equal(first.artifact.backendCeiling, 30);
    assert.equal(first.artifact.compatibility, 'compatible');
    assert.equal(first.artifact.status, 'ready');
    assert.equal(first.artifact.statusLabel, 'Ready for deployment');
    assert.equal(first.artifact.deployment.ready, true);
    assert.equal(first.artifact.storedBytesVerified, true);
    assert.equal(first.artifact.functions.length, 3);
    assert.ok(existsSync(join(service.store.wasmDir, `${expectedHashes.statebox}.wasm`)));
    assert.deepEqual(readdirSync(tempRoot), []);

    const duplicate = await service.saveArtifact(stateboxBytes, 'renamed.wasm');
    assert.equal(duplicate.created, false);
    assert.equal(duplicate.artifact.id, first.artifact.id);
    assert.equal(duplicate.artifact.fileName, 'sorobox_statebox.wasm');

    const sameNameDifferentBytes = await service.saveArtifact(isAboveBytes, 'sorobox_statebox.wasm');
    assert.equal(sameNameDifferentBytes.created, true);
    assert.notEqual(sameNameDifferentBytes.artifact.id, first.artifact.id);
    assert.equal(sameNameDifferentBytes.artifact.fileName, 'sorobox_statebox.wasm');

    const edge = await service.saveArtifact(edgeBytes, 'playground_edge.wasm');
    assert.equal(edge.created, true);
    assert.equal(edge.artifact.status, 'ready');
    assert.equal(edge.artifact.deployment.ready, true);
    assert.equal(edge.artifact.deployment.reason, undefined);
    assert.equal(service.list().artifacts.length, 3);

    const traversal = await service.saveArtifact(fixtureBytes(FIXTURE_PATHS.isAbove), '../../outside.wasm');
    assert.equal(traversal.created, false);
    assert.equal(traversal.artifact.fileName, 'sorobox_statebox.wasm');
    assert.equal(sanitizeDisplayFileName('../../outside.wasm'), 'outside.wasm');
    assert.equal(sanitizeDisplayFileName('folder\\nested\\statebox.wasm'), 'statebox.wasm');
    assert.equal(sanitizeDisplayFileName('\u0000'), 'contract.wasm');
    assert.equal(existsSync(join(dataDir, 'outside.wasm')), false);
    assert.equal(existsSync(join(dataDir, '..', 'outside.wasm')), false);
  } finally {
    service.close();
  }

  const database = new DatabaseSync(join(dataDir, 'playground.sqlite'));
  try {
    const migrations = database
      .prepare('SELECT version FROM schema_migrations ORDER BY version')
      .all() as unknown as Array<{ version: number }>;
    assert.deepEqual(
      migrations.map((row) => row.version),
      [1],
    );
  } finally {
    database.close();
  }

  const reopened = new PlaygroundService({ dataDir, tempRoot });
  try {
    const reopenedList = reopened.list();
    assert.equal(reopenedList.artifacts.length, 3);
    const artifact = reopened.get(stateboxId);
    assert.equal(artifact.sha256, expectedHashes.statebox);
    assert.equal(artifact.fileName, 'sorobox_statebox.wasm');
    assert.equal(artifact.sizeBytes, 2111);
    assert.deepEqual(artifact.signatures, [
      'add(delta: u64) -> u64',
      'get() -> u64',
      'set(value: u64) -> void',
    ]);
    assert.equal(artifact.storedBytesVerified, true);
    assert.deepEqual(
      artifact.functions.map((fn) => fn.name),
      ['add', 'get', 'set'],
    );
    const stored = reopened.store.getArtifactWithBytes(stateboxId);
    assert.equal(createHash('sha256').update(stored.bytes).digest('hex'), expectedHashes.statebox);
    assert.equal(stored.bytes.length, 2111);
  } finally {
    reopened.close();
  }
});

test('rejections leave no artifact record, stored bytes or temporary files', async (t) => {
  const { dataDir, tempRoot } = tempWorkspace(t);
  const service = new PlaygroundService({ dataDir, tempRoot, backendCeiling: 25 });
  t.after(() => service.close());
  const statebox = await service.saveArtifact(fixtureBytes(FIXTURE_PATHS.statebox), 'statebox.wasm');
  assert.equal(service.list().artifacts.length, 1);
  const wasmFilesBefore = readdirSync(service.store.wasmDir).sort();

  await assert.rejects(
    () => service.saveArtifact(fixtureBytes(FIXTURE_PATHS.protocol28), 'protocol28.wasm'),
    (error: unknown) => expectError(error, 'UNSUPPORTED_PROTOCOL').details?.requiredProtocol === 28,
  );
  await assert.rejects(
    () => service.saveArtifact(Buffer.from('bad wasm'), 'bad.wasm'),
    (error: unknown) => expectError(error, 'INVALID_ARTIFACT').code === 'INVALID_ARTIFACT',
  );
  await assert.rejects(
    () =>
      service.saveArtifact(
        stripCustomSection(fixtureBytes(FIXTURE_PATHS.statebox), 'contractspecv0'),
        'missing-spec.wasm',
      ),
    (error: unknown) => expectError(error, 'INVALID_ARTIFACT').code === 'INVALID_ARTIFACT',
  );
  await assert.rejects(
    () => service.saveArtifact(Buffer.alloc(PLAYGROUND_MAX_BYTES + 1), 'oversized.wasm'),
    (error: unknown) => expectError(error, 'ARTIFACT_TOO_LARGE').code === 'ARTIFACT_TOO_LARGE',
  );

  assert.equal(service.list().artifacts.length, 1);
  assert.equal(service.list().artifacts[0]?.id, statebox.artifact.id);
  assert.deepEqual(readdirSync(service.store.wasmDir).sort(), wasmFilesBefore);
  assert.equal(existsSync(join(service.store.wasmDir, `${expectedHashes.protocol28}.wasm`)), false);
  assert.deepEqual(readdirSync(tempRoot), []);
});

test('detects stored bytes that no longer match persisted metadata', async (t) => {
  const { dataDir, tempRoot } = tempWorkspace(t);
  const service = new PlaygroundService({ dataDir, tempRoot });
  t.after(() => service.close());
  const saved = await service.saveArtifact(fixtureBytes(FIXTURE_PATHS.statebox), 'statebox.wasm');
  const storedPath = join(service.store.wasmDir, `${saved.artifact.sha256}.wasm`);
  writeFileSync(storedPath, Buffer.from('tampered bytes'));

  const listed = service.list().artifacts;
  assert.equal(listed.length, 1);
  assert.equal(listed[0]?.storedBytesVerified, false);
  assert.equal(listed[0]?.status, 'invalid_artifact');
  assert.equal(listed[0]?.deployment.ready, false);
  assert.throws(
    () => service.get(saved.artifact.id),
    (error: unknown) => expectError(error, 'ARTIFACT_CORRUPT').status === 500,
  );

  const repaired = await service.saveArtifact(fixtureBytes(FIXTURE_PATHS.statebox), 'statebox.wasm');
  assert.equal(repaired.created, false);
  assert.equal(repaired.artifact.storedBytesVerified, true);
  assert.equal(service.get(saved.artifact.id).sha256, expectedHashes.statebox);
  assert.equal(createHash('sha256').update(readFileSync(storedPath)).digest('hex'), expectedHashes.statebox);
});

test('rejects invalid function bodies even with readable Soroban metadata', async (t) => {
  const { dataDir, tempRoot } = tempWorkspace(t);
  const service = new PlaygroundService({ dataDir, tempRoot });
  t.after(() => service.close());
  await assert.rejects(
    service.saveArtifact(brokenCode(fixtureBytes(FIXTURE_PATHS.statebox)), 'invalid.wasm'),
    (error: unknown) => expectError(error, 'INVALID_ARTIFACT').status === 422,
  );
  assert.equal(service.list().artifacts.length, 0);
  assert.deepEqual(readdirSync(service.store.wasmDir), []);
  assert.deepEqual(readdirSync(tempRoot), []);
});

test('catalog refuses linked files, repairs damaged specs and keeps database permissions private', async (t) => {
  const { dataDir, tempRoot } = tempWorkspace(t);
  const service = new PlaygroundService({ dataDir, tempRoot });
  const bytes = fixtureBytes(FIXTURE_PATHS.statebox);
  const { artifact } = await service.saveArtifact(bytes, 'statebox.wasm');
  assert.equal(statSync(service.store.dbPath).mode & 0o077, 0);
  const file = join(service.store.wasmDir, artifact.sha256 + '.wasm');
  const copy = join(tempRoot, 'copy.wasm');
  writeFileSync(copy, bytes);
  unlinkSync(file);
  symlinkSync(copy, file);
  assert.equal(service.list().artifacts[0]?.storedBytesVerified, false);
  assert.throws(() => service.store.getArtifactWithBytes(artifact.id), /verification/);
  await service.saveArtifact(bytes, 'statebox.wasm');
  assert.deepEqual(readFileSync(copy), bytes);
  const db = new DatabaseSync(service.store.dbPath);
  db.prepare('UPDATE artifacts SET spec_json=? WHERE id=?').run('{broken', artifact.id);
  db.close();
  assert.equal(service.list().artifacts[0]?.deployment.ready, false);
  assert.throws(() => service.get(artifact.id), /verification/);
  service.close();
  const reopened = new PlaygroundService({ dataDir, tempRoot });
  t.after(() => reopened.close());
  await reopened.ready;
  assert.deepEqual(reopened.get(artifact.id).signatures, artifact.signatures);
});

test('inspection capacity recovers after invalid uploads', async (t) => {
  const service = new PlaygroundService(tempWorkspace(t));
  t.after(() => service.close());
  const invalid = Buffer.from('invalid');
  const attempts = await Promise.allSettled(Array.from({ length: 5 }, () => service.saveArtifact(invalid, 'bad.wasm')));
  assert(attempts.some(item => item.status === 'rejected' && item.reason.status === 429));
  await assert.rejects(service.saveArtifact(invalid, 'bad.wasm'), (error: unknown) => expectError(error, 'INVALID_ARTIFACT').status === 422);
});
