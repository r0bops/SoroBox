// Bounded, redacted, content-addressed debugging bundles ("sorobox-debug" v1).
// A digest detects corruption; it does not authenticate a sender. Bundles never
// contain credentials, tokens, private paths, trust grants or raw SQLite, and
// import never executes anything.

import { createHash, randomUUID } from 'node:crypto';
import { canonicalJson, compareRunOutputs, parseFixture, scenarioFingerprint } from './fixture.js';
import { authorizationMode } from './admission.js';
import { PlaygroundError } from './playground-errors.js';
import { evidenceFromEntry } from './evidence.js';
import { replayCapabilityMatrix, checkRequirements } from './capabilities.js';
import type { LabRun, Scenario, Step, Typed } from './lab-types.js';
import type { FixtureManifestV1 } from './fixture.js';
import { DEFAULT_PUBLIC_RPC } from './public-rpc.js';

export const DEBUG_BUNDLE_FORMAT = 'sorobox-debug' as const;
export const DEBUG_BUNDLE_VERSION = 1 as const;
export const DEBUG_BUNDLE_LIMITS = {
  bytes: 32 * 1024 * 1024,
  records: 64,
  recordBytes: 16 * 1024 * 1024,
  depth: 48,
  nodes: 200_000,
  stringBytes: 1024 * 1024,
  ledgerMetadataBytes: 8 * 1024 * 1024,
  wasmBytes: 1024 * 1024,
  artifacts: 16,
} as const;

export type DebugBundleMode = 'replayable' | 'derived' | 'evidence-only';

export type DebugRecordKind =
  | 'report'
  | 'scenario'
  | 'fixture'
  | 'artifact'
  | 'suite'
  | 'expected'
  | 'environment'
  | 'metadata';

const RECORD_KINDS: DebugRecordKind[] = [
  'report',
  'scenario',
  'fixture',
  'artifact',
  'suite',
  'expected',
  'environment',
  'metadata',
];
const MODES: DebugBundleMode[] = ['replayable', 'derived', 'evidence-only'];

export interface DebugStatePredicate {
  stepId: string;
  field: 'result' | 'storage' | 'rejected' | 'errorDomain' | 'errorCode' | 'runState';
  value?: unknown;
  compare?: 'eq' | 'gte' | 'lte' | 'gt' | 'lt';
}

export interface DebugExpectedFailure {
  stepId?: string;
  entryId?: string;
  caseId?: string;
  errorLayer?: string;
  domain?: string;
  code?: string;
  name?: string;
  message?: string;
  verdict?: string;
  statePredicates: DebugStatePredicate[];
}

export interface DebugBackendRequirements {
  capabilities: string[];
  protocol?: number;
  authorizationMode?: string;
  signed: boolean;
  offline: boolean;
}

export interface DebugActorRequirement {
  name: string;
  role?: string;
  signed: boolean;
  rebindRequired: boolean;
}

export interface DebugRecordRef {
  id: string;
  kind: DebugRecordKind;
  encoding: 'json' | 'base64';
  sha256: string;
  bytes: number;
}

export interface DebugRecordPayload extends DebugRecordRef {
  /** Exact serialized bytes as text (canonical JSON) or artifact bytes as base64. */
  data: string;
}

export interface DebugBundleManifest {
  format: typeof DEBUG_BUNDLE_FORMAT;
  version: typeof DEBUG_BUNDLE_VERSION;
  id: string;
  name: string;
  createdAt: string;
  mode: DebugBundleMode;
  backendRequirements: DebugBackendRequirements;
  actorRequirements: DebugActorRequirement[];
  expectedFailure: DebugExpectedFailure | null;
  omissions: string[];
  redactions: Array<{ field: string; reason: string }>;
  artifacts: Array<{ fileName: string; sha256: string; requiredProtocol: number }>;
  fields: string[];
  refs: DebugRecordRef[];
  contentHash: string;
}

export interface DebugBundleV1 {
  format: typeof DEBUG_BUNDLE_FORMAT;
  version: typeof DEBUG_BUNDLE_VERSION;
  manifest: DebugBundleManifest;
  records: DebugRecordPayload[];
}

function fail(code: string, message: string, next: string, details?: Record<string, unknown>): never {
  throw new PlaygroundError(code, 422, message, next, details);
}

function sha256(data: Buffer | string): string {
  return createHash('sha256').update(data).digest('hex');
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

const SECRET_SEED = /\bS[A-Z2-7]{55}\b/g;
const REDACT_PATTERNS: Array<{ pattern: RegExp; replacement: string }> = [
  { pattern: /(api[_-]?key|token|secret|password|authorization)\s*[:=]\s*[^\s"',}]+/gi, replacement: '$1: [redacted]' },
  { pattern: /\bBearer\s+[A-Za-z0-9._-]{8,}/g, replacement: 'Bearer [redacted]' },
  { pattern: /\b(?:https?|ftp|file):\/\/[^\s"')]+/gi, replacement: '<redacted-url>' },
  { pattern: /\b(?:S[A-Z2-7]{55})\b/g, replacement: '[redacted secret]' },
  { pattern: /(?:^|[\s"'(])(?:\/(?:home|Users|tmp|var|opt|root|mnt|private|etc)\/[^\s"')]+|[A-Za-z]:\\Users\\[^\s"')]+)/g, replacement: ' <local-path>' },
];

function sanitizeString(text: string, redactions: Set<string>, field: string): string {
  let next = text.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, ' ');
  if (next.length > 4000) next = next.slice(0, 4000) + '…[truncated]';
  for (const { pattern, replacement } of REDACT_PATTERNS) {
    const updated = next.replace(pattern, replacement);
    if (updated !== next) redactions.add(field);
    next = updated;
  }
  return next;
}

const FORBIDDEN_KEYS = new Set([
  'token',
  'csrf',
  'secret',
  'secrets',
  'seed',
  'privateKey',
  'private_key',
  'authorization',
  'cookie',
  'cookies',
  'worker',
  'launchId',
  'owner',
  'grant',
  'grants',
  'trustedRoot',
  'trustedRoots',
]);

export function redactDebugValue(
  value: unknown,
  options: { redactions?: Set<string>; field?: string; depth?: number } = {},
): unknown {
  const redactions = options.redactions ?? new Set<string>();
  const field = options.field ?? '$';
  const depth = options.depth ?? 0;
  if (depth > 24) return '[truncated-depth]';
  if (typeof value === 'string') return sanitizeString(value, redactions, field);
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'boolean' || value === null) return value;
  if (Array.isArray(value)) {
    if (value.length > 5000) {
      redactions.add(field + '[truncated]');
      return value.slice(0, 5000).map((item, i) => redactDebugValue(item, { redactions, field: `${field}[${i}]`, depth: depth + 1 }));
    }
    return value.map((item, i) => redactDebugValue(item, { redactions, field: `${field}[${i}]`, depth: depth + 1 }));
  }
  if (isRecord(value)) {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      if (key === '__proto__' || key === 'prototype' || key === 'constructor') continue;
      if (FORBIDDEN_KEYS.has(key)) continue;
      const nextField = `${field}.${key}`;
      // The pinned testnet RPC metadata is required by fixture validation and
      // is never used as an offline replay destination; keep it intact.
      if (key === 'rpcUrl' && item === DEFAULT_PUBLIC_RPC) {
        out[key] = item;
        continue;
      }
      if (typeof item === 'string' && /^https?:\/\//i.test(item)) {
        redactions.add(nextField);
        out[key] = '<redacted-url>';
        continue;
      }
      out[key] = redactDebugValue(item, { redactions, field: nextField, depth: depth + 1 });
    }
    return out;
  }
  return null;
}

export function deriveExpectedFailure(run: LabRun): DebugExpectedFailure | null {
  const entries = run.entries ?? [];
  const failed =
    entries.find((entry) => !entry.skipped && entry.error && entry.errorInfo?.domain !== 'assertion') ??
    entries.find((entry) => !entry.skipped && (entry.error || entry.errorInfo));
  const predicates: DebugStatePredicate[] = [];
  if (!failed) {
    if (run.state && !['passed', 'active'].includes(run.state)) {
      predicates.push({ stepId: '$deploy', field: 'runState', value: run.state });
      return {
        verdict: 'failed-without-step-error',
        statePredicates: predicates,
      };
    }
    return null;
  }
  const evidence = evidenceFromEntry(failed);
  const info = (failed.errorInfo ?? {}) as { domain?: string; contractCode?: number; contractError?: string; code?: string; message?: string };
  const stepId = failed.step.id;
  const stableCode =
    info.contractCode !== undefined ? String(info.contractCode) : info.code !== undefined ? String(info.code) : undefined;
  predicates.push({ stepId, field: 'errorDomain', value: info.domain ?? failureLayerToDomain(evidence.failureLayer) });
  if (stableCode !== undefined) predicates.push({ stepId, field: 'errorCode', value: stableCode });
  if (info.contractError !== undefined) predicates.push({ stepId, field: 'errorCode', value: info.contractError });
  if ('result' in failed && failed.result !== undefined) predicates.push({ stepId, field: 'result', value: failed.result });
  if (failed.storage !== undefined) predicates.push({ stepId, field: 'storage', value: failed.storage });
  return {
    stepId,
    errorLayer: evidence.failureLayer,
    ...(info.domain ? { domain: info.domain } : {}),
    ...(stableCode !== undefined ? { code: stableCode } : {}),
    ...(info.contractError ? { name: info.contractError } : {}),
    ...(failed.error ? { message: sanitizeString(failed.error, new Set(), 'error') } : {}),
    statePredicates: predicates,
  };
}

function failureLayerToDomain(layer: string): string {
  if (layer === 'contract_logic') return 'contract';
  if (layer === 'authorization_credentials' || layer === 'account_admission') return 'authorization';
  if (layer === 'host_budget') return 'host';
  if (layer === 'transport') return 'transport';
  if (layer === 'validation') return 'input';
  return 'unknown';
}

function boundedJson(value: unknown, kind: DebugRecordKind): string {
  let nodes = 0;
  const seen = new Set<unknown>();
  const visit = (item: unknown, depth: number, field?: string): void => {
    if (depth > DEBUG_BUNDLE_LIMITS.depth) fail('BUNDLE_TOO_LARGE', 'Bundle content exceeds the nesting limit.', 'Reduce the selection.');
    if (++nodes > DEBUG_BUNDLE_LIMITS.nodes) fail('BUNDLE_TOO_LARGE', 'Bundle content exceeds the object limit.', 'Reduce the selection.');
    if (typeof item === 'number' && !Number.isFinite(item)) fail('INVALID_BUNDLE', 'Bundle contains a non-finite number.', 'Sanitize the selected records.');
    if (typeof item === 'string' && Buffer.byteLength(item) > DEBUG_BUNDLE_LIMITS.stringBytes) {
      // Sealed ledger metadata is base64, not log text. Preserve its exact bytes
      // under the relay response ceiling or the pinned capture hash will change.
      if (kind !== 'fixture' || field !== 'metadataXdr')
        fail('BUNDLE_TOO_LARGE', 'Bundle string exceeds 1 MiB.', 'Reduce logs or select fewer steps.');
      if (Buffer.byteLength(item) > DEBUG_BUNDLE_LIMITS.ledgerMetadataBytes)
        fail('BUNDLE_TOO_LARGE', 'Ledger metadata exceeds 8 MiB.', 'Capture a smaller ledger or export evidence only.');
      if (Buffer.from(item, 'base64').toString('base64') !== item)
        fail('INVALID_BUNDLE', 'Ledger metadata must be canonical base64.', 'Use the original captured fixture.');
    }
    if (Array.isArray(item)) {
      if (seen.has(item)) fail('INVALID_BUNDLE', 'Bundle contains a cycle.', 'Select plain serializable data.');
      seen.add(item);
      for (const child of item) visit(child, depth + 1);
      seen.delete(item);
    } else if (isRecord(item)) {
      if (seen.has(item)) fail('INVALID_BUNDLE', 'Bundle contains a cycle.', 'Select plain serializable data.');
      seen.add(item);
      for (const [key, child] of Object.entries(item)) {
        if (key === '__proto__' || key === 'prototype' || key === 'constructor')
          fail('INVALID_BUNDLE', 'Bundle contains a forbidden key.', 'Sanitize the selected records.');
        visit(child, depth + 1, key);
      }
      seen.delete(item);
    }
  };
  visit(value, 0);
  return canonicalJson(value);
}

function makeRecord(
  id: string,
  kind: DebugRecordKind,
  value: unknown,
  encoding: 'json' | 'base64' = 'json',
): DebugRecordPayload {
  if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(id)) fail('INVALID_BUNDLE', `Invalid record id ${id}.`, 'Use a short stable record id.');
  let data: string;
  let bytes: number;
  if (encoding === 'base64') {
    if (typeof value !== 'string' && !Buffer.isBuffer(value))
      fail('INVALID_BUNDLE', `Record ${id} requires base64 or Buffer data.`, 'Export artifacts from verified bytes.');
    data = Buffer.isBuffer(value) ? value.toString('base64') : (value as string);
    const decoded = Buffer.from(data, 'base64');
    if (decoded.toString('base64') !== data) fail('INVALID_BUNDLE', `Record ${id} has invalid base64 data.`, 'Re-export the bundle.');
    bytes = decoded.length;
  } else {
    data = boundedJson(value, kind);
    bytes = Buffer.byteLength(data);
  }
  if (bytes > DEBUG_BUNDLE_LIMITS.recordBytes)
    fail('BUNDLE_TOO_LARGE', `Record ${id} exceeds ${DEBUG_BUNDLE_LIMITS.recordBytes} bytes.`, 'Select fewer steps or export evidence only.');
  const sha = encoding === 'base64' ? sha256(Buffer.from(data, 'base64')) : sha256(data);
  return { id, kind, encoding, sha256: sha, bytes, data };
}

export interface DebugBundleInput {
  id?: string;
  name: string;
  mode: DebugBundleMode;
  run?: LabRun;
  scenario?: Scenario;
  fixture?: FixtureManifestV1;
  suite?: { suiteId: string; suiteRevision: number; caseKey?: string };
  artifacts?: Array<{ fileName: string; sha256: string; bytes: Buffer; requiredProtocol: number }>;
  expectedFailure?: DebugExpectedFailure | null;
  statePredicates?: DebugStatePredicate[];
  omissions?: string[];
  capabilities?: string[];
  signed?: boolean;
  protocol?: number;
  authorizationMode?: string;
  actorRequirements?: DebugActorRequirement[];
  environment?: { name: string; actors: Array<{ name: string; role?: string }> };
  redact?: boolean;
}

function manifestContentHash(manifest: Omit<DebugBundleManifest, 'contentHash'>): string {
  return sha256(
    canonicalJson({
      format: manifest.format,
      version: manifest.version,
      id: manifest.id,
      name: manifest.name,
      createdAt: manifest.createdAt,
      mode: manifest.mode,
      backendRequirements: manifest.backendRequirements,
      actorRequirements: manifest.actorRequirements,
      expectedFailure: manifest.expectedFailure,
      omissions: manifest.omissions,
      redactions: manifest.redactions,
      artifacts: manifest.artifacts,
      fields: manifest.fields,
      refs: manifest.refs,
    }),
  );
}

export function createDebugBundle(input: DebugBundleInput): DebugBundleV1 {
  if (!MODES.includes(input.mode)) fail('INVALID_BUNDLE', 'Unknown bundle mode.', 'Use replayable, derived or evidence-only.');
  const name = typeof input.name === 'string' && input.name.trim() && input.name.length <= 80 ? input.name.trim() : 'Debug bundle';
  const redactions = new Set<string>();
  const redact = (value: unknown, field: string) =>
    input.redact === false ? value : redactDebugValue(value, { redactions, field });
  const records: DebugRecordPayload[] = [];
  const add = (id: string, kind: DebugRecordKind, value: unknown, encoding: 'json' | 'base64' = 'json') => {
    if (records.length >= DEBUG_BUNDLE_LIMITS.records)
      fail('BUNDLE_TOO_LARGE', `Debug bundles support up to ${DEBUG_BUNDLE_LIMITS.records} records.`, 'Select fewer dependencies.');
    records.push(makeRecord(id, kind, value, encoding));
  };
  const artifacts = input.artifacts ?? [];
  if (artifacts.length > DEBUG_BUNDLE_LIMITS.artifacts)
    fail('BUNDLE_TOO_LARGE', `Debug bundles support up to ${DEBUG_BUNDLE_LIMITS.artifacts} artifacts.`, 'Include only the selected dependency chain.');
  for (const [index, artifact] of artifacts.entries()) {
    if (artifact.bytes.length > DEBUG_BUNDLE_LIMITS.wasmBytes)
      fail('BUNDLE_TOO_LARGE', `Artifact ${artifact.fileName} exceeds 1 MiB.`, 'Select a smaller artifact.');
    if (
      artifact.bytes.length < 8 ||
      artifact.bytes.subarray(0, 4).toString('hex') !== '0061736d' ||
      sha256(artifact.bytes) !== artifact.sha256
    )
      fail('INVALID_ARTIFACT', `Artifact ${artifact.fileName} failed WASM or digest validation.`, 'Re-import the verified WASM before exporting.');
    add(`artifact-${index + 1}`, 'artifact', artifact.bytes.toString('base64'), 'base64');
  }
  if (input.run) {
    const run = redact(input.run, 'report');
    add('report', 'report', run);
  }
  if (input.scenario) {
    add('scenario', 'scenario', redact(input.scenario, 'scenario'));
  }
  // Fixture manifests are already sealed, validated public records and their
  // canonical content hash must stay intact for offline replay. parseFixture
  // rejects secret keys, so embed the fixture as-is.
  if (input.fixture) add('fixture', 'fixture', structuredClone(input.fixture));
  if (input.suite) add('suite', 'suite', redact(input.suite, 'suite'));
  const expected: DebugExpectedFailure | null =
    input.expectedFailure !== undefined
      ? input.expectedFailure
      : input.run
        ? deriveExpectedFailure(input.run)
        : null;
  if (expected) {
    const merged: DebugExpectedFailure = {
      ...expected,
      statePredicates: [...expected.statePredicates, ...(input.statePredicates ?? [])],
    };
    add('expected', 'expected', redact(merged, 'expectedFailure'));
  } else if (input.statePredicates?.length) {
    add('expected', 'expected', redact({ statePredicates: input.statePredicates }, 'statePredicates'));
  }
  if (input.environment) add('environment', 'environment', redact(input.environment, 'environment'));
  const signed = input.signed ?? Boolean(input.run?.setup.environment.signed ?? input.scenario?.setup.environment.signed);
  const capabilities = [
    ...new Set([
      ...(input.capabilities ?? []),
      ...(input.run?.scenario?.requiredCapabilities ?? []),
      ...(input.scenario?.requiredCapabilities ?? []),
    ]),
  ];
  const actorNames = new Set<string>();
  const actorRequirements: DebugActorRequirement[] = [];
  for (const source of [input.actorRequirements ?? [], input.scenario?.setup.environment.actors ?? [], input.run?.setup.environment.actors ?? []]) {
    for (const actor of source) {
      const name = (actor as { name?: string }).name;
      if (!name || actorNames.has(name)) continue;
      actorNames.add(name);
      actorRequirements.push({
        name: redact(name, 'actor.name') as string,
        ...('role' in actor && actor.role ? { role: redact(actor.role, 'actor.role') as string } : {}),
        signed,
        rebindRequired: signed,
      });
    }
  }
  const omissions = [...new Set(input.omissions ?? [])];
  if (!input.fixture) omissions.push('No captured offline fixture is included; replay requires a fresh private worker or evidence-only review.');
  if (signed) omissions.push('Private signing keys and ephemeral signer identities are excluded; replay requires explicit signer rebinding and is labelled derived.');
  const redactionList = [...redactions].slice(0, 200).map((field) => ({
    field,
    reason: /redacted-url/.test(field) ? 'URL masked.' : 'Removed or masked during diagnostics export.',
  }));
  const materialRedaction = redactionList.some((item) => /^report\.|^scenario\.steps|^expected\./.test(item.field));
  if (input.mode === 'replayable' && !input.fixture)
    fail('INVALID_BUNDLE', 'Offline replay requires a captured fixture.', 'Choose derived or evidence-only for an uncaptured run.');
  let mode: DebugBundleMode = input.mode;
  if (mode === 'replayable' && (signed || materialRedaction)) mode = 'derived';
  const manifestRefs: DebugRecordRef[] = records.map(({ data: _data, ...ref }) => ref);
  const baseManifest: Omit<DebugBundleManifest, 'contentHash'> = {
    format: DEBUG_BUNDLE_FORMAT,
    version: DEBUG_BUNDLE_VERSION,
    id: input.id ?? 'dbg-' + randomUUID(),
    name: redact(name, 'name') as string,
    createdAt: new Date().toISOString(),
    mode,
    backendRequirements: {
      capabilities,
      ...(input.protocol !== undefined
        ? { protocol: input.protocol }
        : input.run?.protocol !== undefined
          ? { protocol: input.run.protocol }
          : {}),
      ...(input.authorizationMode
        ? { authorizationMode: input.authorizationMode }
        : input.run?.authorizationMode
          ? { authorizationMode: input.run.authorizationMode }
          : {}),
      signed,
      offline: mode !== 'evidence-only' && !!input.fixture,
    },
    actorRequirements,
    expectedFailure: expected,
    omissions: omissions.slice(0, 50),
    redactions: redactionList,
    artifacts: artifacts.map((artifact) => ({
      fileName: artifact.fileName,
      sha256: artifact.sha256,
      requiredProtocol: artifact.requiredProtocol,
    })),
    fields: records.map((record) => `${record.kind}:${record.id}`),
    refs: manifestRefs,
  };
  const manifest: DebugBundleManifest = {
    ...baseManifest,
    contentHash: manifestContentHash(baseManifest),
  };
  const bundle: DebugBundleV1 = {
    format: DEBUG_BUNDLE_FORMAT,
    version: DEBUG_BUNDLE_VERSION,
    manifest,
    records,
  };
  if (Buffer.byteLength(JSON.stringify(bundle)) > DEBUG_BUNDLE_LIMITS.bytes)
    fail('BUNDLE_TOO_LARGE', 'Debug bundle exceeds the 32 MiB transfer limit.', 'Select fewer dependencies or export evidence only.');
  return parseDebugBundle(bundle);
}

function rejectUnsafeKeys(value: unknown, depth = 0, nodes = { count: 0 }): void {
  if (++nodes.count > DEBUG_BUNDLE_LIMITS.nodes)
    fail('BUNDLE_TOO_LARGE', 'Bundle exceeds the object limit.', 'Use a smaller selection.');
  if (depth > DEBUG_BUNDLE_LIMITS.depth)
    fail('BUNDLE_TOO_LARGE', 'Bundle exceeds the nesting limit.', 'Use a smaller selection.');
  if (Array.isArray(value)) {
    for (const item of value) rejectUnsafeKeys(item, depth + 1, nodes);
    return;
  }
  if (isRecord(value)) {
    for (const [key, item] of Object.entries(value)) {
      if (key === '__proto__' || key === 'prototype' || key === 'constructor')
        fail('INVALID_BUNDLE', 'Bundle contains a forbidden key.', 'Use a validated export.');
      rejectUnsafeKeys(item, depth + 1, nodes);
    }
  }
}

export function parseDebugBundle(raw: unknown): DebugBundleV1 {
  if (!isRecord(raw)) fail('INVALID_BUNDLE', 'Expected a sorobox-debug object.', 'Choose a validated debug bundle.');
  let serialized: string;
  try {
    serialized = JSON.stringify(raw);
  } catch {
    fail('INVALID_BUNDLE', 'Debug bundle is not serializable JSON.', 'Re-export the bundle.');
  }
  if (Buffer.byteLength(serialized) > DEBUG_BUNDLE_LIMITS.bytes)
    fail('BUNDLE_TOO_LARGE', 'Debug bundle exceeds the 32 MiB transfer limit.', 'Select fewer dependencies or export evidence only.');
  rejectUnsafeKeys(raw);
  if (raw.format !== DEBUG_BUNDLE_FORMAT)
    fail('INVALID_BUNDLE', 'Unsupported debug bundle format.', 'Use a sorobox-debug v1 bundle.');
  if (raw.version !== DEBUG_BUNDLE_VERSION) {
    if (typeof raw.version === 'number' && raw.version > DEBUG_BUNDLE_VERSION)
      fail('UNSUPPORTED_BUNDLE_VERSION', `Bundle version ${raw.version} is newer than supported version ${DEBUG_BUNDLE_VERSION}.`, 'Upgrade SoroBox or request a compatible export.');
    fail('UNSUPPORTED_BUNDLE_VERSION', 'Unsupported debug bundle version.', 'Use a version 1 debug bundle.');
  }
  if (!isRecord(raw.manifest) || !Array.isArray(raw.records))
    fail('INVALID_BUNDLE', 'Debug bundle manifest or records are missing.', 'Re-export the bundle.');
  const manifest = raw.manifest as unknown as DebugBundleManifest;
  if (typeof manifest.id !== 'string' || !/^dbg-[a-f0-9-]{8,64}$/.test(manifest.id))
    fail('INVALID_BUNDLE', 'Bundle identifier is invalid.', 'Re-export the bundle.');
  if (!MODES.includes(manifest.mode)) fail('INVALID_BUNDLE', 'Bundle mode is invalid.', 'Use replayable, derived or evidence-only.');
  if (typeof manifest.name !== 'string' || !manifest.name.trim() || manifest.name.length > 120)
    fail('INVALID_BUNDLE', 'Bundle name is invalid.', 'Re-export the bundle.');
  if (typeof manifest.createdAt !== 'string' || !Number.isFinite(Date.parse(manifest.createdAt)))
    fail('INVALID_BUNDLE', 'Bundle timestamp is invalid.', 'Re-export the bundle.');
  if (!Array.isArray(manifest.refs))
    fail('INVALID_BUNDLE', 'Bundle references are invalid.', 'Re-export the bundle.');
  const recordsRaw = raw.records as unknown[];
  if (recordsRaw.length > DEBUG_BUNDLE_LIMITS.records)
    fail('BUNDLE_TOO_LARGE', `Bundle exceeds ${DEBUG_BUNDLE_LIMITS.records} records.`, 'Select fewer dependencies.');
  if (!Array.isArray(manifest.refs) || manifest.refs.length !== recordsRaw.length)
    fail('INVALID_BUNDLE', 'Manifest references do not match the record list.', 'Re-export the bundle.');
  const records: DebugRecordPayload[] = [];
  const seenIds = new Set<string>();
  for (const [index, item] of recordsRaw.entries()) {
    if (!isRecord(item)) fail('INVALID_BUNDLE', 'Bundle record must be an object.', 'Re-export the bundle.');
    const record = item as unknown as DebugRecordPayload;
    if (typeof record.id !== 'string' || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(record.id) || seenIds.has(record.id))
      fail('INVALID_BUNDLE', 'Bundle record ids must be unique short identifiers.', 'Re-export the bundle.');
    seenIds.add(record.id);
    if (!RECORD_KINDS.includes(record.kind))
      fail('INVALID_BUNDLE', `Unsupported bundle record kind ${String(record.kind)}.`, 'Re-export the bundle.');
    if (record.encoding !== 'json' && record.encoding !== 'base64')
      fail('INVALID_BUNDLE', `Unsupported encoding for record ${record.id}.`, 'Re-export the bundle.');
    if (typeof record.data !== 'string')
      fail('INVALID_BUNDLE', `Record ${record.id} is missing serialized data.`, 'Re-export the bundle.');
    let bytes: Buffer;
    if (record.encoding === 'base64') {
      bytes = Buffer.from(record.data, 'base64');
      if (bytes.toString('base64') !== record.data)
        fail('INVALID_BUNDLE', `Record ${record.id} has invalid base64 data.`, 'Re-export the bundle.');
    } else {
      bytes = Buffer.from(record.data, 'utf8');
      const urlScan = record.data.split(DEFAULT_PUBLIC_RPC).join('');
      // Captured ledger evidence may legitimately contain URL substrings inside
      // public ledger data; they are inert data and are never used as
      // destinations. Other records must not embed external URLs.
      if (record.kind !== 'fixture' && /(?:https?|ftp|file):\/\//i.test(urlScan))
        fail('INVALID_BUNDLE', `Record ${record.id} embeds an external URL.`, 'Bundles cannot reference external destinations.');
    }
    if (bytes.length > DEBUG_BUNDLE_LIMITS.recordBytes)
      fail('BUNDLE_TOO_LARGE', `Record ${record.id} exceeds the record size limit.`, 'Select fewer steps.');
    if (typeof record.bytes !== 'number' || record.bytes !== bytes.length)
      fail('BUNDLE_HASH_MISMATCH', `Record ${record.id} length does not match its manifest.`, 'The bundle was modified or corrupted.');
    if (typeof record.sha256 !== 'string' || record.sha256 !== sha256(bytes))
      fail('BUNDLE_HASH_MISMATCH', `Record ${record.id} failed its content hash check.`, 'The bundle was modified or corrupted.');
    if (record.encoding === 'json') {
      let decoded: unknown;
      try {
        decoded = JSON.parse(record.data);
      } catch {
        fail('INVALID_BUNDLE', `Record ${record.id} is not valid JSON after hash verification.`, 'Re-export the bundle.');
      }
      rejectUnsafeKeys(decoded);
      if (record.kind !== 'fixture' && /(?:https?|ftp|file):\/\//i.test(record.data.split(DEFAULT_PUBLIC_RPC).join('')))
        fail('INVALID_BUNDLE', `Record ${record.id} embeds an external URL.`, 'Re-export the bundle.');
    }
    const ref = manifest.refs[index];
    if (
      !isRecord(ref) ||
      ref.id !== record.id ||
      ref.kind !== record.kind ||
      ref.encoding !== record.encoding ||
      ref.sha256 !== record.sha256 ||
      ref.bytes !== record.bytes
    )
      fail('BUNDLE_HASH_MISMATCH', `Record ${record.id} does not match its manifest reference.`, 'The bundle was modified or corrupted.');
    records.push(record);
  }
  const { contentHash, ...rest } = manifest;
  if (typeof contentHash !== 'string' || !/^[a-f0-9]{64}$/.test(contentHash))
    fail('INVALID_BUNDLE', 'Bundle manifest hash is missing.', 'Re-export the bundle.');
  const expectedHash = manifestContentHash({
    ...(rest as Omit<DebugBundleManifest, 'contentHash'>),
    refs: manifest.refs.map((ref) => ({
      id: ref.id,
      kind: ref.kind,
      encoding: ref.encoding,
      sha256: ref.sha256,
      bytes: ref.bytes,
    })),
  });
  if (expectedHash !== contentHash)
    fail('BUNDLE_HASH_MISMATCH', 'Bundle manifest hash does not match its metadata and record references.', 'The bundle was modified or corrupted.');
  if (!Array.isArray(manifest.artifacts) || manifest.artifacts.length > DEBUG_BUNDLE_LIMITS.artifacts)
    fail('INVALID_BUNDLE', 'Bundle artifact list is invalid.', 'Re-export the bundle.');
  for (const artifact of manifest.artifacts) {
    if (
      !isRecord(artifact) ||
      typeof artifact.fileName !== 'string' ||
      !artifact.fileName.trim() ||
      artifact.fileName.length > 120 ||
      /[\/\\\x00-\x1f]/.test(artifact.fileName) ||
      typeof artifact.sha256 !== 'string' ||
      !/^[a-f0-9]{64}$/.test(artifact.sha256) ||
      !Number.isSafeInteger(artifact.requiredProtocol)
    )
      fail('INVALID_ARTIFACT', 'Bundle contains an invalid artifact declaration.', 'Re-export the bundle.');
    const record = records.find((item) => item.kind === 'artifact' && item.sha256 === artifact.sha256);
    if (!record) fail('INVALID_ARTIFACT', `Artifact ${artifact.fileName} is missing from bundle records.`, 'Re-export the bundle.');
    const bytes = Buffer.from(record.data, 'base64');
    if (bytes.length > DEBUG_BUNDLE_LIMITS.wasmBytes || bytes.length < 8 || bytes.subarray(0, 4).toString('hex') !== '0061736d')
      fail('INVALID_ARTIFACT', `Artifact ${artifact.fileName} failed WASM magic or size validation.`, 'Re-export from verified WASM bytes.');
  }
  if (!Array.isArray(manifest.omissions) || !manifest.omissions.every((item) => typeof item === 'string' && item.length <= 500))
    fail('INVALID_BUNDLE', 'Bundle omissions list is invalid.', 'Re-export the bundle.');
  if (!isRecord(manifest.backendRequirements) || !Array.isArray(manifest.backendRequirements.capabilities))
    fail('INVALID_BUNDLE', 'Bundle backend requirements are invalid.', 'Re-export the bundle.');
  const bundle: DebugBundleV1 = { format: DEBUG_BUNDLE_FORMAT, version: DEBUG_BUNDLE_VERSION, manifest, records };
  validateCaptureBinding(bundle);
  return bundle;
}

// Check the contents after redaction and again on every external import.
function validateCaptureBinding(bundle: DebugBundleV1) {
  const { manifest } = bundle;
  const raw = decodedRecord<FixtureManifestV1>(bundle, 'fixture');
  const invalid = (reason: string): never => fail('INVALID_BUNDLE', reason, 'Use the exact saved capture for this run or share evidence only.');
  if (!raw) {
    if (manifest.mode === 'replayable') invalid('Offline replay requires a captured fixture.');
    return;
  }
  const fixture = parseFixture(raw);
  const run = decodedRecord<LabRun>(bundle, 'report');
  const scenario = decodedRecord<Scenario>(bundle, 'scenario');
  const fingerprint = scenarioFingerprint(fixture.scenario);
  if (!run?.scenario || !scenario || fingerprint !== scenarioFingerprint(run.scenario)
      || fingerprint !== scenarioFingerprint(scenario)
      || canonicalJson(fixture.setup) !== canonicalJson(run.setup)
      || canonicalJson(fixture.setup) !== canonicalJson(fixture.scenario.setup))
    return invalid('Fixture does not match the recorded scenario revision, resolved steps or environment.');
  if (run.origin?.fixtureHash !== fixture.contentHash || run.origin.fixtureId !== fixture.id)
    invalid('Fixture does not match the captured state pinned in the report.');
  if (fixture.capture.protocol !== run.protocol || manifest.backendRequirements.protocol !== run.protocol
      || !!fixture.setup.environment.signed !== manifest.backendRequirements.signed
      || run.authorizationMode !== authorizationMode(fixture.setup.environment)
      || manifest.backendRequirements.authorizationMode !== run.authorizationMode)
    invalid('Fixture protocol or authorization differs from the report.');
  const bundled = new Set(manifest.artifacts.map((item) => item.sha256));
  const captured = new Set(fixture.artifacts.map((item) => item.sha256));
  const required = [scenario.setup.artifactId, ...(scenario.setup.deployments ?? []).map((plan) => plan.artifactId),
    ...(scenario.setup.installations ?? [])];
  if (required.some((id) => !captured.has(id.slice(4))) || [...captured].some((sha) => !bundled.has(sha)))
    invalid('Bundle is missing required captured WASM dependencies.');
}

export function decodedRecord<T = unknown>(bundle: DebugBundleV1, id: string): T | undefined {
  const record = bundle.records.find((item) => item.id === id);
  if (!record) return undefined;
  if (record.encoding === 'json') {
    // Verify again in case a caller mutated the parsed object.
    if (sha256(Buffer.from(record.data, 'utf8')) !== record.sha256)
      fail('BUNDLE_HASH_MISMATCH', `Record ${id} changed after validation.`, 'Re-parse the bundle.');
    return JSON.parse(record.data) as T;
  }
  const bytes = Buffer.from(record.data, 'base64');
  if (sha256(bytes) !== record.sha256 || bytes.length !== record.bytes)
    fail('BUNDLE_HASH_MISMATCH', `Record ${id} changed after validation.`, 'Re-parse the bundle.');
  return bytes as unknown as T;
}

export function decodedArtifacts(bundle: DebugBundleV1): Array<{ fileName: string; sha256: string; bytes: Buffer; requiredProtocol: number }> {
  const result: Array<{ fileName: string; sha256: string; bytes: Buffer; requiredProtocol: number }> = [];
  for (const artifact of bundle.manifest.artifacts) {
    const record = bundle.records.find((item) => item.kind === 'artifact' && item.sha256 === artifact.sha256);
    if (!record) continue;
    const bytes = Buffer.from(record.data, 'base64');
    if (sha256(bytes) !== artifact.sha256) fail('INVALID_ARTIFACT', `Artifact ${artifact.fileName} digest mismatch.`, 'Re-import the original bundle.');
    result.push({ fileName: artifact.fileName, sha256: artifact.sha256, bytes, requiredProtocol: artifact.requiredProtocol });
  }
  return result;
}

export interface DebugBundlePreview {
  valid: true;
  id: string;
  name: string;
  createdAt: string;
  mode: DebugBundleMode;
  sizeBytes: number;
  recordCount: number;
  records: Array<{ id: string; kind: string; encoding: string; bytes: number; sha256: string; fields: string[] }>;
  artifacts: Array<{ fileName: string; sha256: string; requiredProtocol: number; bytes: number }>;
  expectedFailure: DebugExpectedFailure | null;
  backendRequirements: DebugBackendRequirements;
  actorRequirements: DebugActorRequirement[];
  omissions: string[];
  redactions: Array<{ field: string; reason: string }>;
  warnings: string[];
  replayable: boolean;
  requiresSignerRebind: boolean;
  compatibility: { supported: boolean; reasons: string[]; matrixAuthorization: string };
  executesOnImport: false;
}

export function previewDebugBundle(bundle: DebugBundleV1): DebugBundlePreview {
  const fixture = decodedRecord<FixtureManifestV1>(bundle, 'fixture');
  const matrix = replayCapabilityMatrix(fixture?.setup.environment ?? bundle.manifest.backendRequirements);
  const requirements = [
    ...bundle.manifest.backendRequirements.capabilities,
    ...(bundle.manifest.mode === 'evidence-only' ? [] : ['state.captured-offline']),
  ];
  const compat = bundle.manifest.mode === 'evidence-only'
    ? { supported: true, reasons: [] as string[] }
    : checkRequirements(matrix, requirements);
  const warnings: string[] = [];
  if (bundle.manifest.mode === 'evidence-only')
    warnings.push('Evidence-only bundle: it documents the original failure and cannot be executed.');
  if (bundle.manifest.backendRequirements.signed)
    warnings.push('Signed source: private signing keys are excluded. Replay requires explicit signer rebinding and is labelled derived.');
  if (bundle.manifest.redactions.length)
    warnings.push(`${bundle.manifest.redactions.length} field(s) were redacted; materially redacted replay is labelled derived.`);
  if (bundle.manifest.mode === 'replayable' && !bundle.records.some((record) => record.kind === 'fixture'))
    warnings.push('No captured fixture is included; the bundle cannot replay offline.');
  if (bundle.manifest.expectedFailure?.statePredicates?.length)
    warnings.push('Replay compares the recorded failure location and selected state predicates; it does not claim on-chain equivalence.');
  const replayable =
    bundle.manifest.mode === 'replayable' &&
    !bundle.manifest.backendRequirements.signed &&
    bundle.records.some((record) => record.kind === 'fixture') &&
    compat.supported;
  return {
    valid: true,
    id: bundle.manifest.id,
    name: bundle.manifest.name,
    createdAt: bundle.manifest.createdAt,
    mode: bundle.manifest.mode,
    sizeBytes: Buffer.byteLength(JSON.stringify(bundle)),
    recordCount: bundle.records.length,
    records: bundle.records.map((record) => {
      let fields: string[] = [];
      if (record.encoding === 'json') {
        try {
          const parsed = JSON.parse(record.data);
          fields = isRecord(parsed) ? Object.keys(parsed).slice(0, 50) : [Array.isArray(parsed) ? `array(${parsed.length})` : typeof parsed];
        } catch {
          fields = [];
        }
      } else fields = ['wasm-bytes'];
      return { id: record.id, kind: record.kind, encoding: record.encoding, bytes: record.bytes, sha256: record.sha256, fields };
    }),
    artifacts: bundle.manifest.artifacts.map((artifact) => {
      const record = bundle.records.find((item) => item.kind === 'artifact' && item.sha256 === artifact.sha256);
      return { ...artifact, bytes: record?.bytes ?? 0 };
    }),
    expectedFailure: bundle.manifest.expectedFailure,
    backendRequirements: bundle.manifest.backendRequirements,
    actorRequirements: bundle.manifest.actorRequirements,
    omissions: bundle.manifest.omissions,
    redactions: bundle.manifest.redactions,
    warnings,
    replayable,
    requiresSignerRebind: bundle.manifest.backendRequirements.signed,
    compatibility: {
      supported: compat.supported,
      reasons: [...compat.reasons],
      matrixAuthorization: matrix.authorization.selected,
    },
    executesOnImport: false,
  };
}

function valueMatches(actual: unknown, predicate: DebugStatePredicate): boolean {
  const expected = predicate.value;
  if (predicate.field === 'storage') {
    if (!Array.isArray(actual) || !Array.isArray(expected)) return false;
    return canonicalJson(actual) === canonicalJson(expected);
  }
  if (typeof actual === 'string' && typeof expected === 'string' && predicate.compare && predicate.compare !== 'eq') {
    try {
      const a = BigInt(actual);
      const b = BigInt(expected);
      if (predicate.compare === 'gte') return a >= b;
      if (predicate.compare === 'lte') return a <= b;
      if (predicate.compare === 'gt') return a > b;
      if (predicate.compare === 'lt') return a < b;
    } catch {
      return false;
    }
  }
  return canonicalJson(actual) === canonicalJson(expected);
}

export interface ReplayExpectationResult {
  matched: boolean;
  checks: Array<{ check: string; matched: boolean; expected?: unknown; actual?: unknown; note?: string }>;
  firstDivergence?: { check: string; expected?: unknown; actual?: unknown };
  realizedLocation?: { stepId?: string; errorLayer?: string; domain?: string; code?: string };
}

/** Compare an offline or derived replay with the recorded failure and predicates. */
export function compareReplayExpectation(bundle: DebugBundleV1, run: LabRun): ReplayExpectationResult {
  if (bundle.manifest.mode === 'evidence-only')
    return {
      matched: false,
      checks: [{ check: 'mode', matched: false, note: 'Evidence-only bundles cannot execute.' }],
      firstDivergence: { check: 'mode', actual: 'evidence-only' },
    };
  const checks: ReplayExpectationResult['checks'] = [];
  const expected = bundle.manifest.expectedFailure;
  checks.push({ check: 'run.cleanup', matched: run.cleanup === 'Complete', expected: 'Complete', actual: run.cleanup });
  if (bundle.records.some((item) => item.kind === 'fixture')) {
    const original = decodedRecord<LabRun>(bundle, 'report')!;
    const transport = run.transport;
    checks.push({ check: 'offline', matched: transport?.mode === 'offline-fixture' &&
      transport.upstreamAttempts === 0 && transport.misses === 0 && run.origin?.liveSourceReachable === false });
    checks.push({ check: 'outcome', expected: original.state, actual: run.state, matched: original.state === run.state });
    if (!bundle.manifest.backendRequirements.signed) {
      const outputs = compareRunOutputs(original, run).deterministic;
      checks.push({ check: 'recorded outputs', matched: outputs.matched,
        ...(outputs.differences.length ? { actual: outputs.differences[0] } : {}) });
    }
  }
  if (!expected) {
    const passed = ['passed', 'active', 'ready'].includes(run.state);
    checks.push({ check: 'run.state', matched: passed, expected: 'passed', actual: run.state });
    const first = checks.find((item) => !item.matched);
    return {
      matched: !first,
      checks,
      ...(first ? { firstDivergence: { check: first.check, expected: first.expected, actual: first.actual } } : {}),
    };
  }
  if (expected.verdict || !expected.stepId) {
    const stateMatched = expected.statePredicates.every((predicate) => {
      if (predicate.field === 'runState') return run.state === predicate.value;
      return true;
    });
    checks.push({ check: 'failure.verdict', matched: stateMatched, expected: expected.verdict, actual: run.state });
  }
  if (expected.stepId) {
    const entries = run.entries.filter((entry) => entry.step.id === expected.stepId);
    const entry = entries.find((item) => item.error || item.errorInfo) ?? entries[entries.length - 1];
    if (!entry) {
      checks.push({ check: 'failure.step', matched: false, expected: expected.stepId, actual: 'missing' });
    } else {
      const evidence = evidenceFromEntry(entry);
      const info = (entry.errorInfo ?? {}) as { domain?: string; contractCode?: number; contractError?: string; code?: string };
      checks.push({
        check: 'failure.step',
        matched: true,
        expected: expected.stepId,
        actual: entry.step.id,
      });
      if (expected.errorLayer)
        checks.push({
          check: 'failure.layer',
          matched: evidence.failureLayer === expected.errorLayer,
          expected: expected.errorLayer,
          actual: evidence.failureLayer,
        });
      if (expected.domain)
        checks.push({
          check: 'failure.domain',
          matched: info.domain === expected.domain,
          expected: expected.domain,
          actual: info.domain ?? null,
        });
      if (expected.code !== undefined)
        checks.push({
          check: 'failure.code',
          matched:
            String(info.contractCode ?? info.code ?? '') === String(expected.code) ||
            String(info.contractError ?? '') === String(expected.code) ||
            String(entry.expectedErrorMatched?.code ?? '') === String(expected.code),
          expected: expected.code,
          actual: info.contractCode ?? info.code ?? null,
        });
      if (expected.name !== undefined)
        checks.push({
          check: 'failure.name',
          matched:
            info.contractError === expected.name || entry.expectedErrorMatched?.name === expected.name,
          expected: expected.name,
          actual: info.contractError ?? entry.expectedErrorMatched?.name ?? null,
        });
      for (const predicate of expected.statePredicates ?? []) {
        if (predicate.field === 'runState') {
          checks.push({
            check: `predicate.${predicate.stepId}.${predicate.field}`,
            matched: run.state === predicate.value,
            expected: predicate.value,
            actual: run.state,
          });
          continue;
        }
        if (predicate.field === 'errorDomain') {
          const domainEntry = run.entries.find((item) => item.step.id === predicate.stepId);
          const actual = domainEntry?.errorInfo?.domain ?? null;
          checks.push({ check: `predicate.${predicate.stepId}.errorDomain`, matched: actual === predicate.value, expected: predicate.value, actual });
          continue;
        }
        if (predicate.field === 'errorCode') {
          const codeEntry = run.entries.find((item) => item.step.id === predicate.stepId);
          const codeInfo = (codeEntry?.errorInfo ?? {}) as { contractCode?: number; contractError?: string; code?: string };
          const candidates = [
            codeInfo.contractCode,
            codeInfo.contractError,
            codeInfo.code,
            codeEntry?.expectedErrorMatched?.code,
            codeEntry?.expectedErrorMatched?.name,
          ].filter((item) => item !== undefined);
          const actual = candidates.find((item) => String(item) === String(predicate.value)) ?? candidates[0] ?? null;
          checks.push({ check: `predicate.${predicate.stepId}.errorCode`, matched: actual !== null && String(actual) === String(predicate.value), expected: predicate.value, actual });
          continue;
        }
        const target = run.entries.find((item) => item.step.id === predicate.stepId);
        let actual: unknown;
        if (predicate.field === 'result') actual = target?.result;
        else if (predicate.field === 'storage') actual = target?.storage;
        else if (predicate.field === 'rejected') actual = Boolean(target?.rejected);
        checks.push({
          check: `predicate.${predicate.stepId}.${predicate.field}`,
          matched: valueMatches(actual, predicate),
          expected: predicate.value,
          actual,
        });
      }
    }
  }
  const first = checks.find((item) => !item.matched);
  const applied = run.entries.find(
    (entry) => entry.error || (entry.errorInfo && entry.errorInfo.domain),
  );
  const appliedInfo = (applied?.errorInfo ?? {}) as { domain?: string; contractCode?: number; contractError?: string; code?: string };
  const appliedEvidence = applied ? evidenceFromEntry(applied) : undefined;
  return {
    matched: !first,
    checks,
    ...(first
      ? { firstDivergence: { check: first.check, expected: first.expected, actual: first.actual } }
      : {}),
    realizedLocation: {
      ...(applied ? { stepId: applied.step.id } : {}),
      ...(appliedEvidence ? { errorLayer: appliedEvidence.failureLayer } : {}),
      ...(appliedInfo.domain ? { domain: appliedInfo.domain } : {}),
      ...(appliedInfo.contractCode !== undefined
        ? { code: String(appliedInfo.contractCode) }
        : appliedInfo.code
          ? { code: String(appliedInfo.code) }
          : {}),
    },
  };
}

export function encodeDebugBundle(bundle: DebugBundleV1): string {
  return JSON.stringify(parseDebugBundle(bundle), null, 2);
}

/** Redacted safe copy for storing alongside an imported bundle preview. */
export function bundleSummary(bundle: DebugBundleV1) {
  return {
    id: bundle.manifest.id,
    contentHash: bundle.manifest.contentHash,
    mode: bundle.manifest.mode,
    name: bundle.manifest.name,
    createdAt: bundle.manifest.createdAt,
    records: bundle.records.length,
    bytes: Buffer.byteLength(JSON.stringify(bundle)),
  };
}

export type { Step, Typed };
