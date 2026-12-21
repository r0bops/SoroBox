import { createHash } from 'node:crypto';
import { xdr } from '@stellar/stellar-sdk';
import { PlaygroundError } from './playground-errors.js';
import type { FixtureManifestV1 } from './fixture.js';

export const HISTORY_FORMAT = 'sorobox-history';
export const HISTORY_VERSION = 1 as const;
export const HISTORY_LIMITS = {
  bytes: 32 * 1024 * 1024,
  ledgers: 64,
  entriesPerLedger: 500,
  entryBytes: 1024 * 1024 + 4096,
} as const;

import type { HistoryDataset, HistoryLedgerRecord, HistoryLedgerHeader } from './history-types.js';
export type { HistoryDataset, HistoryLedgerRecord, HistoryLedgerHeader } from './history-types.js';

export interface HistoryPreflight {
  ok: boolean;
  provider: string;
  network: string;
  fromLedger: number;
  toLedger: number;
  availableLedgers: number[];
  issues: string[];
  verificationLevel: string;
  archivalCoverage: string;
}

export interface HistoryProvider {
  id: string;
  kind: 'local-dataset' | 'connected';
  network: string;
  verificationLevel: string;
  describe(): {
    available: boolean;
    reason?: string;
    archivalCoverage: string;
    consistency: string;
    limits: { maxLedgers: number; maxEntriesPerLedger: number };
  };
  preflight(range: { fromLedger: number; toLedger: number }): Promise<HistoryPreflight>;
  header(ledger: number): Promise<HistoryLedgerHeader>;
  entries(ledger: number, keys: string[]): Promise<Array<{ key: string; entry: string | null; liveUntilLedgerSeq?: number; lastModifiedLedgerSeq?: number }>>;
}

function stable(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value ?? null);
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
const sha = (value: string) => createHash('sha256').update(value).digest('hex');

function fail(code: string, message: string, next: string): never {
  throw new PlaygroundError(code, 422, message, next);
}

function base64Key(value: unknown, label: string, max: number): string {
  if (
    typeof value !== 'string' ||
    !value ||
    value.length % 4 !== 0 ||
    !/^[A-Za-z0-9+/]*={0,2}$/.test(value)
  )
    fail('INVALID_HISTORY', `${label} is not canonical base64.`, 'Validate the dataset before replay.');
  const bytes = Buffer.from(value, 'base64');
  if (bytes.toString('base64') !== value || bytes.length > max)
    fail('INVALID_HISTORY', `${label} is not canonical base64 or is too large.`, 'Reduce the dataset.');
  return value;
}

export function parseHistoryDataset(raw: unknown): HistoryDataset {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw))
    fail('INVALID_HISTORY', 'Expected a history dataset object.', 'Choose a validated local historical dataset.');
  const data = raw as Record<string, unknown>;
  const text = JSON.stringify(data);
  if (Buffer.byteLength(text) > HISTORY_LIMITS.bytes)
    fail('INVALID_HISTORY', 'History dataset exceeds 32 MiB.', 'Slice the dataset to fewer ledgers.');
  if (data.format !== HISTORY_FORMAT || data.version !== HISTORY_VERSION)
    fail('UNSUPPORTED_HISTORY_VERSION', 'Unsupported history dataset format or version.', 'Use a version 1 sorobox-history dataset.');
  if (!data.network || typeof data.network !== 'object')
    fail('INVALID_HISTORY', 'Missing network identity.', 'Add the verified network identity.');
  const network = data.network as Record<string, unknown>;
  if (
    typeof network.name !== 'string' ||
    typeof network.passphrase !== 'string' ||
    typeof network.networkId !== 'string' ||
    !/^[a-f0-9]{64}$/.test(network.networkId) ||
    network.rpcUrl !== 'https://soroban-testnet.stellar.org'
  )
    fail('INVALID_HISTORY', 'Invalid or unapproved history network identity.', 'Use the pinned Stellar testnet identity.');
  if (data.continuity !== 'contiguous' && data.continuity !== 'sparse')
    fail('INVALID_HISTORY', 'History continuity must be contiguous or sparse.', 'Declare the dataset guarantee explicitly.');
  if (data.verification !== 'local-validated-dataset')
    fail('INVALID_HISTORY', 'History verification label is not accepted.', 'Label local datasets as local-validated-dataset; connected archival history requires a qualified provider.');
  if (!Array.isArray(data.ledgers) || data.ledgers.length === 0 || data.ledgers.length > HISTORY_LIMITS.ledgers)
    fail('INVALID_HISTORY', `History datasets support 1–${HISTORY_LIMITS.ledgers} ledgers.`, 'Reduce the ledger range.');
  const seen = new Set<number>();
  const ledgers: HistoryLedgerRecord[] = [];
  for (const item of data.ledgers) {
    if (!item || typeof item !== 'object' || Array.isArray(item))
      fail('INVALID_HISTORY', 'Invalid ledger record.', 'Inspect the dataset.');
    const record = item as Record<string, unknown>;
    if (!record.header || typeof record.header !== 'object')
      fail('INVALID_HISTORY', 'Missing ledger header.', 'Every ledger slice requires a validated header.');
    const header = record.header as Record<string, unknown>;
    const sequence = Number(header.sequence);
    if (!Number.isSafeInteger(sequence) || sequence < 1 || sequence > 0xffffffff)
      fail('INVALID_HISTORY', 'Invalid ledger sequence.', 'Use positive 32-bit ledger sequences.');
    if (seen.has(sequence))
      fail('INVALID_HISTORY', `Duplicate ledger ${sequence} in history dataset.`, 'Keep one slice per ledger height.');
    seen.add(sequence);
    if (
      typeof header.id !== 'string' ||
      !header.id ||
      header.id.length > 128 ||
      typeof header.closeTime !== 'string' ||
      !/^\d{1,20}$/.test(header.closeTime) ||
      !Number.isSafeInteger(Number(header.protocol)) ||
      header.networkPassphrase !== network.passphrase ||
      header.networkId !== network.networkId
    )
      fail('INVALID_HISTORY', `Ledger ${sequence} header is incomplete or disagrees with the network identity.`, 'Reject mixed-network data and recapture headers.');
    if (header.hash !== undefined) {
      if (typeof header.hash !== 'string' || !/^[a-f0-9]{64}$/.test(header.hash))
        fail('INVALID_HISTORY', `Ledger ${sequence} header hash is malformed.`, 'Remove the invalid hash or recompute it from the source.');
    }
    if (!Array.isArray(record.entries) || record.entries.length > HISTORY_LIMITS.entriesPerLedger)
      fail('INVALID_HISTORY', `Ledger ${sequence} has too many entries.`, `Limit entries to ${HISTORY_LIMITS.entriesPerLedger}.`);
    const entryKeys = new Set<string>();
    const entries: Array<{ key: string; entry: string | null; liveUntilLedgerSeq?: number; lastModifiedLedgerSeq?: number }> = [];
    for (const entry of record.entries) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry))
        fail('INVALID_HISTORY', `Malformed entry in ledger ${sequence}.`, 'Revalidate the dataset.');
      const row = entry as Record<string, unknown>;
      const key = base64Key(row.key, 'ledger key', 16384);
      if (entryKeys.has(key))
        fail('INVALID_HISTORY', `Duplicate key in ledger ${sequence}.`, 'Keep one value per key per ledger.');
      entryKeys.add(key);
      let value: string | null = null;
      if (row.entry !== null) {
        value = base64Key(row.entry, 'ledger entry', HISTORY_LIMITS.entryBytes);
        try {
          xdr.LedgerEntryData.fromXdr(Buffer.from(value, 'base64'));
        } catch {
          fail('INVALID_HISTORY', `Ledger ${sequence} entry XDR does not decode.`, 'Recapture the entry from a verified source.');
        }
      }
      const metadata: {liveUntilLedgerSeq?:number; lastModifiedLedgerSeq?:number} = {};
      for (const field of ['liveUntilLedgerSeq', 'lastModifiedLedgerSeq'] as const) {
        const n = row[field];
        if (n === undefined) continue;
        if (value === null || typeof n !== 'number' || !Number.isSafeInteger(n) || n < 0 || n > 0xffffffff)
          fail('INVALID_HISTORY', 'Invalid ledger entry metadata.', 'Check modification and TTL sequences.');
        metadata[field] = n;
      }
      entries.push({ key, entry: value, ...metadata });
    }
    entries.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
    if (
      !record.provenance ||
      typeof record.provenance !== 'object' ||
      typeof (record.provenance as Record<string, unknown>).source !== 'string' ||
      typeof (record.provenance as Record<string, unknown>).observedAt !== 'string' ||
      typeof (record.provenance as Record<string, unknown>).method !== 'string'
    )
      fail('INVALID_HISTORY', `Ledger ${sequence} is missing provenance.`, 'Record which source supplied the header and entries.');
    ledgers.push({
      header: {
        sequence,
        id: String(header.id),
        closeTime: String(header.closeTime),
        protocol: Number(header.protocol),
        networkPassphrase: String(header.networkPassphrase),
        networkId: String(header.networkId),
        ...(header.headerXdr !== undefined ? {headerXdr:base64Key(header.headerXdr,'ledger header',16384)} : {}),
        ...(header.hash ? { hash: String(header.hash) } : {}),
      },
      entries,
      provenance: record.provenance as HistoryLedgerRecord['provenance'],
    });
  }
  ledgers.sort((a, b) => a.header.sequence - b.header.sequence);
  if (data.continuity === 'contiguous') {
    for (let i = 1; i < ledgers.length; i++) {
      if (ledgers[i]!.header.sequence !== ledgers[i - 1]!.header.sequence + 1)
        fail(
          'INVALID_HISTORY',
          'Dataset declares contiguous continuity but has a ledger gap.',
          'Mark the dataset sparse or add the missing ledger slices.',
        );
    }
  }
  const contentHash = typeof data.contentHash === 'string' ? data.contentHash : '';
  const { contentHash: _ignoredHash, ...rest } = data;
  const body = { ...rest, ledgers } as Omit<HistoryDataset, 'contentHash'>;
  const computed = sha(stable(body));
  if (!contentHash || contentHash !== computed)
    fail('HISTORY_HASH_MISMATCH', 'History dataset content hash does not match.', 'Revalidate and reseal the dataset.');
  return { ...body, contentHash } as HistoryDataset;
}

export function sealHistoryDataset(
  input: Omit<HistoryDataset, 'contentHash' | 'format' | 'version' | 'verification'> & {
    format?: typeof HISTORY_FORMAT;
    version?: typeof HISTORY_VERSION;
  },
): HistoryDataset {
  const body = {
    ...input,
    format: HISTORY_FORMAT,
    version: HISTORY_VERSION,
    verification: 'local-validated-dataset' as const,
  };
  const sorted = {
    ...body,
    ledgers: [...body.ledgers]
      .map((record) => ({
        ...record,
        entries: [...record.entries].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)),
      }))
      .sort((a, b) => a.header.sequence - b.header.sequence),
  };
  const contentHash = sha(stable(sorted));
  return parseHistoryDataset({ ...sorted, contentHash });
}

/** Validated local historical dataset provider (works offline). */
export class LocalHistoryProvider implements HistoryProvider {
  id = 'local-history-dataset';
  kind = 'local-dataset' as const;
  verificationLevel = 'local-validated-dataset';
  private byLedger: Map<number, HistoryLedgerRecord>;
  readonly dataset: HistoryDataset;
  constructor(raw: unknown) {
    this.dataset = parseHistoryDataset(raw);
    this.byLedger = new Map(this.dataset.ledgers.map((record) => [record.header.sequence, record]));
  }
  get network() {
    return this.dataset.network.name;
  }
  describe() {
    return {
      available: true,
      archivalCoverage: `ledgers ${this.dataset.ledgers[0]!.header.sequence}–${this.dataset.ledgers.at(-1)!.header.sequence} (${this.dataset.continuity})`,
      consistency: 'per-ledger headers and entries validated and content-hashed locally',
      limits: {
        maxLedgers: HISTORY_LIMITS.ledgers,
        maxEntriesPerLedger: HISTORY_LIMITS.entriesPerLedger,
      },
    };
  }
  async preflight(range: { fromLedger: number; toLedger: number }): Promise<HistoryPreflight> {
    const issues: string[] = [];
    const available = [...this.byLedger.keys()].sort((a, b) => a - b);
    if (!Number.isSafeInteger(range.fromLedger) || !Number.isSafeInteger(range.toLedger))
      issues.push('Ledger range must contain whole numbers.');
    if (range.fromLedger > range.toLedger) issues.push('Ledger range is inverted.');
    if (range.fromLedger < 1) issues.push('Ledger sequences start at 1.');
    if (range.toLedger > 0xffffffff) issues.push('Ledger range exceeds unsigned 32-bit bounds.');
    if (!this.byLedger.has(range.fromLedger)) issues.push(`Ledger ${range.fromLedger} is unavailable.`);
    if (!this.byLedger.has(range.toLedger)) issues.push(`Ledger ${range.toLedger} is unavailable.`);
    if (!issues.length && this.dataset.continuity === 'contiguous') {
      for (let ledger = range.fromLedger; ledger <= range.toLedger; ledger++)
        if (!this.byLedger.has(ledger)) issues.push(`Contiguous range is missing ledger ${ledger}.`);
    }
    let previous: HistoryLedgerRecord | undefined;
    for (const record of this.dataset.ledgers) {
      if (previous) {
        if (BigInt(record.header.closeTime) < BigInt(previous.header.closeTime))
          issues.push(`Ledger ${record.header.sequence} close time moves backwards.`);
        if (record.header.protocol < previous.header.protocol)
          issues.push(`Ledger ${record.header.sequence} protocol decreases.`);
      }
      previous = record;
    }
    return {
      ok: issues.length === 0,
      provider: this.id,
      network: this.dataset.network.name,
      fromLedger: range.fromLedger,
      toLedger: range.toLedger,
      availableLedgers: available,
      issues: [...new Set(issues)],
      verificationLevel: this.verificationLevel,
      archivalCoverage: this.describe().archivalCoverage,
    };
  }
  async header(ledger: number) {
    const record = this.byLedger.get(ledger);
    if (!record) fail('HISTORY_UNAVAILABLE', `Ledger ${ledger} is not in the local historical dataset.`, 'Select an available ledger height.');
    return record.header;
  }
  async entries(ledger: number, keys: string[]) {
    const record = this.byLedger.get(ledger);
    if (!record) fail('HISTORY_UNAVAILABLE', `Ledger ${ledger} is not in the local historical dataset.`, 'Select an available ledger height.');
    const map = new Map(record.entries.map((entry) => [entry.key, entry]));
    return keys
      .filter((key) => {
        try {
          base64Key(key, 'ledger key', 16384);
          return true;
        } catch {
          fail('INVALID_HISTORY', 'Requested ledger key is malformed.', 'Use a base64 XDR LedgerKey.');
        }
      })
      .map((key) => {
        const row = map.get(key);
        if (!row) fail('HISTORY_UNAVAILABLE', 'There is no record for that key at the selected ledger.', 'Capture the key before replaying.');
        return { ...row };
      });
  }
}

// Describes read paths only. CLI inspection remains entirely offline.
export function createConnectedHistoryProvider() {
  return {
    id: 'stellar-testnet-connected-history',
    available: true,
    verificationLevel: 'rpc-header-chain-and-provider-attested-state',
    recentLookback: 32,
    archiveConfigured: Boolean(process.env.SOROBOX_HISTORY_MANIFEST_URL && process.env.SOROBOX_HISTORY_MANIFEST_SHA256),
    next: 'Open Recorded ledger in an environment to fetch and validate a recent or pinned height.',
  };
}

/** Historical fixture replay must not mix ledger heights. */
export function assertSingleLedgerHistory(fixture: FixtureManifestV1, expectedLedger?: number) {
  if (fixture.capture.mixedLedger)
    fail(
      'MIXED_HEIGHT_INPUT',
      `Fixture observations span ledgers ${fixture.capture.sourceLedgerRange.min}–${fixture.capture.sourceLedgerRange.max}. Historical replay requires a single ledger height.`,
      'Select a coherent single-ledger capture or split the observations by ledger height.',
    );
  if (expectedLedger !== undefined) {
    const ledger = fixture.capture.sourceLedgerRange.max;
    if (ledger !== expectedLedger)
      fail(
        'LEDGER_MISMATCH',
        `Fixture belongs to ledger ${ledger}, not the selected historical ledger ${expectedLedger}.`,
        'Choose the matching ledger slice before replaying.',
      );
  }
  return fixture.capture.sourceLedgerRange.max;
}
