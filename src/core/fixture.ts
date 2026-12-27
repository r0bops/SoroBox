import { createHash } from 'node:crypto';
import { StrKey, xdr } from '@stellar/stellar-sdk';
import type { LabRun, Scenario, Setup } from './lab-types.js';
import type { PlaygroundProject } from './project-file.js';
import { PlaygroundError } from './playground-errors.js';

export const FIXTURE_FORMAT = 'sorobox-fixture' as const;
export const FIXTURE_VERSION = 1 as const;
export const FIXTURE_MAX_BYTES = 32 * 1024 * 1024;
export const FIXTURE_LIMITS = {
  bytes: FIXTURE_MAX_BYTES,
  artifacts: 16,
  observations: 2000,
  rpcObservations: 200,
  entryXdrBytes: 256 * 1024,
  failedRequests: 100,
  strings: 4096,
  depth: 60,
  nodes: 60000,
  valueBytes: 32 * 1024,
} as const;

export type ProvenanceKind = 'original' | 'derived' | 'synthetic';

export interface FixtureProvenance {
  kind: ProvenanceKind;
  observedAt: string;
  source: string;
  network: string;
  passphrase: string;
  ledger: number;
  protocol?: number;
}

export interface RpcObservation {
  kind: 'rpc';
  id: string;
  method: 'getNetwork' | 'getLatestLedger' | 'getLedgers';
  params: Record<string, unknown>;
  paramsHash: string;
  result: unknown;
  provenance: FixtureProvenance;
}

export interface FixtureEntry {
  key: string;
  xdr: string;
  lastModifiedLedgerSeq?: number;
  liveUntilLedgerSeq?: number;
}

export interface LedgerEntryObservation {
  kind: 'entry';
  id: string;
  key: string;
  entry: FixtureEntry | null;
  provenance: FixtureProvenance;
  requiredBy: string;
}

export type FixtureObservation = RpcObservation | LedgerEntryObservation;

export interface FailedRequest {
  method: string;
  paramsHash: string;
  error: string;
  observedAt: string;
  source: string;
}

export interface FixtureArtifact {
  fileName: string;
  sha256: string;
  wasmBase64: string;
  kind: ProvenanceKind;
  protocol?: number;
}

export interface FixtureContractRef {
  alias: string;
  contract?: string;
  artifactSha256?: string;
  deployer?: string;
  testnet?: string;
  salt?: string;
  kind: ProvenanceKind;
}

export interface FixtureActorRef {
  name: string;
  address?: string;
  xlm: string;
  role?: string;
  kind: ProvenanceKind;
}

export interface FixtureManifestV1 {
  format: typeof FIXTURE_FORMAT;
  version: typeof FIXTURE_VERSION;
  id: string;
  name: string;
  createdAt: string;
  network: {
    name: string;
    passphrase: string;
    networkId: string;
    rpcUrl: string;
  };
  capture: {
    startedAt: string;
    finishedAt: string;
    sourceLedgerRange: { min: number; max: number };
    mixedLedger: boolean;
    coherentPointInTime: boolean;
    protocol: number;
    backend: string;
    workerVersion: string;
    workerRevision: string;
    initialClock: { sequence: number; timestamp: string | null };
  };
  stateMode: 'captured-observations';
  artifacts: FixtureArtifact[];
  contracts: FixtureContractRef[];
  actors: FixtureActorRef[];
  setup: Setup;
  scenario: Scenario;
  observations: FixtureObservation[];
  absentKeys: string[];
  ttlMetadata: Array<{ key: string; liveUntilLedgerSeq: number | null; sourceLedger: number }>;
  overrides: unknown[];
  failedRequests: FailedRequest[];
  requiredCapabilities: string[];
  parent?: { id: string; contentHash: string; kind: 'capture' | 'recapture' | 'branch' };
  provenance: {
    values: Record<string, ProvenanceKind>;
    notes: string[];
  };
  contentHash: string;
}

export interface CaptureLogRecord {
  ts: string;
  method: string;
  params: Record<string, unknown>;
  result: unknown;
}

// Ignore display labels and volatile job IDs, while retaining the exact calls,
// actors, deployment digests, time advances and cleanup executed by a case.
export function scenarioFingerprint(scenario: Scenario): string {
  const { id, version, setup, steps, teardown, requiredCapabilities } = scenario;
  return canonicalHash({ id, version, setup, steps, teardown: teardown ?? [], requiredCapabilities: requiredCapabilities ?? [] });
}

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map((item) => canonicalJson(item)).join(',') + ']';
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, item]) => item !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return '{' + entries.map(([key, item]) => JSON.stringify(key) + ':' + canonicalJson(item)).join(',') + '}';
}

export function sha256Hex(value: string | Buffer): string {
  return createHash('sha256').update(value).digest('hex');
}

export function canonicalHash(value: unknown): string {
  return sha256Hex(canonicalJson(value));
}

function fixtureError(code: string, message: string, next: string): PlaygroundError {
  return new PlaygroundError(code, 422, message, next);
}

function fail(message: string, code = 'INVALID_FIXTURE'): never {
  throw fixtureError(code, message, 'Review the fixture manifest or capture a fresh fixture.');
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function boundedString(value: unknown, name: string, max: number = FIXTURE_LIMITS.strings): string {
  if (typeof value !== 'string' || !value || value.length > max)
    fail(`${name} must be a non-empty string up to ${max} characters.`);
  return value;
}

function safeInt(value: unknown, name: string, min = 0, max = Number.MAX_SAFE_INTEGER): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max)
    fail(`${name} must be an integer between ${min} and ${max}.`);
  return value;
}

function isoTime(value: unknown, name: string): string {
  if (typeof value !== 'string' || value.length > 40 || !Number.isFinite(Date.parse(value)))
    fail(`${name} must be an ISO timestamp.`);
  return value;
}

function base64(value: unknown, name: string, maxBytes = FIXTURE_LIMITS.entryXdrBytes): string {
  if (
    typeof value !== 'string' ||
    !value ||
    value.length % 4 !== 0 ||
    !/^[A-Za-z0-9+/]*={0,2}$/.test(value)
  )
    fail(`${name} must be canonical base64.`);
  const bytes = Buffer.from(value, 'base64');
  if (bytes.toString('base64') !== value || bytes.length > maxBytes)
    fail(`${name} is not canonical base64 or exceeds ${maxBytes} bytes.`);
  return value;
}

export function boundedTree(value: unknown, label: string) {
  const stack: [unknown, number][] = [[value, 0]];
  let nodes = 0;
  const count = (v: unknown) => {
    if (++nodes > FIXTURE_LIMITS.nodes) fail(`${label} exceeds the object limit.`);
    if (typeof v === 'string' && v.length > FIXTURE_LIMITS.bytes) fail(`${label} contains an oversized string.`);
    if (typeof v === 'number' && !Number.isFinite(v)) fail(`${label} contains an invalid number.`);
  };
  count(value);
  while (stack.length) {
    const [item, depth] = stack.pop()!;
    if (depth > FIXTURE_LIMITS.depth) fail(`${label} exceeds the nesting limit.`);
    if (item && typeof item === 'object') {
      for (const [key, child] of Object.entries(item)) {
        if (key === '__proto__' || key === 'prototype' || key === 'constructor')
          fail(`${label} contains a forbidden key.`);
        count(child);
        stack.push([child, depth + 1]);
      }
    }
  }
}

export function validateReadParams(method: string, params: unknown): Record<string, unknown> {
  if (!record(params)) fail('RPC observation params must be an object.');
  const keys = Object.keys(params);
  if (method === 'getLedgerEntries') {
    const list = params.keys;
    if (
      keys.length !== 1 ||
      !Array.isArray(list) ||
      list.length < 1 ||
      list.length > 200 ||
      !list.every((key) => typeof key === 'string' && key.length > 0 && key.length <= 16384 && key.length % 4 === 0 && /^[A-Za-z0-9+/]+={0,2}$/.test(key))
    )
      fail('Invalid getLedgerEntries observation params.');
    return { keys: [...list] };
  }
  if (method === 'getLedgers') {
    if (
      keys.length !== 2 ||
      !safeInt(params.startLedger, 'startLedger', 1, 0xffffffff) ||
      !record(params.pagination) ||
      Object.keys(params.pagination).length !== 1 ||
      params.pagination.limit !== 1
    )
      fail('Invalid getLedgers observation params.');
    return { startLedger: params.startLedger, pagination: { limit: 1 } };
  }
  if (method === 'getNetwork' || method === 'getLatestLedger') {
    if (keys.length !== 0) fail(`${method} takes no params.`);
    return {};
  }
  fail(`Unsupported fixture RPC method ${method}.`);
}

function validateResult(method: string, result: unknown): unknown {
  boundedTree(result, `${method} result`);
  if (!record(result)) fail(`${method} result must be an object.`);
  if (method === 'getNetwork') {
    if (
      typeof result.passphrase !== 'string' ||
      typeof result.protocolVersion !== 'number' ||
      !Number.isSafeInteger(result.protocolVersion) ||
      (result.networkId !== undefined &&
        (typeof result.networkId !== 'string' || !/^[a-f0-9]{64}$/.test(result.networkId)))
    )
      fail('Invalid getNetwork observation result.');
  } else if (method === 'getLatestLedger') {
    if (
      typeof result.sequence !== 'number' ||
      !Number.isSafeInteger(result.sequence) ||
      result.sequence <= 0 ||
      typeof result.protocolVersion !== 'number'
    )
      fail('Invalid getLatestLedger observation result.');
  } else if (method === 'getLedgers') {
    if (
      typeof result.latestLedger !== 'number' ||
      !Array.isArray(result.ledgers) ||
      result.ledgers.length > 10
    )
      fail('Invalid getLedgers observation result.');
  }
  return result;
}

function validateProvenance(raw: unknown, name: string): FixtureProvenance {
  if (!record(raw)) fail(`${name} must be an object.`);
  const kind = raw.kind;
  if (kind !== 'original' && kind !== 'derived' && kind !== 'synthetic')
    fail(`${name}.kind must be original, derived or synthetic.`);
  return {
    kind,
    observedAt: isoTime(raw.observedAt, `${name}.observedAt`),
    source: boundedString(raw.source, `${name}.source`, 128),
    network: boundedString(raw.network, `${name}.network`, 128),
    passphrase: boundedString(raw.passphrase, `${name}.passphrase`, 256),
    ledger: safeInt(raw.ledger, `${name}.ledger`, 1, 0xffffffff),
    ...(raw.protocol === undefined
      ? {}
      : { protocol: safeInt(raw.protocol, `${name}.protocol`, 1, 1000) }),
  };
}

export function validateObservations(fixture: Pick<RecordedReads, 'network' | 'observations'>) {
  if (!Array.isArray(fixture.observations) || fixture.observations.length > FIXTURE_LIMITS.observations)
    fail(`Fixtures support up to ${FIXTURE_LIMITS.observations} observations.`);
  let rpcCount = 0;
  const ledgers = new Set<number>();
  for (const observation of fixture.observations) {
    if (!record(observation)) fail('Invalid observation.');
    const provenance = validateProvenance(observation.provenance, 'observation.provenance');
    if (!['original', 'derived', 'synthetic'].includes(provenance.kind))
      fail('Invalid observation provenance kind.');
    ledgers.add(provenance.ledger);
    if (provenance.passphrase !== fixture.network.passphrase)
      fail('Observation network passphrase differs from fixture network identity.');
    if (observation.kind === 'rpc') {
      rpcCount++;
      const method = observation.method;
      if (method !== 'getNetwork' && method !== 'getLatestLedger' && method !== 'getLedgers')
        fail('Unsupported RPC observation method.');
      const params = validateReadParams(method, observation.params);
      const paramsHash = canonicalHash(params);
      if (observation.paramsHash !== paramsHash)
        fail(`Observation ${observation.id ?? method} params hash mismatch.`, 'FIXTURE_HASH_MISMATCH');
      observation.params = params;
      validateResult(method, observation.result);
    } else if (observation.kind === 'entry') {
      base64(observation.key, 'observation.key', 16384);
      if (observation.entry === null) {
        // Authoritative absence recorded by the RPC response.
      } else {
        if (!record(observation.entry)) fail('Invalid ledger entry observation.');
        base64(observation.entry.key, 'entry.key', 16384);
        if (observation.entry.key !== observation.key) fail('Ledger entry key mismatch.');
        const entryBytes = Buffer.from(base64(observation.entry.xdr, 'entry.xdr'), 'base64');
        try {
          xdr.LedgerEntryData.fromXdr(entryBytes);
        } catch {
          fail('Ledger entry observation XDR does not decode.');
        }
        if (observation.entry.liveUntilLedgerSeq !== undefined)
          safeInt(observation.entry.liveUntilLedgerSeq, 'entry.liveUntilLedgerSeq', 0, 0xffffffff);
      }
      boundedString(observation.requiredBy, 'observation.requiredBy', 256);
    } else fail('Unknown observation kind.');
    boundedString(observation.id, 'observation.id', 128);
  }
  if (rpcCount > FIXTURE_LIMITS.rpcObservations) fail('Too many RPC observations.');
  return ledgers;
}

/** Validate and migrate a portable fixture. Legacy scenarios are never reinterpreted. */
export function parseFixture(raw: unknown): FixtureManifestV1 {
  if (!record(raw)) fail('Expected a SoroBox fixture object.');
  if (raw.format !== FIXTURE_FORMAT) {
    if (raw.format === 'sorobox')
      fail(
        'A SoroBox project or scenario is not an offline fixture. Capture a fixture explicitly.',
        'LEGACY_SCENARIO_NOT_FIXTURE',
      );
    fail('Choose a SoroBox fixture file (format "sorobox-fixture").');
  }
  if (raw.version !== FIXTURE_VERSION) {
    if (typeof raw.version === 'number' && raw.version > FIXTURE_VERSION)
      fail(
        `Fixture version ${raw.version} is newer than supported version ${FIXTURE_VERSION}.`,
        'UNSUPPORTED_FIXTURE_VERSION',
      );
    fail('Unsupported fixture version.');
  }
  boundedTree(raw, 'Fixture');
  const serialized = JSON.stringify(raw);
  if (Buffer.byteLength(serialized) > FIXTURE_LIMITS.bytes)
    fail('Fixture exceeds the 32 MiB limit.');
  const secretCandidates = serialized.match(/S[A-Z2-7]{55}/g) ?? [];
  if (secretCandidates.some((candidate) => StrKey.isValidEd25519SecretSeed(candidate)))
    fail('Remove secret keys before sharing or importing a fixture.');

  const fixture = raw as unknown as FixtureManifestV1;
  boundedString(fixture.id, 'Fixture id', 128);
  boundedString(fixture.name, 'Fixture name', 128);
  isoTime(fixture.createdAt, 'createdAt');
  if (!record(fixture.network)) fail('Missing network identity.');
  boundedString(fixture.network.name, 'network.name', 128);
  boundedString(fixture.network.passphrase, 'network.passphrase', 256);
  if (!/^[a-f0-9]{64}$/.test(fixture.network.networkId)) fail('Invalid networkId.');
  boundedString(fixture.network.rpcUrl, 'network.rpcUrl', 512);
  if (fixture.network.rpcUrl !== 'https://soroban-testnet.stellar.org')
    fail('Fixtures support only the pinned Stellar testnet RPC destination.');
  if (!record(fixture.capture)) fail('Missing capture metadata.');
  isoTime(fixture.capture.startedAt, 'capture.startedAt');
  isoTime(fixture.capture.finishedAt, 'capture.finishedAt');
  if (!record(fixture.capture.sourceLedgerRange)) fail('Missing source ledger range.');
  const minLedger = safeInt(fixture.capture.sourceLedgerRange.min, 'sourceLedgerRange.min', 1, 0xffffffff);
  const maxLedger = safeInt(fixture.capture.sourceLedgerRange.max, 'sourceLedgerRange.max', 1, 0xffffffff);
  if (minLedger > maxLedger) fail('Source ledger range is inverted.');
  safeInt(fixture.capture.protocol, 'capture.protocol', 1, 1000);
  boundedString(fixture.capture.backend, 'capture.backend', 128);
  boundedString(fixture.capture.workerVersion, 'capture.workerVersion', 128);
  boundedString(fixture.capture.workerRevision, 'capture.workerRevision', 128);
  if (!record(fixture.capture.initialClock)) fail('Missing initial clock.');
  safeInt(fixture.capture.initialClock.sequence, 'initialClock.sequence', 0, 0xffffffff);
  if (
    fixture.capture.initialClock.timestamp !== null &&
    (typeof fixture.capture.initialClock.timestamp !== 'string' ||
      !/^\d{1,20}$/.test(fixture.capture.initialClock.timestamp))
  )
    fail('Invalid initial clock timestamp.');
  if (fixture.stateMode !== 'captured-observations') fail('Fixture stateMode must be captured-observations.');

  if (!Array.isArray(fixture.artifacts) || fixture.artifacts.length > FIXTURE_LIMITS.artifacts)
    fail(`Fixtures support up to ${FIXTURE_LIMITS.artifacts} artifacts.`);
  const artifactDigests = new Set<string>();
  for (const artifact of fixture.artifacts) {
    if (!record(artifact)) fail('Invalid artifact record.');
    boundedString(artifact.fileName, 'artifact.fileName', 255);
    if (!/^[a-f0-9]{64}$/.test(artifact.sha256)) fail('Invalid artifact digest.');
    const bytes = Buffer.from(base64(artifact.wasmBase64, 'artifact.wasmBase64', 1024 * 1024), 'base64');
    if (sha256Hex(bytes) !== artifact.sha256) fail(`Artifact ${artifact.fileName} digest mismatch.`);
    if (artifactDigests.has(artifact.sha256)) fail('Duplicate artifact digest.');
    artifactDigests.add(artifact.sha256);
    if (!['original', 'derived', 'synthetic'].includes(artifact.kind)) fail('Invalid artifact provenance.');
  }
  if (!Array.isArray(fixture.contracts) || fixture.contracts.length > 32) fail('Invalid contracts list.');
  for (const contract of fixture.contracts) {
    boundedString(contract.alias, 'contract.alias', 64);
    if (contract.contract !== undefined && !/^C[A-Z0-9]{55}$/.test(contract.contract))
      fail('Invalid contract address in fixture.');
    if (contract.artifactSha256 !== undefined && !/^[a-f0-9]{64}$/.test(contract.artifactSha256))
      fail('Invalid contract artifact digest.');
    if (contract.salt !== undefined && !/^[a-f0-9]{64}$/.test(contract.salt))
      fail('Invalid deployment salt in fixture.');
  }
  if (!Array.isArray(fixture.actors) || fixture.actors.length > 20) fail('Invalid actors list.');
  for (const actor of fixture.actors) {
    boundedString(actor.name, 'actor.name', 64);
    if (actor.address !== undefined && !/^G[A-Z2-7]{55}$/.test(actor.address))
      fail('Invalid actor address in fixture.');
    if (typeof actor.xlm !== 'string' || !/^\d+(\.\d{1,7})?$/.test(actor.xlm))
      fail('Invalid actor XLM amount.');
  }

  const ledgers = validateObservations(fixture);
  if (ledgers.size) {
    const observedMin = Math.min(...ledgers);
    const observedMax = Math.max(...ledgers);
    if (observedMin < minLedger || observedMax > maxLedger)
      fail('Capture ledger range does not cover its observations.');
    const mixed = observedMin !== observedMax;
    if (fixture.capture.mixedLedger !== mixed)
      fail('Capture mixed-ledger flag disagrees with observations.', 'FIXTURE_INCONSISTENT');
    const hasNetwork = fixture.observations.some(
      (item) => item.kind === 'rpc' && item.method === 'getNetwork',
    );
    const hasLatest = fixture.observations.some(
      (item) => item.kind === 'rpc' && item.method === 'getLatestLedger',
    );
    const coherent = !mixed && hasNetwork && hasLatest;
    if (fixture.capture.coherentPointInTime !== coherent)
      fail('Capture coherence claim is not supported by observations.', 'FIXTURE_INCONSISTENT');
  }
  if (!Array.isArray(fixture.absentKeys)) fail('Missing absentKeys list.');
  for (const key of fixture.absentKeys) base64(key, 'absentKeys entry', 16384);
  if (!Array.isArray(fixture.ttlMetadata) || fixture.ttlMetadata.length > FIXTURE_LIMITS.observations)
    fail('Invalid ttlMetadata list.');
  for (const item of fixture.ttlMetadata) {
    base64(item.key, 'ttlMetadata.key', 16384);
    if (item.liveUntilLedgerSeq !== null)
      safeInt(item.liveUntilLedgerSeq, 'ttlMetadata.liveUntilLedgerSeq', 0, 0xffffffff);
    safeInt(item.sourceLedger, 'ttlMetadata.sourceLedger', 1, 0xffffffff);
  }
  if (!Array.isArray(fixture.overrides)) fail('Invalid overrides list.');
  if (!Array.isArray(fixture.failedRequests) || fixture.failedRequests.length > FIXTURE_LIMITS.failedRequests)
    fail('Invalid failedRequests list.');
  for (const item of fixture.failedRequests) {
    boundedString(item.method, 'failedRequest.method', 64);
    if (!/^[a-f0-9]{64}$/.test(item.paramsHash)) fail('Invalid failedRequest params hash.');
    boundedString(item.error, 'failedRequest.error', 1024);
    isoTime(item.observedAt, 'failedRequest.observedAt');
  }
  if (!Array.isArray(fixture.requiredCapabilities)) fail('Missing requiredCapabilities.');
  for (const capability of fixture.requiredCapabilities)
    boundedString(capability, 'requiredCapabilities entry', 128);
  if (!record(fixture.provenance) || !record(fixture.provenance.values))
    fail('Missing provenance metadata.');
  if (!record(fixture.setup) || !record(fixture.scenario) || !Array.isArray(fixture.scenario.steps))
    fail('Fixture must include a saved setup and scenario.');
  boundedTree(fixture.setup, 'Fixture setup');
  boundedTree(fixture.scenario, 'Fixture scenario');
  if (fixture.parent !== undefined) {
    if (!record(fixture.parent)) fail('Invalid fixture lineage.');
    boundedString(fixture.parent.id, 'parent.id', 128);
    if (!/^[a-f0-9]{64}$/.test(fixture.parent.contentHash)) fail('Invalid parent content hash.');
  }
  if (typeof fixture.contentHash !== 'string' || !/^[a-f0-9]{64}$/.test(fixture.contentHash))
    fail('Fixture contentHash is missing or invalid.');
  const { contentHash, ...body } = fixture;
  if (canonicalHash(body) !== contentHash)
    fail('Fixture content hash does not match its contents.', 'FIXTURE_HASH_MISMATCH');
  return fixture;
}

export function sealFixture(manifest: Omit<FixtureManifestV1, 'contentHash'>): FixtureManifestV1 {
  const contentHash = canonicalHash(manifest);
  const sealed = { ...manifest, contentHash } as FixtureManifestV1;
  return parseFixture(sealed);
}

export function encodeFixture(fixture: FixtureManifestV1): string {
  const checked = parseFixture(fixture);
  return JSON.stringify(checked, null, 2);
}

/** Parse the JSONL file written by the read relay during capture. */
export function parseCaptureLog(text: string): CaptureLogRecord[] {
  if (Buffer.byteLength(text) > FIXTURE_LIMITS.bytes)
    fail('Capture log exceeds the fixture size limit.');
  const records: CaptureLogRecord[] = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    if (records.length >= FIXTURE_LIMITS.observations * 4)
      fail('Capture log contains too many records.');
    let raw: unknown;
    try {
      raw = JSON.parse(line);
    } catch {
      continue;
    }
    if (!record(raw) || typeof raw.method !== 'string' || !record(raw.params) || !('result' in raw))
      continue;
    if (!['getNetwork', 'getLatestLedger', 'getLedgers', 'getLedgerEntries'].includes(raw.method))
      continue;
    try {
      const params = validateReadParams(raw.method, raw.params);
      const result = validateResult(raw.method, raw.result);
      const ts = typeof raw.ts === 'string' && Number.isFinite(Date.parse(raw.ts))
        ? raw.ts
        : new Date().toISOString();
      records.push({ ts, method: raw.method, params, result });
    } catch {
      // Malformed or rejected reads are never turned into empty fixture values.
    }
  }
  return records;
}

export interface BuildFixtureInput {
  id: string;
  name: string;
  createdAt: string;
  network: { name: string; passphrase: string; networkId: string; rpcUrl: string };
  protocol: number;
  backend: string;
  workerVersion: string;
  workerRevision: string;
  setup: Setup;
  scenario: Scenario;
  artifacts: Array<{ fileName: string; sha256: string; bytes: Buffer; protocol?: number }>;
  captureLog: string;
  failedRequests?: FailedRequest[];
  overrideOperations?: unknown[];
  parent?: FixtureManifestV1['parent'];
  requiredCapabilities?: string[];
  contracts?: FixtureContractRef[];
}

export function captureObservations(input: Pick<BuildFixtureInput, 'network' | 'protocol' | 'captureLog' | 'failedRequests'>) {
  const records = parseCaptureLog(input.captureLog);
  if (!records.length)
    fail('The capture log has no upstream observations. Run the scenario with capture enabled.');
  const provenanceBase = {
    kind: 'original' as const,
    source: 'read-relay',
    network: input.network.name,
    passphrase: input.network.passphrase,
  };
  const observations: FixtureObservation[] = [];
  const failedRequests: FailedRequest[] = [...(input.failedRequests ?? [])];
  let counter = 0;
  for (const item of records) {
    const provenance: FixtureProvenance = {
      ...provenanceBase,
      observedAt: item.ts,
      ledger: 0,
      protocol: input.protocol,
    };
    if (item.method === 'getLedgerEntries') {
      const latest = record(item.result) ? item.result.latestLedger : undefined;
      if (typeof latest !== 'number' || !Number.isSafeInteger(latest) || latest <= 0) {
        failedRequests.push({
          method: item.method,
          paramsHash: canonicalHash(item.params),
          error: 'Response omitted a valid latestLedger.',
          observedAt: item.ts,
          source: 'read-relay',
        });
        continue;
      }
      const entries = record(item.result) && Array.isArray(item.result.entries) ? item.result.entries : null;
      if (!entries) {
        failedRequests.push({
          method: item.method,
          paramsHash: canonicalHash(item.params),
          error: 'Response omitted an entries array.',
          observedAt: item.ts,
          source: 'read-relay',
        });
        continue;
      }
      const requested = item.params.keys as string[];
      const requestHash = canonicalHash(item.params);
      for (const key of requested) {
        const found = entries.find((row): row is Record<string, unknown> => record(row) && row.key === key);
        if (!found) {
          observations.push({
            kind: 'entry',
            id: `entry-${++counter}`,
            key,
            entry: null,
            provenance: { ...provenance, ledger: latest },
            requiredBy: `getLedgerEntries ${requestHash.slice(0, 12)}`,
          });
          continue;
        }
        if (
          typeof found.xdr !== 'string' ||
          typeof found.key !== 'string' ||
          typeof found.lastModifiedLedgerSeq !== 'number'
        ) {
          failedRequests.push({
            method: item.method,
            paramsHash: requestHash,
            error: `Malformed entry payload for key ${key.slice(0, 16)}.`,
            observedAt: item.ts,
            source: 'read-relay',
          });
          continue;
        }
        observations.push({
          kind: 'entry',
          id: `entry-${++counter}`,
          key,
          entry: {
            key: found.key,
            xdr: found.xdr,
            lastModifiedLedgerSeq: found.lastModifiedLedgerSeq,
            ...(typeof found.liveUntilLedgerSeq === 'number'
              ? { liveUntilLedgerSeq: found.liveUntilLedgerSeq }
              : {}),
          },
          provenance: { ...provenance, ledger: latest },
          requiredBy: `getLedgerEntries ${requestHash.slice(0, 12)}`,
        });
      }
      continue;
    }
    const result = record(item.result) ? item.result : {};
    const ledger =
      item.method === 'getLatestLedger'
        ? Number(result.sequence)
        : item.method === 'getLedgers'
          ? Number(result.latestLedger)
          : 0;
    const paramsHash = canonicalHash(item.params);
    observations.push({
      kind: 'rpc',
      id: `rpc-${item.method}-${++counter}`,
      method: item.method as RpcObservation['method'],
      params: item.params,
      paramsHash,
      result: item.result,
      provenance: {
        ...provenance,
        ledger: Number.isSafeInteger(ledger) && ledger > 0 ? ledger : 0,
      },
    });
  }
  // Network metadata reads have no ledger height of their own; bind them to
  // the captured ledger height (or the protocol fallback if none).
  const fallbackLedger =
    Math.max(
      0,
      ...observations
        .filter((item) => item.kind === 'entry')
        .map((item) => item.provenance.ledger),
      ...observations
        .filter((item) => item.kind === 'rpc' && item.method !== 'getNetwork')
        .map((item) => item.provenance.ledger),
    ) || 1;
  for (const item of observations)
    if (item.kind === 'rpc' && item.provenance.ledger <= 0)
      item.provenance = { ...item.provenance, ledger: fallbackLedger };
  const networkObs = observations.find(
    (item): item is RpcObservation => item.kind === 'rpc' && item.method === 'getNetwork',
  );
  const latestObs = [...observations]
    .reverse()
    .find((item): item is RpcObservation => item.kind === 'rpc' && item.method === 'getLatestLedger');
  const ledgersPage = [...observations]
    .reverse()
    .find((item): item is RpcObservation => item.kind === 'rpc' && item.method === 'getLedgers');
  const protocol =
    networkObs && record(networkObs.result) && typeof networkObs.result.protocolVersion === 'number'
      ? networkObs.result.protocolVersion
      : input.protocol;
  const ledgerValues = observations.map((item) => item.provenance.ledger).filter((n) => n > 0);
  if (!ledgerValues.length) fail('Capture contains no ledger provenance.');
  const min = Math.min(...ledgerValues);
  const max = Math.max(...ledgerValues);
  const initialSequence =
    latestObs && record(latestObs.result) && typeof latestObs.result.sequence === 'number'
      ? latestObs.result.sequence
      : Number(
          ledgersPage && record(ledgersPage.result) && Array.isArray(ledgersPage.result.ledgers)
            ? record(ledgersPage.result.ledgers[0]) && ledgersPage.result.ledgers[0].sequence
            : 0,
        ) || max;
  const initialTimestamp = (() => {
    if (!ledgersPage || !record(ledgersPage.result)) return null;
    const ledgers = ledgersPage.result.ledgers;
    if (Array.isArray(ledgers) && record(ledgers[0]) && typeof ledgers[0].ledgerCloseTime === 'string')
      return String(ledgers[0].ledgerCloseTime);
    return null;
  })();
  const seen = new Map<string, string>();
  const conflictObs: FixtureObservation[] = [];
  for (const obs of observations) {
    if (obs.kind !== 'entry') continue;
    const value = canonicalJson(obs.entry);
    const previous = seen.get(obs.key);
    if (previous !== undefined && previous !== value) conflictObs.push(obs);
    else if (previous === undefined) seen.set(obs.key, value);
  }
  return { records, observations, failedRequests, min, max, initialSequence, initialTimestamp,
    protocol, networkObs, latestObs, conflictObs };
}

/**
 * Convert a relay capture log plus the saved scenario into a portable fixture.
 * Missing entries stay authoritative absences; malformed records are dropped.
 */
export function buildFixture(input: BuildFixtureInput): FixtureManifestV1 {
  const { records, observations, failedRequests, min, max, initialSequence, initialTimestamp,
    protocol, networkObs, latestObs, conflictObs } = captureObservations(input);
  const absentKeys = [
    ...new Set(
      observations
        .filter((item): item is LedgerEntryObservation => item.kind === 'entry' && item.entry === null)
        .map((item) => item.key),
    ),
  ].sort();
  const ttlMetadata = observations
    .filter((item): item is LedgerEntryObservation => item.kind === 'entry' && item.entry?.liveUntilLedgerSeq !== undefined)
    .map((item) => ({
      key: item.key,
      liveUntilLedgerSeq: item.entry!.liveUntilLedgerSeq ?? null,
      sourceLedger: item.provenance.ledger,
    }))
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const artifacts: FixtureArtifact[] = input.artifacts.map((artifact) => {
    if (sha256Hex(artifact.bytes) !== artifact.sha256)
      fail(`Artifact digest mismatch while sealing fixture: ${artifact.fileName}`);
    return {
      fileName: artifact.fileName,
      sha256: artifact.sha256,
      wasmBase64: artifact.bytes.toString('base64'),
      kind: 'original',
      ...(artifact.protocol !== undefined ? { protocol: artifact.protocol } : {}),
    };
  });
  const contracts: FixtureContractRef[] =
    input.contracts && input.contracts.length
      ? input.contracts
      : (input.setup.deployments ?? []).map((plan) => ({
          alias: plan.alias,
          ...(plan.testnet ? { contract: plan.testnet } : {}),
          artifactSha256: /^art_([a-f0-9]{64})$/.test(plan.artifactId)
            ? plan.artifactId.slice(4)
            : artifacts.find((a) => a.sha256 === plan.artifactId)?.sha256,
          deployer: plan.deployer,
          ...(plan.testnet ? { testnet: plan.testnet } : {}),
          kind: plan.testnet ? 'original' : 'derived',
        }));
  const actors: FixtureActorRef[] = input.setup.environment.actors.map((actor) => ({
    name: actor.name,
    address: actor.address,
    xlm: actor.xlm,
    ...(actor.role ? { role: actor.role } : {}),
    kind: 'synthetic' as const,
  }));
  const body: Omit<FixtureManifestV1, 'contentHash'> = {
    format: FIXTURE_FORMAT,
    version: FIXTURE_VERSION,
    id: input.id,
    name: input.name,
    createdAt: input.createdAt,
    network: input.network,
    capture: {
      startedAt: records[0]!.ts,
      finishedAt: records.at(-1)!.ts,
      sourceLedgerRange: { min, max },
      mixedLedger: min !== max,
      coherentPointInTime: min === max && Boolean(networkObs) && Boolean(latestObs) && failedRequests.length === 0,
      protocol,
      backend: input.backend,
      workerVersion: input.workerVersion,
      workerRevision: input.workerRevision,
      initialClock: { sequence: initialSequence, timestamp: initialTimestamp },
    },
    stateMode: 'captured-observations',
    artifacts,
    contracts,
    actors,
    setup: input.setup,
    scenario: input.scenario,
    observations: [...observations, ...conflictObs],
    absentKeys,
    ttlMetadata,
    overrides: input.overrideOperations ?? [],
    failedRequests,
    requiredCapabilities: input.requiredCapabilities ?? ['state.captured-offline'],
    ...(input.parent ? { parent: input.parent } : {}),
    provenance: {
      values: {
        observations: 'original',
        'network.identity': 'original',
        'artifacts.bytes': 'original',
        'scenario.inputs': 'original',
        'clock.initial': 'derived',
        'actors.test-identities': 'synthetic',
        'overrides': 'synthetic',
      },
      notes: [
        'Observations are recorded upstream responses captured during the scenario run.',
        'Initial private clock is derived from the worker ledger metadata at capture.',
        'Test actor identities are ephemeral and must be rebound for signed replay.',
      ],
    },
  };
  return sealFixture(body);
}

export interface DependencyNode {
  key: string;
  kind: string;
  status: 'captured' | 'absent' | 'conflicting';
  requiredBy: string[];
  dependsOn: string[];
  liveUntilLedgerSeq?: number | null;
}

export interface DependencyReport {
  required: number;
  captured: number;
  absent: number;
  conflicting: string[];
  unresolved: string[];
  failedRequests: number;
  graph: {
    nodes: DependencyNode[];
    edges: Array<{ from: string; to: string; reason: string }>;
    cycles: string[][];
  };
  completeness: {
    complete: boolean;
    capturedKeys: number;
    absentKeys: number;
    missingMetadata: string[];
  };
}

function keyKind(key: string): { kind: string; wasmHash?: string } {
  try {
    const parsed = xdr.LedgerKey.fromXdr(Buffer.from(key, 'base64'));
    const type = String(parsed.type ?? '');
    if (/contractData/i.test(type)) {
      const arm = parsed as unknown as {
        contractData?: { key?: { type?: string }; durability?: unknown };
      };
      const data = arm.contractData;
      const instance = data?.key?.type === 'scvLedgerKeyContractInstance';
      const durability = String(data?.durability ?? '');
      return {
        kind: instance
          ? `contract-instance:${durability}`
          : `contract-data:${durability}`,
      };
    }
    if (/contractCode/i.test(type)) return { kind: 'contract-code' };
    if (/account/i.test(type)) return { kind: 'account' };
    if (/trustline/i.test(type)) return { kind: 'trustline' };
    if (/configSetting/i.test(type)) return { kind: 'config-setting' };
    if (/ttl/i.test(type)) return { kind: 'ttl' };
    return { kind: type || 'unknown' };
  } catch {
    return { kind: 'invalid-xdr' };
  }
}

function wasmHashFromEntry(xdrBase64: string): string | undefined {
  try {
    const data = xdr.LedgerEntryData.fromXdr(Buffer.from(xdrBase64, 'base64')) as unknown as {
      type?: string;
      contractData?: { val?: { type?: string; value?: { executable?: unknown } } };
    };
    if (data.type !== 'contractData') return undefined;
    const val = data.contractData?.val;
    if (val?.type !== 'scvContractInstance') return undefined;
    const executable = val.value?.executable as Record<string, unknown> | undefined;
    if (!executable || !/contractExecutableWasm/i.test(String(executable.type ?? ''))) return undefined;
    const raw = executable.wasmHash ?? executable.value;
    const bytes = raw instanceof Uint8Array ? raw : (raw as { value?: Uint8Array })?.value;
    return bytes ? Buffer.from(bytes).toString('hex') : undefined;
  } catch {
    return undefined;
  }
}

export function dependencyReport(fixture: FixtureManifestV1): DependencyReport {
  const byKey = new Map<string, LedgerEntryObservation[]>();
  for (const observation of fixture.observations) {
    if (observation.kind !== 'entry') continue;
    const list = byKey.get(observation.key) ?? [];
    list.push(observation);
    byKey.set(observation.key, list);
  }
  const nodes: DependencyNode[] = [];
  const edges: DependencyReport['graph']['edges'] = [];
  const conflicting: string[] = [];
  const unresolved: string[] = [];
  const entryByKey = new Map<string, string>();
  let captured = 0;
  let absent = 0;
  for (const [key, list] of byKey) {
    const values = new Set(list.map((item) => canonicalJson(item.entry)));
    const conflict = values.size > 1;
    if (conflict) conflicting.push(key);
    const present = list.find((item) => item.entry !== null);
    const status = conflict ? 'conflicting' : present ? 'captured' : 'absent';
    if (present) captured++;
    if (status === 'absent') absent++;
    const info = keyKind(key);
    const dependsOn: string[] = [];
    if (present?.entry) {
      entryByKey.set(key, present.entry.xdr);
      const wasm = wasmHashFromEntry(present.entry.xdr);
      if (wasm) {
        const codeKey = xdr.LedgerKey.contractCode(
          new xdr.LedgerKeyContractCode({ hash: Buffer.from(wasm, 'hex') }),
        ).toXdr('base64');
        dependsOn.push(codeKey);
        edges.push({ from: key, to: codeKey, reason: 'contract instance executable WASM' });
      }
    }
    if (info.kind === 'contract-code') {
      // Contract code has no outbound dependencies.
    }
    nodes.push({
      key,
      kind: info.kind,
      status,
      requiredBy: [...new Set(list.map((item) => item.requiredBy))],
      dependsOn,
      ...(present?.entry?.liveUntilLedgerSeq !== undefined
        ? { liveUntilLedgerSeq: present.entry.liveUntilLedgerSeq }
        : {}),
    });
  }
  // Contract code referenced by a captured instance must also be captured.
  for (const node of [...nodes]) {
    for (const dependency of node.dependsOn) {
      if (!byKey.has(dependency)) {
        unresolved.push(dependency);
        nodes.push({
          key: dependency,
          kind: 'contract-code',
          status: 'absent',
          requiredBy: [`dependency of ${node.key.slice(0, 16)}…`],
          dependsOn: [],
        });
      }
    }
  }
  const missingMetadata: string[] = [];
  if (!fixture.observations.some((item) => item.kind === 'rpc' && item.method === 'getNetwork'))
    missingMetadata.push('getNetwork');
  if (!fixture.observations.some((item) => item.kind === 'rpc' && item.method === 'getLatestLedger'))
    missingMetadata.push('getLatestLedger');
  for (const failed of fixture.failedRequests) unresolved.push(`${failed.method}:${failed.paramsHash.slice(0, 12)}`);
  // Cycle detection across the dependency graph.
  const adjacency = new Map<string, string[]>();
  for (const edge of edges) {
    const list = adjacency.get(edge.from) ?? [];
    list.push(edge.to);
    adjacency.set(edge.from, list);
  }
  const cycles: string[][] = [];
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const stack: string[] = [];
  const visit = (node: string) => {
    if (visiting.has(node)) {
      const start = stack.indexOf(node);
      if (start >= 0) cycles.push(stack.slice(start).concat(node));
      return;
    }
    if (visited.has(node)) return;
    visiting.add(node);
    stack.push(node);
    for (const next of adjacency.get(node) ?? []) visit(next);
    stack.pop();
    visiting.delete(node);
    visited.add(node);
  };
  for (const node of adjacency.keys()) visit(node);
  const complete =
    unresolved.length === 0 &&
    conflicting.length === 0 &&
    missingMetadata.length === 0 &&
    fixture.failedRequests.length === 0;
  return {
    required: byKey.size + unresolved.length,
    captured,
    absent,
    conflicting,
    unresolved: [...new Set(unresolved)],
    failedRequests: fixture.failedRequests.length,
    graph: { nodes, edges, cycles },
    completeness: {
      complete,
      capturedKeys: captured,
      absentKeys: absent,
      missingMetadata,
    },
  };
}

export interface OfflineIndex {
  rpc: Map<string, Map<string, unknown>>;
  entries: Map<string, { value: FixtureEntry | null; conflict: boolean; provenance: FixtureProvenance }>;
  ledger: number;
  protocol: number;
  networkPassphrase: string;
  networkId: string;
  issues: string[];
}

export type RecordedReads = Pick<FixtureManifestV1, 'observations' | 'failedRequests'> & {
  network: Pick<FixtureManifestV1['network'], 'passphrase' | 'networkId'>;
  capture: Pick<FixtureManifestV1['capture'], 'sourceLedgerRange' | 'protocol'>;
};

export function buildOfflineIndex(fixture: RecordedReads): OfflineIndex {
  const rpc = new Map<string, Map<string, unknown>>();
  const entries = new Map<
    string,
    { value: FixtureEntry | null; conflict: boolean; provenance: FixtureProvenance }
  >();
  const issues: string[] = [];
  let maxLedger = fixture.capture.sourceLedgerRange.max;
  for (const observation of fixture.observations) {
    if (observation.kind === 'rpc') {
      const map = rpc.get(observation.method) ?? new Map();
      const existing = map.get(observation.paramsHash);
      if (existing !== undefined && canonicalJson(existing) !== canonicalJson(observation.result)) {
        issues.push(`Conflicting ${observation.method} observation ${observation.paramsHash.slice(0, 12)}.`);
        map.set(observation.paramsHash, { __conflict: true });
      } else if (existing === undefined) map.set(observation.paramsHash, observation.result);
      rpc.set(observation.method, map);
      maxLedger = Math.max(maxLedger, observation.provenance.ledger);
    } else {
      const existing = entries.get(observation.key);
      const serialized = canonicalJson(observation.entry);
      if (existing && canonicalJson(existing.value) !== serialized) {
        existing.conflict = true;
        issues.push(`Conflicting observations for ledger key ${observation.key.slice(0, 16)}…`);
      } else if (!existing) {
        entries.set(observation.key, {
          value: observation.entry,
          conflict: false,
          provenance: observation.provenance,
        });
      }
      maxLedger = Math.max(maxLedger, observation.provenance.ledger);
    }
  }
  for (const failed of fixture.failedRequests)
    issues.push(`Capture recorded a failed read: ${failed.method} (${failed.error}).`);
  const network = rpc.get('getNetwork');
  let networkId = fixture.network.networkId;
  let protocol = fixture.capture.protocol;
  for (const result of network?.values() ?? []) {
    if (record(result) && typeof result.networkId === 'string') networkId = result.networkId;
    if (record(result) && typeof result.protocolVersion === 'number') protocol = result.protocolVersion;
  }
  return {
    rpc,
    entries,
    ledger: fixture.capture.sourceLedgerRange.max,
    protocol,
    networkPassphrase: fixture.network.passphrase,
    networkId,
    issues,
  };
}

export type OfflineMatch =
  | { ok: true; result: unknown }
  | {
      ok: false;
      code: 'OFFLINE_MISS' | 'OFFLINE_CONFLICT' | 'OFFLINE_INVALID';
      method: string;
      key?: string;
      message: string;
      next: string;
    };

/** Resolve one validated read against frozen observations. Never calls upstream. */
export function matchOfflineRead(
  index: OfflineIndex,
  method: string,
  rawParams: unknown,
): OfflineMatch {
  let params: Record<string, unknown>;
  try {
    params = validateReadParams(method, rawParams);
  } catch (error) {
    return {
      ok: false,
      code: 'OFFLINE_INVALID',
      method,
      message: error instanceof Error ? error.message : 'Invalid read params.',
      next: 'Use the validated read methods and parameter shapes.',
    };
  }
  if (method !== 'getLedgerEntries') {
    const map = index.rpc.get(method);
    const hash = canonicalHash(params);
    const result = map?.get(hash);
    if (result === undefined) {
      return {
        ok: false,
        code: 'OFFLINE_MISS',
        method,
        message: `No captured observation for ${method} with the requested parameters.`,
        next: 'Recapture the scenario or branch with this path enabled to add the missing dependency.',
      };
    }
    if (record(result) && result.__conflict === true) {
      return {
        ok: false,
        code: 'OFFLINE_CONFLICT',
        method,
        message: `Captured ${method} observations conflict.`,
        next: 'Recapture from a single coherent ledger before replaying offline.',
      };
    }
    return { ok: true, result };
  }
  const keys = params.keys as string[];
  if (!Array.isArray(keys) || keys.length < 1 || keys.length > 200) {
    return {
      ok: false,
      code: 'OFFLINE_INVALID',
      method,
      message: 'Invalid ledger key list.',
      next: 'Request between 1 and 200 validated ledger keys.',
    };
  }
  const entries: FixtureEntry[] = [];
  let latest = 0;
  for (const key of keys) {
    const captured = index.entries.get(key);
    if (!captured) {
      return {
        ok: false,
        code: 'OFFLINE_MISS',
        method,
        key,
        message: `Uncaptured ledger dependency requested by getLedgerEntries: key ${key.slice(0, 24)}…`,
        next: 'Run a deliberate recapture of the scenario path that reads this key, then retry offline replay.',
      };
    }
    if (captured.conflict) {
      return {
        ok: false,
        code: 'OFFLINE_CONFLICT',
        method,
        key,
        message: `Captured ledger key ${key.slice(0, 24)}… has contradictory values across reads.`,
        next: 'Recapture from a coherent ledger point or split the conflicting paths.',
      };
    }
    latest = Math.max(latest, captured.provenance.ledger);
    if (captured.value) entries.push(captured.value);
  }
  return { ok: true, result: { entries, latestLedger: latest || index.ledger } };
}

export function fixtureToProject(fixture: FixtureManifestV1): PlaygroundProject {
  return {
    contracts: fixture.artifacts.map((artifact) => ({
      fileName: artifact.fileName,
      sha256: artifact.sha256,
      wasm: artifact.wasmBase64,
    })),
    environments: [fixture.setup.environment],
    scenarios: [fixture.scenario],
    reports: [],
  };
}

/** Build a human-readable inspection summary for CLI and API use. */
export function inspectFixture(fixture: FixtureManifestV1) {
  const parsed = parseFixture(fixture);
  const dependencies = dependencyReport(parsed);
  return {
    format: parsed.format,
    version: parsed.version,
    id: parsed.id,
    name: parsed.name,
    contentHash: parsed.contentHash,
    stateMode: parsed.stateMode,
    network: parsed.network,
    capture: parsed.capture,
    artifacts: parsed.artifacts.map((a) => ({
      fileName: a.fileName,
      sha256: a.sha256,
      bytes: Buffer.from(a.wasmBase64, 'base64').length,
    })),
    contracts: parsed.contracts,
    scenario: { id: parsed.scenario.id, name: parsed.scenario.name, steps: parsed.scenario.steps.length },
    observations: {
      rpc: parsed.observations.filter((o) => o.kind === 'rpc').length,
      entries: parsed.observations.filter((o) => o.kind === 'entry').length,
      absentKeys: parsed.absentKeys.length,
      failedRequests: parsed.failedRequests.length,
    },
    ttlMetadata: parsed.ttlMetadata,
    lineage: parsed.parent ?? null,
    dependencies,
    compatibleReplay: {
      requiredCapabilities: parsed.requiredCapabilities,
      notes: [
        'Report is evidence of a past execution; restoration requires the complete captured state.',
        'Mixed-ledger captures expose a range and are not a coherent point in time.',
      ],
    },
  };
}

/** Deterministic comparison contract for offline replay outputs. */
export interface ReplayComparison {
  deterministic: {
    matched: boolean;
    differences: Array<{ step: string; field: string; baseline: unknown; replay: unknown }>;
  };
  volatile: {
    excluded: string[];
    note: string;
  };
  upstream: { allowed: number; refused: number };
}

export function compareRunOutputs(baseline: LabRun, replay: LabRun): ReplayComparison {
  const differences: ReplayComparison['deterministic']['differences'] = [];
  const max = Math.max(baseline.entries.length, replay.entries.length);
  for (let i = 0; i < max; i++) {
    const a = baseline.entries[i];
    const b = replay.entries[i];
    const id = a?.step.id ?? b?.step.id ?? `entry-${i}`;
    if (!a || !b) {
      differences.push({ step: id, field: 'entry', baseline: Boolean(a), replay: Boolean(b) });
      continue;
    }
    const fields: Array<[string, unknown, unknown]> = [
      ['result', canonicalJson(a.result ?? null), canonicalJson(b.result ?? null)],
      ['rejected', Boolean(a.rejected), Boolean(b.rejected)],
      ['skipped', Boolean(a.skipped), Boolean(b.skipped)],
      ['expectedErrorMatched', canonicalJson(a.expectedErrorMatched ?? null), canonicalJson(b.expectedErrorMatched ?? null)],
      [
        'storage',
        canonicalJson((a.storage ?? []).map((row) => [row.key, row.after])),
        canonicalJson((b.storage ?? []).map((row) => [row.key, row.after])),
      ],
      ['errorInfo', canonicalJson(a.errorInfo ?? null), canonicalJson(b.errorInfo ?? null)],
    ];
    for (const [field, left, right] of fields) {
      if (left !== right)
        differences.push({ step: id, field, baseline: a[field as keyof typeof a] ?? null, replay: b[field as keyof typeof b] ?? null });
    }
  }
  return {
    deterministic: { matched: differences.length === 0, differences: differences.slice(0, 50) },
    volatile: {
      excluded: [
        'duration',
        'at',
        'receipt.hash',
        'receipt.createdAt',
        'deployment.contract',
        'entry.evidence.cleanup',
        'logs timestamps',
      ],
      note: 'Elapsed wall time, private receipt hashes and generated addresses are reported separately.',
    },
    upstream: { allowed: 0, refused: 0 },
  };
}
