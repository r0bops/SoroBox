import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Account, Keypair, Contract, Networks, Operation, TransactionBuilder } from '@stellar/stellar-sdk';
import { decodeInvocation, importFailedTx } from './tx-import.js';
import type { Regression } from './regression.js';

const { tx } = JSON.parse(readFileSync('web/public/failed-tx.sorobox.json', 'utf8')) as Regression;
const reader = (status: string) => ({
  async call<T>(method: string, params?: Record<string, unknown>) {
    assert.equal(method, 'getTransaction');
    assert.deepEqual(params, { hash: tx.hash });
    return { status, ledger: 123, envelopeXdr: tx.envelope } as T;
  },
});

test('tx-import binds a single invocation to the requested hash and testnet', async () => {
  assert.deepEqual(await importFailedTx(tx.hash.toUpperCase(), reader('FAILED')), { ...tx, ledger: 123 });
  assert.throws(() => decodeInvocation('0'.repeat(64), tx.envelope), /mismatch/);
  await assert.rejects(importFailedTx('bad', reader('FAILED')), /64-character/);
  await assert.rejects(importFailedTx(tx.hash, reader('SUCCESS')), /Only failed/);
  await assert.rejects(importFailedTx(tx.hash, reader('NOT_FOUND')), /unavailable/);
});

test('tx-import rejects non-contract operations and multi-operation envelopes', () => {
  for (const count of [1, 2]) {
    const builder = new TransactionBuilder(new Account(tx.source, '0'), {
      fee: '100',
      networkPassphrase: Networks.TESTNET,
    });
    for (let n = 0; n < count; n++)
      builder.addOperation(Operation.manageData({ name: 'test', value: 'value' }));
    const transaction = builder.setTimeout(0).build();
    assert.throws(
      () => decodeInvocation(Buffer.from(transaction.hash()).toString('hex'), transaction.toXDR()),
      /single Soroban/,
    );
  }
});

test('tx-import removes envelope signatures while preserving invocation identity', () => {
  const source = Keypair.random();
  const signed = new TransactionBuilder(new Account(source.publicKey(), '0'), {
    fee: '100',
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(new Contract(tx.contract).call('get'))
    .setTimeout(0)
    .build();
  const unsigned = signed.toXDR();
  signed.sign(source);
  assert.notEqual(signed.toXDR(), unsigned);
  const decoded = decodeInvocation(Buffer.from(signed.hash()).toString('hex'), signed.toXDR());
  assert.equal(decoded.envelope, unsigned);
});
