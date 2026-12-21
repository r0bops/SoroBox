import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { xdr } from '@stellar/stellar-sdk';
import { RpcError } from './errors.js';
import { LabWorker } from './lab-worker.js';
import type { LabRun } from './lab-types.js';
import type { PlaygroundArtifact } from './playground-types.js';
import type { PlaygroundStore } from './playground-store.js';

const bytes = Buffer.from('private deployment fixture');
const hash = createHash('sha256').update(bytes).digest();
const artifact = {id:'art_' + hash.toString('hex'),sha256:hash.toString('hex')} as PlaygroundArtifact;
const key = xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({hash})).toXdr('base64');
const missing = new RpcError('private apply failed: Error(Storage, MissingValue)', undefined, {});

function setup(error?: Error, stored = bytes, archived = true, selected = key) {
  const run = {logs:[],capabilities:{ttl:{restoration:true}}} as unknown as LabRun;
  const store = {getArtifactWithBytes:()=>({bytes})} as unknown as PlaygroundStore;
  const worker = new LabWorker(run,store);
  const actions: string[] = [];
  const client = { async uploadWasm() {
    actions.push('upload');
    if (error && actions.length === 1) throw error;
    return {wasmHash:hash,receipt:{status:'SUCCESS',hash:'receipt',ledger:500}};
  }};
  Object.assign(worker,{
    clients:new Map([['Alice',client]]),
    lifetimes:async()=>({sequence:500,maxLiveUntil:1000,entries:[
      {id:'other',kind:'code',archived:true,key:'other'},
      {id:'match',kind:'code',archived,key:selected},
    ]}),
    applyOverride:async (request:unknown)=>{
      assert.deepEqual(request,{kind:'lifetime',entryId:'match',restore:true,liveUntilLedgerSeq:1000});
      actions.push('restore');
      return {before:'0',after:'1000'};
    },
    readLedgerEntries:async()=>({entries:[{key,xdr:xdr.LedgerEntryData.contractCode(
      new xdr.ContractCodeEntry({ext:xdr.ContractCodeEntryExt.v0(),hash,code:stored}),
    ).toXdr('base64')}]}),
  });
  return {actions,run,install:()=>worker.install(artifact,'Alice')};
}

test('restoration is confined to the exact archived code key and verified local bytes',async()=>{
  const matched = setup(missing);
  await matched.install();
  await matched.install();
  assert.deepEqual(matched.actions,['upload','restore','upload']);
  assert.match(matched.run.logs[0]!, /Restored matching archived WASM/);
  const corrupt = setup(missing,Buffer.from('different'));
  await assert.rejects(corrupt.install(),/did not match/);
  assert.deepEqual(corrupt.actions,['upload','restore']);
});

test('normal installs, ambiguous transport errors, active and unrelated entries never trigger a restore',async()=>{
  const normal = setup();
  await normal.install();
  assert.deepEqual(normal.actions,['upload']);
  for (const other of [setup(new Error('timeout')),setup(missing,bytes,false),setup(missing,bytes,true,'unrelated')]) {
    await assert.rejects(other.install());
    assert.deepEqual(other.actions,['upload']);
  }
});
