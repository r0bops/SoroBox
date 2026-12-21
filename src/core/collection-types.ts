// Browser-safe typed collection definitions.
export const COLLECTION_FORMAT = 'sorobox-collection' as const;
export const COLLECTION_VERSION = 1 as const;
export const COLLECTION_NETWORK = {
  name: 'Stellar testnet',
  passphrase: 'Test SDF Network ; September 2015',
  rpcUrl: 'https://soroban-testnet.stellar.org',
} as const;

export interface CollectionDefinition {
  format: typeof COLLECTION_FORMAT;
  version: typeof COLLECTION_VERSION;
  id: string;
  name: string;
  collectionVersion: string;
  attribution: { source: string; license: string; upstream?: string };
  description: string;
  network: typeof COLLECTION_NETWORK;
  modes: Array<'private-fixture' | 'read-only-testnet' | 'public-testnet-disabled'>;
  artifacts: Array<{
    id: string;
    fileName: string;
    sha256: string;
    protocol?: number;
    kind: 'original' | 'local-fixture';
  }>;
  abi: Array<{ artifact: string; functions: string[]; hostCallbacks?: string[] }>;
  variables: Array<{
    id: string;
    label: string;
    type: string;
    default?: string;
    min?: string;
    max?: string;
    description: string;
  }>;
  actors: Array<{ id: string; name: string; role: string; xlm?: string }>;
  dependencies: Array<{
    id: string;
    kind: 'artifact' | 'runtime';
    sha256?: string;
    versionRange?: string;
    note?: string;
  }>;
  operations: string[];
  scenarios: Array<{
    id: string;
    name: string;
    presetRef: string;
    variables: string[];
    assertions: Array<{ step: string; operator: 'eq' | 'gte' | 'lte' | 'gt' | 'lt'; value?: unknown }>;
    requiresApproval?: boolean;
  }>;
}

export interface InstalledCollection {
  collectionId: string;
  collectionVersion: string;
  definition: CollectionDefinition;
  edited: boolean;
  installedAt: string;
  sourceHash: string;
  status?: 'installed' | 'updated' | 'unchanged' | 'needs-choice';
}
