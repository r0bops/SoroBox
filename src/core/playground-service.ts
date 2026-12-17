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
  private readonly options: PlaygroundServiceOptions;

  constructor(options: PlaygroundServiceOptions) {
    this.options = options;
    this.backendCeiling = options.backendCeiling ?? PLAYGROUND_BACKEND_PROTOCOL;
    this.store = new PlaygroundStore(options.dataDir);
  }

  async saveArtifact(bytes: Buffer, rawFileName: unknown): Promise<SaveArtifactResult> {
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
    });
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
