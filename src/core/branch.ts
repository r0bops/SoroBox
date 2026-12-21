import { createHash, randomUUID } from 'node:crypto';
import { checkpointTransport } from './checkpoint-source.js';
import { canonicalHash, canonicalJson } from './fixture.js';
import { PlaygroundError } from './playground-errors.js';
import { replayCapabilityMatrix, checkRequirements } from './capabilities.js';
import type { Scenario, Setup } from './lab-types.js';
import type { CheckpointBody } from './lab-store.js';
import { TESTNET_PASSPHRASE } from './public-rpc.js';

export const BRANCH_FORMAT = 'sorobox-branch' as const;
export const BRANCH_VERSION = 1 as const;
export const BRANCH_LIMITS = {
  bytes: 32 * 1024 * 1024,
  artifacts: 32,
  depth: 64,
  strings: 1024 * 1024,
  checkpointBytes: 16 * 1024 * 1024,
} as const;

export interface BranchManifestV1 {
  format: typeof BRANCH_FORMAT;
  version: typeof BRANCH_VERSION;
  id: string;
  name: string;
  createdAt: string;
  parentRunId: string;
  parentCheckpointId: string;
  source: {
    mode: string;
    origin?: Record<string, unknown>;
    networkPassphrase: string;
    protocol: number;
    signed: boolean;
    startingClock: { sequence: number; timestamp: string };
  };
  artifacts: Array<{ fileName: string; sha256: string; wasmBase64: string; requiredProtocol: number }>;
  checkpoint: {
    contentHash: string;
    meta: CheckpointBody['meta'];
    body: CheckpointBody;
  };
  setup: Setup;
  scenario?: Scenario;
  requiredCapabilities: string[];
  provenance: { note: string; exportedAt: string; localWorkerIdsExcluded: true };
  contentHash: string;
}

function fail(code: string, message: string, next: string): never {
  throw new PlaygroundError(code, 422, message, next);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function bounded(value: unknown, depth = 0, nodes = { count: 0 }): void {
  if (++nodes.count > 200000) fail('INVALID_BRANCH', 'Branch export exceeds the object limit.', 'Select a smaller checkpoint or export the project.');
  if (depth > BRANCH_LIMITS.depth) fail('INVALID_BRANCH', 'Branch export exceeds the nesting limit.', 'Reduce checkpoint content.');
  if (typeof value === 'string' && value.length > BRANCH_LIMITS.strings) fail('INVALID_BRANCH', 'Branch export exceeds the string limit.', 'Reduce the checkpoint.');
  if (typeof value === 'number' && !Number.isFinite(value)) fail('INVALID_BRANCH', 'Branch contains an invalid number.', 'Export again.');
  if (Array.isArray(value)) for (const item of value) bounded(item, depth + 1, nodes);
  else if (isRecord(value)) {
    for (const [key, item] of Object.entries(value)) {
      if (key === '__proto__' || key === 'prototype' || key === 'constructor')
        fail('INVALID_BRANCH', 'Branch contains a forbidden key.', 'Use a trusted export.');
      bounded(item, depth + 1, nodes);
    }
  }
}

export interface BranchExportInput {
  name: string;
  parentCheckpointId: string;
  body: CheckpointBody;
  checkpointContentHash: string;
  artifacts: Array<{ fileName: string; sha256: string; bytes: Buffer; requiredProtocol: number }>;
  mode?: string;
  origin?: Record<string, unknown>;
}

export function sealBranch(input: BranchExportInput): BranchManifestV1 {
  const name = typeof input.name === 'string' && input.name.trim() && input.name.length <= 80
    ? input.name.trim()
    : fail('INVALID_BRANCH', 'Branch name is required (1–80 characters).', 'Name the branch before exporting.');
  if (!isRecord(input.body) || input.body.version !== 2)
    fail('INVALID_BRANCH', 'Only durable checkpoint schema v2 can be exported as a branch.', 'Save a durable checkpoint in a live private session first.');
  if (input.artifacts.length > BRANCH_LIMITS.artifacts)
    fail('INVALID_BRANCH', `Branch supports up to ${BRANCH_LIMITS.artifacts} artifacts.`, 'Export the project instead.');
  const artifacts = input.artifacts.map((item) => {
    const digest = createHash('sha256').update(item.bytes).digest('hex');
    if (digest !== item.sha256)
      fail('INVALID_ARTIFACT', `Artifact ${item.fileName} digest mismatch while exporting branch.`, 'Re-import the original verified WASM.');
    return {
      fileName: item.fileName,
      sha256: item.sha256,
      wasmBase64: item.bytes.toString('base64'),
      requiredProtocol: item.requiredProtocol,
    };
  });
  const meta = input.body.meta;
  const body: Omit<BranchManifestV1, 'contentHash'> = {
    format: BRANCH_FORMAT,
    version: BRANCH_VERSION,
    id: 'branch-' + randomUUID(),
    name,
    createdAt: new Date().toISOString(),
    parentRunId: meta.runId,
    parentCheckpointId: input.parentCheckpointId,
    source: {
      mode: input.mode ?? 'restorable-checkpoint',
      ...(input.origin ? { origin: input.origin } : {}),
      networkPassphrase: meta.networkPassphrase,
      protocol: meta.protocol,
      signed: meta.signed,
      startingClock: { sequence: meta.sequence, timestamp: meta.timestamp },
    },
    artifacts,
    checkpoint: {
      contentHash: input.checkpointContentHash,
      meta,
      body: input.body,
    },
    setup: input.body.run.setup,
    ...(input.body.run.scenario ? { scenario: input.body.run.scenario } : {}),
    requiredCapabilities: ['state.restorable-checkpoint'],
    provenance: {
      note:
        'Portable private branch. Contains pinned artifacts and state but no worker identity, bearer token or signing key material. Signed branches require explicit signer rebinding on restore.',
      exportedAt: new Date().toISOString(),
      localWorkerIdsExcluded: true,
    },
  };
  bounded(body);
  const serialized = JSON.stringify(body);
  if (Buffer.byteLength(serialized) > BRANCH_LIMITS.bytes)
    fail('BRANCH_TOO_LARGE', 'Portable branch exceeds the 32 MiB transfer limit.', 'Use a smaller checkpoint or export an offline fixture.');
  const sealed = { ...body, contentHash: canonicalHash(body) } as BranchManifestV1;
  return parseBranch(sealed);
}

export function parseBranch(raw: unknown): BranchManifestV1 {
  if (!isRecord(raw)) fail('INVALID_BRANCH', 'Expected a SoroBox branch object.', 'Choose a validated branch export.');
  let serialized: string;
  try {
    serialized = JSON.stringify(raw);
  } catch {
    fail('INVALID_BRANCH', 'Branch is not serializable JSON.', 'Re-export from the original profile.');
  }
  if (Buffer.byteLength(serialized) > BRANCH_LIMITS.bytes)
    fail('BRANCH_TOO_LARGE', 'Portable branch exceeds the 32 MiB transfer limit.', 'Use a smaller checkpoint or export an offline fixture.');
  if (/S[A-Z2-7]{55}/.test(serialized))
    fail('BRANCH_SECRET_FORBIDDEN', 'Remove secret keys before sharing or importing a branch.', 'Never include private keys in portable data.');
  if (raw.format !== BRANCH_FORMAT)
    fail('INVALID_BRANCH', 'Choose a SoroBox branch file (format "sorobox-branch").', 'Export a branch from a durable checkpoint.');
  if (raw.version !== BRANCH_VERSION) {
    if (typeof raw.version === 'number' && raw.version > BRANCH_VERSION)
      fail('UNSUPPORTED_BRANCH_VERSION', `Branch version ${raw.version} is newer than supported version ${BRANCH_VERSION}.`, 'Upgrade SoroBox or request a compatible export.');
    fail('UNSUPPORTED_BRANCH_VERSION', 'Unsupported branch version.', 'Use a version 1 branch export.');
  }
  bounded(raw);
  const branch = raw as unknown as BranchManifestV1;
  if (typeof branch.contentHash !== 'string' || !/^[a-f0-9]{64}$/.test(branch.contentHash))
    fail('INVALID_BRANCH', 'Branch content hash is missing.', 'Re-export the branch.');
  const { contentHash, ...body } = branch;
  if (canonicalHash(body) !== contentHash)
    fail('BRANCH_HASH_MISMATCH', 'Branch content hash does not match its contents.', 'The file was modified or corrupted. Request a fresh export.');
  if (typeof branch.id !== 'string' || !/^branch-[a-f0-9-]{8,64}$/.test(branch.id))
    fail('INVALID_BRANCH', 'Invalid branch identifier.', 'Re-export the branch.');
  if (typeof branch.name !== 'string' || !branch.name.trim() || branch.name.length > 80)
    fail('INVALID_BRANCH', 'Invalid branch name.', 'Re-export the branch with a short name.');
  if (!isRecord(branch.source) || branch.source.networkPassphrase !== TESTNET_PASSPHRASE)
    fail('BRANCH_NETWORK_MISMATCH', 'Branch belongs to a different network.', 'Only import branches captured on the pinned Stellar testnet.');
  if (branch.source.protocol !== 30)
    fail('BRANCH_PROTOCOL_MISMATCH', `Branch uses Protocol ${branch.source.protocol}; this backend runs Protocol 30.`, 'Restore it on a matching backend.');
  if (!isRecord(branch.checkpoint) || !isRecord(branch.checkpoint.body))
    fail('INVALID_BRANCH', 'Branch checkpoint is missing.', 'Export a fresh branch.');
  const bodyCheckpoint = branch.checkpoint.body;
  if (bodyCheckpoint.version !== 2)
    fail('UNSUPPORTED_BRANCH_VERSION', 'Only checkpoint schema v2 branches are supported.', 'Save a fresh durable checkpoint.');
  if (canonicalHash(bodyCheckpoint) !== branch.checkpoint.contentHash)
    fail('BRANCH_HASH_MISMATCH', 'Embedded checkpoint content hash does not match.', 'The branch was modified or corrupted.');
  if (
    !isRecord(bodyCheckpoint.meta) || !isRecord(bodyCheckpoint.run) || !isRecord(bodyCheckpoint.run.setup) ||
    !isRecord(bodyCheckpoint.run.setup.environment) || typeof branch.source.signed !== 'boolean' ||
    branch.source.signed !== bodyCheckpoint.meta.signed ||
    branch.source.signed !== !!bodyCheckpoint.run.setup.environment.signed ||
    !isRecord(branch.checkpoint.meta) || canonicalHash(branch.checkpoint.meta) !== canonicalHash(bodyCheckpoint.meta) ||
    !isRecord(branch.setup) || canonicalHash(branch.setup) !== canonicalHash(bodyCheckpoint.run.setup) ||
    bodyCheckpoint.meta.networkPassphrase !== branch.source.networkPassphrase ||
    bodyCheckpoint.meta.protocol !== branch.source.protocol
  )
    fail('BRANCH_INCONSISTENT', 'Branch source metadata disagrees with its embedded checkpoint.', 'Request a fresh branch export.');
  checkpointTransport(bodyCheckpoint);
  if (Buffer.byteLength(JSON.stringify(bodyCheckpoint)) > BRANCH_LIMITS.checkpointBytes)
    fail('BRANCH_TOO_LARGE', 'Embedded checkpoint exceeds 16 MiB.', 'Use a smaller checkpoint.');
  if (!Array.isArray(branch.artifacts) || branch.artifacts.length > BRANCH_LIMITS.artifacts)
    fail('INVALID_BRANCH', 'Invalid branch artifacts list.', 'Re-export the branch.');
  const digests = new Set<string>();
  for (const artifact of branch.artifacts) {
    if (!isRecord(artifact) || typeof artifact.fileName !== 'string' || typeof artifact.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(artifact.sha256))
      fail('INVALID_BRANCH', 'Invalid artifact record in branch.', 'Re-export the branch.');
    if (digests.has(artifact.sha256)) fail('INVALID_BRANCH', 'Duplicate artifact digest in branch.', 'Re-export the branch.');
    digests.add(artifact.sha256);
    if (typeof artifact.wasmBase64 !== 'string' || artifact.wasmBase64.length > 1400000)
      fail('INVALID_ARTIFACT', 'Branch artifact exceeds the 1 MiB WASM limit.', 'Select a smaller artifact set.');
    const bytes = Buffer.from(artifact.wasmBase64, 'base64');
    if (bytes.toString('base64') !== artifact.wasmBase64 || createHash('sha256').update(bytes).digest('hex') !== artifact.sha256)
      fail('INVALID_ARTIFACT', `Branch artifact ${artifact.fileName} failed digest verification.`, 'The branch was modified or corrupted.');
    if (!Number.isSafeInteger(artifact.requiredProtocol) || artifact.requiredProtocol < 1)
      fail('INVALID_ARTIFACT', 'Invalid artifact protocol in branch.', 'Re-export the branch.');
  }
  if (!isRecord(branch.setup) || !isRecord(branch.setup.environment) || !Array.isArray(branch.setup.environment.actors))
    fail('INVALID_BRANCH', 'Branch setup is missing.', 'Re-export the branch.');
  if (!Array.isArray(branch.requiredCapabilities) || !branch.requiredCapabilities.every((item) => typeof item === 'string'))
    fail('INVALID_BRANCH', 'Branch capability requirements are invalid.', 'Re-export the branch.');
  return branch;
}

export interface BranchPreview {
  id: string;
  name: string;
  createdAt: string;
  source: BranchManifestV1['source'];
  parentRunId: string;
  signed: boolean;
  rebindRequired: boolean;
  artifacts: Array<{ fileName: string; sha256: string; bytes: number; registered: boolean }>;
  counts: { deployments: number; actors: number; entries: number; scenarioSteps: number };
  compatibility: { supported: boolean; reasons: string[]; mode: 'durable-restore' | 'replay-required' };
  notes: string[];
  requiresExplicitRestore: true;
}

/** Validate a branch against the actual backend capability matrix before mutation. */
export function previewBranch(
  raw: unknown,
  options: { artifactSha256s?: ReadonlySet<string>; matrix?: ReturnType<typeof replayCapabilityMatrix> } = {},
): BranchPreview {
  const branch = parseBranch(raw);
  const matrix = options.matrix ?? replayCapabilityMatrix(branch.checkpoint.body.run.setup.environment);
  const required = [...new Set([...branch.requiredCapabilities, 'state.restorable-checkpoint'])];
  const compat = checkRequirements(matrix, required);
  const reasons = [...compat.reasons];
  if (!branch.source.signed && matrix.authorization.selected !== 'trusted-local')
    reasons.push('Branch came from trusted-local execution but the selected profile enforces signatures.');
  if (branch.source.signed && matrix.authorization.selected !== 'verified-signatures')
    reasons.push('Signed branch requires explicit rebinding on a verified-signature profile.');
  const artifacts = branch.artifacts.map((artifact) => ({
    fileName: artifact.fileName,
    sha256: artifact.sha256,
    bytes: Buffer.from(artifact.wasmBase64, 'base64').length,
    registered: options.artifactSha256s?.has(artifact.sha256) ?? false,
  }));
  const notes = [
    'Import creates a new durable checkpoint and branch in this project; the source profile is not changed.',
    'Worker IDs, launch tokens and private signing keys are never included.',
    branch.source.signed
      ? 'Signed branch requires explicit signer rebinding; raw ephemeral identities cannot be restored.'
      : 'Unsigned trusted-local branch can be restored into a fresh private worker.',
    'Restoration starts a worker only after explicit confirmation; preview alone never allocates resources.',
  ];
  return {
    id: branch.id,
    name: branch.name,
    createdAt: branch.createdAt,
    source: branch.source,
    parentRunId: branch.parentRunId,
    signed: branch.source.signed,
    rebindRequired: branch.source.signed,
    artifacts,
    counts: {
      deployments: branch.setup.deployments?.length ?? (branch.setup.artifactId ? 1 : 0),
      actors: branch.setup.environment.actors.length,
      entries: branch.checkpoint.body.run.entries.length,
      scenarioSteps: branch.scenario?.steps.length ?? 0,
    },
    compatibility: { supported: reasons.length === 0, reasons, mode: 'durable-restore' },
    notes,
    requiresExplicitRestore: true,
  };
}

export function encodeBranch(branch: BranchManifestV1): string {
  return JSON.stringify(parseBranch(branch), null, 2);
}
