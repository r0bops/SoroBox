// Bounded verified-archive adapter contract. A connected archival provider is
// not qualified in this environment and stays disabled with an explicit reason.
// The local provider validates an imported archive bundle offline: contiguous
// ledger headers from a trusted anchor, network identity, contract instances,
// executable WASM digests and explicit present/absent/unavailable states.

import { createHash } from 'node:crypto';
import { canonicalJson } from './fixture.js';
import { PlaygroundError } from './playground-errors.js';
import type { HistoryLedgerHeader, HistoryPreflight } from './history.js';
import { TESTNET_PASSPHRASE } from './public-rpc.js';

export const ARCHIVE_FORMAT = 'sorobox-archive';
export const ARCHIVE_VERSION = 1 as const;
export const ARCHIVE_LIMITS = {
  bytes: 32 * 1024 * 1024,
  ledgers: 64,
  entriesPerLedger: 500,
  entryBytes: 512 * 1024,
  wasmBytes: 1024 * 1024,
  wasms: 32,
} as const;

export type ArchiveEntryState = 'present' | 'proven-absent' | 'unavailable' | 'unsupported';

export interface ArchiveLedger {
  sequence: number;
  hash: string;
  previousHash: string;
  closeTime: string;
  protocol: number;
  networkPassphrase: string;
  networkId: string;
  entries: Array<{
    key: string;
    state: ArchiveEntryState;
    entry?: string | null;
    reason?: string;
  }>;
  wasm?: Array<{ sha256: string; bytes: string; majorVersion?: number }>;
}

export interface ArchiveBundle {
  format: typeof ARCHIVE_FORMAT;
  version: typeof ARCHIVE_VERSION;
  network: { name: string; passphrase: string; networkId: string; rpcUrl: string };
  trustedAnchor: { ledger: number; hash: string; source: string };
  continuity: 'verified-from-anchor';
  coverage: 'complete-ledger-range' | 'entries-only';
  source: {
    provider: string;
    license: string;
    redistribution: 'permitted' | 'local-fixture-only';
    verifiedAt: string;
    note: string;
  };
  ledgers: ArchiveLedger[];
  contentHash: string;
}

export interface ArchiveEntryResult {
  key: string;
  state: ArchiveEntryState;
  entry?: string | null;
  reason?: string;
  independence: 'hash-chain-validated' | 'provider-attested';
}

export interface ArchiveResolvedRange {
  fromLedger: number;
  toLedger: number;
  covered: boolean;
  reason?: string;
  protocol?: number;
  independentlyValidated: string[];
  providerAttested: string[];
}

export interface ArchiveProvider {
  id: string;
  kind: 'local-archive' | 'connected-archive';
  archive: true;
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
  entries(ledger: number, keys: string[]): Promise<Array<{ key: string; entry: string | null }>>;
  trustedAnchor(): { ledger: number; hash: string; source: string } | undefined;
  resolvedRange(range: { fromLedger: number; toLedger: number }): ArchiveResolvedRange;
  readEntries(ledger: number, keys: string[]): Promise<ArchiveEntryResult[]>;
  readWasm(ledger: number, sha256: string): Promise<{ state: ArchiveEntryState; bytes?: Buffer; majorVersion?: number; reason?: string }>;
  ttl(ledger: number, key: string): Promise<{ liveUntilLedgerSeq: number | null; enforceable: false; note: string }>;
}

function archiveError(code: string, message: string, next: string, status = 422): never {
  throw new PlaygroundError(code, status, message, next);
}

function sha256(data: Buffer | string): string {
  return createHash('sha256').update(data).digest('hex');
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function headerHash(ledger: Omit<ArchiveLedger, 'hash' | 'entries' | 'wasm'>): string {
  return sha256(
    canonicalJson({
      sequence: ledger.sequence,
      previousHash: ledger.previousHash,
      closeTime: ledger.closeTime,
      protocol: ledger.protocol,
      networkPassphrase: ledger.networkPassphrase,
      networkId: ledger.networkId,
    }),
  );
}

export function parseArchiveBundle(raw: unknown): ArchiveBundle {
  if (!isRecord(raw)) archiveError('INVALID_ARCHIVE', 'Expected a sorobox-archive object.', 'Import a validated archive bundle.');
  const serialized = JSON.stringify(raw);
  if (Buffer.byteLength(serialized) > ARCHIVE_LIMITS.bytes)
    archiveError('ARCHIVE_TOO_LARGE', 'Archive bundle exceeds 32 MiB.', 'Slice the archive to fewer ledgers.');
  if (raw.format !== ARCHIVE_FORMAT || raw.version !== ARCHIVE_VERSION) {
    if (typeof raw.version === 'number' && raw.version > ARCHIVE_VERSION)
      archiveError('UNSUPPORTED_ARCHIVE_VERSION', `Archive version ${raw.version} is newer than supported version ${ARCHIVE_VERSION}.`, 'Upgrade SoroBox.');
    archiveError('INVALID_ARCHIVE', 'Unsupported archive format or version.', 'Use a version 1 sorobox-archive bundle.');
  }
  if (/S[A-Z2-7]{55}/.test(serialized)) archiveError('INVALID_ARCHIVE', 'Remove secret keys from archive bundles.', 'Use public ledger data only.');
  const network = raw.network;
  if (!isRecord(network) || network.passphrase !== TESTNET_PASSPHRASE)
    archiveError('ARCHIVE_NETWORK_MISMATCH', 'Archive network does not match the pinned Stellar testnet.', 'Only import bundles for the pinned testnet.');
  if (typeof network.networkId !== 'string' || !/^[a-f0-9]{64}$/.test(network.networkId))
    archiveError('INVALID_ARCHIVE', 'Archive network identity is missing.', 'Include the verified network ID.');
  const anchor = raw.trustedAnchor;
  if (!isRecord(anchor) || !Number.isSafeInteger(anchor.ledger) || typeof anchor.hash !== 'string' || !/^[a-f0-9]{64}$/.test(anchor.hash))
    archiveError('ARCHIVE_ANCHOR_REQUIRED', 'Archive requires a trusted anchor ledger and hash.', 'Pin the trusted anchor from an approved source.');
  if (!Array.isArray(raw.ledgers) || !raw.ledgers.length || raw.ledgers.length > ARCHIVE_LIMITS.ledgers)
    archiveError('INVALID_ARCHIVE', `Archive must contain 1–${ARCHIVE_LIMITS.ledgers} ledgers.`, 'Slice the archive.');
  if (!isRecord(raw.source) || raw.source.redistribution !== 'permitted' && raw.source.redistribution !== 'local-fixture-only')
    archiveError('ARCHIVE_PROVENANCE_REQUIRED', 'Archive must declare provenance, license and redistribution permission.', 'Only use data whose redistribution is permitted.');
  const ledgers: ArchiveLedger[] = [];
  let previous: ArchiveLedger | undefined;
  const wasmSeen = new Set<string>();
  for (const [index, item] of raw.ledgers.entries()) {
    if (!isRecord(item)) archiveError('INVALID_ARCHIVE', `Ledger record ${index} is invalid.`, 'Fix the archive bundle.');
    if (
      !Number.isSafeInteger(item.sequence) ||
      (item.sequence as number) < 1 ||
      typeof item.hash !== 'string' ||
      !/^[a-f0-9]{64}$/.test(item.hash) ||
      typeof item.previousHash !== 'string' ||
      !/^[a-f0-9]{64}$/.test(item.previousHash) ||
      typeof item.closeTime !== 'string' ||
      !/^\d{1,20}$/.test(item.closeTime) ||
      !Number.isSafeInteger(item.protocol)
    )
      archiveError('INVALID_ARCHIVE', `Ledger ${String(item.sequence)} has malformed header fields.`, 'Fix the archive bundle.');
    if (item.networkPassphrase !== network.passphrase || item.networkId !== network.networkId)
      archiveError('ARCHIVE_NETWORK_MISMATCH', `Ledger ${item.sequence} belongs to a mixed or mismatched network.`, 'Use a single-network archive.');
    const header = {
      sequence: item.sequence as number,
      previousHash: item.previousHash,
      closeTime: item.closeTime,
      protocol: item.protocol as number,
      networkPassphrase: item.networkPassphrase as string,
      networkId: item.networkId as string,
    };
    const computed = headerHash(header);
    if (computed !== item.hash)
      archiveError('ARCHIVE_HEADER_HASH_MISMATCH', `Ledger ${item.sequence} header hash does not match its contents.`, 'The bundle was corrupted or modified.');
    if (index === 0) {
      if (header.sequence < (anchor.ledger as number))
        archiveError('ARCHIVE_OUT_OF_RANGE', `Archive starts at ledger ${header.sequence}, before the trusted anchor ${anchor.ledger}.`, 'Start at or after the trusted anchor.');
      if (header.sequence === anchor.ledger && item.hash !== anchor.hash)
        archiveError('ARCHIVE_ANCHOR_MISMATCH', 'First archived ledger does not match the trusted anchor hash.', 'Provide the ledger matching the pinned anchor.');
    } else if (previous) {
      if (header.sequence !== previous.sequence + 1)
        archiveError('ARCHIVE_HEADER_GAP', `Archive has a header gap between ${previous.sequence} and ${header.sequence}.`, 'Provide contiguous headers from the trusted anchor; gaps are rejected.');
      if (header.previousHash !== previous.hash)
        archiveError('ARCHIVE_CONTINUITY_MISMATCH', `Ledger ${header.sequence} does not chain to ledger ${previous.sequence}.`, 'Reject the bundle; continuity to the anchor failed.');
    }
    if (header.sequence === anchor.ledger && item.hash !== anchor.hash)
      archiveError('ARCHIVE_ANCHOR_MISMATCH', 'Archived ledger does not match the trusted anchor hash.', 'Verify the trusted anchor.');
    if (!Array.isArray(item.entries) || item.entries.length > ARCHIVE_LIMITS.entriesPerLedger)
      archiveError('INVALID_ARCHIVE', `Ledger ${header.sequence} entry list is invalid.`, 'Reduce entries per ledger.');
    const entries: ArchiveLedger['entries'] = [];
    for (const entry of item.entries) {
      if (
        !isRecord(entry) ||
        typeof entry.key !== 'string' ||
        !entry.key ||
        entry.key.length > 4096 ||
        !['present', 'proven-absent', 'unavailable', 'unsupported'].includes(String(entry.state))
      )
        archiveError('INVALID_ARCHIVE', `Ledger ${header.sequence} has an invalid entry record.`, 'Entries need a key and explicit state.');
      if (entry.state === 'present') {
        if (typeof entry.entry !== 'string' || entry.entry.length > ARCHIVE_LIMITS.entryBytes || entry.entry.length % 4 !== 0)
          archiveError('ARCHIVE_MISSING_KEY_EVIDENCE', `Present entry ${entry.key.slice(0, 24)}… in ledger ${header.sequence} has no bounded XDR evidence.`, 'A present marker requires the ledger entry XDR.');
        const bytes = Buffer.from(entry.entry, 'base64');
        if (bytes.toString('base64') !== entry.entry)
          archiveError('INVALID_ARCHIVE', `Entry ${entry.key.slice(0, 24)}… is not canonical base64.`, 'Fix the entry evidence.');
      } else if (entry.entry !== undefined && entry.entry !== null) {
        archiveError('ARCHIVE_MISSING_KEY_EVIDENCE', `Entry ${entry.key.slice(0, 24)}… is marked ${String(entry.state)} but carries entry data.`, 'Remove contradictory entry bytes.');
      } else if (entry.state === 'proven-absent' && (typeof entry.reason !== 'string' || !entry.reason.trim())) {
        archiveError('ARCHIVE_MISSING_KEY_EVIDENCE', `Entry ${entry.key.slice(0, 24)}… claims absence without proof or coverage reason.`, 'Absence must be backed by complete coverage or an existence proof.');
      }
      entries.push({
        key: entry.key,
        state: entry.state as ArchiveEntryState,
        ...(entry.state === 'present'
          ? { entry: entry.entry as string }
          : { ...(typeof entry.reason === 'string' ? { reason: entry.reason.slice(0, 200) } : {}) }),
      });
    }
    const wasm: NonNullable<ArchiveLedger['wasm']> = [];
    if (item.wasm !== undefined) {
      if (!Array.isArray(item.wasm) || item.wasm.length > ARCHIVE_LIMITS.wasms)
        archiveError('INVALID_ARCHIVE', `Ledger ${header.sequence} WASM list is invalid.`, 'Limit executable records.');
      for (const record of item.wasm) {
        if (
          !isRecord(record) ||
          typeof record.sha256 !== 'string' ||
          !/^[a-f0-9]{64}$/.test(record.sha256) ||
          typeof record.bytes !== 'string'
        )
          archiveError('INVALID_ARCHIVE', 'Archive WASM record is malformed.', 'Pin decoded WASM bytes with a SHA-256 digest.');
        if (wasmSeen.has(record.sha256))
          archiveError('INVALID_ARCHIVE', `Duplicate WASM digest ${record.sha256.slice(0, 12)}… in archive.`, 'Deduplicate executable records.');
        const bytes = Buffer.from(record.bytes, 'base64');
        if (
          bytes.length > ARCHIVE_LIMITS.wasmBytes ||
          bytes.length < 8 ||
          bytes.toString('base64') !== record.bytes ||
          bytes.subarray(0, 4).toString('hex') !== '0061736d' ||
          sha256(bytes) !== record.sha256
        )
          archiveError('ARCHIVE_WASM_DIGEST_MISMATCH', `Archived WASM ${record.sha256.slice(0, 12)}… failed bytes or digest validation.`, 'Re-import the verified archive.');
        wasmSeen.add(record.sha256);
        wasm.push({
          sha256: record.sha256,
          bytes: record.bytes,
          ...(typeof record.majorVersion === 'number' ? { majorVersion: record.majorVersion } : {}),
        });
      }
    }
    const ledger: ArchiveLedger = { ...header, hash: item.hash as string, entries, ...(wasm.length ? { wasm } : {}) };
    ledgers.push(ledger);
    previous = ledger;
  }
  // Verify every consecutive header chains, including when the bundle starts
  // exactly at the anchor.
  for (let i = 1; i < ledgers.length; i++) {
    if (ledgers[i]!.previousHash !== ledgers[i - 1]!.hash)
      archiveError('ARCHIVE_CONTINUITY_MISMATCH', `Ledger ${ledgers[i]!.sequence} does not chain to its predecessor.`, 'Continuity verification failed.');
  }
  const content = {
    format: ARCHIVE_FORMAT as typeof ARCHIVE_FORMAT,
    version: ARCHIVE_VERSION as typeof ARCHIVE_VERSION,
    network: raw.network as ArchiveBundle['network'],
    trustedAnchor: raw.trustedAnchor as ArchiveBundle['trustedAnchor'],
    continuity: 'verified-from-anchor' as const,
    coverage: raw.coverage === 'entries-only' ? ('entries-only' as const) : ('complete-ledger-range' as const),
    source: raw.source as ArchiveBundle['source'],
    ledgers,
  };
  const bundle: ArchiveBundle = { ...content, contentHash: sha256(canonicalJson(content)) };
  if (raw.contentHash !== undefined && raw.contentHash !== bundle.contentHash)
    archiveError('ARCHIVE_HASH_MISMATCH', 'Archive content hash does not match its contents.', 'The bundle was modified or corrupted.');
  return bundle;
}

export function sealArchiveBundle(input: Omit<ArchiveBundle, 'contentHash' | 'format' | 'version' | 'continuity'>): ArchiveBundle {
  const body = {
    format: ARCHIVE_FORMAT,
    version: ARCHIVE_VERSION,
    network: input.network,
    trustedAnchor: input.trustedAnchor,
    continuity: 'verified-from-anchor' as const,
    coverage: input.coverage,
    source: input.source,
    ledgers: input.ledgers,
  };
  return parseArchiveBundle({ ...body, contentHash: sha256(canonicalJson(body)) });
}

export class LocalArchiveProvider implements ArchiveProvider {
  readonly id = 'local-verified-archive';
  readonly kind = 'local-archive' as const;
  readonly archive = true as const;
  readonly network: string;
  readonly verificationLevel = 'hash-chain-validated-archive';
  constructor(readonly dataset: ArchiveBundle) {
    this.network = dataset.network.name;
  }
  static from(raw: unknown) {
    return new LocalArchiveProvider(parseArchiveBundle(raw));
  }
  trustedAnchor() {
    return this.dataset.trustedAnchor;
  }
  describe() {
    return {
      available: true,
      archivalCoverage: `${this.dataset.coverage} · ledgers ${this.dataset.ledgers[0]?.sequence}–${this.dataset.ledgers.at(-1)?.sequence}`,
      consistency: 'verified contiguous headers from the trusted anchor; entries require present/absent states',
      limits: { maxLedgers: ARCHIVE_LIMITS.ledgers, maxEntriesPerLedger: ARCHIVE_LIMITS.entriesPerLedger },
    };
  }
  resolvedRange(range: { fromLedger: number; toLedger: number }): ArchiveResolvedRange {
    const first = this.dataset.ledgers[0]!;
    const last = this.dataset.ledgers.at(-1)!;
    const covered =
      Number.isSafeInteger(range.fromLedger) &&
      Number.isSafeInteger(range.toLedger) &&
      range.fromLedger >= first.sequence &&
      range.toLedger <= last.sequence &&
      range.fromLedger <= range.toLedger;
    const protocols = [...new Set(this.dataset.ledgers.map((ledger) => ledger.protocol))];
    const base = {
      fromLedger: range.fromLedger,
      toLedger: range.toLedger,
      covered,
    };
    return {
      ...base,
      ...(!covered
        ? { reason: `Requested ledger range ${range.fromLedger}–${range.toLedger} is outside archived coverage ${first.sequence}–${last.sequence}.` }
        : protocols.length > 1
          ? { reason: `Archive spans multiple protocols (${protocols.join(', ')}) within the requested range.` }
          : { protocol: protocols[0]! }),
      independentlyValidated: [
        `anchors:${this.dataset.trustedAnchor.ledger}:${this.dataset.trustedAnchor.hash}`,
        ...this.dataset.ledgers.map((ledger) => `header:${ledger.sequence}:${ledger.hash}`),
      ],
      providerAttested: this.dataset.ledgers.flatMap((ledger) => [
        ...ledger.entries.map((entry) => `entry:${ledger.sequence}:${entry.key.slice(0, 24)}`),
        ...(ledger.wasm ?? []).map((record) => `wasm:${ledger.sequence}:${record.sha256.slice(0, 16)}`),
      ]),
    };
  }
  async preflight(range: { fromLedger: number; toLedger: number }): Promise<HistoryPreflight> {
    const resolved = this.resolvedRange(range);
    const issues: string[] = [];
    if (!resolved.covered) issues.push(resolved.reason ?? 'Outside archived coverage.');
    if (resolved.covered && resolved.protocol === undefined && resolved.reason) issues.push(resolved.reason);
    return {
      ok: issues.length === 0,
      provider: this.id,
      network: this.network,
      fromLedger: range.fromLedger,
      toLedger: range.toLedger,
      availableLedgers: this.dataset.ledgers.map((ledger) => ledger.sequence),
      issues,
      verificationLevel: this.verificationLevel,
      archivalCoverage: this.describe().archivalCoverage,
    };
  }
  private ledger(sequence: number): ArchiveLedger {
    const ledger = this.dataset.ledgers.find((item) => item.sequence === sequence);
    if (!ledger)
      archiveError('ARCHIVE_OUT_OF_RANGE', `Ledger ${sequence} is not in the verified archive range.`, 'Choose an archived ledger inside verified coverage.');
    return ledger!;
  }
  async header(sequence: number) {
    const ledger = this.ledger(sequence);
    return {
      sequence: ledger.sequence,
      id: ledger.hash,
      closeTime: ledger.closeTime,
      protocol: ledger.protocol,
      networkPassphrase: ledger.networkPassphrase,
      networkId: ledger.networkId,
      hash: ledger.hash,
    };
  }
  async entries(sequence: number, keys: string[]) {
    const results = await this.readEntries(sequence, keys);
    return results.map((item) => ({
      key: item.key,
      entry: item.state === 'present' ? (item.entry ?? null) : null,
    }));
  }
  async readEntries(sequence: number, keys: string[]): Promise<ArchiveEntryResult[]> {
    const ledger = this.ledger(sequence);
    if (!Array.isArray(keys) || !keys.length || keys.length > ARCHIVE_LIMITS.entriesPerLedger)
      archiveError('INVALID_INPUT', 'Provide 1–500 ledger keys.', 'Reduce the requested key list.');
    return keys.map((key) => {
      const found = ledger.entries.find((entry) => entry.key === key);
      if (!found)
        return {
          key,
          state: 'unavailable' as const,
          reason: 'No present or proven-absent record for this key in the selected archive coverage.',
          independence: 'hash-chain-validated' as const,
        };
      return {
        key,
        state: found.state,
        ...(found.state === 'present' ? { entry: found.entry ?? null } : {}),
        ...(found.reason ? { reason: found.reason } : {}),
        independence: 'provider-attested' as const,
      };
    });
  }
  async readWasm(sequence: number, digest: string) {
    const ledger = this.ledger(sequence);
    const found = ledger.wasm?.find((record) => record.sha256 === digest);
    if (!found)
      return {
        state: 'unavailable' as const,
        reason: `Executable WASM ${digest.slice(0, 12)}… is not included in archived ledger ${sequence}.`,
      };
    return {
      state: 'present' as const,
      bytes: Buffer.from(found.bytes, 'base64'),
      ...(found.majorVersion !== undefined ? { majorVersion: found.majorVersion } : {}),
    };
  }
  async ttl(sequence: number, key: string) {
    const ledger = this.ledger(sequence);
    const found = ledger.entries.find((entry) => entry.key === key);
    if (!found || found.state !== 'present') {
      return {
        liveUntilLedgerSeq: null,
        enforceable: false as const,
        note: 'TTL metadata is unavailable for this key; expiry is not proven by this archive.',
      };
    }
    return {
      liveUntilLedgerSeq: null,
      enforceable: false as const,
      note: 'Archived bytes do not carry a verified liveUntilLedgerSeq; local TTL enforcement is unsupported on the pinned backend.',
    };
  }
}

export const CONNECTED_ARCHIVE_REQUIREMENTS = {
  available: false as const,
  reason:
    'No connected archival provider with verified per-ledger continuity, contract instance/WASM proofs, complete coverage and redistribution permission has been qualified in this environment.',
  next: 'Qualify an approved archival provider, record its trust anchor and coverage, then enable historical execution with live fallback disabled.',
  requirements: [
    'Immutable ledger headers chained to a trusted anchor',
    'Contract instance, WASM digest, dependency state and TTL evidence per ledger',
    'Explicit present, proven-absent, unavailable and unsupported classifications',
    'Rejection of gaps, mixed networks and out-of-range requests',
    'Redistribution permission for cached verified data',
  ],
};

/** Disabled connected provider. Every operation fails closed with the exact requirement. */
export function createConnectedArchiveProvider(): ArchiveProvider {
  const unavailable = () => {
    throw new PlaygroundError(
      'ARCHIVAL_PROVIDER_UNAVAILABLE',
      422,
      CONNECTED_ARCHIVE_REQUIREMENTS.reason,
      CONNECTED_ARCHIVE_REQUIREMENTS.next,
    );
  };
  return {
    id: 'connected-archive-disabled',
    kind: 'connected-archive',
    archive: true,
    network: 'Stellar testnet',
    verificationLevel: 'unverified',
    describe: () => ({
      available: false,
      reason: CONNECTED_ARCHIVE_REQUIREMENTS.reason,
      archivalCoverage: 'none',
      consistency: 'not qualified',
      limits: { maxLedgers: 0, maxEntriesPerLedger: 0 },
    }),
    trustedAnchor: () => undefined,
    resolvedRange: () => unavailable(),
    preflight: async () => unavailable(),
    header: async () => unavailable(),
    entries: async () => unavailable(),
    readEntries: async () => unavailable(),
    readWasm: async () => unavailable(),
    ttl: async () => unavailable(),
  };
}

/** Materialize a read-only base at one ledger; live fallback is always false. */
export function materializeArchiveBase(
  provider: LocalArchiveProvider,
  range: { fromLedger: number; toLedger: number },
) {
  const resolved = provider.resolvedRange(range);
  if (!resolved.covered)
    archiveError('ARCHIVE_OUT_OF_RANGE', resolved.reason ?? 'Outside archived coverage.', 'Choose a verified ledger range.');
  if (resolved.protocol === undefined)
    archiveError('ARCHIVE_PROTOCOL_MISMATCH', resolved.reason ?? 'Archive protocol range is not consistent.', 'Pin an exact ledger and compatible host protocol.');
  const ledgers = provider.dataset.ledgers.filter(
    (ledger) => ledger.sequence >= range.fromLedger && ledger.sequence <= range.toLedger,
  );
  return {
    mode: 'verified-historical-state' as const,
    sourceLedger: range.toLedger,
    network: provider.dataset.network.name,
    networkId: provider.dataset.network.networkId,
    protocol: resolved.protocol,
    liveFallback: false as const,
    readOnly: true as const,
    trustedAnchor: provider.dataset.trustedAnchor,
    provenance: {
      provider: provider.dataset.source.provider,
      license: provider.dataset.source.license,
      redistribution: provider.dataset.source.redistribution,
      note: provider.dataset.source.note,
      verificationLevel: provider.verificationLevel,
    },
    ledgers: ledgers.map((ledger) => ({
      sequence: ledger.sequence,
      hash: ledger.hash,
      closeTime: ledger.closeTime,
      protocol: ledger.protocol,
      entries: ledger.entries,
      wasm: (ledger.wasm ?? []).map((record) => ({ sha256: record.sha256, bytes: record.bytes.length })),
    })),
    independence: {
      validated: resolved.independentlyValidated,
      providerAttested: resolved.providerAttested,
    },
    ttlEnforceable: false as const,
  };
}
