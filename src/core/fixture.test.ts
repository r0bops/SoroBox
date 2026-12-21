import { test } from 'node:test';
import { LabStore } from './lab-store.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { request as httpRequest } from 'node:http';
import { Keypair, xdr } from '@stellar/stellar-sdk';
import {
  buildFixture,
  buildOfflineIndex,
  canonicalHash,
  compareRunOutputs,
  dependencyReport,
  encodeFixture,
  inspectFixture,
  matchOfflineRead,
  parseFixture,
  parseCaptureLog,
  validateReadParams,
  type FixtureManifestV1,
} from './fixture.js';
import { startOfflineReads } from '../backends/fork/offline-relay.js';
import type { Setup, Scenario } from './lab-types.js';

const PASS = 'Test SDF Network ; September 2015';
const NET_ID = 'a'.repeat(64);
const artifactBytes = Buffer.from('pinned wasm bytes');
const artifactSha = createHash('sha256').update(artifactBytes).digest('hex');

function setup(): Setup {
  return {
    environment: {
      id: 'env-1',
      name: 'Fixture test',
      signed: false,
      actors: [{ name: 'Alice', address: Keypair.random().publicKey(), xlm: '10' }],
    },
    artifactId: 'art_' + artifactSha,
    file: 'a.wasm',
    deployer: 'Alice',
    constructorArgs: [],
    deployments: [
      {
        alias: 'A',
        artifactId: 'art_' + artifactSha,
        file: 'a.wasm',
        deployer: 'Alice',
        constructorArgs: [],
      },
    ],
  };
}

function scenario(): Scenario {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    version: 1,
    name: 'fixture scenario',
    setup: setup(),
    steps: [
      { id: 'read', kind: 'read', actor: 'Alice', fn: 'get', args: [], deployment: 'A' },
    ],
  };
}

function entryXdr(fill: number): string {
  return xdr.LedgerEntryData.contractCode(
    new xdr.ContractCodeEntry({
      ext: xdr.ContractCodeEntryExt.v0(),
      hash: Buffer.alloc(32, fill),
      code: Buffer.from('code-' + fill),
    }),
  ).toXdr('base64');
}

const keyA = xdr.LedgerKey.contractCode(
  new xdr.LedgerKeyContractCode({ hash: Buffer.alloc(32, 1) }),
).toXdr('base64');
const keyB = xdr.LedgerKey.contractCode(
  new xdr.LedgerKeyContractCode({ hash: Buffer.alloc(32, 2) }),
).toXdr('base64');

function captureLog(options: { ledger?: number; keyXdr?: string } = {}): string {
  const ledger = options.ledger ?? 100;
  const ts = '2026-12-20T10:00:00.000Z';
  const lines = [
    {
      ts,
      method: 'getNetwork',
      params: {},
      result: { passphrase: PASS, protocolVersion: 30, friendbotUrl: 'https://friendbot.stellar.org/' },
    },
    {
      ts,
      method: 'getLatestLedger',
      params: {},
      result: { sequence: ledger, protocolVersion: 30 },
    },
    {
      ts,
      method: 'getLedgers',
      params: { startLedger: ledger, pagination: { limit: 1 } },
      result: {
        ledgers: [{ sequence: ledger, ledgerCloseTime: '1797764871' }],
        latestLedger: ledger,
      },
    },
    {
      ts,
      method: 'getLedgerEntries',
      params: { keys: [keyA, keyB] },
      result: {
        entries: [
          {
            key: keyA,
            xdr: entryXdr(1),
            lastModifiedLedgerSeq: ledger,
            liveUntilLedgerSeq: ledger + 50,
          },
        ],
        latestLedger: ledger,
      },
    },
    { ts, method: 'getLedgerEntries', params: { broken: true }, result: { entries: [] } },
  ];
  return lines.map((line) => JSON.stringify(line)).join('\n');
}

function makeFixture(overrides: Parameters<typeof buildFixture>[0] extends infer T ? Partial<T> : never = {}) {
  return buildFixture({
    id: 'fix-12345678',
    name: 'Captured fixture',
    createdAt: '2026-12-20T10:01:00.000Z',
    network: {
      name: 'Stellar testnet',
      passphrase: PASS,
      networkId: NET_ID,
      rpcUrl: 'https://soroban-testnet.stellar.org',
    },
    protocol: 30,
    backend: '0.9.5',
    workerVersion: '0.9.5',
    workerRevision: '4c42410df21711fb49d7b936e0017b35b3d933f0',
    setup: setup(),
    scenario: scenario(),
    artifacts: [{ fileName: 'a.wasm', sha256: artifactSha, bytes: artifactBytes, protocol: 20 }],
    captureLog: captureLog(),
    ...overrides,
  });
}

test('capture log parses only validated read responses and never turns failures into empty values', () => {
  const records = parseCaptureLog(captureLog());
  assert.equal(records.length, 4);
  assert.equal(records.some((r) => r.method === 'sendTransaction'), false);
  const fixture = makeFixture();
  assert.equal(fixture.format, 'sorobox-fixture');
  assert.equal(fixture.capture.coherentPointInTime, true);
  assert.equal(fixture.capture.sourceLedgerRange.min, 100);
  assert.equal(fixture.absentKeys.includes(keyB), true);
  assert.equal(fixture.ttlMetadata.length, 1);
  assert.equal(fixture.observations.filter((o) => o.kind === 'entry').length, 2);
  assert.deepEqual(Object.keys(inspectFixture(fixture)).includes('dependencies'), true);
  assert.equal(inspectFixture(fixture).dependencies.captured, 1);
  assert.equal(inspectFixture(fixture).dependencies.absent, 1);
});

test('fixture validation rechecks artipacts, versions, hashes and legacy boundaries', () => {
  const fixture = makeFixture();
  assert.equal(parseFixture(JSON.parse(encodeFixture(fixture))).contentHash, fixture.contentHash);
  assert.throws(
    () => parseFixture({ format: 'sorobox', version: 1, name: 'legacy', local: {} }),
    /not an offline fixture/i,
  );
  assert.throws(
    () => parseFixture({ ...fixture, version: 9, contentHash: undefined }),
    /newer than supported/i,
  );
  const tampered = structuredClone(fixture);
  tampered.name = 'changed';
  assert.throws(() => parseFixture(tampered), /content hash/i);
  const corrupt = structuredClone(fixture);
  corrupt.artifacts[0]!.wasmBase64 = Buffer.from('different').toString('base64');
  assert.throws(() => parseFixture(corrupt), /digest mismatch|content hash/i);
  assert.throws(
    () => parseFixture({ ...fixture, network: { ...fixture.network, passphrase: 'other' } }),
    /passphrase|network/i,
  );
});

test('removing a required observation produces a precise offline miss and zero upstream attempts', async () => {
  const fixture = makeFixture();
  const tampered = structuredClone(fixture) as FixtureManifestV1;
  tampered.observations = tampered.observations.filter(
    (o) => !(o.kind === 'entry' && o.key === keyA),
  );
  const { contentHash: _ignored, ...body } = tampered;
  tampered.contentHash = canonicalHash(body);
  const revalidated = parseFixture(tampered);
  const index = buildOfflineIndex(revalidated);
  const match = matchOfflineRead(index, 'getLedgerEntries', { keys: [keyA] });
  assert.equal(match.ok, false);
  if (!match.ok) {
    assert.equal(match.code, 'OFFLINE_MISS');
    assert.equal(match.method, 'getLedgerEntries');
    assert.equal(match.key, keyA);
    assert.match(match.next, /recapture/i);
  }
  const validIndex = buildOfflineIndex(fixture);
  const present = matchOfflineRead(validIndex, 'getLedgerEntries', { keys: [keyA] });
  assert.equal(present.ok, true);
  const absent = matchOfflineRead(validIndex, 'getLedgerEntries', { keys: [keyB] });
  assert.equal(absent.ok, true);
  if (absent.ok) assert.deepEqual(absent.result, { entries: [], latestLedger: 100 });
  const network = matchOfflineRead(validIndex, 'getNetwork', {});
  assert.equal(network.ok, true);
  const denied = matchOfflineRead(validIndex, 'sendTransaction', {});
  assert.equal(denied.ok, false);
});

test('offline relay serves captured reads, counts misses and never forwards', async (t) => {
  const fixture = makeFixture();
  const sessionId = 'lab-' + 'b'.repeat(32);
  const relay = await startOfflineReads(sessionId, fixture);
  t.after(async () => relay.close());
  const post = (body: unknown) =>
    new Promise<{ status: number; body: any }>((resolve, reject) => {
      const request = httpRequest(
        { socketPath: relay.path, path: '/', method: 'POST', headers: { 'content-type': 'application/json' } },
        (response) => {
          const chunks: Buffer[] = [];
          response.on('data', (chunk: Buffer) => chunks.push(chunk));
          response.on('end', () =>
            resolve({
              status: response.statusCode ?? 0,
              body: JSON.parse(Buffer.concat(chunks).toString('utf8')),
            }),
          );
        },
      );
      request.on('error', reject);
      request.end(JSON.stringify(body));
    });
  const ok = await post({ jsonrpc: '2.0', id: 1, method: 'getNetwork', params: {} });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.result.protocolVersion, 30);
  const absent = await post({
    jsonrpc: '2.0',
    id: 2,
    method: 'getLedgerEntries',
    params: { keys: [keyB] },
  });
  assert.deepEqual(absent.body.result, { entries: [], latestLedger: 100 });
  const missKey = xdr.LedgerKey.contractCode(
    new xdr.LedgerKeyContractCode({ hash: Buffer.alloc(32, 9) }),
  ).toXdr('base64');
  const miss = await post({
    jsonrpc: '2.0',
    id: 3,
    method: 'getLedgerEntries',
    params: { keys: [missKey] },
  });
  assert.equal(miss.body.error.code, -32010);
  assert.match(miss.body.error.message, /OFFLINE_MISS/);
  assert.equal(miss.body.error.data.code, 'OFFLINE_MISS');
  assert.equal(miss.body.error.data.key, missKey);
  const denied = await post({ jsonrpc: '2.0', id: 4, method: 'sendTransaction', params: {} });
  assert.match(denied.body.error.message, /METHOD_DENIED/);
  const stats = relay.stats();
  assert.equal(stats.mode, 'offline-fixture');
  assert.equal(stats.forwarded, 0);
  assert.equal(stats.upstreamAttempts, 0);
  assert.equal(stats.matched, 2);
  assert.equal(stats.misses, 1);
  assert.equal(stats.denied, 1);
});

test('mixed-ledger captures expose a range and reject coherent point-in-time claims', () => {
  const log = [
    captureLog().split('\n')[0],
    JSON.stringify({
      ts: '2026-12-20T10:00:01.000Z',
      method: 'getLatestLedger',
      params: {},
      result: { sequence: 101, protocolVersion: 30 },
    }),
    JSON.stringify({
      ts: '2026-12-20T10:00:01.000Z',
      method: 'getLedgers',
      params: { startLedger: 101, pagination: { limit: 1 } },
      result: { ledgers: [{ sequence: 101, ledgerCloseTime: '1797764876' }], latestLedger: 101 },
    }),
    JSON.stringify({
      ts: '2026-12-20T10:00:01.000Z',
      method: 'getLedgerEntries',
      params: { keys: [keyA] },
      result: { entries: [{ key: keyA, xdr: entryXdr(1), lastModifiedLedgerSeq: 100 }], latestLedger: 100 },
    }),
  ].join('\n');
  const fixture = makeFixture({ captureLog: log });
  assert.equal(fixture.capture.mixedLedger, true);
  assert.equal(fixture.capture.coherentPointInTime, false);
  assert.deepEqual(fixture.capture.sourceLedgerRange, { min: 100, max: 101 });
});

test('conflicting observations are detected and fail closed offline', () => {
  const log =
    captureLog() +
    '\n' +
    JSON.stringify({
      ts: '2026-12-20T10:00:02.000Z',
      method: 'getLedgerEntries',
      params: { keys: [keyA] },
      result: {
        entries: [
          { key: keyA, xdr: entryXdr(7), lastModifiedLedgerSeq: 100, liveUntilLedgerSeq: 150 },
        ],
        latestLedger: 100,
      },
    });
  const fixture = makeFixture({ captureLog: log });
  const report = dependencyReport(fixture);
  assert.equal(report.conflicting.includes(keyA), true);
  assert.equal(report.completeness.complete, false);
  const index = buildOfflineIndex(fixture);
  const match = matchOfflineRead(index, 'getLedgerEntries', { keys: [keyA] });
  assert.equal(match.ok, false);
  if (!match.ok) assert.equal(match.code, 'OFFLINE_CONFLICT');
});

test('unsupported fixture versions and malformed read params fail validation', () => {
  assert.throws(() => validateReadParams('getLedgerEntries', { keys: [] }), /Invalid/);
  assert.throws(() => validateReadParams('getLedgerEntries', { keys: ['bad'] }), /Invalid/);
  assert.throws(() => validateReadParams('getLatestLedger', { extra: true }), /no params/);
  const fixture = makeFixture();
  assert.throws(() => parseFixture({ ...fixture, version: 2 }), /newer than supported/i);
});

test('fixture validation rejects embedded secret seeds and oversized observation lists', () => {
  const fixture = makeFixture();
  const secret = Keypair.random().secret();
  const withSecret = { ...fixture, name: 'leaked ' + secret };
  assert.throws(() => parseFixture(withSecret), /Remove secret keys/i);
  const tooMany = { ...fixture, observations: Array.from({ length: 2001 }, () => fixture.observations[0]!) };
  assert.throws(() => parseFixture(tooMany), /up to 2000 observations/i);
  assert.throws(() => validateReadParams('getLedgerEntries', { keys: Array.from({ length: 201 }, () => keyA) }), /Invalid/);
});

test('replay comparison distinguishes deterministic mismatches from volatile fields', () => {
  const run = makeFixture().scenario;
  const base = {
    id: 'lab-1',
    launchId: 'l1',
    revision: 1,
    name: 'base',
    state: 'passed' as const,
    started: new Date().toISOString(),
    expires: new Date().toISOString(),
    setup: setup(),
    scenario: run,
    entries: [
      {
        step: run.steps[0]!,
        at: new Date().toISOString(),
        duration: 5,
        result: { type: 'i128', value: '1' },
      },
    ],
    logs: [],
  };
  const branch = structuredClone(base);
  branch.entries[0]!.result = { type: 'i128', value: '2' };
  branch.entries[0]!.duration = 99;
  const comparison = compareRunOutputs(base, branch);
  assert.equal(comparison.deterministic.matched, false);
  assert.equal(comparison.deterministic.differences[0]!.field, 'result');
  assert.ok(comparison.volatile.excluded.includes('duration'));
  const same = structuredClone(base);
  same.entries[0]!.duration = 100;
  assert.equal(compareRunOutputs(base, same).deterministic.matched, true);
});

test('a captured fixture survives a store restart and verifies its canonical digest', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'sorobox-fixture-store-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const fixture = makeFixture();
  const store = new LabStore(root);
  try {
    store.saveFixture({ id: fixture.id, hash: fixture.contentHash, name: fixture.name, body: JSON.stringify(fixture) });
  } finally {
    store.close();
  }
  const reopened = new LabStore(root);
  try {
    assert.equal(reopened.getFixture(fixture.id)?.body, JSON.stringify(fixture));
  } finally {
    reopened.close();
  }
});
