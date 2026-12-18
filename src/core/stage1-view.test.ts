import { ManualSession, ManualStop } from './manual-stage1.js';
import { relayLog } from './stage1-logs.js';
import type { StageRun, StageSnapshot } from './stage1-types.js';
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
  for (const path of ['/api/stage1', '/api/checkpoint']) {
    const denied = await fetch(origin + path, { headers: { origin: 'https://example.org' } });
    assert.equal(denied.status, 403);
    assert.equal(denied.headers.get('x-frame-options'), 'DENY');
  }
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

test('manual runs start empty and only accept the current run and pending step', async (t) => {
  const phases: number[] = [];
  const handler = stage1Middleware(async (emit, session) => {
    assert(session);
    const at = new Date().toISOString();
    emit({ type: 'run-start', at, startedAt: at, runId: 'manual-test', command: 'manual' });
    for (let i = 0; i < 3; i++) {
      await session.wait(i);
      phases.push(i);
    }
    throw Error('Unexpected completion');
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
  const get = async () => ((await (await fetch(url)).json()) as StageSnapshot).run!;
  const post = async (action: string, phase = '0', id = 'manual-test', set = '17') =>
    (
      await fetch(url, {
        method: 'POST',
        headers: {
          origin,
          'x-sorobox-action': action,
          'x-sorobox-set': set,
          'x-sorobox-add': '5',
          'x-sorobox-run': id,
          'x-sorobox-phase': phase,
        },
      })
    ).status;
  for (const invalid of ['0', '-1', '1.1', '18446744073709551611', 'text'])
    assert.equal(await post('manual', '0', 'manual-test', invalid), 400);
  assert.equal(await post('manual'), 202);
  const initial = await get();
  assert.deepEqual(initial.manual, { setValue: '17', addValue: '5' });
  assert.equal(initial.nextPhase, 0);
  assert.deepEqual(initial.checks, []);
  assert.equal(await post('checkpoint1'), 409);
  assert.equal(await post('manual'), 409);
  assert.equal(await post('advance', '1'), 409);
  assert.equal(await post('advance', '0', 'stale'), 409);
  assert.deepEqual(phases, []);
  assert.equal(await post('advance'), 202);
  assert.equal(await post('advance'), 409);
  assert.equal((await get()).nextPhase, 1);
  assert.equal(await post('stop'), 409);
  assert.equal(await post('stop', '1'), 202);
  assert.equal((await get()).status, 'stopped');
  assert.equal(await post('advance', '1'), 409);
  assert.deepEqual(phases, [0]);
  assert.equal(await post('dismiss', '0', 'stale'), 409);
  assert.equal(await post('dismiss'), 202);
  assert.equal(await post('dismiss'), 409);
});

test('an idle manual run unwinds the checkpoint and invalidates the pending step', async () => {
  const run: StageRun = {
    runId: 'test',
    startedAt: '',
    phase: 0,
    status: 'running',
    checks: [],
    receipts: [],
  };
  const session = new ManualSession(run, { setValue: '1', addValue: '2' }, 5);
  await assert.rejects(session.wait(0), ManualStop);
  assert.equal(run.nextPhase, undefined);
  assert.equal(run.expiresAt, undefined);
  assert.equal(session.respond('test', '0', false), false);
});
