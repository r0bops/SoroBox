import { QuickstartRuntime } from './runtime.js';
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
    'Quickstart supports a separate Protocol 30 standalone check. Saved environments and replay use the private Fork worker.',
  next:
    'Use Standalone check for isolated calls on the pinned Linux x64 image. Snapshot and state overlays remain Fork features.',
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
  const failed = (Object.keys(DEFAULT_STANDALONE_QUALIFICATION.checks) as (keyof StandaloneQualification['checks'])[])
    .filter(key => input.checks?.[key] !== true);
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
  private runtime?: QuickstartRuntime;
  readonly qualification: StandaloneQualification;
  constructor(qualification: StandaloneQualification) {
    this.qualification = structuredClone(qualification);
  }
  static selectable(qualification = DEFAULT_STANDALONE_QUALIFICATION) {
    return qualification.status === 'qualified' && qualifyStandalone({
      imageDigest: qualification.imageDigest ?? '', hostProtocol: qualification.hostProtocol ?? 0,
      checks: qualification.checks,
    }).status === 'qualified';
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
  private active() {
    this.assertQualified();
    if (!this.runtime) throw Error('Start a standalone worker first.');
    return this.runtime;
  }
  async start() {
    this.assertQualified();
    if (this.runtime) throw Error('Standalone worker already started.');
    const runtime = new QuickstartRuntime(this.qualification.imageDigest!, this.qualification.hostProtocol!);
    this.runtime = runtime;
    try {
      return await runtime.start();
    } catch (error) {
      this.runtime = undefined;
      throw error;
    }
  }
  async fund(address: string, stroops: string) { return this.active().fund(address, stroops); }
  async deploy(wasm: Buffer, salt: Buffer) { return this.active().deploy(wasm, salt); }
  async simulate(contractId: string, fn: string, argsXdr: string[]) {
    return this.active().simulate(contractId, fn, argsXdr);
  }
  async apply(contractId: string, fn: string, argsXdr: string[]) {
    return this.active().apply(contractId, fn, argsXdr);
  }
  async inspect() { return this.active().inspect(); }
  async dispose() {
    this.assertQualified();
    if (!this.runtime) return {removed:false};
    const result = await this.runtime.dispose();
    this.runtime = undefined;
    return result;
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
