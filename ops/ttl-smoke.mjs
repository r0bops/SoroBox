#!/usr/bin/env node
// Clock/TTL boundary qualification: separated from worker execution claims.
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { capabilityMatrix, expectedWorkerFeatures } from '../dist/core/capabilities.js';
import { buildReflectorSyntheticPlan, expectedEligible } from '../dist/core/reflector-stress.js';

const matrix = capabilityMatrix(expectedWorkerFeatures(false), {
  protocol: 30,
  networkPassphrase: 'Test SDF Network ; September 2015',
  networkId: 'c'.repeat(64),
  backendVersion: '0.9.5',
});
const plan = buildReflectorSyntheticPlan({
  capturedPrice: 1000000n,
  sourceTimestamp: 1000n,
  observedAt: 1000n,
  workerTime: 2000n,
  maxAgeSeconds: 10n,
});
const boundary = {
  before: expectedEligible({ price: 100n, observationTimestamp: 1991n, workerTime: 2000n, threshold: 90n, maxAge: 10n }),
  at: expectedEligible({ price: 100n, observationTimestamp: 1990n, workerTime: 2000n, threshold: 90n, maxAge: 10n }),
  after: expectedEligible({ price: 100n, observationTimestamp: 1989n, workerTime: 2000n, threshold: 90n, maxAge: 10n }),
  future: expectedEligible({ price: 100n, observationTimestamp: 2001n, workerTime: 2000n, threshold: 90n, maxAge: 10n }),
};
if (!boundary.before || !boundary.at || boundary.after || boundary.future)
  throw Error('Quote freshness boundary did not match the selected maximum age.');
const summary = {
  format: 'sorobox-clock-ttl-smoke',
  version: 1,
  status: 'Arithmetic checks only. Run node ops/environment-smoke.mjs for live worker verification.',
  conservativeOfflineDefaults: {
    clock: matrix.clock,
    ttl: matrix.ttl,
    snapshots: matrix.snapshots,
    overrides: matrix.overrides,
  },
  liveVerifiedElsewhere: [
    'ops/state-smoke.mjs: guarded forward target sequence/timestamp observed by the worker and recorded requested/actual values',
    'ops/roadmap-smoke.mjs / presets: consumer contract observes effective private ledger timestamp for stale-quote checks',
    'durable checkpoint rollback restores clock and state',
  ],
  syntheticBoundaries: boundary,
  syntheticPlanBoundary: plan.exactBoundary,
  liveLifecycleProbe: 'ops/environment-smoke.mjs',
  excluded: ['network rent and fees', 'automatic archival restoration'],
  noFakePasses: true,
};
mkdirSync('artifacts/repro', { recursive: true });
const path = resolve('artifacts/repro', 'ttl-clock-' + new Date().toISOString().replace(/[:.]/g, '-') + '.json');
writeFileSync(path, JSON.stringify({ evidence: path, ...summary }, null, 2));
console.log(JSON.stringify({ evidence: path, ...summary }, null, 2));
