// Declarative protocol/runtime profile registry. The pinned checkout supplies
// only the Protocol 25 private Fork worker; newer protocol inspection stays
// separate from deployment capability.
export interface ProtocolProfile {
  id: string;
  label: string;
  backendCeiling: number;
  status: 'qualified' | 'inspection_only' | 'unavailable';
  effectiveProtocol: number;
  forkVersion: string;
  forkRevision: string;
  hostVersion: string;
  sdkVersion: string;
  stellarCliVersion: string;
  capabilities: {
    privateDeployments: number;
    multipleDeploymentsPerWorker: boolean;
    reads: boolean;
    simulator: boolean;
    diagnostics: 'events_only' | 'full' | 'unavailable';
    nestedCallTrace: boolean;
    authorizationModes: Array<'trusted-local' | 'verified-signatures'>;
  };
  reason?: string;
  nextStep?: string;
}

export const PROTOCOL_PROFILES: ProtocolProfile[] = [
  {
    id: 'protocol25-private-fork',
    label: 'Protocol 25 private Fork worker',
    backendCeiling: 25,
    status: 'qualified',
    effectiveProtocol: 25,
    forkVersion: '0.9.5',
    forkRevision: '4c42410df21711fb49d7b936e0017b35b3d933f0',
    hostVersion: 'soroban-env-host 25.2.2',
    sdkVersion: '17.5.0 / soroban-sdk 25.3.2',
    stellarCliVersion: '26.1.0',
    capabilities: {
      privateDeployments: 16,
      multipleDeploymentsPerWorker: true,
      reads: true,
      simulator: true,
      diagnostics: 'events_only',
      nestedCallTrace: false,
      authorizationModes: ['trusted-local'],
    },
  },
  {
    id: 'protocol26-inspection',
    label: 'Protocol 26 interface inspection only',
    backendCeiling: 25,
    status: 'inspection_only',
    effectiveProtocol: 26,
    forkVersion: '0.9.5',
    forkRevision: '4c42410df21711fb49d7b936e0017b35b3d933f0',
    hostVersion: 'soroban-env-host 25.2.2',
    sdkVersion: '17.5.0 / soroban-sdk 25.3.2',
    stellarCliVersion: '26.1.0',
    capabilities: {
      privateDeployments: 0,
      multipleDeploymentsPerWorker: false,
      reads: false,
      simulator: false,
      diagnostics: 'unavailable',
      nestedCallTrace: false,
      authorizationModes: [],
    },
    reason: 'Stellar CLI can inspect newer metadata safely, but the pinned worker host (soroban-env-host 25.2.2) reports Protocol 25 and cannot execute Protocol 26 modules.',
    nextStep: 'Qualify and pin a newer soroban-fork/soroban-env-host runtime with Protocol 26 support before enabling deployment.',
  },
  {
    id: 'protocol28-inspection',
    label: 'Protocol 28 interface inspection only',
    backendCeiling: 25,
    status: 'inspection_only',
    effectiveProtocol: 28,
    forkVersion: '0.9.5',
    forkRevision: '4c42410df21711fb49d7b936e0017b35b3d933f0',
    hostVersion: 'soroban-env-host 25.2.2',
    sdkVersion: '17.5.0 / soroban-sdk 25.3.2',
    stellarCliVersion: '26.1.0',
    capabilities: {
      privateDeployments: 0,
      multipleDeploymentsPerWorker: false,
      reads: false,
      simulator: false,
      diagnostics: 'unavailable',
      nestedCallTrace: false,
      authorizationModes: [],
    },
    reason: 'Stellar CLI can inspect newer metadata safely, but the pinned worker host (soroban-env-host 25.2.2) reports Protocol 25 and cannot execute Protocol 28 modules.',
    nextStep: 'Qualify and pin a newer soroban-fork/soroban-env-host runtime with Protocol 28 support before enabling deployment.',
  },
  {
    id: 'verified-signature-authorization',
    label: 'Verified signature authorization',
    backendCeiling: 25,
    status: 'unavailable',
    effectiveProtocol: 25,
    forkVersion: '0.9.5',
    forkRevision: '4c42410df21711fb49d7b936e0017b35b3d933f0',
    hostVersion: 'soroban-env-host 25.2.2',
    sdkVersion: '17.5.0 / soroban-sdk 25.3.2',
    stellarCliVersion: '26.1.0',
    capabilities: {
      privateDeployments: 0,
      multipleDeploymentsPerWorker: false,
      reads: false,
      simulator: false,
      diagnostics: 'unavailable',
      nestedCallTrace: false,
      authorizationModes: [],
    },
    reason: 'soroban-fork 0.9.5 server uses RecordingInvocationAuthMode::Recording(false) for simulateTransaction and sendTransaction; it mocks authorization and enforces neither signatures nor rejected unauthorized writes.',
    nextStep: 'Add a qualified enforcing host/backend mode and ephemeral sandbox credential flow, then validate authorized and matched unauthorized calls with unchanged state on rejection.',
  },
];

export function profileForProtocol(protocol: number): ProtocolProfile | undefined {
  return PROTOCOL_PROFILES.find((profile) => profile.effectiveProtocol === protocol && profile.status !== 'unavailable');
}
