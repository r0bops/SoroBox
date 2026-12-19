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
    id: 'protocol30-private-fork',
    label: 'Protocol 30 private Fork worker',
    backendCeiling: 30,
    status: 'qualified',
    effectiveProtocol: 30,
    forkVersion: '0.9.5',
    forkRevision: '4c42410df21711fb49d7b936e0017b35b3d933f0',
    hostVersion: 'soroban-env-host 30.0.1',
    sdkVersion: '17.5.0 / soroban-sdk 30.0.0',
    stellarCliVersion: '26.1.0',
    capabilities: {
      privateDeployments: 16,
      multipleDeploymentsPerWorker: true,
      reads: true,
      simulator: true,
      diagnostics: 'events_only',
      nestedCallTrace: false,
      authorizationModes: ['trusted-local', 'verified-signatures'],
    },
  },
];
export function profileForProtocol(protocol: number) {
  return PROTOCOL_PROFILES.find((p) => protocol >= 1 && protocol <= p.backendCeiling);
}
