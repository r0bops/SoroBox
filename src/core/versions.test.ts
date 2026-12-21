import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { LabStore } from './lab-store.js';
import { PlaygroundService } from './playground-service.js';
import { Versions } from './versions.js';
import { parseSuite } from './suite.js';
import { ensureFixtures, fixtureBytes, FIXTURE_PATHS, makeTempDir, removeTempDir } from './playground-test-helpers.js';

test('schema v1 migrates transactionally through v6 with a pre-migration backup and rejects future versions', () => {
  const dir = makeTempDir('migrate-v1-');
  try {
    const dbPath = join(dir, 'sessions.sqlite');
    const seed = new DatabaseSync(dbPath);
    seed.exec(`BEGIN;
      CREATE TABLE configs(id TEXT PRIMARY KEY,kind TEXT NOT NULL,body TEXT NOT NULL);
      CREATE TABLE runs(id TEXT PRIMARY KEY,started TEXT NOT NULL, state TEXT NOT NULL, name TEXT NOT NULL,owner INTEGER,body TEXT NOT NULL);
      INSERT INTO configs VALUES('env-1','environment','{"id":"env-1","name":"Legacy","actors":[]}');
      PRAGMA user_version=1;
      COMMIT;`);
    seed.close();
    let store = new LabStore(dir);
    assert.equal(store.configs('environment')[0]?.name, 'Legacy');
    assert.ok(existsSync(join(dir, 'sessions.sqlite.pre-v1.bak')));
    store.close();
    // Second consecutive open is idempotent and preserves data.
    store = new LabStore(dir);
    assert.equal(store.configs('environment')[0]?.name, 'Legacy');
    const db = new DatabaseSync(dbPath);
    assert.equal(Number((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version), 6);
    db.exec('PRAGMA user_version=99');
    db.close();
    assert.throws(() => new LabStore(dir), /Unknown playground schema version/);
  } finally {
    removeTempDir(dir);
  }
});

test('contract versions pin exact digests, deduplicate bytes, move pointers and block referenced deletion', async (t) => {
  ensureFixtures();
  const dir = makeTempDir('versions-');
  const service = new PlaygroundService({ dataDir: dir });
  const store = new LabStore(dir);
  t.after(() => {
    store.close();
    service.close();
    removeTempDir(dir);
  });
  const { artifact } = await service.saveArtifact(fixtureBytes(FIXTURE_PATHS.statebox), 'statebox.wasm');
  const versions = new Versions(service.store, store);
  const created = versions.create('Vault');
  assert.equal(created.revision, 1);
  assert.throws(() => versions.create('vault'), /already exists/);
  const first = versions.registerVersion({ contractId: created.id, artifactId: artifact.id, label: 'v1', provenance: { kind: 'local-upload', source: 'unit test' } });
  assert.equal(first.created, true);
  assert.equal(first.contract.currentVersionId, first.version.id);
  assert.equal(first.contract.baselineVersionId, null);
  const duplicate = versions.registerVersion({ contractId: created.id, artifactId: artifact.id, provenance: { kind: 'local-upload', source: 'second import' } });
  assert.equal(duplicate.created, false);
  assert.equal(duplicate.version.id, first.version.id);
  assert.equal(duplicate.provenanceRecorded, true);
  assert.equal(versions.list()[0]?.versions.length, 1);
  const pointer = versions.setPointer({ contractId: created.id, pointer: 'baseline', versionId: first.version.id });
  assert.equal(pointer.contract.baselineVersionId, first.version.id);
  assert.throws(
    () => versions.setPointer({ contractId: created.id, pointer: 'current', versionId: first.version.id, expectedRevision: 1 }),
    /changed/,
  );
  assert.throws(() => versions.removeVersion(first.version.id), /pointer|referenced/i);
  // A second artifact becomes a new contract version with a distinct fingerprint.
  const { artifact: other } = await service.saveArtifact(fixtureBytes(FIXTURE_PATHS.playgroundEdge), 'edge.wasm');
  const second = versions.registerVersion({ contractId: created.id, artifactId: other.id, label: 'v2' });
  assert.equal(second.created, true);
  assert.notEqual(second.version.abiFingerprint, first.version.abiFingerprint);
  const comparison = versions.compare({ versionA: first.version.id, versionB: second.version.id });
  assert.equal(comparison.classification, 'breaking');
  // Cross-contract pointers reject.
  const another = versions.create('Other');
  assert.throws(() => versions.setPointer({ contractId: another.id, pointer: 'current', versionId: first.version.id }), /does not belong/);
  // Artifact removal is blocked while a version pins it (Lab checks store.references).
  assert.equal(store.references(artifact.id), true);
  assert.equal(store.references('art_' + 'f'.repeat(64)), false);
});

test('legacy artifacts migrate into stable logical versions once and suites persist revisions', async (t) => {
  ensureFixtures();
  const dir = makeTempDir('versions-legacy-');
  const service = new PlaygroundService({ dataDir: dir });
  const store = new LabStore(dir);
  t.after(() => {
    store.close();
    service.close();
    removeTempDir(dir);
  });
  await service.saveArtifact(fixtureBytes(FIXTURE_PATHS.statebox), 'counter.wasm');
  const versions = new Versions(service.store, store);
  const migrated = versions.migrateLegacy();
  assert.equal(migrated.migratedVersions, 1);
  assert.equal(versions.migrateLegacy().migratedVersions, 0);
  const contract = versions.list()[0]!;
  assert.equal(contract.versions.length, 1);
  const suite = parseSuite({
    format: 'sorobox-suite',
    version: 1,
    id: 'suite-one',
    revision: 1,
    name: 'Suite one',
    entries: [
      {
        id: 'deposit',
        scenario: { id: randomUUID(), revision: 1 },
        bindings: [],
        cases: [{ id: 'one', values: {} }],
      },
    ],
  });
  const hash = 'b'.repeat(64);
  assert.equal(store.saveSuiteRevision(suite, hash).revision, 1);
  assert.equal(store.saveSuiteRevision(suite, hash).revision, 1);
  assert.throws(() => store.saveSuiteRevision(suite, 'c'.repeat(64)), /already exists/);
  assert.equal(store.getSuite(suite.id, 1)?.name, 'Suite one');
  const job = {
    id: 'job-' + randomUUID(),
    suiteId: suite.id,
    suiteRevision: 1,
    suiteHash: hash,
    requestId: randomUUID(),
    status: 'running' as const,
    totalCases: 1,
    counts: { passed: 0, failed: 0, invalid: 0, blocked: 0, interrupted: 0, cancelled: 0, skipped: 0 },
    cases: [{ entryId: 'deposit', caseId: 'one', key: 'deposit/one', state: 'skipped' as const }],
    planDigest: 'd'.repeat(64),
    revision: 1,
    startedAt: new Date().toISOString(),
    attempt: 1,
  };
  store.saveSuiteJob(job);
  const interrupted = store.interruptRunningSuiteJobs();
  assert.equal(interrupted.length, 1);
  assert.equal(store.getSuiteJob(job.id)?.status, 'interrupted');
  assert.equal(store.getSuiteJob(job.id)?.counts.interrupted, 1);
});
