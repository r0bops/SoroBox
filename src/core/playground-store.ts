import { createHash, randomBytes } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { PlaygroundError } from './playground-errors.js';
import { validModule, type WasmInspection } from './playground-inspect.js';
import {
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

interface PersistedSpec {
  specVersion?: number;
  functions: PlaygroundFunction[];
  constructor: PlaygroundConstructor;
  types: PlaygroundTypeDefinition[];
  signatures: string[];
  deployment: PlaygroundDeployment;
  hostCallbacks?: string[];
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
    this.db = new DatabaseSync(this.dbPath);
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
    const temporary = join(
      this.wasmDir,
      `.${sha256}.${randomBytes(6).toString('hex')}.tmp`,
    );
    try {
      writeFileSync(temporary, bytes, { mode: 0o600 });
      renameSync(temporary, target);
    } catch (error) {
      rmSync(temporary, { force: true });
      throw error;
    }
  }

  private bytesVerified(sha256: string, bytes: Buffer): boolean {
    const path = this.wasmPath(sha256);
    if (!existsSync(path)) return false;
    try {
      const stored = readFileSync(path);
      return stored.length === bytes.length && hashBytes(stored) === sha256;
    } catch {
      return false;
    }
  }

  private rowToArtifact(row: ArtifactRow, storedBytesVerified: boolean): PlaygroundArtifact {
    const spec = JSON.parse(row.spec_json) as PersistedSpec;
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
    const existing = this.db
      .prepare('SELECT * FROM artifacts WHERE id = ?')
      .get(id) as unknown as ArtifactRow | undefined;

    const now = new Date().toISOString();
    const spec: PersistedSpec = {
      specVersion: 2,
      functions: inspection.spec.functions,
      constructor: inspection.spec.constructor,
      types: inspection.spec.types,
      signatures: inspection.spec.signatures,
      deployment: inspection.spec.deployment,
      ...(inspection.spec.hostCallbacks?.length ? { hostCallbacks: inspection.spec.hostCallbacks } : {}),
    };
    if (existing) {
      if (!this.bytesVerified(sha256, bytes)) this.writeBytesAtomic(sha256, bytes);
      this.db.prepare('UPDATE artifacts SET spec_json=?, status=?, backend_ceiling=?, updated_at=? WHERE id=?')
        .run(JSON.stringify(spec),inspection.spec.status,inspection.backendCeiling,now,id);
      return { created:false, artifact:this.getArtifact(id) };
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
          JSON.stringify(spec),
        );
    } catch (error) {
      rmSync(this.wasmPath(sha256), { force: true });
      throw error;
    }

    const row = this.db
      .prepare('SELECT * FROM artifacts WHERE id = ?')
      .get(id) as unknown as ArtifactRow;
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
            deployment: {ready:false, reason:'Re-upload the original WASM to verify the file and interface.'},
            statusLabel: playgroundStatusLabel('invalid_artifact'),
          };
    });
  }

  getArtifact(id: string): PlaygroundArtifact {
    if (!/^art_[a-f0-9]{64}$/.test(id)) {
      throw new PlaygroundError(
        'ARTIFACT_NOT_FOUND',
        404,
        'The saved artifact was not found.',
        'Refresh the contracts list or upload the WASM again.',
      );
    }
    const row = this.db
      .prepare('SELECT * FROM artifacts WHERE id = ?')
      .get(id) as unknown as ArtifactRow | undefined;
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
    const bytes = readFileSync(this.wasmPath(artifact.sha256));
    if (bytes.length !== artifact.sizeBytes || hashBytes(bytes) !== artifact.sha256) {
      throw new PlaygroundError(
        'ARTIFACT_CORRUPT',
        500,
        'Stored contract bytes or interface failed verification.',
        'Re-upload the original WASM to restore the verified interface.',
      );
    }
    return { artifact, bytes };
  }

  staleArtifactIds(): string[] {
    const rows = this.db
      .prepare('SELECT id, spec_json FROM artifacts ORDER BY created_at')
      .all() as unknown as Array<{ id: string; spec_json: string }>;
    return rows
      .filter((row) => {
        try {
          const parsed = JSON.parse(row.spec_json) as PersistedSpec;
          return parsed.specVersion !== 2 || !row.spec_json.includes('"node"');
        } catch {
          return true;
        }
      })
      .map((row) => row.id);
  }

  updateArtifactSpec(id: string, inspection: WasmInspection): void {
    const row = this.db.prepare('SELECT * FROM artifacts WHERE id = ?').get(id) as unknown as ArtifactRow | undefined;
    if (!row) return;
    if (row.sha256 !== inspection.sha256) throw new Error('inspection digest mismatch during migration');
    if (!this.verifyStoredFile(row)) throw new Error('stored bytes failed verification during migration');
    const spec: PersistedSpec = {
      specVersion: 2,
      functions: inspection.spec.functions,
      constructor: inspection.spec.constructor,
      types: inspection.spec.types,
      signatures: inspection.spec.signatures,
      deployment: inspection.spec.deployment,
      ...(inspection.spec.hostCallbacks?.length ? { hostCallbacks: inspection.spec.hostCallbacks } : {}),
    };
    this.db
      .prepare('UPDATE artifacts SET spec_json=?, status=?, backend_ceiling=?, updated_at=? WHERE id=?')
      .run(JSON.stringify(spec), inspection.spec.status, inspection.backendCeiling, new Date().toISOString(), id);
  }

  private verifyStoredFile(row: ArtifactRow): boolean {
    const path = this.wasmPath(row.sha256);
    if (!existsSync(path)) return false;
    try {
      const stored = readFileSync(path);
      return stored.length === row.size_bytes && hashBytes(stored) === row.sha256 && validModule(stored) && !row.spec_json.includes('"display":"bytes_n"');
    } catch {
      return false;
    }
  }
}
