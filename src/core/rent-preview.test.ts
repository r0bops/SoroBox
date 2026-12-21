import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LabWorker, type LabWorkerOptions } from './lab-worker.js';
import type { LabRun } from './lab-types.js';
import type { PlaygroundStore } from './playground-store.js';

const request = { kind: 'lifetime' as const, entryId: 'f'.repeat(64), liveUntilLedgerSeq: 150, restore: false };

function harness(options: LabWorkerOptions = {}) {
  const run = {
    clock: { sequence: 100 },
    stateMode: 'live-lazy-reads',
    origin: { liveSourceReachable: true },
    setup: {},
    capabilities: { ttl: { expiryEnforcement: true } },
  } as LabRun;
  const worker = new LabWorker(run, {} as PlaygroundStore, options);
  const calls: unknown[] = [];
  const quoted = { ok: true, sequence: 100, before: 130, after: 150, rentStroops: '42', sizeBytes: 80 };
  const entry = { id: request.entryId, kind: 'temporary', liveUntil: 130, archived: false };
  Object.assign(worker, {
    worker: {
      async call(_method: string, params: { action: string }) {
        if (params.action === 'lifetimes')
          return { ok: true, sequence: 100, maxLiveUntil: 200, entries: [entry] };
        calls.push(params);
        return quoted;
      },
    },
  });
  return { worker, run, calls, quoted, entry };
}

test('a rent preview binds the estimate to one entry and the current ledger range', async () => {
  const { worker, calls, quoted } = harness();
  const preview = await worker.previewOverride(request, true);
  assert.match(preview.detail, /80 bytes · 42 stroops/);
  assert.deepEqual(calls, [{ action: 'previewRent', id: request.entryId, data: { liveUntil: 150 } }]);
  quoted.before++;
  assert.match((await worker.previewOverride(request, true)).detail, /unavailable/);
  quoted.before--;
  quoted.rentStroops = '-9';
  assert.match((await worker.previewOverride(request, true)).detail, /unavailable/);
});

test('replay, capture, offline sessions, code and restoration never request live rent settings', async () => {
  const { worker, calls, run, entry } = harness();
  await worker.previewOverride(request);
  entry.kind = 'code';
  await worker.previewOverride(request, true);
  entry.kind = 'persistent';
  entry.archived = true;
  entry.liveUntil = 90;
  await worker.previewOverride({ ...request, restore: true }, true);
  entry.archived = false;
  entry.liveUntil = 130;
  run.stateMode = 'captured-observations';
  await worker.previewOverride(request, true);
  assert.deepEqual(calls, []);
  const capture = harness({ capture: true });
  await capture.worker.previewOverride(request, true);
  assert.deepEqual(capture.calls, []);
});
