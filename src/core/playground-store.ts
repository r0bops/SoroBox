import { PLAYGROUND_BACKEND_PROTOCOL } from './playground-types.js';
import { createHash, randomBytes } from 'node:crypto';
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readSync,
  mkdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { privateDatabase } from './private-database.js';
import { PlaygroundError } from './playground-errors.js';
import { validModule, type WasmInspection } from './playground-inspect.js';
import {
  PLAYGROUND_MAX_BYTES,
  playgroundStatusLabel,
  type PlaygroundArtifact,
  type PlaygroundConstructor,
  type PlaygroundDeployment,
  type PlaygroundFunction,
  type PlaygroundTypeDefinition,
} from './playground-types.js';

interface Migration {
  version: number;
  sql: string;
}

const MIGRATIONS: Migration[] = [
  {
    version: 1,
    sql: `
      CREATE TABLE artifacts (
        id TEXT PRIMARY KEY,
        sha256 TEXT NOT NULL UNIQUE,
        file_name TEXT NOT NULL,
        size_bytes INTEGER NOT NULL,
        required_protocol INTEGER NOT NULL,
        pre_release INTEGER NOT NULL,
        backend_ceiling INTEGER NOT NULL,
        compatibility TEXT NOT NULL,
        status TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        spec_json TEXT NOT NULL
      );
      CREATE INDEX artifacts_created_at ON artifacts (created_at DESC, id);
    `,
  },
];

interface ArtifactRow {
  id: string;
  sha256: string;
  file_name: string;
  size_bytes: number;
  required_protocol: number;
  pre_release: number;
  backend_ceiling: number;
  compatibility: PlaygroundArtifact['compatibility'];
  status: PlaygroundArtifact['status'];
  created_at: string;
  updated_at: string;
  spec_json: string;
}

const SPEC_VERSION = 4;
interface PersistedSpec {
  checksum?: string;
  specVersion?: number;
  functions: PlaygroundFunction[];
  constructor: PlaygroundConstructor;
  types: PlaygroundTypeDefinition[];
  signatures: string[];
  deployment: PlaygroundDeployment;
  hostCallbacks?: string[];
}

// Bind cached interface data to the exact module and inspection metadata.
// This detects stale or damaged rows. The local database remains a trusted store.
function checksum(spec: PersistedSpec, digest: string, protocol: number, preRelease: number): string {
  const { checksum: ignored, ...fields } = spec;
  return hashBytes(Buffer.from(JSON.stringify([digest, protocol, preRelease, fields])));
}

function currentSpec(row: ArtifactRow): boolean {
  try {
    const spec = JSON.parse(row.spec_json) as PersistedSpec;
    return (
      spec.specVersion === SPEC_VERSION &&
      spec.checksum === checksum(spec, row.sha256, row.required_protocol, row.pre_release)
    );
  } catch {
    return false;
  }
}

function serializeSpec(inspection: WasmInspection): string {
  const spec: PersistedSpec = {
    specVersion: SPEC_VERSION,
    functions: inspection.spec.functions,
    constructor: inspection.spec.constructor,
    types: inspection.spec.types,
    signatures: inspection.spec.signatures,
    deployment: inspection.spec.deployment,
    ...(inspection.spec.hostCallbacks?.length ? { hostCallbacks: inspection.spec.hostCallbacks } : {}),
  };
  spec.checksum = checksum(spec, inspection.sha256, inspection.requiredProtocol, inspection.preRelease);
  return JSON.stringify(spec);
}

export interface SaveArtifactInput {
  inspection: WasmInspection;
  fileName: string;
  bytes: Buffer;
}

export interface SaveArtifactResult {
  created: boolean;
  artifact: PlaygroundArtifact;
}

export interface StoredArtifact {
  artifact: PlaygroundArtifact;
  bytes: Buffer;
}

export function sanitizeDisplayFileName(raw: unknown): string {
  if (typeof raw !== 'string') return 'contract.wasm';
  const base = raw.split(/[\\/]/).pop() ?? '';
  const cleaned = base
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const name = cleaned || 'contract.wasm';
  return name.length > 120 ? name.slice(0, 120) : name;
}

function hashBytes(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

export class PlaygroundStore {
  readonly dataDir: string;
  readonly wasmDir: string;
  readonly dbPath: string;
  private readonly db: DatabaseSync;
  ready?: Promise<void>;

  constructor(dataDir: string) {
    this.dataDir = dataDir;
    this.wasmDir = join(dataDir, 'wasm');
    this.dbPath = join(dataDir, 'playground.sqlite');
    mkdirSync(this.wasmDir, { recursive: true, mode: 0o700 });
    if (lstatSync(this.wasmDir).isSymbolicLink())
      throw new Error('Contract storage must be a directory, not a symlink.');
    this.db = privateDatabase(this.dbPath);
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.migrate();
  }

  close(): void {
    this.db.close();
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        applied_at TEXT NOT NULL
      );
    `);
    const appliedRows = this.db
      .prepare('SELECT version FROM schema_migrations ORDER BY version')
      .all() as unknown as Array<{ version: number }>;
    const applied = new Set(appliedRows.map((row) => row.version));
    for (const migration of MIGRATIONS) {
      if (applied.has(migration.version)) continue;
      this.db.exec('BEGIN IMMEDIATE');
      try {
        this.db.exec(migration.sql);
        this.db
          .prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)')
          .run(migration.version, new Date().toISOString());
        this.db.exec('COMMIT');
      } catch (error) {
        this.db.exec('ROLLBACK');
        throw error;
      }
    }
  }

  private wasmPath(sha256: string): string {
    return join(this.wasmDir, `${sha256}.wasm`);
  }

  private writeBytesAtomic(sha256: string, bytes: Buffer): void {
    const target = this.wasmPath(sha256);
    const temporary = join(this.wasmDir, `.${sha256}.${randomBytes(6).toString('hex')}.tmp`);
    try {
      writeFileSync(temporary, bytes, { mode: 0o600, flag: 'wx' });
      renameSync(temporary, target);
    } catch (error) {
      rmSync(temporary, { force: true });
      throw error;
    }
  }

  private verifiedBytes(sha256: string, size: number): Buffer | undefined {
    if (!/^[a-f0-9]{64}$/.test(sha256) || !Number.isInteger(size) || size < 1 || size > PLAYGROUND_MAX_BYTES)
      return;
    let fd: number | undefined;
    try {
      const file = this.wasmPath(sha256);
      if (!lstatSync(file).isFile()) return;
      fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      const stat = fstatSync(fd);
      if (!stat.isFile() || stat.size !== size) return;
      const bytes = Buffer.alloc(size);
      let offset = 0;
      while (offset < size) {
        const read = readSync(fd, bytes, offset, size - offset, offset);
        if (!read) return;
        offset += read;
      }
      if (hashBytes(bytes) === sha256 && validModule(bytes)) return bytes;
    } catch {
      return;
    } finally {
      if (fd !== undefined) closeSync(fd);
    }
  }

  // Migration must work even if the old spec cannot be parsed.
  migrationBytes(id: string): Buffer | undefined {
    const row = this.db.prepare('SELECT sha256, size_bytes FROM artifacts WHERE id=?').get(id);
    if (!row || id !== 'art_' + row.sha256) return;
    return this.verifiedBytes(String(row.sha256), Number(row.size_bytes));
  }

  private rowToArtifact(row: ArtifactRow, storedBytesVerified: boolean): PlaygroundArtifact {
    const spec: PersistedSpec = storedBytesVerified
      ? JSON.parse(row.spec_json)
      : {
          functions: [],
          types: [],
          signatures: [],
          constructor: { present: false, inputs: [], supported: false, signature: '', doc: '' },
          deployment: {
            ready: false,
            reason: 'Re-upload the original WASM to verify the file and interface.',
          },
        };
    return {
      id: row.id,
      fileName: row.file_name,
      sizeBytes: row.size_bytes,
      sha256: row.sha256,
      requiredProtocol: row.required_protocol,
      preRelease: row.pre_release,
      backendCeiling: row.backend_ceiling,
      compatibility: row.compatibility,
      status: row.status,
      statusLabel: playgroundStatusLabel(row.status),
      deployment: spec.deployment,
      functions: spec.functions,
      constructor: spec.constructor,
      types: spec.types,
      signatures: spec.signatures,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      storedBytesVerified,
      ...(spec.hostCallbacks?.length ? { hostCallbacks: spec.hostCallbacks } : {}),
    };
  }

  saveArtifact(input: SaveArtifactInput): SaveArtifactResult {
    const { inspection, bytes } = input;
    const sha256 = inspection.sha256;
    const id = `art_${sha256}`;
    const fileName = sanitizeDisplayFileName(input.fileName);
    const existing = this.db.prepare('SELECT * FROM artifacts WHERE id = ?').get(id) as unknown as
      ArtifactRow | undefined;

    const now = new Date().toISOString();
    if (
      inspection.inspectionOnly ||
      inspection.compatibility !== 'compatible' ||
      bytes.length !== inspection.sizeBytes ||
      hashBytes(bytes) !== sha256
    )
      throw new PlaygroundError(
        'INVALID_ARTIFACT',
        422,
        'The module does not match a compatible inspection.',
        'Inspect the original WASM again.',
      );
    const spec = serializeSpec(inspection);
    if (existing) {
      if (!this.verifiedBytes(sha256, bytes.length)) this.writeBytesAtomic(sha256, bytes);
      this.updateArtifactSpec(id, inspection);
      return { created: false, artifact: this.getArtifact(id) };
    }

    this.writeBytesAtomic(sha256, bytes);
    try {
      this.db
        .prepare(
          `INSERT INTO artifacts (
            id, sha256, file_name, size_bytes, required_protocol, pre_release,
            backend_ceiling, compatibility, status, created_at, updated_at, spec_json
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          sha256,
          fileName,
          inspection.sizeBytes,
          inspection.requiredProtocol,
          inspection.preRelease,
          inspection.backendCeiling,
          inspection.compatibility,
          inspection.spec.status,
          now,
          now,
          spec,
        );
    } catch (error) {
      rmSync(this.wasmPath(sha256), { force: true });
      throw error;
    }

    const row = this.db.prepare('SELECT * FROM artifacts WHERE id = ?').get(id) as unknown as ArtifactRow;
    return { created: true, artifact: this.rowToArtifact(row, true) };
  }

  listArtifacts(): PlaygroundArtifact[] {
    const rows = this.db
      .prepare('SELECT * FROM artifacts ORDER BY created_at DESC, id')
      .all() as unknown as ArtifactRow[];
    return rows.map((row) => {
      const verified = this.verifyStoredFile(row);
      const artifact = this.rowToArtifact(row, verified);
      return verified
        ? artifact
        : {
            ...artifact,
            status: 'invalid_artifact',
            deployment: {
              ready: false,
              reason: 'Re-upload the original WASM to verify the file and interface.',
            },
            statusLabel: playgroundStatusLabel('invalid_artifact'),
          };
    });
  }

  removeArtifact(id: string) {
    const artifact = this.getArtifact(id);
    if (
      id !== 'art_' + artifact.sha256 ||
      !/^[a-f0-9]{64}$/.test(artifact.sha256) ||
      lstatSync(this.wasmDir).isSymbolicLink()
    )
      throw Error('Invalid artifact location.');
    const path = this.wasmPath(artifact.sha256);
    const pending = path + '.delete-' + randomBytes(12).toString('hex');
    const file = lstatSync(path, { throwIfNoEntry: false });
    if (file && !file.isFile()) throw Error('Invalid artifact file.');
    if (file) renameSync(path, pending);
    try {
      if (
        this.db.prepare('DELETE FROM artifacts WHERE id=? AND sha256=?').run(id, artifact.sha256).changes !==
        1
      )
        throw Error('Artifact changed.');
    } catch (error) {
      if (file) renameSync(pending, path);
      throw error;
    }
    if (file) rmSync(pending);
  }
  getArtifact(id: string): PlaygroundArtifact {
    if (typeof id !== 'string' || !/^art_[a-f0-9]{64}$/.test(id)) {
      throw new PlaygroundError(
        'ARTIFACT_NOT_FOUND',
        404,
        'The saved artifact was not found.',
        'Refresh the contracts list or upload the WASM again.',
      );
    }
    const row = this.db.prepare('SELECT * FROM artifacts WHERE id = ?').get(id) as unknown as
      ArtifactRow | undefined;
    if (!row) {
      throw new PlaygroundError(
        'ARTIFACT_NOT_FOUND',
        404,
        'The saved artifact was not found.',
        'Refresh the contracts list or upload the WASM again.',
      );
    }
    if (!this.verifyStoredFile(row)) {
      throw new PlaygroundError(
        'ARTIFACT_CORRUPT',
        500,
        'Stored contract bytes or interface failed verification.',
        'Re-upload the original WASM to restore the verified interface.',
        { id, sha256: row.sha256 },
      );
    }
    return this.rowToArtifact(row, true);
  }

  getArtifactWithBytes(id: string): StoredArtifact {
    const artifact = this.getArtifact(id);
    const bytes = this.verifiedBytes(artifact.sha256, artifact.sizeBytes);
    if (!bytes) {
      throw new PlaygroundError(
        'ARTIFACT_CORRUPT',
        500,
        'Stored contract bytes or interface failed verification.',
        'Re-upload the original WASM to restore the verified interface.',
      );
    }
    return { artifact, bytes };
  }

  staleArtifactIds(ceiling = PLAYGROUND_BACKEND_PROTOCOL): string[] {
    const rows = this.db
      .prepare('SELECT * FROM artifacts ORDER BY created_at')
      .all() as unknown as ArtifactRow[];
    return rows.filter((row) => row.backend_ceiling !== ceiling || !currentSpec(row)).map((row) => row.id);
  }

  updateArtifactSpec(id: string, inspection: WasmInspection): void {
    if (
      id !== 'art_' + inspection.sha256 ||
      inspection.compatibility !== 'compatible' ||
      !this.verifiedBytes(inspection.sha256, inspection.sizeBytes)
    )
      throw new Error('Stored bytes failed verification during migration');
    this.db
      .prepare(
        `UPDATE artifacts SET spec_json=?, status=?, backend_ceiling=?, updated_at=?,
        size_bytes=?, required_protocol=?, pre_release=?, compatibility=? WHERE id=? AND sha256=?`,
      )
      .run(
        serializeSpec(inspection),
        inspection.spec.status,
        inspection.backendCeiling,
        new Date().toISOString(),
        inspection.sizeBytes,
        inspection.requiredProtocol,
        inspection.preRelease,
        inspection.compatibility,
        id,
        inspection.sha256,
      );
  }

  private verifyStoredFile(row: ArtifactRow): boolean {
    return (
      row.id === 'art_' + row.sha256 && currentSpec(row) && !!this.verifiedBytes(row.sha256, row.size_bytes)
    );
  }
}
