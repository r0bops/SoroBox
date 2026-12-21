import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import { Address, StrKey, xdr } from '@stellar/stellar-sdk';
import { importTestnet } from './testnet-import.js';
import { PlaygroundService } from './playground-service.js';
import { makeTempDir, removeTempDir } from './playground-test-helpers.js';

const address = StrKey.encodeContract(Buffer.alloc(32, 1));
const wrongAddress = StrKey.encodeContract(Buffer.alloc(32, 2));
const hash = createHash('sha256').update('original').digest();
function instance(contract: string, digest: Buffer) {
  const executable = xdr.ContractExecutable.contractExecutableWasm(digest);
  return xdr.LedgerEntryData.contractData(
    new xdr.ContractDataEntry({
      contract: new Address(contract).toScAddress(),
      key: xdr.ScVal.scvLedgerKeyContractInstance(),
      val: xdr.ScVal.scvContractInstance(new xdr.ScContractInstance({ executable, storage: null })),
      durability: xdr.ContractDataDurability.persistent,
      ext: xdr.ExtensionPoint.v0(),
    }),
  ).toXdr('base64');
}

test('testnet import rejects substituted instances, mid-read upgrades and mismatched code before saving', async (t) => {
  const dataDir = makeTempDir('sorobox-read-');
  const service = new PlaygroundService({ dataDir });
  t.after(() => {
    service.close();
    removeTempDir(dataDir);
  });
  await service.store.ready;
  const code = xdr.LedgerEntryData.contractCode(
    new xdr.ContractCodeEntry({ ext: xdr.ContractCodeEntryExt.v0(), hash, code: Buffer.from('different') }),
  ).toXdr('base64');
  let calls = 0;
  let second = instance(address, hash);
  const reader = {
    async call<T>(method: string, params?: Record<string, unknown>) {
      calls++;
      assert.equal(method, 'getLedgerEntries');
      const keys = params!.keys as string[];
      return {
        latestLedger: 2,
        entries: keys.map((key, i) => ({
          key,
          xdr: i ? code : keys.length === 1 ? instance(address, hash) : second,
        })),
      } as T;
    },
  };
  await assert.rejects(importTestnet(service, 'https://example.org', reader), /valid Stellar contract/);
  assert.equal(calls, 0);
  await assert.rejects(importTestnet(service, address, reader), /digest mismatch/);
  second = instance(address, Buffer.alloc(32, 2));
  await assert.rejects(importTestnet(service, address, reader), /code changed/);
  second = instance(wrongAddress, hash);
  await assert.rejects(importTestnet(service, address, reader), /Invalid contract instance/);
  assert.equal(calls, 6);
  assert.deepEqual(service.store.listArtifacts(), []);
});

test('read-only escrow comparison verifies deployed bytes and reports the interface without storing or sending', async () => {
  const { readFile } = await import('node:fs/promises');
  const { escrowInterface } = await import('./trustless-work.js');
  const bytes = await readFile('contracts/target/wasm32v1-none/release/sorobox_escrow.wasm');
  const digest = createHash('sha256').update(bytes).digest();
  const code = xdr.LedgerEntryData.contractCode(new xdr.ContractCodeEntry({
    ext: xdr.ContractCodeEntryExt.v0(), hash: digest, code: bytes,
  })).toXdr('base64');
  const report = await escrowInterface(address, {
    async call<T>(method: string, params?: Record<string, unknown>) {
      assert.equal(method, 'getLedgerEntries');
      return {latestLedger: 420, entries: (params!.keys as string[]).map((key,i) =>
        ({key, xdr: i ? code : instance(address,digest)}))} as T;
    },
  });
  assert.equal(report.digest, digest.toString('hex'));
  assert.equal(report.writesEnabled, false);
  assert.deepEqual(report.missing, []);
  assert.deepEqual(report.functions.find(f=>f.name==='release_funds')?.inputs, ['caller']);
});
