import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Address, Contract, StrKey, xdr } from '@stellar/stellar-sdk';
import { TESTNET_PASSPHRASE, DEFAULT_PUBLIC_RPC } from './public-rpc.js';
import { sealHistoryDataset, type HistoryLedgerRecord } from './history.js';
import { matchOfflineRead, sha256Hex } from './fixture.js';
import { prepareHeight } from './history-worker.js';
import { environment } from './lab-values.js';
import { validateOverrideRequest } from './overrides.js';
import { randomUUID } from 'node:crypto';

const contract = StrKey.encodeContract(Buffer.alloc(32, 3));
const network = {
  name: 'Testnet',
  rpcUrl: DEFAULT_PUBLIC_RPC,
  passphrase: TESTNET_PASSPHRASE,
  networkId: sha256Hex(TESTNET_PASSPHRASE),
};
function slice(sequence: number): HistoryLedgerRecord {
  const zero = Buffer.alloc(32);
  const header = new xdr.LedgerHeader({
    ledgerVersion: 30,
    previousLedgerHash: zero,
    scpValue: new xdr.StellarValue({
      txSetHash: zero,
      closeTime: BigInt(sequence * 5),
      upgrades: [],
      ext: xdr.StellarValueExt.stellarValueBasic(),
    }),
    txSetResultHash: zero,
    bucketListHash: zero,
    ledgerSeq: sequence,
    totalCoins: 0n,
    feePool: 0n,
    inflationSeq: 0,
    idPool: 0n,
    baseFee: 100,
    baseReserve: 1,
    maxTxSetSize: 1,
    skipList: [zero, zero, zero, zero],
    ext: xdr.LedgerHeaderExt.v0(),
  });
  const bytes = Buffer.from('0061736d01000000', 'hex');
  const hash = Buffer.from(sha256Hex(bytes), 'hex');
  const instance = xdr.LedgerEntryData.contractData(
    new xdr.ContractDataEntry({
      contract: new Address(contract).toScAddress(),
      key: xdr.ScVal.scvLedgerKeyContractInstance(),
      val: xdr.ScVal.scvContractInstance(
        new xdr.ScContractInstance({
          executable: xdr.ContractExecutable.contractExecutableWasm(hash),
          storage: null,
        }),
      ),
      durability: xdr.ContractDataDurability.persistent,
      ext: xdr.ExtensionPoint.v0(),
    }),
  );
  const code = xdr.LedgerEntryData.contractCode(
    new xdr.ContractCodeEntry({ hash, code: bytes, ext: xdr.ContractCodeEntryExt.v0() }),
  );
  return {
    header: {
      sequence,
      closeTime: String(sequence * 5),
      protocol: 30,
      networkId: network.networkId,
      networkPassphrase: network.passphrase,
      id: sha256Hex(Buffer.from(header.toXdr())),
      headerXdr: header.toXdr('base64'),
    },
    entries: [
      {
        key: new Contract(contract).getFootprint().toXdr('base64'),
        entry: instance.toXdr('base64'),
        liveUntilLedgerSeq: sequence + 1,
        lastModifiedLedgerSeq: 1,
      },
      {
        key: xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash })).toXdr('base64'),
        entry: code.toXdr('base64'),
        liveUntilLedgerSeq: sequence,
        lastModifiedLedgerSeq: 1,
      },
    ],
    provenance: { source: 'test', method: 'local', observedAt: new Date(0).toISOString() },
  };
}
const seal = (...ledgers: HistoryLedgerRecord[]) =>
  sealHistoryDataset({ network, continuity: 'sparse', ledgers });
test('history execution pins the chosen clock, verifies bytes and refuses unknown heights and keys', () => {
  const source = seal(slice(22), slice(25));
  const { index } = prepareHeight(source, 22, contract);
  assert.equal(index.ledger, 22);
  assert.equal(
    matchOfflineRead(index, 'getLedgerEntries', {
      keys: [new Contract(StrKey.encodeContract(Buffer.alloc(32, 8))).getFootprint().toXdr('base64')],
    }).ok,
    false,
  );
  assert.throws(() => prepareHeight(source, 23, contract), /absent/);
  const altered = slice(22);
  altered.header.closeTime = '99';
  assert.throws(() => prepareHeight(seal(altered), 22, contract), /header disagrees/);
  const stale = slice(22);
  stale.entries[1]!.liveUntilLedgerSeq = 21;
  assert.throws(() => prepareHeight(seal(stale), 22, contract), /outside the recorded ledger/);
  const missing = slice(22);
  missing.entries.pop();
  assert.throws(() => prepareHeight(seal(missing), 22, contract), /lacks the WASM/);
});
test('private trustlines enforce actor scope, exact amounts, limits and authorization', () => {
  const actors = ['Alice', 'Bob'].map((name, i) => ({
    name,
    xlm: '1',
    address: StrKey.encodeEd25519PublicKey(Buffer.alloc(32, i + 1)),
  }));
  const context = { actors, contracts: [], signed: false };
  const request = {
    kind: 'classic-credit',
    actor: 'Alice',
    issuer: 'Bob',
    amountStroops: '100',
    creditLimit: '120',
    code: 'USD',
    authorized: false,
  };
  assert.deepEqual(validateOverrideRequest(request, context), request);
  for (const bad of [
    { actor: 'Bob' },
    { issuer: 'Eve' },
    { amountStroops: '1.0' },
    { authorized: 1 },
    { code: 'USD/XL' },
    { creditLimit: '99' },
    { creditLimit: '0' },
    { amountStroops: '9223372036854775808' },
  ])
    assert.throws(() => validateOverrideRequest({ ...request, ...bad }, context));
  const input = { actors, id: randomUUID(), name: 'Policy', signed: true, cosigned: true };
  assert.equal(environment(input.id, input).cosigned, true);
  assert.throws(() => environment(input.id, { ...input, signed: false }), /signed environment/);
});
test('lifetime mutation requires a full ledger key digest and a bounded unsigned target', () => {
  const input = { kind: 'lifetime', entryId: 'a'.repeat(64), restore: false, liveUntilLedgerSeq: 700 };
  const context = { actors: [], contracts: [], signed: false };
  assert.deepEqual(validateOverrideRequest(input, context), input);
  for (const bad of [
    { restore: 1 },
    { entryId: 'aa' },
    { liveUntilLedgerSeq: 2 ** 32 },
    { liveUntilLedgerSeq: 2.5 },
  ])
    assert.throws(() => validateOverrideRequest({ ...input, ...bad }, context));
});

import {
  archiveIndex, compareArchive,
  captureRecent,
  loadArchive,
  recentWindow,
  reverseChanges,
} from './history-connected.js';

test('pinned testnet archive loads only the selected immutable slice and fails closed', async () => {
  const original = seal(slice(22));
  const body = JSON.stringify(original);
  const index = JSON.stringify({
    format: 'sorobox-history-index',
    version: 1,
    networkId: network.networkId,
    ledgers: [
      {
        sequence: 22,
        id: original.ledgers[0]!.header.id,
        sha256: sha256Hex(body),
        url: 'https://ignored.invalid/',
      },
    ],
  });
  const base = 'https://archive.invalid/history/';
  const options = {
    url: base + 'index.json',
    sha256: sha256Hex(index),
    request: (async (url, init) => {
      assert.equal(init?.redirect, 'error');
      assert.equal(init?.credentials, 'omit');
      assert.equal(init?.method, 'GET');
      assert.ok([base + 'index.json', base + '22.json'].includes(String(url)));
      return new Response(String(url) === base + '22.json' ? body : index);
    }) as typeof fetch,
  };
  assert.deepEqual(
    (await archiveIndex(options)).map((p) => p.sequence),
    [22],
  );
  assert.deepEqual(await loadArchive(22, contract, options), original);
  const comparison = await compareArchive(original, 22, contract, options);
  assert.equal(comparison.ok, true);
  assert.equal(comparison.checkedKeys, original.ledgers[0]!.entries.length);
  const edited = structuredClone(original);
  edited.ledgers[0]!.entries[0]!.liveUntilLedgerSeq = 54321;
  assert.equal((await compareArchive(seal(edited.ledgers[0]!), 22, contract, options)).ok, false);
  await assert.rejects(loadArchive(23, contract, options), /absent/);
  await assert.rejects(loadArchive(22, contract, { ...options, url: 'http://archive.invalid/' }), /HTTPS/);
  await assert.rejects(archiveIndex({ ...options, sha256: 'f'.repeat(64) }), /digest/);
  await assert.rejects(
    loadArchive(22, contract, { ...options, request: async () => new Response(index) }),
    /digest/,
  );
  const noTTL = slice(22);
  delete noTTL.entries[0]!.liveUntilLedgerSeq;
  assert.throws(() => prepareHeight(seal(noTTL), 22, contract), /lifetime metadata/);
});

test('recent history validates the requested range and refuses a missing or disconnected ledger', async () => {
  const block = slice(22);
  const entry = new xdr.LedgerHeaderHistoryEntry({
    hash: Buffer.from(block.header.id, 'hex'),
    header: xdr.LedgerHeader.fromXdr(block.header.headerXdr!, 'base64'),
    ext: xdr.LedgerHeaderHistoryEntryExt.v0(),
  });
  const client = {
    call: async <T>(method: string): Promise<T> => {
      switch (method) {
        case 'getLatestLedger':
          return { sequence: 22 } as T;
        case 'getLedgers':
          return {
            ledgers: [
              {
                hash: block.header.id,
                sequence: 22,
                ledgerCloseTime: '110',
                headerXdr: entry.toXdr('base64'),
              },
            ],
          } as T;
        case 'getLedgerEntries':
          return { latestLedger: 22, entries: block.entries.map((r) => ({ ...r, xdr: r.entry })) } as T;
        default:
          throw Error('Unexpected RPC request');
      }
    },
  };
  assert.deepEqual(await recentWindow(client), { earliest: 1, latest: 22 });
  await assert.rejects(captureRecent(contract, [], 0, client), /positive ledger/);
  await assert.rejects(captureRecent(contract, [], 23, client), /within 32 ledgers/);
  await assert.rejects(captureRecent(contract, [], 21, client), /missing key/);
});

test('recent history requires the entire preimage chain for modified entries and TTL records', () => {
  const instance = slice(22).entries[0]!;
  const row = { ...instance, lastModifiedLedgerSeq: 22, liveUntilLedgerSeq: 100 };
  const keyHash = Buffer.from(sha256Hex(Buffer.from(row.key, 'base64')), 'hex');
  const ttlKey = xdr.LedgerKey.ttl(new xdr.LedgerKeyTtl({ keyHash })).toXdr('base64');
  const rows = new Map([
    [row.key, row],
    [ttlKey, row],
  ]);
  function entry(seq: number, ttl?: number) {
    return new xdr.LedgerEntry({
      lastModifiedLedgerSeq: seq,
      data:
        ttl === undefined
          ? xdr.LedgerEntryData.fromXdr(row.entry!, 'base64')
          : xdr.LedgerEntryData.ttl(new xdr.TtlEntry({ keyHash, liveUntilLedgerSeq: ttl })),
      ext: xdr.LedgerEntryExt.v0(),
    });
  }
  const update = xdr.LedgerEntryChange.ledgerEntryUpdated;
  const state = xdr.LedgerEntryChange.ledgerEntryState;
  function reverse(...changes: xdr.LedgerEntryChange[]) {
    reverseChanges(
      {
        ledgerHeader: { header: { ledgerSeq: 22 } },
        evictedKeys: [],
        txProcessing: [],
        upgradesProcessing: [{ changes }],
      } as unknown as xdr.LedgerCloseMetaV2,
      rows,
    );
  }
  assert.throws(() => reverse(update(entry(22))), /prior state/);
  assert.throws(() => reverse(state(entry(10, 50)), update(entry(22, 101))), /lifetime history/);
  assert.throws(() => reverse(xdr.LedgerEntryChange.ledgerEntryCreated(entry(22))), /created/);
  reverse(state(entry(10, 50)), update(entry(22, 100)), state(entry(10)), update(entry(22)));
  assert.equal(row.lastModifiedLedgerSeq, 10);
  assert.equal(row.liveUntilLedgerSeq, 50);
});
