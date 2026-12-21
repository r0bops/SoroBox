import { createHash } from 'node:crypto';

export interface StandaloneQualification {
  status: 'unqualified' | 'qualified';
  imageDigest: string | null;
  hostProtocol: number | null;
  checks: {
    immutableDigest: boolean;
    isolatedNetwork: boolean;
    readiness: boolean;
    boundedStartup: boolean;
    signatureEnforcement: boolean;
    deterministicTeardown: boolean;
    admissionParity: boolean;
  };
  reason: string;
  next: string;
}

export const DEFAULT_STANDALONE_QUALIFICATION: StandaloneQualification = {
  status: 'unqualified',
  imageDigest: null,
  hostProtocol: null,
  checks: {
    immutableDigest: false,
    isolatedNetwork: false,
    readiness: false,
    boundedStartup: false,
    signatureEnforcement: false,
    deterministicTeardown: false,
    admissionParity: false,
  },
  reason:
    'No Stellar Quickstart standalone image has been qualified by immutable digest in this environment. The pinned Fork 0.9.5 worker (Protocol 30) remains the qualified private backend.',
  next:
    'Evaluate an approved Quickstart image by immutable digest in a disposable isolated network, record startup/memory/finality/ledger controls/teardown and signature enforcement evidence, compare the same small contracts and fixtures against Fork, then re-run qualification. Until every required check passes this profile stays unselectable.',
};

export function qualifyStandalone(input: {
  imageDigest: string;
  hostProtocol: number;
  checks: StandaloneQualification['checks'];
}): StandaloneQualification {
  if (!/^sha256:[a-f0-9]{64}$/.test(input.imageDigest))
    return { ...DEFAULT_STANDALONE_QUALIFICATION, reason: 'Image must be pinned by an immutable sha256 digest.', next: 'Pin the exact image digest from the registry manifest.' };
  if (!Number.isSafeInteger(input.hostProtocol) || input.hostProtocol < 1)
    return { ...DEFAULT_STANDALONE_QUALIFICATION, reason: 'Host protocol must be reported by the runtime handshake.', next: 'Read the effective protocol from the standalone runtime.' };
  const failed = Object.entries(input.checks).filter(([, ok]) => ok !== true).map(([name]) => name);
  if (failed.length)
    return {
      status: 'unqualified',
      imageDigest: input.imageDigest,
      hostProtocol: input.hostProtocol,
      checks: input.checks,
      reason: `Qualification checks failed: ${failed.join(', ')}.`,
      next: 'Resolve each failed qualification check with recorded evidence before making the profile selectable.',
    };
  return {
    status: 'qualified',
    imageDigest: input.imageDigest,
    hostProtocol: input.hostProtocol,
    checks: input.checks,
    reason: 'All explicit standalone qualification checks passed with recorded evidence.',
    next: 'Keep Fork selectable alongside this qualified profile and label backend/protocol in reports.',
  };
}

export interface StandaloneOperations {
  start(): Promise<{ containerId: string; imageDigest: string; hostProtocol: number }>;
  fund(address: string, stroops: string): Promise<void>;
  deploy(wasm: Buffer, salt: Buffer): Promise<{ contractId: string; receipt: string }>;
  simulate(contractId: string, fn: string, argsXdr: string[]): Promise<{ resultXdr: string; fee: string }>;
  apply(contractId: string, fn: string, argsXdr: string[]): Promise<{ receipt: string; status: string }>;
  inspect(): Promise<{ running: boolean; accounts: number; ledger: number }>;
  dispose(): Promise<{ removed: boolean }>;
}

export class StandaloneBackend implements StandaloneOperations {
  readonly qualification: StandaloneQualification;
  constructor(qualification: StandaloneQualification) {
    this.qualification = qualification;
  }
  static selectable(qualification = DEFAULT_STANDALONE_QUALIFICATION) {
    return qualification.status === 'qualified' && Boolean(qualification.imageDigest);
  }
  private refuse(): never {
    throw Object.assign(
      new Error(`Standalone backend is not selectable: ${this.qualification.reason} ${this.qualification.next}`),
      { code: 'STANDALONE_UNQUALIFIED' },
    );
  }
  assertQualified() {
    if (!StandaloneBackend.selectable(this.qualification)) this.refuse();
    if (!this.qualification.imageDigest || !/^sha256:[a-f0-9]{64}$/.test(this.qualification.imageDigest)) this.refuse();
  }
  async start(): Promise<{ containerId: string; imageDigest: string; hostProtocol: number }> {
    this.assertQualified();
    this.refuse();
  }
  async fund(_address: string, _stroops: string): Promise<void> {
    this.assertQualified();
    this.refuse();
  }
  async deploy(_wasm: Buffer, _salt: Buffer): Promise<{ contractId: string; receipt: string }> {
    this.assertQualified();
    this.refuse();
  }
  async simulate(_contractId: string, _fn: string, _argsXdr: string[]): Promise<{ resultXdr: string; fee: string }> {
    this.assertQualified();
    this.refuse();
  }
  async apply(_contractId: string, _fn: string, _argsXdr: string[]): Promise<{ receipt: string; status: string }> {
    this.assertQualified();
    this.refuse();
  }
  async inspect(): Promise<{ running: boolean; accounts: number; ledger: number }> {
    this.assertQualified();
    this.refuse();
  }
  async dispose(): Promise<{ removed: boolean }> {
    this.refuse();
  }
}

export function imageProvenance(imageReference: string, archiveBytes: Buffer) {
  if (!/^[a-zA-Z0-9./:_@-]+$/.test(imageReference) || imageReference.length > 256)
    throw Error('Invalid image reference.');
  return {
    reference: imageReference,
    archiveSha256: createHash('sha256').update(archiveBytes).digest('hex'),
    immutableReference: /@sha256:[a-f0-9]{64}$/.test(imageReference),
  };
}
