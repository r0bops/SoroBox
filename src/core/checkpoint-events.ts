export type CheckpointEvent =
  | {
      type: 'run-start';
      at: string;
      runId: string;
      startedAt: string;
      command: string;
    }
  | {
      type: 'phase';
      at: string;
      index: number;
      total: number;
      label: string;
      detail?: string;
    }
  | {
      type: 'worker';
      at: string;
      role: string;
      containerId: string;
      relayContainerId: string;
      networkDockerId: string;
      latestLedger: number;
      protocolVersion: number;
      version: string;
      passphrase: string;
      publishedPorts: string;
    }
  | {
      type: 'state';
      at: string;
      worker: string;
      label: string;
      value: string;
      contractId?: string;
      receipt?: string;
    }
  | {
      type: 'check';
      at: string;
      id: string;
      description: string;
      expected: unknown;
      observed: unknown;
      pass: boolean;
      evidence?: unknown;
    }
  | {
      type: 'receipt';
      at: string;
      worker: string;
      action: string;
      hash: string;
      ledger: number | null;
    }
  | {
      type: 'relay';
      at: string;
      method: string;
      decision: 'allow' | 'deny';
      forwarded: boolean;
      reason: string;
    }
  | {
      type: 'relay-audit';
      at: string;
      allowedMethods: string[];
      deniedWriteEvents: number;
      deniedWriteForwarded: boolean;
      upstream: string | null;
    }
  | {
      type: 'teardown';
      at: string;
      target: string;
      workerRemoved: boolean;
      relayRemoved: boolean;
      networkRemoved: boolean;
      errors: string[];
    }
  | {
      type: 'info';
      at: string;
      message: string;
    };

export type CheckpointEventInput = CheckpointEvent extends infer Event
  ? Event extends { at: string }
    ? Omit<Event, 'at'>
    : never
  : never;
