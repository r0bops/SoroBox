import { RpcError } from './errors.js';

export const DEFAULT_PUBLIC_RPC = 'https://soroban-testnet.stellar.org';
export const TESTNET_PASSPHRASE = 'Test SDF Network ; September 2015';

const READ_ONLY_METHODS = new Set([
  'getNetwork',
  'getLatestLedger',
  'getLedgers',
  'getVersionInfo',
  'getLedgerEntries',
  'getTransaction',
]);
const SIMULATION_METHODS = new Set(['simulateTransaction']);

export interface PublicRpcOptions {
  url?: string;
  timeoutMs?: number;
  /** Explicit opt-in for read-only simulation used by qualified Reflector capture. */
  allowSimulate?: boolean;
}

/** Read-only public RPC client. It has no sendTransaction method. */
export class PublicReadClient {
  readonly url: string;
  private nextId = 1;
  private readonly timeoutMs: number;
  private readonly allowSimulate: boolean;

  constructor(options: PublicRpcOptions = {}) {
    this.url = options.url ?? process.env.SOROBOX_PUBLIC_RPC ?? DEFAULT_PUBLIC_RPC;
    this.timeoutMs = options.timeoutMs ?? 15_000;
    this.allowSimulate = options.allowSimulate === true;
  }

  async call<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    if (!READ_ONLY_METHODS.has(method) && !(this.allowSimulate && SIMULATION_METHODS.has(method))) {
      throw new Error(`public read client refuses method ${method}`);
    }
    const response = await fetch(this.url, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(this.timeoutMs),
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: this.nextId++, method, params }),
    });
    // Bound the decompressed response, including HTTP errors. The largest
    // import is a 1 MiB WASM plus the instance, XDR and JSON framing.
    const chunks: Uint8Array[] = [];
    let size = 0;
    if (response.body)
      for await (const chunk of response.body) {
        size += chunk.byteLength;
        if (size > 4 * 1024 * 1024)
          throw new RpcError('Public RPC response too large.', undefined, undefined);
        chunks.push(chunk);
      }
    const body = Buffer.concat(chunks).toString('utf8');
    if (!response.ok) {
      throw new RpcError(`public RPC HTTP ${response.status}`, undefined, body.slice(0, 2048));
    }
    const payload = JSON.parse(body) as {
      result?: T;
      error?: { code: number; message: string; data?: unknown };
    };
    if (payload.error) {
      throw new RpcError(
        `public RPC ${payload.error.code}: ${payload.error.message}`,
        payload.error.code,
        payload.error.data,
      );
    }
    return payload.result as T;
  }
}
