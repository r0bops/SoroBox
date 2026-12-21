#!/usr/bin/env node
// Local reliability/performance baseline for pure core paths (no Docker).
import { cpus, platform, arch, totalmem } from 'node:os';
import { performance } from 'node:perf_hooks';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { xdr, Keypair } from '@stellar/stellar-sdk';
import { buildFixture, canonicalJson, parseFixture, inspectFixture, dependencyReport } from '../dist/core/fixture.js';
import { backupWorkspace, restoreBackup } from '../dist/core/backup.js';
import { compareRuns } from '../dist/core/run-compare.js';
import { LabStore } from '../dist/core/lab-store.js';

function stats(samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))];
  return { medianMs: Number(median.toFixed(2)), p95Ms: Number(p95.toFixed(2)), maxMs: Number(sorted.at(-1).toFixed(2)), samples: samples.length };
}
function measure(fn, count = 15) {
  for (let i = 0; i < 3; i++) fn();
  const times = [];
  for (let i = 0; i < count; i++) {
    const start = performance.now();
    fn();
    times.push(performance.now() - start);
  }
  return stats(times);
}

const work = mkdtempSync(join(tmpdir(), 'sorobox-perf-'));
try {
  const bytes = Buffer.from('perf-wasm-bytes');
  const sha = createHash('sha256').update(bytes).digest('hex');
  const key = xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: Buffer.alloc(32, 1) })).toXdr('base64');
  const entry = xdr.LedgerEntryData.contractCode(new xdr.ContractCodeEntry({ ext: xdr.ContractCodeEntryExt.v0(), hash: Buffer.alloc(32, 1), code: Buffer.from('perf') })).toXdr('base64');
  const log = [
    { ts: '2026-12-20T10:00:00.000Z', method: 'getNetwork', params: {}, result: { passphrase: 'Test SDF Network ; September 2015', protocolVersion: 30 } },
    { ts: '2026-12-20T10:00:00.000Z', method: 'getLatestLedger', params: {}, result: { sequence: 100, protocolVersion: 30 } },
    { ts: '2026-12-20T10:00:00.000Z', method: 'getLedgers', params: { startLedger: 100, pagination: { limit: 1 } }, result: { ledgers: [{ sequence: 100, ledgerCloseTime: '1797000000' }], latestLedger: 100 } },
    { ts: '2026-12-20T10:00:00.000Z', method: 'getLedgerEntries', params: { keys: [key] }, result: { entries: [{ key, xdr: entry, lastModifiedLedgerSeq: 100, liveUntilLedgerSeq: 150 }], latestLedger: 100 } },
  ].map((line) => JSON.stringify(line)).join('\n');
  const setup = {
    environment: { id: 'env-perf', name: 'Perf', signed: false, actors: [{ name: 'Alice', address: Keypair.random().publicKey(), xlm: '10' }] },
    artifactId: 'art_' + sha,
    file: 'perf.wasm',
    deployer: 'Alice',
    constructorArgs: [],
    deployments: [{ alias: 'A', artifactId: 'art_' + sha, file: 'perf.wasm', deployer: 'Alice', constructorArgs: [] }],
  };
  const scenario = { id: '11111111-1111-4111-8111-111111111111', version: 1, name: 'perf', setup, steps: [{ id: 'read', kind: 'read', actor: 'Alice', fn: 'get', args: [], deployment: 'A' }] };
  const fixture = buildFixture({
    id: 'fix-perf-test',
    name: 'Perf fixture',
    createdAt: '2026-12-20T10:01:00.000Z',
    network: { name: 'Stellar testnet', passphrase: 'Test SDF Network ; September 2015', networkId: 'a'.repeat(64), rpcUrl: 'https://soroban-testnet.stellar.org' },
    protocol: 30,
    backend: '0.9.5',
    workerVersion: '0.9.5',
    workerRevision: '4c42410df21711fb49d7b936e0017b35b3d933f0',
    setup,
    scenario,
    artifacts: [{ fileName: 'perf.wasm', sha256: sha, bytes }],
    captureLog: log,
  });
  const serialized = JSON.stringify(fixture);
  const parseMs = measure(() => parseFixture(JSON.parse(serialized)));
  let capacityRejected = false;
  try {
    parseFixture({ ...fixture, observations: Array.from({ length: 2001 }, () => fixture.observations[0]) });
  } catch {
    capacityRejected = true;
  }
  const depMs = measure(() => dependencyReport(fixture), 10);
  // Backup/restore on a workspace with real SQLite state.
  const dataDir = join(work, 'workspace');
  mkdirSync(join(dataDir, 'wasm'), { recursive: true });
  const db = new DatabaseSync(join(dataDir, 'playground.sqlite'));
  db.exec('CREATE TABLE items(id INTEGER PRIMARY KEY, body TEXT); PRAGMA user_version=2;');
  const insert = db.prepare('INSERT INTO items(body) VALUES(?)');
  db.exec('BEGIN');
  for (let i = 0; i < 500; i++) insert.run('row-' + i + '-' + 'x'.repeat(200));
  db.exec('COMMIT');
  db.close();
  writeFileSync(join(dataDir, 'wasm', 'a.wasm'), bytes);
  const backupRoot = join(work, 'backups');
  const backupMs = measure(() => backupWorkspace(dataDir, backupRoot, 3), 6);
  const backupSize = JSON.parse((await import('node:fs')).readFileSync(join(backupRoot, [...(await import('node:fs')).readdirSync(backupRoot)].filter((n) => n.startsWith('backup-')).sort().at(-1), 'manifest.json'), 'utf8')).totalBytes;
  const restoreStart = performance.now();
  restoreBackup(join(backupRoot, (await import('node:fs')).readdirSync(backupRoot).filter((n) => n.startsWith('backup-')).sort().at(-1)), join(work, 'restored'));
  const restoreMs = Number((performance.now() - restoreStart).toFixed(2));
  // Large comparison: 250 steps.
  const baseStep = (i) => ({ id: 's' + i, kind: 'read', actor: 'Alice', fn: 'get', args: [], deployment: 'A' });
  const run = (modify) => ({
    id: 'lab-' + modify,
    launchId: 'l',
    revision: 1,
    name: 'perf-' + modify,
    state: 'passed',
    started: new Date().toISOString(),
    expires: new Date().toISOString(),
    setup,
    entries: Array.from({ length: 250 }, (_, i) => ({
      step: baseStep(i),
      at: new Date().toISOString(),
      duration: 1,
      result: { type: 'u64', value: String(modify && i === 100 ? 999 : i) },
      simulation: { fee: '100', ledger: 100, auth: 0, diagnostics: null, events: 1, resources: { cpuInsns: '100', memBytes: '200' } },
    })),
    logs: [],
  });
  const baseline = run(0);
  const branch = run(1);
  const compareMs = measure(() => compareRuns(baseline, branch), 10);
  // Checkpoint quota at capacity and one above.
  const quotaDir = join(work, 'quota');
  mkdirSync(quotaDir, { recursive: true });
  const store = new LabStore(quotaDir, { maxCheckpoints: 2, maxTotalBytes: 1024 * 1024 });
  const cpBody = {
    version: 2,
    worker: {},
    run: { setup, entries: [], logs: [] },
    meta: { signed: false, protocol: 30, networkPassphrase: 'Test SDF Network ; September 2015', runId: 'lab-x', sequence: 100, timestamp: '1', steps: 0 },
  };
  store.saveCheckpoint({ id: 'cp-perf-0001', name: 'one', body: cpBody });
  store.saveCheckpoint({ id: 'cp-perf-0002', name: 'two', body: cpBody });
  let quotaRejected = false;
  try {
    store.saveCheckpoint({ id: 'cp-perf-0003', name: 'three', body: cpBody });
  } catch (error) {
    quotaRejected = error.code === 'QUOTA_EXCEEDED' || /quota/i.test(error.message);
  }
  store.close();
  const thresholds = {
    fixtureParseMedianMs: 500,
    backupMedianMs: 2500,
    compare250StepsMedianMs: 500,
    restoreMs: 3000,
  };
  const passed =
    parseMs.medianMs < thresholds.fixtureParseMedianMs &&
    backupMs.medianMs < thresholds.backupMedianMs &&
    compareMs.medianMs < thresholds.compare250StepsMedianMs &&
    restoreMs < thresholds.restoreMs &&
    capacityRejected &&
    quotaRejected;
  const summary = {
    format: 'sorobox-perf-smoke',
    version: 1,
    hardware: { platform: platform(), arch: arch(), cpus: cpus().length, totalMemoryMiB: Math.round(totalmem() / (1024 * 1024)), node: process.version },
    fixtureSizeBytes: Buffer.byteLength(serialized),
    measurements: {
      fixtureParse: parseMs,
      dependencyReport: depMs,
      sqliteVacuumBackup: backupMs,
      restoreMs,
      compare250Steps: compareMs,
      backupBytes: backupSize,
      memoryUsageRssMiB: Math.round(process.memoryUsage().rss / (1024 * 1024)),
      databaseRows: 500,
    },
    limits: {
      fixtureObservationLimit: 2000,
      capacityRejectedAt2001: capacityRejected,
      checkpointQuotaLimit: 2,
      checkpointQuotaRejectedAtThird: quotaRejected,
    },
    thresholds,
    passed,
    note: 'Docker worker cold launch/capture timing is measured separately by ops/fixture-smoke.mjs and ops/state-smoke.mjs timing metadata; this baseline covers deterministic local paths.',
  };
  mkdirSync('artifacts/repro', { recursive: true });
  const path = resolve('artifacts/repro', 'perf-' + new Date().toISOString().replace(/[:.]/g, '-') + '.json');
  writeFileSync(path, JSON.stringify({ evidence: path, ...summary }, null, 2));
  console.log(JSON.stringify({ evidence: path, ...summary }, null, 2));
  if (!passed) process.exitCode = 1;
} finally {
  rmSync(work, { recursive: true, force: true });
}
