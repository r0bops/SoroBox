// Browser-safe shared revision, pin and plan contracts.
// No Node imports: the UI, CLI and server all validate through these helpers.

export const REVISION_CONTRACT_VERSION = 1 as const;
export const SHA256_PATTERN = /^[a-f0-9]{64}$/;
export const RESOURCE_ID_PATTERN = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
export const STEP_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
export const ALIAS_PATTERN = /^[A-Za-z0-9_-]{1,32}$/;

export type ProvenanceSource =
  | 'local-upload'
  | 'bundled-example'
  | 'testnet-import'
  | 'fixture-import'
  | 'collection-install'
  | 'rust-build'
  | 'legacy-migration';

export interface ArtifactPin {
  artifactId: string;
  sha256: string;
  fileName: string;
  requiredProtocol: number;
}

export interface ContractRecord {
  id: string;
  name: string;
  revision: number;
  currentVersionId: string | null;
  baselineVersionId: string | null;
  archived: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ContractVersionRecord {
  id: string;
  contractId: string;
  label: string;
  artifactPin: ArtifactPin;
  abiFingerprint: string;
  provenance: {
    kind: ProvenanceSource;
    source: string;
    importedAt: string;
    note?: string;
  };
  createdAt: string;
  metadata?: Record<string, unknown>;
  provenanceHistory?: unknown[];
}

export interface PlanArtifact extends ArtifactPin {
  alias: string;
  deployer?: string;
  constructorArgsDigest?: string;
}

export interface ExecutionPlanV1 {
  version: 1;
  requestId: string;
  projectId: string;
  scenario: { id: string; revision: number; digest: string };
  suite?: { id: string; revision: number; digest?: string };
  caseId?: string;
  artifacts: PlanArtifact[];
  environment: {
    id: string;
    name: string;
    actors: Array<{ name: string; address: string; xlm: string; role?: string }>;
    signed: boolean;
  };
  source:
    | { kind: 'fresh' }
    | { kind: 'fixture'; id: string; contentHash: string }
    | { kind: 'checkpoint'; id: string; contentHash: string }
    | { kind: 'historical'; ledger: number; provider: string; coverageHash: string };
  startingClock?: { sequence: number; timestamp: string };
  backend: { id: string; protocol: number; authorizationProfile: string; connectivity: 'private' | 'offline' };
  requiredCapabilities: string[];
}

export interface PlanDigest {
  plan: ExecutionPlanV1;
  canonical: string;
  digest: string;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isText(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= max;
}

/** Stable, deterministic JSON used for digests and equality checks. */
export function stableJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(stableJson).join(',') + ']';
  return (
    '{' +
    Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, item]) => JSON.stringify(key) + ':' + stableJson(item))
      .join(',') +
    '}'
  );
}

export function validateArtifactPin(raw: unknown): string[] {
  const issues: string[] = [];
  if (!isRecord(raw)) return ['Artifact pin must be an object.'];
  if (typeof raw.artifactId !== 'string' || !/^art_[a-f0-9]{64}$/.test(raw.artifactId))
    issues.push('artifactId must be art_ followed by a SHA-256 digest.');
  if (typeof raw.sha256 !== 'string' || !SHA256_PATTERN.test(raw.sha256))
    issues.push('Artifact sha256 must be 64 lowercase hex characters.');
  if (raw.artifactId !== 'art_' + raw.sha256)
    issues.push('Artifact pin ID must correspond to its exact SHA-256 digest.');
  if (!isText(raw.fileName, 255)) issues.push('Artifact fileName is required.');
  if (
    typeof raw.requiredProtocol !== 'number' ||
    !Number.isSafeInteger(raw.requiredProtocol) ||
    raw.requiredProtocol < 1 ||
    raw.requiredProtocol > 1000
  )
    issues.push('Artifact requiredProtocol must be a positive integer.');
  return issues;
}

export function validateContractVersion(raw: unknown): string[] {
  const issues: string[] = [];
  if (!isRecord(raw)) return ['Contract version must be an object.'];
  if (typeof raw.id !== 'string' || !RESOURCE_ID_PATTERN.test(raw.id))
    issues.push('Version ID must be a project-scoped UUID.');
  if (typeof raw.contractId !== 'string' || !RESOURCE_ID_PATTERN.test(raw.contractId))
    issues.push('Contract ID must be a project-scoped UUID.');
  if (!isText(raw.label, 120)) issues.push('Version label is required.');
  issues.push(...validateArtifactPin(raw.artifactPin));
  if (typeof raw.abiFingerprint !== 'string' || !SHA256_PATTERN.test(raw.abiFingerprint))
    issues.push('ABI fingerprint must be a SHA-256 digest.');
  if (!isRecord(raw.provenance) || !isText(raw.provenance.source, 512))
    issues.push('Import provenance is required.');
  if (typeof raw.createdAt !== 'string' || !Number.isFinite(Date.parse(raw.createdAt)))
    issues.push('createdAt must be an ISO timestamp.');
  return issues;
}

/**
 * Resolve legacy artifactId against known artifacts by digest, never by name.
 * Ambiguous or missing references stay explicitly unresolved.
 */
export function resolveLegacyArtifactIds(
  artifactIds: readonly string[],
  known: ReadonlyArray<{ id: string; sha256: string }>,
  fileNameHints: Readonly<Record<string, string>> = {},
): Array<
  | { input: string; resolved: true; id: string; sha256: string }
  | { input: string; resolved: false; reason: string; candidates: string[] }
> {
  const byDigest = new Map<string, string>();
  for (const item of known) if (!byDigest.has(item.sha256)) byDigest.set(item.sha256, item.id);
  const outputs: ReturnType<typeof resolveLegacyArtifactIds> = [];
  for (const input of artifactIds) {
    const digestMatch = /^art_([a-f0-9]{64})$/.exec(input);
    if (digestMatch) {
      const digest = digestMatch[1]!;
      const id = byDigest.get(digest);
      if (id)
        outputs.push({ input, resolved: true, id, sha256: digest });
      else
        outputs.push({
          input,
          resolved: false,
          reason: 'No registered artifact matches the recorded digest.',
          candidates: [],
        });
      continue;
    }
    const hint = fileNameHints[input];
    const candidates = known.filter((item) => item.id === input).map((item) => item.id);
    if (candidates.length === 1) {
      const match = known.find((item) => item.id === candidates[0])!;
      outputs.push({ input, resolved: true, id: match.id, sha256: match.sha256 });
      continue;
    }
    outputs.push({
      input,
      resolved: false,
      reason: candidates.length
        ? 'Artifact reference is ambiguous.'
        : hint
          ? 'Artifact is referenced by display name only; choose the exact digest.'
          : 'Artifact reference cannot be resolved in this project.',
      candidates,
    });
  }
  return outputs;
}

function validatePlanArtifact(raw: unknown, label: string, issues: string[]): void {
  if (!isRecord(raw)) {
    issues.push(`${label} must be an object.`);
    return;
  }
  issues.push(...validateArtifactPin(raw).map((issue) => `${label}: ${issue}`));
  if (typeof raw.alias !== 'string' || !ALIAS_PATTERN.test(raw.alias))
    issues.push(`${label}: alias is invalid.`);
  if (raw.deployer !== undefined && !isText(raw.deployer, 64))
    issues.push(`${label}: deployer must be a short name.`);
  if (raw.constructorArgsDigest !== undefined && (typeof raw.constructorArgsDigest !== 'string' || !SHA256_PATTERN.test(raw.constructorArgsDigest)))
    issues.push(`${label}: constructorArgsDigest must be SHA-256.`);
}

/** Validate an execution plan before allocating resources. Returns all issues. */
export function validateExecutionPlan(raw: unknown): string[] {
  const issues: string[] = [];
  if (!isRecord(raw)) return ['Execution plan must be an object.'];
  if (raw.version !== 1) issues.push('Only execution plan version 1 is supported.');
  if (typeof raw.requestId !== 'string' || !RESOURCE_ID_PATTERN.test(raw.requestId))
    issues.push('requestId must be a UUID.');
  if (typeof raw.projectId !== 'string' || !RESOURCE_ID_PATTERN.test(raw.projectId))
    issues.push('projectId must be a project-scoped UUID.');
  if (!isRecord(raw.scenario)) issues.push('scenario pin is required.');
  else {
    if (typeof raw.scenario.id !== 'string' || !RESOURCE_ID_PATTERN.test(raw.scenario.id))
      issues.push('scenario.id must be a UUID.');
    if (!Number.isSafeInteger(raw.scenario.revision) || (raw.scenario.revision as number) < 1)
      issues.push('scenario.revision must be a positive integer.');
    if (typeof raw.scenario.digest !== 'string' || !SHA256_PATTERN.test(raw.scenario.digest))
      issues.push('scenario.digest must be a SHA-256 digest.');
  }
  if (raw.suite !== undefined) {
    if (
      !isRecord(raw.suite) ||
      typeof raw.suite.id !== 'string' ||
      !Number.isSafeInteger(raw.suite.revision) ||
      (raw.suite.revision as number) < 1
    )
      issues.push('suite pin must include id and positive revision.');
    else if (raw.suite.digest !== undefined && (typeof raw.suite.digest !== 'string' || !SHA256_PATTERN.test(raw.suite.digest)))
      issues.push('suite.digest must be a SHA-256 digest.');
  }
  if (!Array.isArray(raw.artifacts) || raw.artifacts.length === 0 || raw.artifacts.length > 32)
    issues.push('Plan must pin 1–32 artifacts.');
  else {
    const aliases = new Set<string>();
    const digests = new Set<string>();
    raw.artifacts.forEach((item, index) => {
      validatePlanArtifact(item, `artifacts[${index}]`, issues);
      if (isRecord(item)) {
        if (typeof item.alias === 'string') {
          if (aliases.has(item.alias)) issues.push(`Duplicate plan alias ${item.alias}.`);
          aliases.add(item.alias);
        }
        if (typeof item.sha256 === 'string') digests.add(item.sha256);
      }
    });
    if (!digests.size) issues.push('Plan has no artifact digests.');
  }
  if (!isRecord(raw.environment)) issues.push('environment pin is required.');
  else {
    if (typeof raw.environment.id !== 'string' || !RESOURCE_ID_PATTERN.test(raw.environment.id))
      issues.push('environment.id must be a UUID.');
    if (!isText(raw.environment.name, 64)) issues.push('environment.name is required.');
    if (!Array.isArray(raw.environment.actors) || raw.environment.actors.length === 0 || raw.environment.actors.length > 10)
      issues.push('environment must pin 1–10 actors.');
    if (typeof raw.environment.signed !== 'boolean') issues.push('environment.signed must be boolean.');
  }
  if (!isRecord(raw.source)) issues.push('source pin is required.');
  else {
    switch (raw.source.kind) {
      case 'fresh':
        break;
      case 'fixture':
      case 'checkpoint':
        if (typeof raw.source.id !== 'string' || !isText(raw.source.id, 128))
          issues.push(`source.${raw.source.kind}.id is required.`);
        if (typeof raw.source.contentHash !== 'string' || !SHA256_PATTERN.test(raw.source.contentHash))
          issues.push(`source.${raw.source.kind}.contentHash must be SHA-256.`);
        break;
      case 'historical':
        if (!Number.isSafeInteger(raw.source.ledger) || (raw.source.ledger as number) < 1)
          issues.push('source.historical.ledger must be a positive ledger.');
        if (!isText(raw.source.provider, 128)) issues.push('source.historical.provider is required.');
        if (typeof raw.source.coverageHash !== 'string' || !SHA256_PATTERN.test(raw.source.coverageHash))
          issues.push('source.historical.coverageHash must be SHA-256.');
        break;
      default:
        issues.push('Unknown execution source kind.');
    }
  }
  if (raw.startingClock !== undefined) {
    if (
      !isRecord(raw.startingClock) ||
      !Number.isSafeInteger(raw.startingClock.sequence) ||
      (raw.startingClock.sequence as number) < 0 ||
      typeof raw.startingClock.timestamp !== 'string' ||
      !/^\d{1,20}$/.test(raw.startingClock.timestamp)
    )
      issues.push('startingClock must include a non-negative sequence and canonical Unix timestamp string.');
  }
  if (!isRecord(raw.backend)) issues.push('backend identity is required.');
  else {
    if (!isText(raw.backend.id, 128)) issues.push('backend.id is required.');
    if (!Number.isSafeInteger(raw.backend.protocol) || (raw.backend.protocol as number) < 1)
      issues.push('backend.protocol must be a positive integer.');
    if (!isText(raw.backend.authorizationProfile, 64))
      issues.push('backend.authorizationProfile is required.');
    if (raw.backend.connectivity !== 'private' && raw.backend.connectivity !== 'offline')
      issues.push('backend.connectivity must be private or offline.');
  }
  if (!Array.isArray(raw.requiredCapabilities) || !raw.requiredCapabilities.every((item) => typeof item === 'string' && item.length <= 128))
    issues.push('requiredCapabilities must be an array of capability names.');
  return issues;
}

/** Build the canonical serialization used for plan digests. */
export function canonicalPlan(plan: ExecutionPlanV1): string {
  return stableJson(plan);
}

/** Finalize a validated plan with an injected SHA-256 function. */
export function digestPlan(plan: ExecutionPlanV1, sha256: (text: string) => string): PlanDigest {
  const issues = validateExecutionPlan(plan);
  if (issues.length) throw new Error(issues.join(' '));
  const canonical = canonicalPlan(plan);
  return { plan, canonical, digest: sha256(canonical) };
}
