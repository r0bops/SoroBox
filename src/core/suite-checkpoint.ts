import { canonicalHash } from './fixture.js';
import type { LabRun } from './lab-types.js';
import type { LabWorker } from './lab-worker.js';
import { check } from './lab-values.js';

// One transient seed per contiguous suite entry. It is owned by this job and
// never registered as a durable user checkpoint. Capture before setup/body/
// teardown steps so each case applies all its own inputs exactly once.
export class SuiteCheckpoint {
  // Keys stay in this entry's in-process scope. They never enter the checkpoint,
  // public API, job metadata or saved report.
  readonly signerKeys = new Map<string, import('@stellar/stellar-sdk').Keypair>();
  private seed?: {
    exported: Awaited<ReturnType<LabWorker['exportCheckpoint']>>;
    plan: string;
    digest: string;
    deployments: LabRun['deployments'];
    uploads: LabRun['uploads'];
    runId: string;
  };

  get seeded() { return !!this.seed; }

  async prepare(run: LabRun, worker: LabWorker, deploy: () => Promise<void>, cancelled: () => boolean) {
    check(!run.setup.faults?.length,
      'A shared suite checkpoint needs stable actor identities and a fault-free relay.');
    check(run.capabilities?.snapshots.durableExportImport, 'Rebuild the private worker to enable checkpoint isolation.');
    const plan = canonicalHash({ setup: run.setup, protocol: run.protocol, backend: run.backend });
    if (!this.seed) {
      await deploy();
      if (cancelled()) return;
      check(run.state === 'active', 'Deploy the complete environment before checkpointing.');
      const exported = await worker.exportCheckpoint();
      this.seed = {
        plan, exported, digest: canonicalHash(exported.checkpoint), runId: run.id,
        deployments: structuredClone(run.deployments), uploads: structuredClone(run.uploads),
      };
    } else {
      const seed = this.seed;
      check(seed.plan === plan && canonicalHash(seed.exported.checkpoint) === seed.digest,
        'Suite checkpoint identity changed. Re-run this suite from a fresh setup.');
      await worker.importCheckpoint(seed.exported.checkpoint, seed.exported);
      run.uploads = structuredClone(seed.uploads);
      run.deployments = structuredClone(seed.deployments);
      run.deployment = run.deployments?.[0];
      worker.restoreUploads();
      for (const dep of run.deployments ?? []) {
        const identity = await worker.verifyCodeIdentity(dep.alias);
        check(identity.matches, 'Checkpoint code differs from pinned deployment ' + dep.alias + '.');
      }
      run.state = 'active';
      run.revision++;
      run.branch = { parentRunId: seed.runId, forkedAt: new Date().toISOString(), note: 'Suite deployment checkpoint' };
    }
    const { sequence, timestamp } = this.seed.exported;
    run.ledger = sequence;
    run.clock = { sequence, timestamp };
    run.initialClock = { ...run.clock };
    run.stateMode = 'restorable-checkpoint';
    run.origin = {
      ...run.origin, mode: 'restorable-checkpoint', source: 'Transient suite checkpoint · ' + this.seed.digest,
      ledger: sequence, liveSourceReachable: true,
    };
    if (run.scenario) run.scenario.metadata = {
      ...run.scenario.metadata, suiteCheckpoint: this.seed.digest,
    };
  }
}
