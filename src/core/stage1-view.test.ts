import { relayLog } from './stage1-logs.js';
import type { StageSnapshot } from './stage1-types.js';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { projectReport, stage1Middleware } from './stage1-view.js';
import type { CheckpointReport } from './checkpoint1.js';

test('the inspector only returns selected state readings and private receipt hashes', () => {
  const hash = 'a'.repeat(64);
  const info = projectReport({
    schemaVersion: 1,
    checkpoint: 1,
    disposition: 'pass',
    runId: 'example',
    checks: [
      {
        id: 'isolation.second_worker',
        description: 'Compare workers',
        pass: true,
        observed: { workerA: '50', workerB: '0', path: '/home/hidden' },
        evidence: 'hidden',
      },
    ],
    receipts: { set: { hash, returnXdr: 'hidden' }, add: { hash: 'invalid' } },
    error: 'hidden',
  } as unknown as CheckpointReport);
  assert.deepEqual(info.checks[0]?.readings, { 'Worker A': '50', 'Worker B': '0' });
  assert.deepEqual(info.receipts, [{ worker: 'A', action: 'apply set(42)', hash }]);
  assert(!JSON.stringify(info).includes('hidden'));
});

test('only a same-origin empty request can launch one fixed test at a time', async (t) => {
  let calls = 0;
  const handler = stage1Middleware(async (emit) => {
    calls++;
    emit({ type: 'phase', index: 1, total: 8, label: 'Workers', at: new Date().toISOString() });
    return new Promise<CheckpointReport>(() => {});
  });
  const server = createServer((req, res) => void handler(req, res, () => res.writeHead(404).end()));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.close();
  });
  const address = server.address();
  assert(address && typeof address !== 'string');
  const origin = 'http://127.0.0.1:' + address.port;
  const url = origin + '/api/stage1';
  const headers = { origin, 'x-sorobox-action': 'checkpoint1' };
  const post = async (init: RequestInit = {}) =>
    (await fetch(url, { method: 'POST', headers, ...init })).status;
  assert.equal(await post({ headers: { ...headers, origin: 'http://example.org' } }), 403);
  assert.equal(await post({ headers: { origin } }), 403);
  assert.equal(await post({ body: '{"command":"other"}' }), 403);
  assert.equal(calls, 0);
  assert.equal(await post(), 202);
  assert.equal(await post(), 409);
  assert.equal(calls, 1);
  const snapshot = (await (await fetch(url)).json()) as StageSnapshot;
  assert(snapshot.run);
  assert.equal(snapshot.run.status, 'running');
  assert.equal(snapshot.run.phase, 1);
});

test('relay logs show timing and failures while excluding endpoints, payloads and raw errors', () => {
  const row = {
    ts: '2026-12-17T13:02:24.337Z',
    decision: 'deny',
    method: 'getLatestLedger',
    durationMs: 44237,
    reason: 'SOROBOX_RELAY_UPSTREAM_ERROR: secret',
    upstream: 'https://example.org/secret',
    payload: 'secret',
    cause: 'secret',
  };
  assert.deepEqual(relayLog('A', JSON.stringify(row)), {
    source: 'Relay A',
    text: 'getLatestLedger · upstream fetch failed · 44237 ms',
    at: '2026-12-17T13:03:08.574Z',
    level: 'error',
  });
  const retry = relayLog(
    'B',
    JSON.stringify({ ...row, decision: 'retry', cause: 'UND_ERR_CONNECT_TIMEOUT', attempt: 2 }),
  );
  assert.equal(retry?.level, 'warn');
  assert.match(retry!.text, /attempt 2.*UND_ERR_CONNECT_TIMEOUT/);
  assert.equal(relayLog('A', '{"partial":'), undefined);
  const denied = relayLog(
    'A',
    JSON.stringify({ ...row, method: 'sendTransaction', reason: 'SOROBOX_RELAY_METHOD_DENIED: rejected' }),
  );
  assert.equal(denied?.level, 'info');
  assert.doesNotMatch(JSON.stringify(denied), /secret/);
});
