import { createHash } from 'node:crypto';
import { parseFixture } from './fixture.js';
import { ownerAlive } from './lab-recovery.js';
import type { DatabaseSync } from 'node:sqlite';
import { privateDatabase } from './private-database.js';
import { join } from 'node:path';
import { existsSync } from 'node:fs';
import type { CheckpointMeta, Environment, Scenario, LabRun, Summary } from './lab-types.js';
import type {
  ContractRecord,
  ContractVersionRecord,
} from './revisions.js';
import type { SuiteDefinition, SuiteJob } from './suite.js';
import { check } from './lab-values.js';
import { collectionDiff, hashCollection, parseCollection } from './collections.js';
import type { CollectionDefinition, InstalledCollection } from './collection-types.js';

export interface CheckpointLimits {
  maxCheckpoints: number;
  maxTotalBytes: number;
}

export interface CheckpointBody {
  frozenSource?: import('./checkpoint-source.js').FrozenSource;
  version: 2;
  worker: unknown;
  run: {
    setup: LabRun['setup'];
    scenario?: Scenario;
    deployments?: LabRun['deployments'];
    deployment?: LabRun['deployment'];
    uploads?: LabRun['uploads'];
    entries: LabRun['entries'];
    logs: string[];
    lastAdvance?: LabRun['lastAdvance'];
    overrides?: LabRun['overrides'];
    clock?: LabRun['clock'];
    ledger?: number;
    protocol?: number;
    backend?: string;
    authorizationMode?: string;
    revision?: number;
  };
  meta: {
    signed: boolean;
    protocol: number;
    networkPassphrase: string;
    runId: string;
    sequence: number;
    timestamp: string;
    steps: number;
    sourceHash?: string;
    uncachedReadsReachable?: boolean;
  };
}

export interface FixtureRecordSummary {
  id: string;
  hash: string;
  name: string;
  created: string;
  observations: number;
}

const DEFAULT_CHECKPOINT_LIMITS: CheckpointLimits = {
  maxCheckpoints: 20,
  maxTotalBytes: 64 * 1024 * 1024,
};

function sha256(value: string) {
  return createHash('sha256').update(value).digest('hex');
}

export class LabStore {
  private db: DatabaseSync;
  private limits: CheckpointLimits;
  readonly dataDir: string;
  constructor(root: string, limits: Partial<CheckpointLimits> = {}) {
    this.dataDir = root;
    const path = join(root, 'sessions.sqlite');
    this.db = privateDatabase(path);
    this.limits = { ...DEFAULT_CHECKPOINT_LIMITS, ...limits };
    this.db.exec('PRAGMA busy_timeout=5000');
    const version = Number(this.db.prepare('PRAGMA user_version').get()?.user_version);
    if (version === 0)
      this.db.exec(`BEGIN;
 CREATE TABLE configs(id TEXT PRIMARY KEY,kind TEXT NOT NULL,body TEXT NOT NULL);
 CREATE TABLE runs(id TEXT PRIMARY KEY,started TEXT NOT NULL, state TEXT NOT NULL, name TEXT NOT NULL,owner INTEGER,body TEXT NOT NULL);
 PRAGMA user_version=1;
 COMMIT;`);
    const current = Number(this.db.prepare('PRAGMA user_version').get()?.user_version);
    if (current > 6) throw Error('Unknown playground schema version');
    if (current > 0 && current < 6) {
      // Transactional upgrade keeps a validated pre-migration copy of the
      // SQLite store before switching writers to the newer schema.
      const backup = `${path}.pre-v${current}.bak`;
      if (!existsSync(backup))
        this.db.exec(`VACUUM INTO '${backup.replace(/'/g, "''")}'`);
    }
    let upgraded = current;
    if (upgraded === 1) {
      // v1 -> v2: durable checkpoints and immutable imported/captured fixtures.
      this.db.exec(`BEGIN;
 CREATE TABLE IF NOT EXISTS checkpoints(
   id TEXT PRIMARY KEY,
   name TEXT NOT NULL,
   created TEXT NOT NULL,
   parent_id TEXT,
   content_hash TEXT NOT NULL,
   body TEXT NOT NULL
 );
 CREATE TABLE IF NOT EXISTS fixtures(
   id TEXT PRIMARY KEY,
   hash TEXT NOT NULL UNIQUE,
   name TEXT NOT NULL,
   created TEXT NOT NULL,
   body TEXT NOT NULL
 );
 PRAGMA user_version=2;
 COMMIT;`);
      upgraded = 2;
    }
    if (upgraded === 2) {
      // v2 -> v3: installed integration collections.
      this.db.exec(`BEGIN;
 CREATE TABLE IF NOT EXISTS collections(
   collection_id TEXT PRIMARY KEY,
   collection_version TEXT NOT NULL,
   body TEXT NOT NULL,
   source_hash TEXT NOT NULL,
   edited INTEGER NOT NULL DEFAULT 0,
   installed_at TEXT NOT NULL
 );
 PRAGMA user_version=3;
 COMMIT;`);
      upgraded = 3;
    }
    if (upgraded === 3) {
      // v3 -> v4: immutable observation records (for example live Reflector quotes).
      this.db.exec(`BEGIN;
 CREATE TABLE IF NOT EXISTS observations(
   id TEXT PRIMARY KEY,
   kind TEXT NOT NULL,
   hash TEXT NOT NULL UNIQUE,
   observed_at TEXT NOT NULL,
   body TEXT NOT NULL
 );
 PRAGMA user_version=4;
 COMMIT;`);
      upgraded = 4;
    }
    if (upgraded === 4) {
      // v4 -> v5: versioned contracts, test suites/jobs, collection history,
      // and imported debug bundles. Existing rows are never cleared.
      this.db.exec(`BEGIN IMMEDIATE;
 CREATE TABLE IF NOT EXISTS contracts(
   id TEXT PRIMARY KEY,
   name TEXT NOT NULL,
   archived INTEGER NOT NULL DEFAULT 0,
   revision INTEGER NOT NULL,
   body TEXT NOT NULL
 );
 CREATE TABLE IF NOT EXISTS contract_versions(
   id TEXT PRIMARY KEY,
   contract_id TEXT NOT NULL,
   artifact_id TEXT NOT NULL,
   sha256 TEXT NOT NULL,
   body TEXT NOT NULL,
   created TEXT NOT NULL,
   UNIQUE(contract_id, sha256)
 );
 CREATE TABLE IF NOT EXISTS suites(
   id TEXT PRIMARY KEY,
   revision INTEGER NOT NULL,
   hash TEXT NOT NULL,
   body TEXT NOT NULL,
   updated TEXT NOT NULL
 );
 CREATE TABLE IF NOT EXISTS suite_revisions(
   suite_id TEXT NOT NULL,
   revision INTEGER NOT NULL,
   hash TEXT NOT NULL,
   body TEXT NOT NULL,
   updated TEXT NOT NULL,
   PRIMARY KEY(suite_id, revision)
 );
 CREATE TABLE IF NOT EXISTS suite_jobs(
   id TEXT PRIMARY KEY,
   suite_id TEXT NOT NULL,
   suite_revision INTEGER NOT NULL,
   status TEXT NOT NULL,
   body TEXT NOT NULL,
   created TEXT NOT NULL,
   updated TEXT NOT NULL
 );
 CREATE TABLE IF NOT EXISTS collection_history(
   collection_id TEXT NOT NULL,
   seq INTEGER NOT NULL,
   body TEXT NOT NULL,
   installed_at TEXT NOT NULL,
   PRIMARY KEY(collection_id, seq)
 );
 CREATE TABLE IF NOT EXISTS debug_bundles(
   id TEXT PRIMARY KEY,
   content_hash TEXT NOT NULL,
   mode TEXT NOT NULL,
   body TEXT NOT NULL,
   created TEXT NOT NULL
 );
 PRAGMA user_version=5;
 COMMIT;`);
      upgraded = 5;
    }
    if (upgraded === 5) {
      // v5 -> v6: immutable scenario revisions pinned by suites and reports.
      this.db.exec(`BEGIN IMMEDIATE;
 CREATE TABLE IF NOT EXISTS scenario_revisions(
   scenario_id TEXT NOT NULL,
   revision INTEGER NOT NULL,
   body TEXT NOT NULL,
   created TEXT NOT NULL,
   PRIMARY KEY(scenario_id, revision)
 );
 PRAGMA user_version=6;
 COMMIT;`);
      upgraded = 6;
    }
    if (upgraded !== 6) {
      throw Error('Unknown playground schema version');
    }
  }
  // Only synchronous record writes belong in this transaction. WASM inspection
  // finishes before it starts, so no other request can join the savepoint.
  importBundleRecords<T>(save: () => T): T {
    this.db.exec('SAVEPOINT import_bundle');
    try {
      const result = save();
      this.db.exec('RELEASE import_bundle');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK TO import_bundle; RELEASE import_bundle');
      throw error;
    }
  }
  saveScenarioRevision(scenario: Scenario) {
    const created = new Date().toISOString();
    this.db
      .prepare('INSERT OR IGNORE INTO scenario_revisions(scenario_id,revision,body,created) VALUES(?,?,?,?)')
      .run(scenario.id, scenario.version, JSON.stringify(scenario), created);
  }
  getScenarioRevision(id: string, revision: number): Scenario | undefined {
    const row = this.db
      .prepare('SELECT body FROM scenario_revisions WHERE scenario_id=? AND revision=?')
      .get(id, revision);
    if (row) return JSON.parse(String(row.body)) as Scenario;
    const current = this.config<Scenario>('scenario', id);
    return current && current.version === revision ? current : undefined;
  }
  listScenarioRevisions(id: string): Scenario[] {
    return this.db
      .prepare('SELECT body FROM scenario_revisions WHERE scenario_id=? ORDER BY revision')
      .all(id)
      .map((row) => JSON.parse(String(row.body)) as Scenario);
  }
  close() {
    this.db.close();
  }
  configs<T extends Environment | Scenario>(kind: 'environment' | 'scenario'): T[] {
    return this.db
      .prepare('SELECT body FROM configs WHERE kind=? ORDER BY rowid DESC')
      .all(kind)
      .map((row) => JSON.parse(String(row.body)));
  }
  config<T extends Environment | Scenario>(kind: 'environment' | 'scenario', id: string): T | undefined {
    const row = this.db.prepare('SELECT body FROM configs WHERE kind=? AND id=?').get(kind, id);
    return row ? JSON.parse(String(row.body)) : undefined;
  }
  save(kind: 'environment' | 'scenario', data: Environment | Scenario) {
    this.db.prepare('INSERT OR REPLACE INTO configs VALUES(?,?,?)').run(data.id, kind, JSON.stringify(data));
  }
  write(run: LabRun) {
    const owner = run.finished && run.cleanup === 'Complete' ? null : process.pid;
    this.db
      .prepare(
        `INSERT INTO runs VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
 state=excluded.state,owner=excluded.owner,body=excluded.body WHERE runs.owner IS NOT NULL`,
      )
      .run(run.id, run.started, run.state, run.name, owner, JSON.stringify(run));
  }
  pinRunCapture(runId: string, fixtureId: string, hash: string) {
    // Completed evidence is immutable. Only attach the validated capture pointer.
    const updated = this.db.prepare(`UPDATE runs SET body=json_set(body,
      '$.origin.fixtureId', ?, '$.origin.fixtureHash', ?)
      WHERE id=? AND owner IS NULL AND json_extract(body, '$.origin.mode')='live-lazy-reads'`)
      .run(fixtureId, hash, runId);
    check(updated.changes === 1, 'Capture requires a completed live run.');
  }
  read(id: string): LabRun | undefined {
    const row = this.db.prepare('SELECT body FROM runs WHERE id=?').get(id);
    return row ? JSON.parse(String(row.body)) : undefined;
  }
  references(id: string) {
    if (id.startsWith('art_') && this.db.prepare("SELECT 1 FROM configs WHERE kind='environment' AND instr(body,?)>0 LIMIT 1").get(id)) return true;
    for (const { suite } of this.listSuites()) for (const { scenario } of suite.entries) {
      const pinned = this.getScenarioRevision(scenario.id, scenario.revision);
      if (pinned && JSON.stringify(pinned.setup).includes(id)) return true;
    }
    return !!(
      this.db.prepare("SELECT 1 FROM configs WHERE kind='scenario' AND instr(body,?)>0 LIMIT 1").get(id) ||
      this.db.prepare('SELECT 1 FROM runs WHERE instr(body,?)>0 LIMIT 1').get(id) ||
      this.db.prepare('SELECT 1 FROM contract_versions WHERE artifact_id=? LIMIT 1').get(id) ||
      this.db.prepare("SELECT 1 FROM suites WHERE instr(body,?)>0 LIMIT 1").get(id)
    );
  }
  remove(kind: 'run' | 'scenario' | 'environment', id: string) {
    return kind === 'run'
      ? this.db.prepare('DELETE FROM runs WHERE id=? AND owner IS NULL').run(id).changes === 1
      : this.db.prepare('DELETE FROM configs WHERE kind=? AND id=?').run(kind, id).changes === 1;
  }
  tracked() {
    return new Set(
      this.db
        .prepare('SELECT id FROM runs WHERE owner IS NOT NULL')
        .all()
        .map((row) => String(row.id)),
    );
  }
  abandoned(): LabRun[] {
    const rows = this.db.prepare('SELECT owner,body FROM runs WHERE owner IS NOT NULL').all();
    return rows.filter((row) => !ownerAlive(Number(row.owner))).map((row) => JSON.parse(String(row.body)));
  }
  history(): Summary[] {
    return this.db
      .prepare('SELECT id,name,state,started FROM runs ORDER BY started DESC')
      .all() as unknown as Summary[];
  }

  // --- Durable checkpoints (immutable parent records) ---
  saveCheckpoint(input: {
    id: string;
    name: string;
    parentCheckpointId?: string;
    body: CheckpointBody;
  }): CheckpointMeta {
    check(/^cp-[a-z0-9-]{8,64}$/.test(input.id), 'Invalid checkpoint identifier.');
    check(input.name.length > 0 && input.name.length <= 80, 'Checkpoint names are limited to 80 characters.');
    check(
      !this.db.prepare('SELECT 1 FROM checkpoints WHERE id=?').get(input.id),
      'Checkpoint ID already exists.',
      'CONFLICT',
    );
    const serialized = JSON.stringify(input.body);
    const existing = this.db.prepare('SELECT COUNT(*) AS count FROM checkpoints').get();
    const count = Number(existing?.count ?? 0);
    check(
      count < this.limits.maxCheckpoints,
      `Checkpoint quota reached (${this.limits.maxCheckpoints} per project). Delete an unreferenced checkpoint or start a new project.`,
      'QUOTA_EXCEEDED',
    );
    const sizes = this.db.prepare('SELECT body FROM checkpoints').all();
    const total = sizes.reduce((sum, row) => sum + Buffer.byteLength(String(row.body)), 0);
    check(
      total + Buffer.byteLength(serialized) <= this.limits.maxTotalBytes,
      'Checkpoint storage quota reached. Delete an unreferenced checkpoint or branch into a new project.',
      'QUOTA_EXCEEDED',
    );
    const contentHash = sha256(serialized);
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db
        .prepare('INSERT INTO checkpoints(id,name,created,parent_id,content_hash,body) VALUES(?,?,?,?,?,?)')
        .run(
          input.id,
          input.name,
          new Date().toISOString(),
          input.parentCheckpointId ?? null,
          contentHash,
          serialized,
        );
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
    return this.checkpointMeta(input.id)!;
  }
  private checkpointMeta(id: string): CheckpointMeta | undefined {
    const row = this.db
      .prepare('SELECT id,name,created,parent_id,content_hash,body FROM checkpoints WHERE id=?')
      .get(id);
    if (!row) return undefined;
    const body = JSON.parse(String(row.body)) as CheckpointBody;
    const sizeBytes = Buffer.byteLength(String(row.body));
    return {
      id: String(row.id),
      name: String(row.name),
      createdAt: String(row.created),
      sizeBytes,
      schemaVersion: body.version,
      sequence: body.meta.sequence,
      timestamp: body.meta.timestamp,
      steps: body.meta.steps,
      ...(row.parent_id ? { parentCheckpointId: String(row.parent_id) } : {}),
      contentHash: String(row.content_hash),
      signed: body.meta.signed,
      protocol: body.meta.protocol,
      networkPassphrase: body.meta.networkPassphrase,
      runId: body.meta.runId,
      mode: 'durable-checkpoint',
      uncachedReadsReachable: body.meta.uncachedReadsReachable !== false,
    };
  }
  listCheckpoints(): CheckpointMeta[] {
    return this.db
      .prepare('SELECT id FROM checkpoints ORDER BY created DESC')
      .all()
      .flatMap((row) => this.checkpointMeta(String(row.id)) ?? []);
  }
  getCheckpoint(id: string): { meta: CheckpointMeta; body: CheckpointBody } | undefined {
    const row = this.db
      .prepare('SELECT id,content_hash,body FROM checkpoints WHERE id=?')
      .get(id);
    if (!row) return undefined;
    const serialized = String(row.body);
    check(
      sha256(serialized) === String(row.content_hash),
      'Checkpoint content failed its integrity check.',
      'CORRUPT_CHECKPOINT',
    );
    const body = JSON.parse(serialized) as CheckpointBody;
    check(body && body.version === 2, 'Unsupported checkpoint schema. Restore a compatible backup or project export.');
    const meta = this.checkpointMeta(id);
    check(meta, 'Checkpoint metadata is missing.');
    return { meta, body };
  }
  checkpointReferenced(id: string) {
    const child = this.db
      .prepare('SELECT 1 FROM checkpoints WHERE parent_id=? LIMIT 1')
      .get(id);
    if (child) return true;
    const rows = this.db.prepare('SELECT body FROM runs').all();
    return rows.some((row) => {
      try {
        const run = JSON.parse(String(row.body)) as LabRun;
        if (run.branch?.parentCheckpointId === id) return true;
        if ((run.overrides ?? []).some((op) => op.restorePointId === id)) return true;
        return false;
      } catch {
        return false;
      }
    });
  }
  renameCheckpoint(id: string, name: string) {
    check(typeof name === 'string' && name.trim().length > 0 && name.trim().length <= 80, 'Checkpoint names are limited to 80 characters.');
    return (
      this.db
        .prepare('UPDATE checkpoints SET name=? WHERE id=?')
        .run(name.trim().replace(/[\x00-\x1f\x7f]/g, ' '), id).changes === 1
    );
  }
  deleteCheckpoint(id: string) {
    check(!this.checkpointReferenced(id), 'This checkpoint is referenced by a branch or override. Keep it or copy the branch into a new project.', 'CONFLICT');
    return this.db.prepare('DELETE FROM checkpoints WHERE id=?').run(id).changes === 1;
  }
  saveRunCheckpointMarker(run: LabRun) {
    this.write(run);
  }

  // --- Immutable fixtures ---
  saveFixture(input: { id: string; hash: string; name: string; body: string }): FixtureRecordSummary {
    check(/^fix-[a-z0-9-]{8,64}$/.test(input.id), 'Invalid fixture identifier.');
    check(/^[a-f0-9]{64}$/.test(input.hash), 'Invalid fixture hash.');
    check(Buffer.byteLength(input.body) <= 32 * 1024 * 1024, 'Fixture exceeds the 32 MiB limit.');
    const existing = this.db.prepare('SELECT id,hash,name,created,body FROM fixtures WHERE hash=?').get(input.hash);
    if (existing) return this.fixtureSummary(existing);
    const count = Number(this.db.prepare('SELECT COUNT(*) AS count FROM fixtures').get()?.count ?? 0);
    check(count < 100, 'Fixture storage quota reached. Remove unused fixtures from a fresh project.');
    this.db
      .prepare('INSERT INTO fixtures(id,hash,name,created,body) VALUES(?,?,?,?,?)')
      .run(input.id, input.hash, input.name, new Date().toISOString(), input.body);
    return this.listFixtures().find((item) => item.id === input.id)!;
  }
  private fixtureSummary(row: Record<string, unknown>): FixtureRecordSummary {
    let observations = 0;
    try {
      const parsed = JSON.parse(String(row.body)) as { observations?: unknown[] };
      observations = Array.isArray(parsed.observations) ? parsed.observations.length : 0;
    } catch {}
    return {
      id: String(row.id),
      hash: String(row.hash),
      name: String(row.name),
      created: String(row.created),
      observations,
    };
  }
  listFixtures(): FixtureRecordSummary[] {
    return this.db
      .prepare('SELECT id,hash,name,created,body FROM fixtures ORDER BY created DESC')
      .all()
      .map((row) => this.fixtureSummary(row));
  }
  getFixture(id: string): { summary: FixtureRecordSummary; body: string } | undefined {
    const row = this.db.prepare('SELECT id,hash,name,created,body FROM fixtures WHERE id=?').get(id);
    if (!row) return undefined;
    const body = String(row.body);
    // The stored hash covers the canonical payload excluding contentHash.
    // parseFixture recomputes that hash and verifies the embedded artifacts.
    const fixture = parseFixture(JSON.parse(body));
    check(fixture.id === id && fixture.contentHash === row.hash,
      'Fixture content failed its integrity check.', 'CORRUPT_FIXTURE');
    return { summary: this.fixtureSummary(row), body };
  }
  deleteFixture(id: string) {
    const found = this.getFixture(id);
    if (!found) return false;
    check(
      !this.db.prepare('SELECT 1 FROM runs WHERE instr(body,?)>0 LIMIT 1').get(id),
      'A saved run still references this fixture.',
      'CONFLICT',
    );
    return this.db.prepare('DELETE FROM fixtures WHERE id=?').run(id).changes === 1;
  }

  // --- Installed integration collections ---
  private collectionRecord(row: Record<string, unknown>): InstalledCollection {
    const definition = parseCollection(JSON.parse(String(row.body)));
    return {
      collectionId: String(row.collection_id),
      collectionVersion: String(row.collection_version),
      definition,
      edited: Number(row.edited) === 1,
      installedAt: String(row.installed_at),
      sourceHash: String(row.source_hash),
    };
  }
  listCollections(): InstalledCollection[] {
    return this.db
      .prepare('SELECT * FROM collections ORDER BY collection_id')
      .all()
      .map((row) => this.collectionRecord(row as Record<string, unknown>));
  }
  private recordCollectionHistory(collectionId: string, definition: CollectionDefinition) {
    const row = this.db
      .prepare('SELECT COALESCE(MAX(seq),0) AS seq FROM collection_history WHERE collection_id=?')
      .get(collectionId);
    const seq = Number(row?.seq ?? 0) + 1;
    this.db
      .prepare('INSERT INTO collection_history(collection_id,seq,body,installed_at) VALUES(?,?,?,?)')
      .run(collectionId, seq, JSON.stringify(definition), new Date().toISOString());
  }
  collectionHistory(id: string): Array<{ seq: number; installedAt: string; definition: CollectionDefinition }> {
    return this.db
      .prepare('SELECT seq,body,installed_at FROM collection_history WHERE collection_id=? ORDER BY seq')
      .all(id)
      .map((row) => ({
        seq: Number(row.seq),
        installedAt: String(row.installed_at),
        definition: parseCollection(JSON.parse(String(row.body))),
      }));
  }
  rollbackCollection(id: string): { collection: InstalledCollection; history: Array<{ seq: number; installedAt: string; definition: CollectionDefinition }> } {
    const existing = this.getCollection(id);
    check(existing, 'Collection is not installed.');
    const history = this.collectionHistory(id);
    check(history.length >= 2, 'No previous collection version is recorded to roll back to.', 'CONFLICT');
    const previous = history[history.length - 2]!;
    const latest = history[history.length - 1]!;
    const sourceHash = hashCollection(previous.definition);
    const body = JSON.stringify(previous.definition);
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db
        .prepare(
          'UPDATE collections SET collection_version=?, body=?, source_hash=?, edited=0, installed_at=? WHERE collection_id=?',
        )
        .run(previous.definition.collectionVersion, body, sourceHash, new Date().toISOString(), id);
      this.db.prepare('DELETE FROM collection_history WHERE collection_id=? AND seq=?').run(id, latest.seq);
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
    return { collection: this.getCollection(id)!, history: this.collectionHistory(id) };
  }
  getCollection(id: string): InstalledCollection | undefined {
    const row = this.db.prepare('SELECT * FROM collections WHERE collection_id=?').get(id);
    return row ? this.collectionRecord(row as Record<string, unknown>) : undefined;
  }
  installCollection(definition: CollectionDefinition, options: { replace?: boolean } = {}) {
    const parsed = parseCollection(definition);
    const sourceHash = hashCollection(parsed);
    const body = JSON.stringify(parsed);
    const existing = this.getCollection(parsed.id);
    if (existing) {
      if (existing.sourceHash === sourceHash && JSON.stringify(existing.definition) === body)
        return { status: 'unchanged' as const, collection: existing };
      const diff = collectionDiff(existing, parsed);
      if (!options.replace)
        return { status: 'needs-choice' as const, collection: existing, diff };
      this.db
        .prepare(
          'UPDATE collections SET collection_version=?, body=?, source_hash=?, edited=0, installed_at=? WHERE collection_id=?',
        )
        .run(parsed.collectionVersion, body, sourceHash, new Date().toISOString(), parsed.id);
      this.recordCollectionHistory(parsed.id, parsed);
      return { status: 'updated' as const, collection: this.getCollection(parsed.id)!, diff };
    }
    const count = Number(this.db.prepare('SELECT COUNT(*) AS count FROM collections').get()?.count ?? 0);
    check(count < 50, 'Collection quota reached. Remove unused collections first.');
    this.db
      .prepare(
        'INSERT INTO collections(collection_id, collection_version, body, source_hash, edited, installed_at) VALUES(?,?,?,?,0,?)',
      )
      .run(parsed.id, parsed.collectionVersion, body, sourceHash, new Date().toISOString());
    this.recordCollectionHistory(parsed.id, parsed);
    return { status: 'installed' as const, collection: this.getCollection(parsed.id)! };
  }
  editCollection(id: string, raw: unknown): InstalledCollection {
    const existing = this.getCollection(id);
    check(existing, 'Collection is not installed.');
    const parsed = parseCollection(raw);
    check(parsed.id === id, 'An installed collection copy keeps its identifier.');
    this.db
      .prepare('UPDATE collections SET body=?, collection_version=?, edited=1 WHERE collection_id=?')
      .run(JSON.stringify(parsed), parsed.collectionVersion, id);
    this.recordCollectionHistory(id, parsed);
    return this.getCollection(id)!;
  }
  copyCollection(id: string): InstalledCollection {
    const existing = this.getCollection(id);
    check(existing, 'Collection is not installed.');
    let suffix = 1;
    let nextId = `${id}-copy`;
    while (this.getCollection(nextId)) nextId = `${id}-copy-${++suffix}`;
    const copy = {
      ...existing.definition,
      id: nextId,
      name: `${existing.definition.name} copy`.slice(0, 120),
    };
    const parsed = parseCollection(copy);
    this.db
      .prepare(
        'INSERT INTO collections(collection_id, collection_version, body, source_hash, edited, installed_at) VALUES(?,?,?,?,1,?)',
      )
      .run(parsed.id, parsed.collectionVersion, JSON.stringify(parsed), hashCollection(parsed), new Date().toISOString());
    this.recordCollectionHistory(parsed.id, parsed);
    return this.getCollection(parsed.id)!;
  }
  removeCollection(id: string) {
    const existing = this.getCollection(id);
    if (!existing) return false;
    const scenarioRef = this.db
      .prepare("SELECT 1 FROM configs WHERE kind='scenario' AND instr(body,?)>0 LIMIT 1")
      .get(`"collectionId":"${id}"`);
    const runRef = this.db.prepare('SELECT 1 FROM runs WHERE instr(body,?)>0 LIMIT 1').get(`"collectionId":"${id}"`);
    check(
      !scenarioRef && !runRef,
      'A saved scenario or run still depends on this collection. Keep the collection to preserve old runs.',
      'CONFLICT',
    );
    this.db.prepare('DELETE FROM collection_history WHERE collection_id=?').run(id);
    return this.db.prepare('DELETE FROM collections WHERE collection_id=?').run(id).changes === 1;
  }

  saveObservation(input: { id: string; kind: string; hash: string; observedAt: string; body: unknown }) {
    check(/^obs-[a-z0-9-]{8,80}$/.test(input.id), 'Invalid observation ID.');
    check(/^[a-f0-9]{64}$/.test(input.hash), 'Invalid observation hash.');
    check(typeof input.kind === 'string' && input.kind.length <= 64, 'Invalid observation kind.');
    const existing = this.db.prepare('SELECT * FROM observations WHERE hash=?').get(input.hash);
    if (existing)
      return {
        created: false,
        observation: { id: String(existing.id), kind: String(existing.kind), hash: String(existing.hash), observedAt: String(existing.observed_at), body: JSON.parse(String(existing.body)) },
      };
    const body = JSON.stringify(input.body);
    check(Buffer.byteLength(body) <= 1024 * 1024, 'Observation exceeds 1 MiB.');
    this.db
      .prepare('INSERT INTO observations(id,kind,hash,observed_at,body) VALUES(?,?,?,?,?)')
      .run(input.id, input.kind, input.hash, input.observedAt, body);
    return {
      created: true,
      observation: { id: input.id, kind: input.kind, hash: input.hash, observedAt: input.observedAt, body: input.body },
    };
  }
  listObservations(kind?: string) {
    return this.db
      .prepare('SELECT id,kind,hash,observed_at FROM observations WHERE (? IS NULL OR kind=?) ORDER BY observed_at DESC')
      .all(kind ?? null, kind ?? null)
      .map((row) => ({
        id: String(row.id),
        kind: String(row.kind),
        hash: String(row.hash),
        observedAt: String(row.observed_at),
      }));
  }
  getObservation(id: string) {
    const row = this.db.prepare('SELECT * FROM observations WHERE id=?').get(id);
    if (!row) return undefined;
    return {
      id: String(row.id),
      kind: String(row.kind),
      hash: String(row.hash),
      observedAt: String(row.observed_at),
      body: JSON.parse(String(row.body)),
    };
  }

  // --- Versioned logical contracts and immutable versions ---
  listContracts(includeArchived = true): ContractRecord[] {
    return this.db
      .prepare('SELECT body FROM contracts WHERE (? = 1 OR archived = 0) ORDER BY name COLLATE NOCASE')
      .all(includeArchived ? 1 : 0)
      .map((row) => JSON.parse(String(row.body)) as ContractRecord);
  }
  getContract(id: string): ContractRecord | undefined {
    const row = this.db.prepare('SELECT body FROM contracts WHERE id=?').get(id);
    return row ? (JSON.parse(String(row.body)) as ContractRecord) : undefined;
  }
  saveContract(record: ContractRecord) {
    this.db
      .prepare(
        `INSERT INTO contracts(id,name,archived,revision,body) VALUES(?,?,?,?,?)
         ON CONFLICT(id) DO UPDATE SET name=excluded.name, archived=excluded.archived, revision=excluded.revision, body=excluded.body`,
      )
      .run(record.id, record.name, record.archived ? 1 : 0, record.revision, JSON.stringify(record));
  }
  listVersions(contractId?: string): ContractVersionRecord[] {
    return this.db
      .prepare('SELECT body FROM contract_versions WHERE (? IS NULL OR contract_id=?) ORDER BY created ASC')
      .all(contractId ?? null, contractId ?? null)
      .map((row) => JSON.parse(String(row.body)) as ContractVersionRecord);
  }
  getVersion(id: string): ContractVersionRecord | undefined {
    const row = this.db.prepare('SELECT body FROM contract_versions WHERE id=?').get(id);
    return row ? (JSON.parse(String(row.body)) as ContractVersionRecord) : undefined;
  }
  findVersionByDigest(contractId: string, sha256: string): ContractVersionRecord | undefined {
    const row = this.db
      .prepare('SELECT body FROM contract_versions WHERE contract_id=? AND sha256=?')
      .get(contractId, sha256);
    return row ? (JSON.parse(String(row.body)) as ContractVersionRecord) : undefined;
  }
  saveVersion(record: ContractVersionRecord) {
    const existing = this.findVersionByDigest(record.contractId, record.artifactPin.sha256);
    if (existing) return existing;
    this.db
      .prepare('INSERT INTO contract_versions(id,contract_id,artifact_id,sha256,body,created) VALUES(?,?,?,?,?,?)')
      .run(
        record.id,
        record.contractId,
        record.artifactPin.artifactId,
        record.artifactPin.sha256,
        JSON.stringify(record),
        record.createdAt,
      );
    return record;
  }
  deleteVersion(id: string) {
    return this.db.prepare('DELETE FROM contract_versions WHERE id=?').run(id).changes === 1;
  }
  artifactPinnedBy(artifactId: string): ContractVersionRecord | undefined {
    const row = this.db
      .prepare('SELECT body FROM contract_versions WHERE artifact_id=? LIMIT 1')
      .get(artifactId);
    return row ? (JSON.parse(String(row.body)) as ContractVersionRecord) : undefined;
  }
  versionReferenced(versionId: string, sha256: string): boolean {
    if (this.db.prepare('SELECT 1 FROM contracts WHERE instr(body,?)>0 LIMIT 1').get(versionId)) return true;
    if (this.db.prepare('SELECT 1 FROM suite_jobs WHERE instr(body,?)>0 LIMIT 1').get(versionId)) return true;
    if (this.db.prepare("SELECT 1 FROM configs WHERE kind='scenario' AND instr(body,?)>0 LIMIT 1").get(sha256))
      return true;
    return Boolean(this.db.prepare('SELECT 1 FROM runs WHERE instr(body,?)>0 LIMIT 1').get(sha256));
  }
  artifactUsageCounts(): Map<string, { scenarios: number; runs: number; suites: number }> {
    const counts = new Map<string, { scenarios: number; runs: number; suites: number }>();
    const get = (sha: string) => {
      let entry = counts.get(sha);
      if (!entry) counts.set(sha, (entry = { scenarios: 0, runs: 0, suites: 0 }));
      return entry;
    };
    for (const row of this.db.prepare("SELECT body FROM configs WHERE kind='scenario'").all()) {
      const body = String(row.body);
      for (const match of body.matchAll(/"artifactId":"art_([a-f0-9]{64})"/g)) get(match[1]!).scenarios++;
    }
    for (const row of this.db.prepare('SELECT body FROM runs').all()) {
      const body = String(row.body);
      const seen = new Set<string>();
      for (const match of body.matchAll(/art_([a-f0-9]{64})/g)) seen.add(match[1]!);
      for (const sha of seen) get(sha).runs++;
    }
    for (const row of this.db.prepare('SELECT body FROM suites').all()) {
      const body = String(row.body);
      if (body.includes('"bindings"')) {
        // Suites pin scenarios by ID/revision; artifact usage flows through scenarios.
      }
    }
    return counts;
  }

  // --- Versioned test suites and persistent jobs ---
  saveSuiteRevision(suite: SuiteDefinition, hash: string): SuiteDefinition {
    const existing = this.db
      .prepare('SELECT hash,body FROM suite_revisions WHERE suite_id=? AND revision=?')
      .get(suite.id, suite.revision);
    if (existing) {
      check(
        String(existing.hash) === hash,
        'Suite revision already exists with different content. Increase the revision.',
        'CONFLICT',
      );
      return JSON.parse(String(existing.body)) as SuiteDefinition;
    }
    const latest = this.getSuite(suite.id);
    if (latest && suite.revision <= latest.revision)
      check(false, 'Suite revision must increase. Refresh the latest revision.', 'CONFLICT');
    if (latest && latest.id !== suite.id) check(false, 'Suite id mismatch.', 'CONFLICT');
    const updated = new Date().toISOString();
    const body = JSON.stringify(suite);
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db
        .prepare('INSERT INTO suite_revisions(suite_id,revision,hash,body,updated) VALUES(?,?,?,?,?)')
        .run(suite.id, suite.revision, hash, body, updated);
      this.db
        .prepare(
          `INSERT INTO suites(id,revision,hash,body,updated) VALUES(?,?,?,?,?)
           ON CONFLICT(id) DO UPDATE SET revision=excluded.revision, hash=excluded.hash, body=excluded.body, updated=excluded.updated`,
        )
        .run(suite.id, suite.revision, hash, body, updated);
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
    return suite;
  }
  getSuite(id: string, revision?: number): SuiteDefinition | undefined {
    if (revision === undefined) {
      const row = this.db.prepare('SELECT body FROM suites WHERE id=?').get(id);
      return row ? (JSON.parse(String(row.body)) as SuiteDefinition) : undefined;
    }
    const row = this.db
      .prepare('SELECT body FROM suite_revisions WHERE suite_id=? AND revision=?')
      .get(id, revision);
    return row ? (JSON.parse(String(row.body)) as SuiteDefinition) : undefined;
  }
  listSuiteRevisions(suiteId: string): Array<{ revision: number; hash: string; updated: string }> {
    return this.db
      .prepare('SELECT revision,hash,updated FROM suite_revisions WHERE suite_id=? ORDER BY revision DESC')
      .all(suiteId)
      .map((row) => ({
        revision: Number(row.revision),
        hash: String(row.hash),
        updated: String(row.updated),
      }));
  }
  listSuites(): Array<{ suite: SuiteDefinition; hash: string; updated: string }> {
    return this.db
      .prepare('SELECT body,hash,updated FROM suites ORDER BY id')
      .all()
      .map((row) => ({
        suite: JSON.parse(String(row.body)) as SuiteDefinition,
        hash: String(row.hash),
        updated: String(row.updated),
      }));
  }
  saveSuiteJob(job: SuiteJob) {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO suite_jobs(id,suite_id,suite_revision,status,body,created,updated) VALUES(?,?,?,?,?,?,?)
         ON CONFLICT(id) DO UPDATE SET status=excluded.status, body=excluded.body, updated=excluded.updated`,
      )
      .run(job.id, job.suiteId, job.suiteRevision, job.status, JSON.stringify(job), job.startedAt || now, now);
  }
  getSuiteJob(id: string): SuiteJob | undefined {
    const row = this.db.prepare('SELECT body FROM suite_jobs WHERE id=?').get(id);
    return row ? (JSON.parse(String(row.body)) as SuiteJob) : undefined;
  }
  listSuiteJobs(suiteId?: string): SuiteJob[] {
    return this.db
      .prepare('SELECT body FROM suite_jobs WHERE (? IS NULL OR suite_id=?) ORDER BY created DESC')
      .all(suiteId ?? null, suiteId ?? null)
      .map((row) => JSON.parse(String(row.body)) as SuiteJob);
  }
  interruptRunningSuiteJobs(): SuiteJob[] {
    const running = this.db
      .prepare("SELECT body FROM suite_jobs WHERE status IN ('queued','running')")
      .all()
      .map((row) => JSON.parse(String(row.body)) as SuiteJob);
    for (const job of running) {
      job.status = job.status === 'queued' ? 'cancelled' : 'interrupted';
      job.finishedAt = new Date().toISOString();
      for (const item of job.cases)
        if (!['passed', 'failed', 'invalid', 'blocked'].includes(item.state)) {
          item.state = job.status === 'interrupted' ? 'interrupted' : 'cancelled';
          item.skippedReason = 'Service restarted before this case completed.';
        }
      this.recountSuiteJob(job);
      this.saveSuiteJob(job);
    }
    return running;
  }
  recountSuiteJob(job: SuiteJob) {
    const counts = { passed: 0, failed: 0, invalid: 0, blocked: 0, interrupted: 0, cancelled: 0, skipped: 0 };
    for (const item of job.cases) counts[item.state]++;
    job.counts = counts;
  }

  // --- Imported debug bundles (metadata references only) ---
  saveDebugBundle(input: { id: string; contentHash: string; mode: string; body: unknown }) {
    const body = JSON.stringify(input.body);
    check(Buffer.byteLength(body) <= 32 * 1024 * 1024, 'Debug bundle exceeds 32 MiB.');
    const existing = this.db.prepare('SELECT body FROM debug_bundles WHERE content_hash=?').get(input.contentHash);
    if (existing) return JSON.parse(String(existing.body));
    this.db
      .prepare('INSERT INTO debug_bundles(id,content_hash,mode,body,created) VALUES(?,?,?,?,?)')
      .run(input.id, input.contentHash, input.mode, body, new Date().toISOString());
    return input.body;
  }
  getDebugBundle(id: string): unknown {
    const row = this.db.prepare('SELECT body FROM debug_bundles WHERE id=?').get(id);
    return row ? JSON.parse(String(row.body)) : undefined;
  }
  findDebugBundleByHash(hash: string): unknown {
    const row = this.db.prepare('SELECT body FROM debug_bundles WHERE content_hash=?').get(hash);
    return row ? JSON.parse(String(row.body)) : undefined;
  }
  listDebugBundles(): Array<{ id: string; contentHash: string; mode: string; created: string; body: unknown }> {
    return this.db
      .prepare('SELECT id,content_hash,mode,created,body FROM debug_bundles ORDER BY created DESC')
      .all()
      .map((row) => ({
        id: String(row.id),
        contentHash: String(row.content_hash),
        mode: String(row.mode),
        created: String(row.created),
        body: JSON.parse(String(row.body)),
      }));
  }
}
