import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { LabStore } from './lab-store.js';
import type { SuiteJob } from './suite.js';

function job(id: string, status: SuiteJob['status']): SuiteJob {
  return {
    id,
    suiteId: 'suite-one',
    suiteRevision: 1,
    suiteHash: 'a'.repeat(64),
    requestId: 'request',
    status,
    totalCases: 3,
    counts: { passed: 0, failed: 0, invalid: 0, blocked: 0, interrupted: 0, cancelled: 0, skipped: 0 },
    cases: [
      { entryId: 'e', caseId: 'done', key: 'e/done', state: 'passed' },
      { entryId: 'e', caseId: 'active', key: 'e/active', state: 'skipped', skippedReason: 'Queued.' },
      { entryId: 'e', caseId: 'later', key: 'e/later', state: 'skipped', skippedReason: 'Queued.' },
    ],
    planDigest: 'b'.repeat(64),
    revision: 1,
    startedAt: new Date().toISOString(),
    attempt: 1,
  };
}

test('suite jobs persist and service restart interrupts running work without erasing completed cases', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sorobox-suite-store-'));
  const store = new LabStore(dir);
  try {
    const running = job('job-' + '1'.repeat(8), 'running');
    store.recountSuiteJob(running);
    store.saveSuiteJob(running);
    const queued = job('job-' + '2'.repeat(8), 'queued');
    store.recountSuiteJob(queued);
    store.saveSuiteJob(queued);
    assert.equal(store.listSuiteJobs().length, 2);
    const interrupted = store.interruptRunningSuiteJobs();
    assert.equal(interrupted.length, 2);
    const afterRunning = store.getSuiteJob(running.id)!;
    assert.equal(afterRunning.status, 'interrupted');
    assert.equal(afterRunning.cases[0]?.state, 'passed', 'completed case is preserved');
    assert.equal(afterRunning.cases[1]?.state, 'interrupted');
    assert.equal(afterRunning.cases[2]?.state, 'interrupted');
    assert.equal(afterRunning.counts.passed, 1);
    assert.equal(afterRunning.counts.interrupted, 2);
    const afterQueued = store.getSuiteJob(queued.id)!;
    assert.equal(afterQueued.status, 'cancelled');
    assert.equal(afterQueued.counts.cancelled, 2);
    // Interrupting again is idempotent once jobs are terminal.
    assert.equal(store.interruptRunningSuiteJobs().length, 0);
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
