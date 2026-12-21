import { createHash } from 'node:crypto';
import { Account, Address, Contract, Keypair, StrKey, TransactionBuilder, scValToNative, xdr } from '@stellar/stellar-sdk';
import { DEFAULT_PUBLIC_RPC, PublicReadClient, TESTNET_PASSPHRASE } from './public-rpc.js';
import { PlaygroundError } from './playground-errors.js';

export const REFLECTOR_PINNED = {
  network: 'Stellar testnet',
  rpcUrl: DEFAULT_PUBLIC_RPC,
  passphrase: TESTNET_PASSPHRASE,
  contract: 'CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63',
  wasmSha256: '25fc306065cbb9b05461db78ec259802cb916053ba5b3ab911b0a72dd1a81439',
  asset: 'BTC/USD',
  base: ['Other', 'USD'],
  quoteAsset: ['Other', 'BTC'],
  decimals: 14,
  freshnessLimitSeconds: 900,
  savedCapture: 'contracts/reflector-btc-usd.json',
} as const;

export interface ReflectorObservation {
  format: 'sorobox-reflector-observation';
  version: 1;
  kind: 'live-read-only-capture';
  network: { name: string; passphrase: string; rpcUrl: string };
  contract: string;
  wasmSha256: string;
  base: string[];
  decimals: number;
  asset: string;
  price: string;
  sourceTimestamp: string;
  observedAt: string;
  observedAtUnix: number;
  ageSeconds: number;
  freshnessLimitSeconds: number;
  simulationLedger: number;
  protocol: number;
  resultXdr: string;
  calls: {
    base: { resultXdr: string; ledger: number };
    decimals: { resultXdr: string; ledger: number };
    lastprice: { resultXdr: string; ledger: number };
  };
  provenance: {
    source: 'public-testnet-simulation';
    readOnly: true;
    codeVerified: boolean;
    sourceDigestPinned: boolean;
  };
  synthetic: false;
  contentHash: string;
}

function stable(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(stable).join(',') + ']';
  return (
    '{' +
    Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, item]) => JSON.stringify(key) + ':' + stable(item))
      .join(',') +
    '}'
  );
}
const hash = (value: string) => createHash('sha256').update(value).digest('hex');

function error(code: string, message: string, next: string, details?: Record<string, unknown>) {
  return new PlaygroundError(code, 422, message, next, details);
}

function offerSaved(errorCode: string, message: string, extra: Record<string, unknown> = {}) {
  return error(
    errorCode,
    message,
    `Use the dated saved capture (${REFLECTOR_PINNED.savedCapture}, ledger 6,147,617, captured 2026-12-09) explicitly; it is never substituted silently.`,
    { savedCapture: REFLECTOR_PINNED.savedCapture, savedCaptureLedger: 6147617, ...extra },
  );
}

function extractInstanceDigest(entries: Array<{ key: string; xdr: string }>, key: string, contract: string) {
  const row = entries.find((entry) => entry.key === key);
  if (!row) throw offerSaved('REFLECTOR_SOURCE_CHANGED', 'The pinned Reflector contract instance is unavailable on testnet.');
  const data = xdr.LedgerEntryData.fromXdr(Buffer.from(row.xdr, 'base64')) as unknown as {
    type?: string;
    contractData?: {
      contract?: { type?: string; contractId?: { value?: Uint8Array } };
      key?: { type?: string };
      durability?: unknown;
      val?: { type?: string; value?: { executable?: unknown } };
    };
  };
  if (data.type !== 'contractData' || !data.contractData)
    throw offerSaved('REFLECTOR_SOURCE_CHANGED', 'The pinned Reflector instance entry has an unexpected type.');
  const cd = data.contractData;
  if (
    cd.contract?.type !== 'scAddressTypeContract' ||
    !cd.contract.contractId?.value ||
    cd.key?.type !== 'scvLedgerKeyContractInstance' ||
    cd.val?.type !== 'scvContractInstance'
  )
    throw offerSaved('REFLECTOR_SOURCE_CHANGED', 'The pinned Reflector instance entry is malformed.');
  const executable = cd.val.value?.executable as Record<string, unknown> | undefined;
  const type = String(executable?.type ?? '');
  if (!/contractExecutableWasm/i.test(type))
    throw offerSaved('REFLECTOR_SOURCE_CHANGED', 'The pinned Reflector contract is not a WASM contract.');
  const raw = executable?.wasmHash ?? executable?.value;
  const bytes =
    raw instanceof Uint8Array
      ? raw
      : (raw as { value?: Uint8Array })?.value;
  if (!bytes)
    throw offerSaved('REFLECTOR_SOURCE_CHANGED', 'The pinned Reflector instance is missing its WASM digest.');
  const digest = Buffer.from(bytes).toString('hex');
  if (digest !== REFLECTOR_PINNED.wasmSha256)
    throw offerSaved(
      'REFLECTOR_SOURCE_CHANGED',
      `The Reflector contract code digest changed to ${digest.slice(0, 12)}…; the pinned capture is for ${REFLECTOR_PINNED.wasmSha256.slice(0, 12)}….`,
      { observedDigest: digest, expectedDigest: REFLECTOR_PINNED.wasmSha256 },
    );
  return digest;
}

export interface ReflectorCaptureOptions {
  reader?: Pick<PublicReadClient, 'call'>;
  now?: () => number;
  freshnessLimitSeconds?: number;
  /** Simulation source account only; no secret is needed or retained. */
  simulationSource?: string;
  /** Test seam: replace the on-chain instance/code verification with a validated result. */
  verifySource?: (reader: Pick<PublicReadClient, 'call'>) => Promise<{ digest: string; ledger: number }>;
}

export async function captureReflectorQuote(
  options: ReflectorCaptureOptions = {},
): Promise<ReflectorObservation> {
  const reader = options.reader ?? new PublicReadClient({ url: DEFAULT_PUBLIC_RPC, allowSimulate: true });
  const freshness = options.freshnessLimitSeconds ?? REFLECTOR_PINNED.freshnessLimitSeconds;
  if (!Number.isSafeInteger(freshness) || freshness <= 0 || freshness > 86_400)
    throw error('INVALID_FRESHNESS', 'Freshness limit must be between 1 and 86400 seconds.', 'Use the default 900 seconds or a smaller reviewed limit.');
  const nowUnix = Math.floor((options.now?.() ?? Date.now()) / 1000);
  let network: { passphrase?: string; protocolVersion?: number };
  try {
    network = await reader.call('getNetwork', {});
  } catch (cause) {
    throw error(
      'REFLECTOR_SOURCE_UNAVAILABLE',
      'The approved testnet RPC could not be reached for a read-only capture.',
      `Check network access and retry, or use the dated saved capture (${REFLECTOR_PINNED.savedCapture}) explicitly.`,
      { cause: (cause as Error).message.slice(0, 200) },
    );
  }
  if (network.passphrase !== REFLECTOR_PINNED.passphrase)
    throw offerSaved('REFLECTOR_WRONG_NETWORK', 'The RPC returned a different Stellar network than the pinned testnet capture.');
  if (!Number.isSafeInteger(network.protocolVersion))
    throw offerSaved('REFLECTOR_SOURCE_CHANGED', 'The RPC returned no supported protocol version.');
  const instanceKey = new Contract(REFLECTOR_PINNED.contract).getFootprint().toXdr('base64');
  if (options.verifySource) {
    const verified = await options.verifySource(reader);
    if (verified.digest !== REFLECTOR_PINNED.wasmSha256)
      throw offerSaved('REFLECTOR_SOURCE_CHANGED', 'The Reflector contract code digest does not match the pinned source.');
    if (!Number.isSafeInteger(verified.ledger) || verified.ledger <= 0)
      throw offerSaved('REFLECTOR_SOURCE_CHANGED', 'The source verifier omitted a valid ledger.');
  } else {
    let instanceDigest: string;
    try {
      const first = await reader.call<{ latestLedger: number; entries?: Array<{ key: string; xdr: string }> }>(
        'getLedgerEntries',
        { keys: [instanceKey] },
      );
      if (!Number.isSafeInteger(first.latestLedger) || first.latestLedger <= 0)
        throw offerSaved('REFLECTOR_SOURCE_CHANGED', 'The RPC response omitted a valid simulation ledger.');
      instanceDigest = extractInstanceDigest(first.entries ?? [], instanceKey, REFLECTOR_PINNED.contract);
      const codeKey = xdr.LedgerKey.contractCode(
        new xdr.LedgerKeyContractCode({ hash: Buffer.from(instanceDigest, 'hex') }),
      ).toXdr('base64');
      const second = await reader.call<{ latestLedger: number; entries?: Array<{ key: string; xdr: string }> }>(
        'getLedgerEntries',
        { keys: [instanceKey, codeKey] },
      );
      const again = extractInstanceDigest(second.entries ?? [], instanceKey, REFLECTOR_PINNED.contract);
      if (again !== instanceDigest)
        throw offerSaved('REFLECTOR_SOURCE_CHANGED', 'The contract code changed between verification reads.');
      const codeRow = (second.entries ?? []).find((entry) => entry.key === codeKey);
      if (!codeRow)
        throw offerSaved('REFLECTOR_SOURCE_CHANGED', 'The verified contract code entry is missing or archived.');
      const code = xdr.LedgerEntryData.fromXdr(Buffer.from(codeRow.xdr, 'base64')) as unknown as {
        type?: string;
        contractCode?: { hash?: Uint8Array | { value?: Uint8Array }; code?: Uint8Array | { value?: Uint8Array } };
      };
      const codeHash = code.contractCode?.hash;
      const codeBytes = code.contractCode?.code;
      const hashBytes =
        codeHash instanceof Uint8Array ? codeHash : (codeHash as { value?: Uint8Array })?.value;
      const wasmBytes =
        codeBytes instanceof Uint8Array ? codeBytes : (codeBytes as { value?: Uint8Array })?.value;
      if (
        code.type !== 'contractCode' ||
        !hashBytes ||
        Buffer.from(hashBytes).toString('hex') !== instanceDigest ||
        !wasmBytes ||
        createHash('sha256').update(Buffer.from(wasmBytes)).digest('hex') !== instanceDigest
      )
        throw offerSaved('REFLECTOR_SOURCE_CHANGED', 'The Reflector code entry failed its digest verification.');
    } catch (cause) {
      if (cause instanceof PlaygroundError) throw cause;
      throw offerSaved('REFLECTOR_SOURCE_CHANGED', `Reflector source verification failed: ${(cause as Error).message.slice(0, 180)}`);
    }
  }

  const simulationSource = options.simulationSource ?? Keypair.random().publicKey();
  if (!StrKey.isValidEd25519PublicKey(simulationSource))
    throw error('INVALID_SOURCE', 'Simulation source must be a public Stellar account address.', 'Leave the default ephemeral simulation source or pass a public address.');
  async function simulate(fn: string, args: xdr.ScVal[]) {
    const tx = new TransactionBuilder(new Account(simulationSource, '0'), {
      fee: '100',
      networkPassphrase: REFLECTOR_PINNED.passphrase,
    })
      .addOperation(new Contract(REFLECTOR_PINNED.contract).call(fn, ...args))
      .setTimeout(30)
      .build();
    let response: {
      error?: string;
      results?: Array<{ xdr?: string; auth?: string[] }>;
      latestLedger?: number;
      minResourceFee?: string;
    };
    try {
      response = await reader.call('simulateTransaction', { transaction: tx.toXDR() });
    } catch (cause) {
      throw offerSaved('REFLECTOR_SOURCE_UNAVAILABLE', `Simulation ${fn} failed: ${(cause as Error).message.slice(0, 160)}`);
    }
    const xdrValue = response.results?.[0]?.xdr;
    if (response.error || !xdrValue)
      throw offerSaved(
        'REFLECTOR_ABI_CHANGED',
        `Reflector ${fn} simulation failed or returned no value${response.error ? `: ${response.error.slice(0, 160)}` : ''}.`,
      );
    const ledger = Number(response.latestLedger);
    if (!Number.isSafeInteger(ledger) || ledger <= 0)
      throw offerSaved('REFLECTOR_SOURCE_CHANGED', `Reflector ${fn} simulation omitted a valid ledger.`);
    let value: unknown;
    try {
      value = scValToNative(xdr.ScVal.fromXdr(xdrValue, 'base64'));
    } catch {
      throw offerSaved('REFLECTOR_ABI_CHANGED', `Reflector ${fn} returned an undecodable SCVal.`);
    }
    return { xdr: xdrValue, ledger, value };
  }

  const base = await simulate('base', []);
  const baseValue = Array.isArray(base.value) ? base.value.map(String) : null;
  if (!baseValue || baseValue[0] !== REFLECTOR_PINNED.base[0] || baseValue[1] !== REFLECTOR_PINNED.base[1])
    throw offerSaved('REFLECTOR_ABI_CHANGED', `Unexpected Reflector base(): ${JSON.stringify(baseValue)}.`, { base: baseValue });
  const decimalsCall = await simulate('decimals', []);
  const decimals = Number(decimalsCall.value);
  if (!Number.isSafeInteger(decimals) || decimals !== REFLECTOR_PINNED.decimals)
    throw offerSaved(
      'REFLECTOR_SCALE_CHANGED',
      `Reflector decimals() returned ${String(decimalsCall.value)}; BTC/USD requires ${REFLECTOR_PINNED.decimals}.`,
      { observedDecimals: decimalsCall.value, expectedDecimals: REFLECTOR_PINNED.decimals },
    );
  const assetArg = xdr.ScVal.scvVec([
    xdr.ScVal.scvSymbol('Other'),
    xdr.ScVal.scvSymbol('BTC'),
  ]);
  const priceCall = await simulate('lastprice', [assetArg]);
  const priceValue = priceCall.value;
  if (priceValue === null || priceValue === undefined || typeof priceValue !== 'object' || Array.isArray(priceValue))
    throw offerSaved('REFLECTOR_QUOTE_MISSING', 'The pinned Reflector BTC/USD feed returned no quote (missing observation).');
  const record = priceValue as Record<string, unknown>;
  const priceRaw = record.price;
  const timestampRaw = record.timestamp;
  let price: bigint;
  try {
    if (typeof priceRaw !== 'bigint' && typeof priceRaw !== 'string' && typeof priceRaw !== 'number')
      throw new Error('price type');
    const priceText = String(priceRaw);
    if (!/^\d+$/.test(priceText)) throw new Error('price canonical');
    price = BigInt(priceText);
  } catch {
    throw offerSaved('REFLECTOR_QUOTE_MALFORMED', 'The Reflector quote price is malformed or not a canonical integer.');
  }
  if (price <= 0n || price > (1n << 127n) - 1n)
    throw offerSaved('REFLECTOR_QUOTE_INVALID', 'The Reflector quote price is nonpositive or exceeds i128 bounds.', { price: price.toString() });
  let sourceTimestamp: bigint;
  try {
    if (typeof timestampRaw !== 'bigint' && typeof timestampRaw !== 'string' && typeof timestampRaw !== 'number')
      throw new Error('timestamp type');
    const tsText = String(timestampRaw);
    if (!/^\d+$/.test(tsText)) throw new Error('timestamp canonical');
    sourceTimestamp = BigInt(tsText);
    if (sourceTimestamp > 18446744073709551615n) throw new Error('timestamp overflow');
  } catch {
    throw offerSaved('REFLECTOR_QUOTE_MALFORMED', 'The Reflector quote timestamp is malformed or outside u64 bounds.');
  }
  const nowBig = BigInt(nowUnix);
  if (sourceTimestamp > nowBig)
    throw offerSaved('REFLECTOR_QUOTE_FUTURE', `The Reflector quote timestamp ${sourceTimestamp} is in the future relative to capture time ${nowUnix}.`, {
      sourceTimestamp: sourceTimestamp.toString(),
      observedAtUnix: nowUnix,
    });
  const age = nowBig - sourceTimestamp;
  if (age > BigInt(freshness))
    throw offerSaved(
      'REFLECTOR_QUOTE_STALE',
      `The Reflector quote is stale: age ${age}s exceeds the ${freshness}s freshness limit.`,
      { ageSeconds: Number(age), freshnessLimitSeconds: freshness, sourceTimestamp: sourceTimestamp.toString(), observedAtUnix: nowUnix },
    );
  const resultXdr = priceCall.xdr;
  const body = {
    format: 'sorobox-reflector-observation' as const,
    version: 1 as const,
    kind: 'live-read-only-capture' as const,
    network: { name: REFLECTOR_PINNED.network, passphrase: REFLECTOR_PINNED.passphrase, rpcUrl: REFLECTOR_PINNED.rpcUrl },
    contract: REFLECTOR_PINNED.contract,
    wasmSha256: REFLECTOR_PINNED.wasmSha256,
    base: baseValue,
    decimals,
    asset: REFLECTOR_PINNED.asset,
    price: price.toString(),
    sourceTimestamp: sourceTimestamp.toString(),
    observedAt: new Date(nowUnix * 1000).toISOString(),
    observedAtUnix: nowUnix,
    ageSeconds: Number(age),
    freshnessLimitSeconds: freshness,
    simulationLedger: priceCall.ledger,
    protocol: Number(network.protocolVersion),
    resultXdr,
    calls: {
      base: { resultXdr: base.xdr, ledger: base.ledger },
      decimals: { resultXdr: decimalsCall.xdr, ledger: decimalsCall.ledger },
      lastprice: { resultXdr, ledger: priceCall.ledger },
    },
    provenance: {
      source: 'public-testnet-simulation' as const,
      readOnly: true as const,
      codeVerified: true,
      sourceDigestPinned: true,
    },
    synthetic: false as const,
  };
  return { ...body, contentHash: hash(stable(body)) };
}

export interface SavedReflectorCapture {
  network: string;
  rpc: string;
  contract: string;
  wasmSha256: string;
  method: string;
  asset: string;
  price: string;
  decimals: number;
  sourceTimestamp: number;
  observedAt: number;
  simulationLedger: number;
  protocol: number;
  resultXdr: string;
}

export function validateSavedReflectorCapture(raw: unknown): SavedReflectorCapture {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw))
    throw error('INVALID_SAVED_CAPTURE', 'Saved Reflector capture must be an object.', 'Use the pinned contracts/reflector-btc-usd.json.');
  const data = raw as Record<string, unknown>;
  const required: Array<[string, string]> = [
    ['network', 'Stellar testnet'],
    ['rpc', DEFAULT_PUBLIC_RPC],
    ['contract', REFLECTOR_PINNED.contract],
    ['wasmSha256', REFLECTOR_PINNED.wasmSha256],
    ['method', 'lastprice(Other(BTC))'],
    ['asset', 'BTC/USD'],
  ];
  for (const [key, expected] of required)
    if (data[key] !== expected)
      throw error('INVALID_SAVED_CAPTURE', `Saved capture field ${key} does not match the pinned reference.`, 'Keep the original contracts/reflector-btc-usd.json unmodified.');
  if (data.decimals !== REFLECTOR_PINNED.decimals)
    throw error('INVALID_SAVED_CAPTURE', 'Saved capture decimals must be 14.', 'Restore the pinned capture.');
  if (typeof data.price !== 'string' || !/^[1-9]\d*$/.test(data.price) || BigInt(data.price) > (1n << 127n) - 1n)
    throw error('INVALID_SAVED_CAPTURE', 'Saved capture price must be a positive canonical integer.', 'Restore the pinned capture.');
  for (const field of ['sourceTimestamp', 'observedAt', 'simulationLedger', 'protocol'])
    if (typeof data[field] !== 'number' || !Number.isSafeInteger(data[field]) || (data[field] as number) <= 0)
      throw error('INVALID_SAVED_CAPTURE', `Saved capture ${field} must be a positive integer.`, 'Restore the pinned capture.');
  if ((data.observedAt as number) < (data.sourceTimestamp as number))
    throw error('INVALID_SAVED_CAPTURE', 'Saved capture observation precedes its source timestamp.', 'Restore the pinned capture.');
  if (typeof data.resultXdr !== 'string' || !data.resultXdr)
    throw error('INVALID_SAVED_CAPTURE', 'Saved capture is missing result XDR.', 'Restore the pinned capture.');
  const scval = xdr.ScVal.fromXdr(data.resultXdr, 'base64');
  const native = scValToNative(scval);
  if (!native || typeof native !== 'object' || String((native as { price?: unknown }).price) !== data.price)
    throw error('INVALID_SAVED_CAPTURE', 'Saved capture XDR does not match its typed price.', 'Restore the pinned capture.');
  return data as unknown as SavedReflectorCapture;
}
