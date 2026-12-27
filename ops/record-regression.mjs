// Rebuild the boundary bug from ops/orbit-original.patch in a scratch workspace.
// Both applications are local. This script cannot broadcast to Stellar.
import { readFile, writeFile } from 'node:fs/promises';
import { Account, Contract, Networks, TransactionBuilder, nativeToScVal } from '@stellar/stellar-sdk';
import { parseFixture } from '../dist/core/fixture.js';
import { decodeInvocation } from '../dist/core/tx-import.js';
import { makeRegression } from '../dist/core/regression.js';

const project = JSON.parse(await readFile('web/public/offline-deposits.sorobox.json', 'utf8'));
const fixture = parseFixture(project.playground.fixtures[0]);
const { network, capture, failedRequests, observations } = fixture;
const { contract, salt } = fixture.contracts[0];
const tx = new TransactionBuilder(new Account(fixture.actors[0].address, '0'), {
  fee: '100',
  networkPassphrase: Networks.TESTNET,
})
  .addOperation(new Contract(contract).call('deposit', nativeToScVal(100n, { type: 'i128' })))
  .setTimeout(0)
  .build();
const bundle = await makeRegression({
  format: 'sorobox-regression',
  version: 1,
  origin: { kind: 'private', salt },
  tx: decodeInvocation(Buffer.from(tx.hash()).toString('hex'), tx.toXDR()),
  reads: { network, capture, failedRequests, observations },
  original: (await readFile(process.argv[2])).toString('base64'),
  fixed: fixture.artifacts[0].wasmBase64,
});
console.log(bundle.tx.hash, bundle.result);
await writeFile('fixtures/private-deposit.sorobox.json', JSON.stringify(bundle, null, 2) + '\n');
