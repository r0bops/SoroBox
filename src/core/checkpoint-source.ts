import { parseFixture, type FixtureManifestV1 } from './fixture.js';
import { prepareHeight, type HistoricalHeight } from './history-worker.js';
import { check } from './lab-values.js';
import type { CheckpointBody } from './lab-store.js';
import type { LabWorkerOptions } from './lab-worker.js';

export type FrozenSource =
  | { kind: 'fixture'; fixture: FixtureManifestV1 }
  | { kind: 'history'; dataset: HistoricalHeight['dataset']; sequence: number; contract: string };

// Persist the validated source, never a relay URL, socket, or mutable read cache.
export function freezeSource(options: LabWorkerOptions): FrozenSource | undefined {
  const { offlineFixture, height } = options;
  check(!options.candidateDigest, 'Save the comparison report before starting a separate checkpoint run.');
  if (offlineFixture) return { kind: 'fixture', fixture: offlineFixture };
  if (height) return {
    kind: 'history', dataset: height.dataset, sequence: height.header.sequence, contract: height.contract,
  };
  return undefined;
}

export function checkpointTransport(body: CheckpointBody): LabWorkerOptions {
  const source = body.frozenSource;
  if (body.meta.uncachedReadsReachable !== false) {
    check(source === undefined && body.meta.sourceHash === undefined,
      'Frozen checkpoints cannot be restored on a live relay.');
    return {};
  }
  check(source, 'The frozen checkpoint has no captured source. Reopen the original recording.');
  if (source.kind === 'fixture') {
    const fixture = parseFixture(source.fixture);
    check(fixture.contentHash === body.meta.sourceHash &&
      !!fixture.setup.environment.signed === body.meta.signed &&
      fixture.network.passphrase === body.meta.networkPassphrase && fixture.capture.protocol === body.meta.protocol,
      'Checkpoint and captured fixture disagree.');
    return { offlineFixture: fixture };
  }
  check(source.kind === 'history', 'Unsupported frozen checkpoint source.');
  const height = prepareHeight(source.dataset, source.sequence, source.contract);
  check(height.hash === body.meta.sourceHash && height.header.protocol === body.meta.protocol &&
    body.run.setup.deployments?.some(d => d.testnet === height.contract && d.artifactId === 'art_' + height.digest),
    'Historical checkpoint does not match the selected contract and ledger.');
  return { height };
}
