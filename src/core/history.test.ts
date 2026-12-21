import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { xdr } from '@stellar/stellar-sdk';
import {
  LocalHistoryProvider,
  assertSingleLedgerHistory,
  createConnectedHistoryProvider,
  parseHistoryDataset,
  sealHistoryDataset,
} from './history.js';
import type { FixtureManifestV1 } from './fixture.js';

const PASS = 'Test SDF Network ; September 2015';
const NET_ID = 'b'.repeat(64);
const key = xdr.LedgerKey.contractCode(
  new xdr.LedgerKeyContractCode({ hash: Buffer.alloc(32, 1) }),
).toXdr('base64');
const oldEntry = xdr.LedgerEntryData.contractCode(
  new xdr.ContractCodeEntry({ ext: xdr.ContractCodeEntryExt.v0(), hash: Buffer.alloc(32, 1), code: Buffer.from('old') }),
).toXdr('base64');
const newEntry = xdr.LedgerEntryData.contractCode(
  new xdr.ContractCodeEntry({ ext: xdr.ContractCodeEntryExt.v0(), hash: Buffer.alloc(32, 1), code: Buffer.from('new') }),
).toXdr('base64');

function dataset(overrides: Record<string, unknown> = {}) {
  const network = {
    name: 'Stellar testnet',
    passphrase: PASS,
    networkId: NET_ID,
    rpcUrl: 'https://soroban-testnet.stellar.org',
  };
  const base = {
    network,
    continuity: 'contiguous' as const,
    ledgers: [
      {
        header: {
          sequence: 100,
          id: 'ledger-100',
          closeTime: '1797000000',
          protocol: 30,
          networkPassphrase: PASS,
          networkId: NET_ID,
        },
        entries: [{ key, entry: oldEntry }],
        provenance: { source: 'local-fixture', observedAt: '2026-12-20T10:00:00.000Z', method: 'fixture' },
      },
      {
        header: {
          sequence: 101,
          id: 'ledger-101',
          closeTime: '1797000005',
          protocol: 30,
          networkPassphrase: PASS,
          networkId: NET_ID,
        },
        entries: [{ key, entry: newEntry }],
        provenance: { source: 'local-fixture', observedAt: '2026-12-20T10:00:05.000Z', method: 'fixture' },
      },
    ],
    ...overrides,
  };
  return base;
}

test('local historical provider returns a changed key at two verified ledger heights offline', async () => {
  const sealed = sealHistoryDataset(dataset());
  const provider = new LocalHistoryProvider(sealed);
  const preflight = await provider.preflight({ fromLedger: 100, toLedger: 101 });
  assert.equal(preflight.ok, true);
  assert.equal(preflight.verificationLevel, 'local-validated-dataset');
  assert.equal(preflight.archivalCoverage.includes('100–101'), true);
  assert.equal((await provider.header(100)).closeTime, '1797000000');
  assert.equal((await provider.header(101)).closeTime, '1797000005');
  const before = await provider.entries(100, [key]);
  const after = await provider.entries(101, [key]);
  assert.equal(before[0]!.entry, oldEntry);
  assert.equal(after[0]!.entry, newEntry);
  assert.notEqual(before[0]!.entry, after[0]!.entry);
  const absentKey = xdr.LedgerKey.contractCode(
    new xdr.LedgerKeyContractCode({ hash: Buffer.alloc(32, 9) }),
  ).toXdr('base64');
  await assert.rejects(provider.entries(100, [absentKey]), /no record/);
  const explicit = dataset();
  const rows = explicit.ledgers[0]!.entries as {key:string;entry:string|null}[];
  rows.push({ key: absentKey, entry: null });
  const recorded = new LocalHistoryProvider(sealHistoryDataset(explicit));
  assert.deepEqual(await recorded.entries(100, [absentKey]), [{ key: absentKey, entry: null }]);
  assert.throws(() => sealHistoryDataset({ ...explicit, ledgers: [{ ...explicit.ledgers[0]!, entries: [{ key: absentKey } as never] }] }), /base64/);
  await assert.rejects(() => provider.entries(100, ['invalid']), /malformed/i);
  await assert.rejects(() => provider.header(999), /not in the local historical dataset/);
  const unavailable = await provider.preflight({ fromLedger: 99, toLedger: 101 });
  assert.equal(unavailable.ok, false);
  assert.ok(unavailable.issues.some((issue) => issue.includes('Ledger 99')));
});

test('history datasets reject mixed networks, gaps, duplicate ledgers and tampering', () => {
  const sealed = sealHistoryDataset(dataset());
  const tampered = structuredClone(sealed);
  tampered.ledgers[0]!.entries[0]!.entry = null;
  assert.throws(() => parseHistoryDataset(tampered), /content hash/i);
  const gap = dataset({
    ledgers: [
      dataset().ledgers[0],
      {
        ...dataset().ledgers[1],
        header: { ...dataset().ledgers[1]!.header, sequence: 105 },
      },
    ],
  });
  assert.throws(() => sealHistoryDataset(gap), /ledger gap/i);
  const sparse = sealHistoryDataset({ ...gap, continuity: 'sparse' as const });
  assert.equal(sparse.ledgers.length, 2);
  const mixed = dataset({
    ledgers: [
      dataset().ledgers[0],
      {
        ...dataset().ledgers[1],
        header: { ...dataset().ledgers[1]!.header, networkPassphrase: 'Public Global Stellar Network ; September 2015' },
      },
    ],
  });
  assert.throws(() => sealHistoryDataset(mixed), /disagrees with the network identity/i);
  const duplicate = dataset({ ledgers: [dataset().ledgers[0], dataset().ledgers[0]] });
  assert.throws(() => sealHistoryDataset(duplicate), /Duplicate ledger/i);
  const ordered = dataset({ ledgers: [dataset().ledgers[1], dataset().ledgers[0]] });
  const sealedOrdered = sealHistoryDataset(ordered);
  assert.equal(sealedOrdered.ledgers[0]!.header.sequence, 100);
});

test('mixed-height fixture replay is rejected and connected history describes the bounded RPC path', () => {
  const fixture = {
    capture: { mixedLedger: true, sourceLedgerRange: { min: 100, max: 101 } },
  } as unknown as FixtureManifestV1;
  assert.throws(() => assertSingleLedgerHistory(fixture), /span ledgers 100–101/i);
  const single = {
    capture: { mixedLedger: false, sourceLedgerRange: { min: 100, max: 100 } },
  } as unknown as FixtureManifestV1;
  assert.equal(assertSingleLedgerHistory(single, 100), 100);
  assert.throws(() => assertSingleLedgerHistory(single, 101), /belongs to ledger 100/);
  const connected = createConnectedHistoryProvider();
  assert.equal(connected.available, true);
  assert.equal(connected.recentLookback, 32);
  assert.match(connected.verificationLevel, /provider-attested/);
});

test('history proof hash is deterministic for ledger order independent input', () => {
  const a = sealHistoryDataset(dataset());
  const b = sealHistoryDataset(dataset({ ledgers: [dataset().ledgers[1], dataset().ledgers[0]] }));
  assert.equal(a.contentHash, b.contentHash);
  assert.equal(a.contentHash.length, 64);
  assert.notEqual(
    a.contentHash,
    createHash('sha256').update('different').digest('hex'),
  );
});
