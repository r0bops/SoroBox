import { open } from 'node:fs/promises';
import type { CheckpointEvent } from './checkpoint-events.js';
import type { StageLog, StageRun } from './stage1-types.js';

// Only project the fields intended for the test console. Raw events can contain
// command output, local paths, credentials in upstream URLs and XDR payloads.
export function eventLog(event: CheckpointEvent): StageLog | undefined {
  const line = (source: string, text: string, level: StageLog['level'] = 'info') => ({
    at: event.at,
    source,
    text,
    level,
  });
  switch (event.type) {
    case 'run-start':
      return line('Runner', 'Starting Checkpoint 1');
    case 'phase':
      return line('Runner', event.label);
    case 'check':
      return line('Check', event.description, event.pass ? 'pass' : 'error');
    case 'worker':
      return line('Worker ' + event.role.toUpperCase(), 'Ready · Protocol ' + event.protocolVersion);
    case 'state':
      return line('Worker ' + event.worker, event.label + ' → ' + event.value);
    case 'receipt':
      return line('Worker ' + event.worker, event.action + ' · ' + event.hash.slice(0, 12) + '…');
    case 'teardown': {
      const ok = event.workerRemoved && event.relayRemoved && event.networkRemoved && !event.errors.length;
      return line('Cleanup', event.target + (ok ? ' removed' : ' cleanup incomplete'), ok ? 'pass' : 'error');
    }
    default:
      return undefined;
  }
}

const methods = new Set([
  'getNetwork',
  'getLatestLedger',
  'getLedgers',
  'getLedgerEntries',
  'sendTransaction',
]);
const causes = new Set([
  'UND_ERR_CONNECT_TIMEOUT',
  'ETIMEDOUT',
  'ECONNREFUSED',
  'ECONNRESET',
  'EAI_AGAIN',
  'ENOTFOUND',
  'TimeoutError',
]);

export function relayLog(worker: string, raw: string): StageLog | undefined {
  // Relay files can end in a partially written line while the run is active.
  try {
    const row = JSON.parse(raw);
    const start = Date.parse(row.ts);
    if (!Number.isFinite(start)) return;
    const duration = Number.isSafeInteger(row.durationMs) && row.durationMs >= 0 ? row.durationMs : 0;
    const at = new Date(start + duration).toISOString();
    const source = 'Relay ' + worker;
    const method = methods.has(row.method) ? row.method : 'RPC request';
    const elapsed = duration ? ' · ' + duration + ' ms' : '';
    const http = Number.isInteger(row.upstreamStatus) ? ' · HTTP ' + row.upstreamStatus : '';
    if (row.decision === 'allow') {
      return {
        at,
        source,
        text: method + http + elapsed,
        level: row.upstreamStatus === 200 ? 'info' : 'error',
      };
    }
    const reason = String(row.reason ?? '').split(':')[0];
    if (reason === 'SOROBOX_RELAY_METHOD_DENIED' || reason === 'SOROBOX_RELAY_BATCH_DENIED') {
      return {
        at,
        source,
        text: (reason.endsWith('BATCH_DENIED') ? 'Batch' : method) + ' blocked by relay policy',
        level: 'info',
      };
    }
    const cause = causes.has(row.cause) ? ' · ' + row.cause : '';
    const retry = row.decision === 'retry' && Number.isInteger(row.attempt);
    const message = retry
      ? 'attempt ' + row.attempt + ' failed, retrying'
      : reason === 'SOROBOX_RELAY_UPSTREAM_ERROR'
        ? 'upstream fetch failed'
        : 'relay rejected request';
    return {
      at,
      source,
      text: method + ' · ' + message + cause + http + elapsed,
      level: retry ? 'warn' : 'error',
    };
  } catch {
    return;
  }
}

async function readRelay(runId: string, worker: string) {
  const file = await open('artifacts/checkpoint1/runs/' + runId + '/worker-' + worker + '/relay.jsonl', 'r');
  try {
    const { size } = await file.stat();
    const buffer = Buffer.alloc(Math.min(size, 128 * 1024));
    const { bytesRead } = await file.read(buffer, 0, buffer.length, size - buffer.length);
    return buffer
      .toString('utf8', 0, bytesRead)
      .split('\n')
      .flatMap((raw) => relayLog(worker.toUpperCase(), raw) ?? []);
  } finally {
    await file.close();
  }
}

export async function withLogs(run: StageRun): Promise<StageRun> {
  const logs = run.logs?.slice() ?? [];
  if (!logs.length) {
    logs.push({ at: run.startedAt, source: 'Runner', text: 'Starting Checkpoint 1', level: 'info' });
    // Older reports contain ordered checks but no per-check timestamps.
    for (const check of run.checks)
      logs.push({ at: '', source: 'Check', text: check.description, level: check.pass ? 'pass' : 'error' });
  }
  if (/^\d{14}-[a-z0-9]{1,6}$/.test(run.runId)) {
    const relays = await Promise.all(
      ['a', 'b', 'a-reset'].map((worker) => readRelay(run.runId, worker).catch(() => [])),
    );
    logs.push(...relays.flat());
  }
  if (run.finishedAt)
    logs.push({
      at: run.finishedAt,
      source: 'Runner',
      level: run.status === 'pass' ? 'pass' : run.status === 'stopped' ? 'warn' : 'error',
      text: run.status === 'pass' ? 'Checkpoint 1 passed' : (run.message ?? 'Checkpoint 1 failed'),
    });
  logs.sort((a, b) => (a.at || run.startedAt).localeCompare(b.at || run.startedAt));
  return { ...run, logs: logs.slice(-500) };
}
