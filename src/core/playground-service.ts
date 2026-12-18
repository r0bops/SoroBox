import { PlaygroundError } from './playground-errors.js';
import { PlaygroundStore, sanitizeDisplayFileName, type SaveArtifactResult } from './playground-store.js';
import { inspectWasmBytes } from './playground-inspect.js';
import {
  PLAYGROUND_BACKEND_PROTOCOL,
  PLAYGROUND_MAX_BYTES,
  type PlaygroundArtifact,
  type PlaygroundListResponse,
} from './playground-types.js';

export interface PlaygroundServiceOptions {
  dataDir: string;
  tempRoot?: string;
  stellarBin?: string;
  backendCeiling?: number;
  timeoutMs?: number;
  maxBuffer?: number;
}

export class PlaygroundService {
  readonly store: PlaygroundStore;
  readonly backendCeiling: number;
  readonly ready: Promise<void>;
  private readonly options: PlaygroundServiceOptions;

  constructor(options: PlaygroundServiceOptions) {
    this.options = options;
    this.backendCeiling = options.backendCeiling ?? PLAYGROUND_BACKEND_PROTOCOL;
    this.store = new PlaygroundStore(options.dataDir);
    this.ready = this.migrateCachedArtifacts();
    this.store.ready = this.ready;
  }

  private async migrateCachedArtifacts(): Promise<void> {
    for (const id of this.store.staleArtifactIds()) {
      try {
        const bytes = this.store.migrationBytes(id);
        if (!bytes) continue;
        const inspection = await inspectWasmBytes(bytes, {
          stellarBin: this.options.stellarBin,
          tempRoot: this.options.tempRoot,
          timeoutMs: this.options.timeoutMs,
          maxBuffer: this.options.maxBuffer,
          backendCeiling: this.backendCeiling,
        });
        this.store.updateArtifactSpec(id, inspection);
      } catch {
        // Leave unreadable/corrupt legacy rows untouched so reads surface the
        // integrity error instead of deleting user evidence.
      }
    }
  }

  private inspecting = 0;

  async saveArtifact(bytes: Buffer, rawFileName: unknown): Promise<SaveArtifactResult> {
    await this.ready;
    if (this.inspecting >= 4)
      throw new PlaygroundError(
        'BUSY',
        429,
        'Four contract inspections are already running.',
        'Wait for an inspection to finish and retry.',
      );
    this.inspecting++;
    try {
      return await this.inspectAndSave(bytes, rawFileName);
    } finally {
      this.inspecting--;
    }
  }

  private async inspectAndSave(bytes: Buffer, rawFileName: unknown): Promise<SaveArtifactResult> {
    if (bytes.length > PLAYGROUND_MAX_BYTES) {
      throw new PlaygroundError(
        'ARTIFACT_TOO_LARGE',
        413,
        'The artifact exceeds the 1 MiB (1,048,576-byte) limit.',
        'Compile a smaller contract or reduce the uploaded WASM to 1 MiB or less.',
        { maxBytes: PLAYGROUND_MAX_BYTES, receivedBytes: bytes.length },
      );
    }
    const fileName = sanitizeDisplayFileName(rawFileName);
    const inspection = await inspectWasmBytes(bytes, {
      stellarBin: this.options.stellarBin,
      tempRoot: this.options.tempRoot,
      timeoutMs: this.options.timeoutMs,
      maxBuffer: this.options.maxBuffer,
      backendCeiling: this.backendCeiling,
      allowInspectionOnly: true,
    });
    if (inspection.inspectionOnly) {
      throw new PlaygroundError(
        'UNSUPPORTED_PROTOCOL',
        422,
        `Contract requires Soroban Protocol ${inspection.requiredProtocol}, but this playground supports Protocol ${this.backendCeiling}.`,
        `Rebuild with soroban-sdk 25.3.2 for Protocol ${this.backendCeiling}, or use a separately qualified newer backend.`,
        {
          requiredProtocol: inspection.requiredProtocol,
          backendProtocol: this.backendCeiling,
          sha256: inspection.sha256,
          signatures: inspection.spec.signatures,
        },
      );
    }
    return this.store.saveArtifact({ inspection, fileName, bytes });
  }

  list(): PlaygroundListResponse {
    return {
      enabled: true,
      backendCeiling: this.backendCeiling,
      maxBytes: PLAYGROUND_MAX_BYTES,
      artifacts: this.store.listArtifacts(),
    };
  }

  get(id: string): PlaygroundArtifact {
    return this.store.getArtifact(id);
  }

  close(): void {
    this.store.close();
  }
}
