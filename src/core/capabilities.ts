import { PlaygroundError } from './playground-errors.js';

// Versioned capability contract derived from the selected backend handshake.
// Unknown or missing features are always treated as unavailable.
export const CAPABILITY_MATRIX_VERSION = 1 as const;

export type StateMode =
  | 'live-lazy-reads'
  | 'captured-observations'
  | 'verified-historical-state'
  | 'private-overlay'
  | 'restorable-checkpoint'
  | 'saved-run-report';

export interface BackendCapabilityHandshake {
  version: number;
  signed: boolean;
  capabilities?: {
    protocol?: number;
    stateModes?: string[];
    snapshots?: {
      inMemoryLimit?: number;
      maxEntries?: number;
      maxBytes?: number;
      export?: boolean;
      import?: boolean;
      branches?: boolean;
    };
    overrides?: {
      storage?: boolean;
      nativeBalance?: boolean;
      creditTrustline?: boolean;
      tokenBalance?: boolean;
      code?: boolean;
      delete?: boolean;
    };
    clock?: { relativeAdvance?: boolean; absoluteTarget?: boolean; readEffectiveTime?: boolean };
    ttl?: {
      metadata?: boolean;
      expiryEnforcement?: boolean;
      extension?: boolean;
      restoration?: boolean;
    };
    tracing?: {
      mode?: string;
      nestedCalls?: boolean;
      events?: boolean;
      authEntries?: boolean;
      resources?: boolean;
    };
    authorizationModes?: string[];
    admission?: {
      envelope?: string;
      thresholds?: boolean;
      addressCredentials?: boolean;
      customWalletCredentials?: boolean;
      multipleSigners?: boolean;
    };
  };
}

export interface CapabilityMatrix {
  version: typeof CAPABILITY_MATRIX_VERSION;
  handshakeVersion: number;
  backend: {
    id: 'soroban-fork-private';
    protocol: number;
    authorizationMode: 'trusted-local' | 'verified-signatures';
  };
  host: {
    protocol: number;
    maxProtocol: number;
    networkPassphrase: string;
    networkId: string;
  };
  stateModes: Record<StateMode, boolean>;
  dataAvailability: {
    liveLazyReads: boolean;
    capturedOffline: boolean;
    historicalLocalDataset: boolean;
    historicalConnected: boolean;
    reportsAreEvidenceOnly: boolean;
  };
  ttl: {
    metadata: boolean;
    expiryEnforcement: boolean;
    extension: boolean;
    restoration: boolean;
    fidelity: 'metadata_only' | 'enforced' | 'unavailable';
  };
  tracing: {
    mode: 'events_only' | 'full' | 'unavailable';
    nestedCalls: boolean;
    events: boolean;
    authEntries: boolean;
    resources: boolean;
  };
  authorization: {
    modes: Array<'trusted-local' | 'verified-signatures'>;
    selected: 'trusted-local' | 'verified-signatures';
    envelope: string;
    thresholds: boolean;
    customWalletCredentials: boolean;
    multipleSigners: boolean;
    addressCredentials?: boolean;
    contractCredentials: boolean;
  };
  admission: {
    coverage: 'weighted' | 'two-of-two' | 'source-signature-only' | 'trusted-local' | 'qualified';
    envelopeTypes: string[];
  };
  snapshots: {
    version: number;
    durableExportImport: boolean;
    inMemoryLimit: number;
    maxEntries: number;
    maxBytes: number;
    maxCheckpoints: number;
    branches: boolean;
    compatibility: 'same-backend-protocol-and-network';
    uncachedReadsCanReachLiveSource: boolean;
  };
  overrides: {
    storage: boolean;
    deletion: boolean;
    nativeBalance: boolean;
    creditTrustline?: boolean;
    tokenBalance: boolean;
    code: boolean;
  };
  clock: {
    relativeAdvance: boolean;
    absoluteTarget: boolean;
    readEffectiveTime: boolean;
  };
  unknownFrontendFeatures: string[];
}

export interface HandshakeContext {
  /** Actual read transport, independent of which transports this binary supports. */
  transport?: 'offline-fixture' | 'live-relay';
  protocol: number;
  networkPassphrase: string;
  networkId: string;
  backendVersion: string;
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
const bool = (value: unknown) => value === true;
const int = (value: unknown, fallback: number) =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : fallback;
const text = (value: unknown) =>
  typeof value === 'string' && value.length > 0 && value.length <= 128 ? value : undefined;

export function unknownFeatures(raw: unknown): string[] {
  const known = new Set([
    'version',
    'signed',
    'capabilities',
    'protocol',
    'stateModes',
    'snapshots',
    'inMemoryLimit',
    'maxEntries',
    'maxBytes',
    'export',
    'import',
    'branches',
    'overrides',
    'storage',
    'creditTrustline',
    'nativeBalance',
    'tokenBalance',
    'code',
    'delete',
    'clock',
    'relativeAdvance',
    'absoluteTarget',
    'readEffectiveTime',
    'ttl',
    'metadata',
    'expiryEnforcement',
    'extension',
    'restoration',
    'tracing',
    'mode',
    'nestedCalls',
    'events',
    'authEntries',
    'resources',
    'authorizationModes',
    'admission',
    'envelope',
    'thresholds',
    'addressCredentials',
    'customWalletCredentials',
    'multipleSigners',
  ]);
  const found: string[] = [];
  const visit = (value: unknown, prefix: string, depth: number) => {
    if (depth > 4 || !record(value)) return;
    for (const key of Object.keys(value)) {
      if (!known.has(key)) found.push(prefix ? `${prefix}.${key}` : key);
      visit(value[key], prefix ? `${prefix}.${key}` : key, depth + 1);
    }
  };
  visit(raw, '', 0);
  return found.slice(0, 32);
}

/** Build a versioned capability matrix from the actual backend handshake. */
export function capabilityMatrix(
  raw: unknown,
  context: HandshakeContext,
): CapabilityMatrix {
  const handshake = record(raw) ? raw : {};
  const caps = record(handshake.capabilities) ? handshake.capabilities : {};
  const snapshots = record(caps.snapshots) ? caps.snapshots : {};
  const overrides = record(caps.overrides) ? caps.overrides : {};
  const clock = record(caps.clock) ? caps.clock : {};
  const ttl = record(caps.ttl) ? caps.ttl : {};
  const tracing = record(caps.tracing) ? caps.tracing : {};
  const admission = record(caps.admission) ? caps.admission : {};
  const modes = Array.isArray(caps.stateModes)
    ? caps.stateModes.filter((m): m is string => typeof m === 'string')
    : [];
  const authModes = (Array.isArray(caps.authorizationModes) ? caps.authorizationModes : [])
    .filter((m): m is 'trusted-local' | 'verified-signatures' =>
      m === 'trusted-local' || m === 'verified-signatures',
    );
  const signed = bool(handshake.signed);
  const selected = signed ? 'verified-signatures' : 'trusted-local';
  const supportedProtocol = int(caps.protocol, 0);
  const traceMode = text(tracing.mode);
  const exportsSnapshots = bool(snapshots.export) && bool(snapshots.import);
  const ttlEnforced = bool(ttl.expiryEnforcement);
  return {
    version: CAPABILITY_MATRIX_VERSION,
    handshakeVersion: int(handshake.version, 0),
    backend: {
      id: 'soroban-fork-private',
      protocol: context.protocol,
      authorizationMode: selected,
    },
    host: {
      protocol: context.protocol,
      maxProtocol: Math.max(context.protocol, supportedProtocol),
      networkPassphrase: context.networkPassphrase,
      networkId: context.networkId,
    },
    stateModes: {
      'live-lazy-reads': modes.includes('live-lazy') || modes.length === 0,
      'captured-observations': modes.includes('offline-fixture'),
      'verified-historical-state': false,
      'private-overlay': modes.includes('private-overlay') && bool(overrides.storage),
      'restorable-checkpoint': modes.includes('restorable-checkpoint') && exportsSnapshots,
      'saved-run-report': true,
    },
    dataAvailability: {
      liveLazyReads: true,
      capturedOffline: modes.includes('offline-fixture'),
      historicalLocalDataset: true,
      historicalConnected: false,
      reportsAreEvidenceOnly: true,
    },
    ttl: {
      metadata: bool(ttl.metadata),
      expiryEnforcement: ttlEnforced,
      extension: bool(ttl.extension),
      restoration: bool(ttl.restoration),
      fidelity: ttlEnforced ? 'enforced' : bool(ttl.metadata) ? 'metadata_only' : 'unavailable',
    },
    tracing: {
      mode: traceMode === 'full' ? 'full' : traceMode === 'events_only' ? 'events_only' : 'unavailable',
      nestedCalls: bool(tracing.nestedCalls),
      events: bool(tracing.events),
      authEntries: bool(tracing.authEntries),
      resources: bool(tracing.resources),
    },
    authorization: {
      modes: authModes.length ? authModes : [selected],
      selected,
      envelope: text(admission.envelope) ?? 'unknown',
      thresholds: bool(admission.thresholds),
      customWalletCredentials: bool(admission.customWalletCredentials),
      multipleSigners: bool(admission.multipleSigners),
      addressCredentials: bool(admission.addressCredentials),
      contractCredentials: bool(admission.customWalletCredentials),
    },
    admission: {
      coverage: signed ? (bool(admission.thresholds) ? 'weighted' : bool(admission.multipleSigners) ? 'two-of-two' : 'source-signature-only') : 'trusted-local',
      envelopeTypes: signed ? [bool(admission.thresholds) ? 'v1-source-and-weighted-cosigners' : bool(admission.multipleSigners) ? 'v1-source-and-cosigner' : 'v1-transaction-single-source-signature'] : [],
    },
    snapshots: {
      version: 2,
      durableExportImport: exportsSnapshots,
      inMemoryLimit: int(snapshots.inMemoryLimit, 0),
      maxEntries: int(snapshots.maxEntries, 20000),
      maxBytes: int(snapshots.maxBytes, 16 * 1024 * 1024),
      maxCheckpoints: 4,
      branches: bool(snapshots.branches),
      compatibility: 'same-backend-protocol-and-network',
      uncachedReadsCanReachLiveSource: context.transport !== 'offline-fixture',
    },
    overrides: {
      storage: bool(overrides.storage),
      deletion: bool(overrides.storage),
      nativeBalance: bool(overrides.nativeBalance),
      creditTrustline: bool(overrides.creditTrustline),
      tokenBalance: bool(overrides.tokenBalance),
      code: bool(overrides.code),
    },
    clock: {
      relativeAdvance: bool(clock.relativeAdvance),
      absoluteTarget: bool(clock.absoluteTarget),
      readEffectiveTime: bool(clock.readEffectiveTime),
    },
    unknownFrontendFeatures: unknownFeatures(raw),
  };
}

export const CAPABILITY_KEYS = [
  'state.captured-offline',
  'state.private-overlay',
  'state.restorable-checkpoint',
  'state.verified-historical',
  'ttl.expiryEnforcement',
  'ttl.extension',
  'ttl.restoration',
  'tracing.nestedCalls',
  'auth.verified-signatures',
  'auth.thresholds',
  'auth.addressCredentials',
  'auth.customWalletCredentials',
  'auth.multipleSigners',
  'overrides.storage',
  'overrides.deletion',
  'overrides.nativeBalance',
  'overrides.creditTrustline',
  'overrides.tokenBalance',
  'clock.relativeAdvance',
  'clock.absoluteTarget',
  'snapshots.durableExportImport',
] as const;

export type CapabilityKey = (typeof CAPABILITY_KEYS)[number];

/** Check a declared requirement list. Unknown requirement names fail closed. */
export function checkRequirements(
  matrix: CapabilityMatrix,
  required: readonly string[] | undefined,
): { supported: boolean; reasons: string[] } {
  const reasons: string[] = [];
  for (const name of required ?? []) {
    let supported = false;
    switch (name) {
      case 'state.captured-offline':
        supported = matrix.stateModes['captured-observations'];
        break;
      case 'state.private-overlay':
        supported = matrix.stateModes['private-overlay'];
        break;
      case 'state.restorable-checkpoint':
        supported = matrix.stateModes['restorable-checkpoint'];
        break;
      case 'state.verified-historical':
        supported = matrix.dataAvailability.historicalConnected;
        break;
      case 'ttl.expiryEnforcement':
        supported = matrix.ttl.expiryEnforcement;
        break;
      case 'ttl.extension':
        supported = matrix.ttl.extension;
        break;
      case 'ttl.restoration':
        supported = matrix.ttl.restoration;
        break;
      case 'tracing.nestedCalls':
        supported = matrix.tracing.nestedCalls;
        break;
      case 'auth.verified-signatures':
        supported = matrix.authorization.modes.includes('verified-signatures');
        break;
      case 'auth.thresholds':
        supported = matrix.authorization.thresholds;
        break;
      case 'auth.addressCredentials':
        supported = !!matrix.authorization.addressCredentials;
        break;
      case 'auth.customWalletCredentials':
        supported = matrix.authorization.customWalletCredentials;
        break;
      case 'auth.multipleSigners':
        supported = matrix.authorization.multipleSigners;
        break;
      case 'overrides.storage':
        supported = matrix.overrides.storage;
        break;
      case 'overrides.deletion':
        supported = matrix.overrides.deletion;
        break;
      case 'overrides.nativeBalance':
        supported = matrix.overrides.nativeBalance;
        break;
      case 'overrides.creditTrustline':
        supported = matrix.overrides.creditTrustline === true;
        break;
      case 'overrides.tokenBalance':
        supported = matrix.overrides.tokenBalance;
        break;
      case 'clock.relativeAdvance':
        supported = matrix.clock.relativeAdvance;
        break;
      case 'clock.absoluteTarget':
        supported = matrix.clock.absoluteTarget;
        break;
      case 'snapshots.durableExportImport':
        supported = matrix.snapshots.durableExportImport;
        break;
      default:
        reasons.push(`Unknown capability requirement "${name}" is treated as unavailable.`);
        continue;
    }
    if (!supported) reasons.push(`Backend does not support ${name}.`);
  }
  return { supported: reasons.length === 0, reasons };
}

/** Fail before allocating or mutating runtime state. */
export function assertCompatible(
  matrix: CapabilityMatrix,
  required: readonly string[] | undefined,
): void {
  const result = checkRequirements(matrix, required);
  if (result.supported) return;
  throw new PlaygroundError(
    'UNSUPPORTED_CAPABILITY',
    422,
    `This saved run requires an unavailable backend capability: ${result.reasons.join(' ')}`,
    'Select a compatible backend or remove the unsupported requirement before replaying.',
  );
}

/** Expected v2 worker handshake for preflight checks before starting containers. */
export function expectedWorkerFeatures(signed: boolean): BackendCapabilityHandshake {
  return {
    version: 2,
    signed,
    capabilities: {
      protocol: 30,
      stateModes: ['live-lazy', 'private-overlay', 'restorable-checkpoint', 'offline-fixture'],
      snapshots: {
        inMemoryLimit: 4,
        maxEntries: 20000,
        maxBytes: 16777216,
        export: true,
        import: true,
        branches: false,
      },
      overrides: { storage: true, nativeBalance: true, tokenBalance: true, code: false, delete: true },
      clock: { relativeAdvance: true, absoluteTarget: false, readEffectiveTime: true },
      ttl: { metadata: true, expiryEnforcement: false, extension: false, restoration: false },
      tracing: { mode: 'events_only', nestedCalls: false, events: true, authEntries: true, resources: true },
      authorizationModes: signed ? ['verified-signatures'] : ['trusted-local'],
      admission: {
        envelope: 'single-source-only',
        thresholds: false,
        customWalletCredentials: false,
        multipleSigners: false,
      },
    },
  };
}

export function staticCapabilityMatrix(signed: boolean): CapabilityMatrix {
  const networkPassphrase = 'Test SDF Network ; September 2015';
  const networkId = 'd9e4c6b1c5e1c8b8f0ae9a5d7b8f0b5f9a0a4c4e0b8b5c5d6a7e8f9a0b1c2d3'; // overridden by real worker handshake
  return capabilityMatrix(expectedWorkerFeatures(signed), {
    protocol: 30,
    networkPassphrase,
    networkId,
    backendVersion: '0.9.5',
  });
}

// A replay preflight describes the pinned worker we plan to launch. LabWorker
// independently validates every requirement against its actual handshake.
export function replayCapabilityMatrix(env: { signed?: boolean; cosigned?: boolean; signerPolicy?: unknown }): CapabilityMatrix {
  const matrix = staticCapabilityMatrix(env.signed === true);
  matrix.snapshots.uncachedReadsCanReachLiveSource = false;
  Object.assign(matrix.ttl, { fidelity: 'enforced', expiryEnforcement: true, extension: true, restoration: true });
  matrix.overrides.creditTrustline = true;
  matrix.tracing.nestedCalls = true;
  const scoped = !!env.signed && !env.cosigned && !env.signerPolicy;
  matrix.authorization.addressCredentials = scoped;
  matrix.authorization.contractCredentials = scoped;
  matrix.authorization.customWalletCredentials = scoped;
  if (env.signed && (env.cosigned || env.signerPolicy)) {
    matrix.authorization.multipleSigners = true;
    matrix.authorization.thresholds = !!env.signerPolicy;
    matrix.admission.coverage = env.signerPolicy ? 'weighted' : 'two-of-two';
    matrix.admission.envelopeTypes = [env.signerPolicy ? 'v1-source-and-weighted-cosigners' : 'v1-source-and-cosigner'];
  }
  return matrix;
}
