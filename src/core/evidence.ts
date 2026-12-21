// Browser-safe result truth contract: execution outcome, assertion outcome,
// failure layer, provenance and evidence completeness stay independent.

export type ExecutionOutcome =
  | 'applied'
  | 'simulated'
  | 'read'
  | 'rejected'
  | 'skipped'
  | 'timeout'
  | 'transport_error'
  | 'unsupported'
  | 'input_invalid'
  | 'interrupted'
  | 'unknown';

export type AssertionOutcome = 'passed' | 'failed' | 'not_run';

export type FailureLayer =
  | 'none'
  | 'validation'
  | 'envelope'
  | 'account_admission'
  | 'authorization_credentials'
  | 'contract_logic'
  | 'host_budget'
  | 'transport'
  | 'assertion'
  | 'unsupported'
  | 'unknown';

export type ResultProvenance =
  | 'local-private'
  | 'captured-fixture'
  | 'verified-historical'
  | 'verified-signatures'
  | 'trusted-local'
  | 'synthetic'
  | 'unverified';

export interface EvidenceCompleteness {
  level: 'complete' | 'partial' | 'evidence-only' | 'missing';
  missing: string[];
}

export interface ResultRecord {
  execution: ExecutionOutcome;
  assertion: AssertionOutcome;
  failureLayer: FailureLayer;
  code?: string;
  message?: string;
  provenance: ResultProvenance;
  completeness: EvidenceCompleteness;
}

export const CLASSIFICATION_LAYERS: readonly FailureLayer[] = [
  'validation',
  'envelope',
  'account_admission',
  'authorization_credentials',
  'contract_logic',
  'host_budget',
  'transport',
  'assertion',
  'unsupported',
  'unknown',
] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

const CONTRACT_REJECTION_DOMAINS = new Set(['contract']);
const NON_CONTRACT_FAILURE_DOMAINS = new Set([
  'input',
  'unsupported_signature',
  'missing_dependency',
  'protocol_mismatch',
  'transport',
  'worker',
  'unknown_write',
  'conflict',
  'host',
]);

/**
 * A matched contract rejection is only a pass when the backend produced a
 * stable contract error classification. Timeouts, transport failures,
 * unsupported profiles and input errors never satisfy a contract rejection.
 */
export function rejectionSatisfiesContractExpectation(raw: {
  domain?: string;
  code?: number;
  name?: string;
} | undefined, expected?: { domain?: string; code?: number; name?: string } | undefined): boolean {
  if (!raw || !raw.domain || !CONTRACT_REJECTION_DOMAINS.has(raw.domain)) return false;
  if (!expected) return true;
  if (expected.domain && expected.domain !== 'any' && expected.domain !== raw.domain) return false;
  if (expected.code !== undefined && raw.code !== expected.code) return false;
  if (expected.name !== undefined && raw.name !== expected.name) return false;
  return typeof raw.code === 'number' || typeof raw.name === 'string';
}

function layerFromError(entry: Record<string, unknown>): FailureLayer {
  const info = isRecord(entry.errorInfo) ? entry.errorInfo : {};
  const domain = typeof info.domain === 'string' ? info.domain : undefined;
  const code = typeof info.code === 'string' ? info.code : '';
  const message = typeof info.message === 'string' ? info.message : typeof entry.error === 'string' ? entry.error : '';
  if (domain === 'contract') return 'contract_logic';
  if (domain === 'host')
    return /budget|ExceededLimit|resource limit/i.test(message) ? 'host_budget' : 'unknown';
  if (domain === 'transport' || /timeout|timed out|network|ECONN|socket/i.test(code + ' ' + message)) return 'transport';
  if (domain === 'unsupported_signature' || domain === 'missing_dependency' || domain === 'protocol_mismatch')
    return 'unsupported';
  if (domain === 'input' || code === 'INVALID_INPUT') return 'validation';
  if (domain === 'authorization' || /AUTH|SIGNATURE|NONCE|THRESHOLD|WEIGHT/.test(code)) {
    return /NONCE|EXPIRED|INVOCATION/.test(code) ? 'authorization_credentials' : 'account_admission';
  }
  if (domain === 'assertion') return 'assertion';
  if (domain === 'unknown_write' || domain === 'worker' || domain === 'conflict') return 'unknown';
  if (NON_CONTRACT_FAILURE_DOMAINS.has(domain ?? '')) return 'unknown';
  if (/budget|ExceededLimit/i.test(message)) return 'host_budget';
  return 'unknown';
}

/** Derive independent result fields from a stored report entry. */
export function evidenceFromEntry(
  raw: unknown,
  options: { mode?: string; expectedRejection?: boolean } = {},
): ResultRecord {
  const entry = isRecord(raw) ? raw : {};
  const errorInfo = isRecord(entry.errorInfo) ? entry.errorInfo : undefined;
  const step = isRecord(entry.step) ? entry.step : {};
  const kind = typeof step.kind === 'string' ? step.kind : '';
  const missing: string[] = [];
  if (!isRecord(entry.receipt) && kind === 'apply' && !entry.rejected && !entry.error) missing.push('receipt');
  if (kind === 'read' && !('result' in entry) && !entry.error) missing.push('readResult');
  if (!('args' in entry) && typeof step.args !== 'object') missing.push('resolvedInputs');
  if (!entry.evidence || (isRecord(entry.evidence) && entry.evidence.trace === 'unavailable'))
    missing.push('trace');
  if (kind === 'simulate' && !isRecord(entry.simulation)) missing.push('simulation');
  let completeness: EvidenceCompleteness;
  if (!raw) completeness = { level: 'missing', missing: ['entry'] };
  else if (missing.length === 0) completeness = { level: 'complete', missing: [] };
  else if (missing.length >= 4) completeness = { level: 'evidence-only', missing };
  else completeness = { level: 'partial', missing };

  const provenance: ResultProvenance =
    options.mode === 'captured-observations'
      ? 'captured-fixture'
      : options.mode === 'verified-historical-state'
        ? 'verified-historical'
        : options.mode === 'trusted-local' || isRecord(step) && step.expectFailure === true
          ? 'local-private'
          : 'local-private';

  if (entry.skipped) {
    return {
      execution: 'skipped',
      assertion: 'not_run',
      failureLayer: 'none',
      provenance,
      completeness,
    };
  }
  const pending = entry.pending === true;
  if (pending && !entry.error) {
    return {
      execution: 'interrupted',
      assertion: 'not_run',
      failureLayer: 'transport',
      code: 'WRITE_OUTCOME_UNKNOWN',
      provenance,
      completeness,
    };
  }
  if (entry.rejected) {
    const matchedInfo = isRecord(entry.expectedErrorMatched) ? entry.expectedErrorMatched : undefined;
    const matched = Boolean(
      matchedInfo &&
        (typeof matchedInfo.code === 'number' || typeof matchedInfo.name === 'string'),
    );
    const layer = errorInfo ? layerFromError(entry) : 'contract_logic';
    return {
      execution: 'rejected',
      assertion: matched ? 'passed' : 'failed',
      failureLayer: layer,
      ...(matchedInfo && typeof matchedInfo.code === 'number' ? { code: `contract:${matchedInfo.code}` } : {}),
      ...(matchedInfo && typeof matchedInfo.name === 'string' ? { message: matchedInfo.name } : {}),
      provenance,
      completeness,
    };
  }
  if (entry.error) {
    const layer = layerFromError(entry);
    const message = errorInfo && typeof errorInfo.message === 'string'
      ? errorInfo.message
      : typeof entry.error === 'string'
        ? entry.error
        : 'Unknown failure';
    const execution: ExecutionOutcome =
      layer === 'transport'
        ? /timeout|timed out/i.test(message)
          ? 'timeout'
          : 'transport_error'
        : layer === 'unsupported'
          ? 'unsupported'
          : layer === 'validation'
            ? 'input_invalid'
            : layer === 'contract_logic'
              ? 'rejected'
              : 'unknown';
    return {
      execution,
      assertion: 'not_run',
      failureLayer: layer,
      ...(errorInfo && typeof errorInfo.code === 'string' ? { code: errorInfo.code } : {}),
      message,
      provenance,
      completeness,
    };
  }
  const hasResult = 'result' in entry;
  const execution: ExecutionOutcome =
    kind === 'apply'
      ? entry.receipt
        ? 'applied'
        : missing.includes('receipt')
          ? 'unknown'
          : 'applied'
      : kind === 'simulate'
        ? 'simulated'
        : kind === 'read' || kind === 'assert'
          ? 'read'
          : 'unknown';
  const expectedPresent = step.expectFailure === true;
  return {
    execution,
    assertion: expectedPresent ? (hasResult ? 'failed' : 'not_run') : hasResult ? 'passed' : 'not_run',
    failureLayer: expectedPresent ? 'assertion' : 'none',
    provenance,
    completeness,
  };
}

/** Explicit capability unavailability explanation for UI, API and CLI. */
export function capabilityUnavailableReason(
  matrix: {
    ttl: { metadata: boolean; expiryEnforcement: boolean; extension: boolean; restoration: boolean };
    tracing: { nestedCalls: boolean; events: boolean; authEntries: boolean; resources: boolean };
    authorization: {
      modes: string[];
      thresholds: boolean;
      customWalletCredentials: boolean;
      multipleSigners: boolean;
      contractCredentials: boolean;
    };
    admission: { coverage: string };
    overrides: Record<string, boolean>;
    clock: Record<string, boolean>;
    snapshots: Record<string, unknown>;
    stateModes: Record<string, boolean>;
    dataAvailability: Record<string, boolean>;
  },
  key: string,
): string | undefined {
  switch (key) {
    case 'ttl.expiryEnforcement':
      return matrix.ttl.expiryEnforcement
        ? undefined
        : 'The selected backend reports TTL metadata only and does not enforce expiry or archival.';
    case 'ttl.extension':
      return matrix.ttl.extension ? undefined : 'The selected backend does not expose TTL extension.';
    case 'ttl.restoration':
      return matrix.ttl.restoration ? undefined : 'The selected backend does not expose archival restoration.';
    case 'tracing.nestedCalls':
      return matrix.tracing.nestedCalls
        ? undefined
        : 'The selected backend returns events without nested call frames; the inspector uses a flat timeline.';
    case 'auth.thresholds':
      return matrix.authorization.thresholds
        ? undefined
        : 'The selected authorization profile verifies one source signature and does not enforce weighted thresholds.';
    case 'auth.customWalletCredentials':
      return matrix.authorization.customWalletCredentials
        ? undefined
        : 'The selected backend cannot invoke custom wallet __check_auth credentials.';
    case 'auth.multipleSigners':
      return matrix.authorization.multipleSigners
        ? undefined
        : 'The selected backend does not enforce multiple-signer admission.';
    case 'auth.verified-signatures':
      return matrix.authorization.modes.includes('verified-signatures')
        ? undefined
        : 'This environment uses trusted-local authorization; signatures are not verified.';
    case 'state.verified-historical':
      return matrix.dataAvailability.historicalConnected
        ? undefined
        : 'No verified connected archival provider is qualified; local datasets are labelled separately.';
    case 'state.captured-offline':
      return matrix.stateModes['captured-observations']
        ? undefined
        : 'Captured offline replay is unavailable for the selected backend.';
    case 'state.private-overlay':
      return matrix.stateModes['private-overlay']
        ? undefined
        : 'Private storage overlays are unavailable for the selected backend.';
    case 'state.restorable-checkpoint':
      return matrix.stateModes['restorable-checkpoint']
        ? undefined
        : 'Durable checkpoint restoration is unavailable for the selected backend.';
    case 'overrides.storage':
      return matrix.overrides.storage ? undefined : 'Storage overrides are unavailable for the selected backend.';
    case 'overrides.tokenBalance':
      return matrix.overrides.tokenBalance ? undefined : 'Token balance overrides are unavailable for the selected backend.';
    case 'overrides.nativeBalance':
      return matrix.overrides.nativeBalance ? undefined : 'Native balance overrides are unavailable for the selected backend.';
    default:
      return `Capability "${key}" is not advertised by the selected backend.`;
  }
}
