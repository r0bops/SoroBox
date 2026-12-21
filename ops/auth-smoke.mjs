#!/usr/bin/env node
// Transaction envelope signing plans + Soroban authorization tree inspection.
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Account, Asset, Networks, Operation, TransactionBuilder } from '@stellar/stellar-sdk';
import { TestKeystore, inspectTransactionAdmission } from '../dist/core/authorization.js';

const store = new TestKeystore('smoke');
const source = store.create('source');
const cosigner = store.create('cosigner');
const tx = new TransactionBuilder(new Account(source, '41'), { fee: '100', networkPassphrase: Networks.TESTNET })
  .addOperation(Operation.payment({ destination: cosigner, asset: Asset.native(), amount: '1' }))
  .setTimeout(30)
  .build();
// Sign the exact hash with the ephemeral test keystore.
const sourceKey = store;
const privateSign = async () => null;
// Use TestKeystore.signTransaction via a small compatible wrapper is not exposed
// here; inspect rejection paths through the same engine.
const unsigned = inspectTransactionAdmission({
  envelopeXdr: tx.toXDR(),
  networkPassphrase: Networks.TESTNET,
  expectedSource: source,
  capabilities: {
    authorization: {
      modes: ['verified-signatures'],
      selected: 'verified-signatures',
      envelope: 'single-source-only',
      thresholds: false,
      customWalletCredentials: false,
      multipleSigners: false,
      contractCredentials: false,
    },
  },
});
const stale = inspectTransactionAdmission({
  envelopeXdr: tx.toXDR(),
  networkPassphrase: Networks.TESTNET,
  expectedSource: source,
  expectedSequence: '99',
});
const summary = {
  format: 'sorobox-auth-smoke',
  version: 1,
  ephemeralTestIdentities: store.identities().length,
  secretsExported: /S[A-Z2-7]{55}/.test(JSON.stringify(store)) === true,
  unsignedPlan: unsigned.plan.admission,
  staleSequence: stale.failure,
  layers: unsigned.plan.layers,
  walletCredentialLimit: 'Structural checks here do not invoke a host. Run ops/wallet-smoke.mjs to verify the pinned 07d and 07e wallet credentials.',
};
if (summary.unsignedPlan.code !== 'MISSING_SIGNATURE') throw Error('unsigned plan did not report MISSING_SIGNATURE');
if (summary.staleSequence?.code !== 'STALE_SEQUENCE') throw Error('stale sequence not rejected');
if (summary.secretsExported) throw Error('secret key leaked from test keystore');
mkdirSync('artifacts/repro', { recursive: true });
const path = resolve('artifacts/repro', 'auth-' + new Date().toISOString().replace(/[:.]/g, '-') + '.json');
writeFileSync(path, JSON.stringify({ evidence: path, ...summary }, null, 2));
console.log(JSON.stringify({ evidence: path, ...summary }, null, 2));
