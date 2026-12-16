import { RpcError } from './errors.js';

export const DEFAULT_PUBLIC_RPC = 'https://soroban-testnet.stellar.org';
export const TESTNET_PASSPHRASE = 'Test SDF Network ; September 2015';

const READ_ONLY_METHODS = new Set([
  'getNetwork',
  'getLatestLedger',
  'getVersionInfo',
  'getLedgerEntries',
  'getTransaction',
]);

export interface PublicRpcOptions {
  url?: string;
  timeoutMs?: number;
}

/** Read-only public RPC client. It has no sendTransaction method. */
export class PublicReadClient {
  readonly url: string;
  private nextId = 1;
  private readonly timeoutMs: number;

  constructor(options: PublicRpcOptions = {}) {
    this.url = options.url ?? process.env.SOROBOX_PUBLIC_RPC ?? DEFAULT_PUBLIC_RPC;
    this.timeoutMs = options.timeoutMs ?? 15_000;
  }

  async call<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    if (!READ_ONLY_METHODS.has(method)) {
      throw new Error(`public read client refuses method ${method}`);
    }
    const response = await fetch(this.url, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(this.timeoutMs),
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: this.nextId++, method, params }),
    });
    if (!response.ok) {
      throw new RpcError(`public RPC HTTP ${response.status}`, undefined, await response.text());
    }
    const payload = (await response.json()) as {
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
