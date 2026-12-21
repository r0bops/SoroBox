#!/usr/bin/env node
// Read-only Reflector qualification + live quote capture + synthetic stress plan.
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  REFLECTOR_PINNED,
  captureReflectorQuote,
  validateSavedReflectorCapture,
} from '../dist/core/reflector-live.js';
import { buildReflectorSyntheticPlan } from '../dist/core/reflector-stress.js';

const saved = validateSavedReflectorCapture(
  JSON.parse((await import('node:fs')).readFileSync(resolve('contracts/reflector-btc-usd.json'), 'utf8')),
);
let live = null;
let liveError = null;
try {
  live = await captureReflectorQuote();
} catch (error) {
  liveError = { code: error.code ?? 'CAPTURE_FAILED', message: error.message, next: error.recovery };
}
if (!live && !process.argv.includes('--allow-saved')) {
  console.error(JSON.stringify({ liveError }, null, 2));
  process.exitCode = 1;
}
const plan = buildReflectorSyntheticPlan({
  capturedPrice: live?.price ?? saved.price,
  sourceTimestamp: live?.sourceTimestamp ?? saved.sourceTimestamp,
  observedAt: live?.observedAtUnix ?? saved.observedAt,
  workerTime: 1800000000n,
});
const summary = {
  format: 'sorobox-reflector-live-smoke',
  version: 1,
  readOnly: true,
  noTransactionsSent: true,
  pinned: {
    contract: REFLECTOR_PINNED.contract,
    wasmSha256: REFLECTOR_PINNED.wasmSha256,
    decimals: REFLECTOR_PINNED.decimals,
    freshnessLimitSeconds: REFLECTOR_PINNED.freshnessLimitSeconds,
  },
  savedCapture: {
    ledger: saved.simulationLedger,
    price: saved.price,
    sourceTimestamp: saved.sourceTimestamp,
    capturedAt: saved.observedAt,
    preservedReference: 'contracts/reflector-btc-usd.json',
  },
  liveCapture: live
    ? {
        status: 'captured',
        simulationLedger: live.simulationLedger,
        protocol: live.protocol,
        price: live.price,
        decimals: live.decimals,
        base: live.base,
        sourceTimestamp: live.sourceTimestamp,
        observedAt: live.observedAt,
        ageSeconds: live.ageSeconds,
        contentHash: live.contentHash,
        resultXdr: live.resultXdr,
        provenance: live.provenance,
      }
    : { status: 'unavailable_or_rejected', error: liveError },
  syntheticPlan: {
    threshold: plan.baseline.threshold,
    shockPrice: plan.shock.price,
    baselineEligible: plan.baseline.expectedEligible,
    shockEligible: plan.shock.expectedEligible,
    staleEligible: plan.stale.expectedEligible,
    exactBoundaryEligible: plan.exactBoundary.expectedEligible,
    futureEligible: plan.future.expectedEligible,
    missingEligible: plan.missing.expectedEligible,
  },
};
mkdirSync('artifacts/repro', { recursive: true });
const path = resolve('artifacts/repro', 'reflector-live-' + new Date().toISOString().replace(/[:.]/g, '-') + '.json');
writeFileSync(path, JSON.stringify({ evidence: path, ...summary }, null, 2));
if (live) writeFileSync(resolve('artifacts/repro', 'reflector-live-observation.json'), JSON.stringify(live, null, 2));
console.log(JSON.stringify({ evidence: path, ...summary }, null, 2));
