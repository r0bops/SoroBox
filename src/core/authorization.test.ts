import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  Account,
  Address,
  Asset,
  Keypair,
  Networks,
  Operation,
  TransactionBuilder,
  xdr,
} from '@stellar/stellar-sdk';
import {
  TestKeystore,
  inspectAuthEntries,
  inspectTransactionAdmission,
} from './authorization.js';

function makeTx(source: Keypair, signers: Keypair[], options: { sequence?: string; fee?: string; opSource?: string } = {}) {
  const builder = new TransactionBuilder(new Account(source.publicKey(), options.sequence ?? '41'), {
    fee: options.fee ?? '100',
    networkPassphrase: Networks.TESTNET,
  }).addOperation(
    Operation.payment({
      destination: Keypair.random().publicKey(),
      asset: Asset.native(),
      amount: '1',
      ...(options.opSource ? { source: options.opSource } : {}),
    }),
  );
  builder.setTimeout(30);
  const tx = builder.build();
  for (const signer of signers) tx.sign(signer);
  return tx;
}

test('test keystore holds ephemeral keys in memory and never serializes secrets', () => {
  const store = new TestKeystore('smoke-session');
  const address = store.create('Alice');
  assert.match(address, /^G[A-Z2-7]{55}$/);
  assert.match(store.create('Bob'), /^G[A-Z2-7]{55}$/);
  assert.throws(() => store.create('Alice'), /Duplicate/);
  const message = Buffer.from('payload');
  const sig = store.sign('Alice', message);
  assert.equal(store.verify(address, message, sig), true);
  assert.equal(store.verify(address, Buffer.from('other'), sig), false);
  const exported = JSON.stringify(store);
  assert.equal(/S[A-Z2-7]{55}/.test(exported), false);
  assert.equal(store.identities().length, 2);
  store.dispose();
  assert.throws(() => store.sign('Alice', message), /Unknown test signer/);
});

test('transaction admission separates envelope checks, missing signatures, wrong network and thresholds', () => {
  const source = Keypair.random();
  const other = Keypair.random();
  const signed = makeTx(source, [source]);
  const both = makeTx(source, [source, other]);
  const ok = inspectTransactionAdmission({
    envelopeXdr: both.toXDR(),
    networkPassphrase: Networks.TESTNET,
    expectedNetworkPassphrase: Networks.TESTNET,
    expectedSource: source.publicKey(),
    expectedSequence: '42',
    maxFee: '1000',
    account: {
      thresholds: { low: 1, med: 1, high: 2 },
      level: 'high',
      signers: [
        { role: 'source', publicKey: source.publicKey(), weight: 1 },
        { role: 'cosigner', publicKey: other.publicKey(), weight: 1 },
      ],
    },
    capabilities: {
      authorization: {
        modes: ['verified-signatures'],
        selected: 'verified-signatures',
        envelope: 'single-source-only',
        thresholds: true,
        customWalletCredentials: false,
        multipleSigners: true,
        contractCredentials: false,
      },
    },
  });
  assert.equal(ok.plan.admission.status, 'accepted');
  assert.equal(ok.plan.supplied[0]!.signatureValid, true);
  assert.equal(ok.plan.layers[1]!.supported, true);

  const missing = inspectTransactionAdmission({
    envelopeXdr: makeTx(source, []).toXDR(),
    networkPassphrase: Networks.TESTNET,
    expectedSource: source.publicKey(),
  });
  assert.equal(missing.failure?.code, 'MISSING_SIGNATURE');
  assert.equal(missing.failure?.phase, 'signing');

  const wrongNetwork = inspectTransactionAdmission({
    envelopeXdr: signed.toXDR(),
    networkPassphrase: Networks.TESTNET,
    expectedNetworkPassphrase: Networks.PUBLIC,
  });
  assert.equal(wrongNetwork.failure?.code, 'WRONG_NETWORK');

  const wrongSigner = inspectTransactionAdmission({
    envelopeXdr: makeTx(source, [other]).toXDR(),
    networkPassphrase: Networks.TESTNET,
    expectedSource: source.publicKey(),
  });
  assert.equal(wrongSigner.failure?.code, 'INVALID_ENVELOPE_SIGNATURE');

  const stale = inspectTransactionAdmission({
    envelopeXdr: signed.toXDR(),
    networkPassphrase: Networks.TESTNET,
    expectedSource: source.publicKey(),
    expectedSequence: '99',
  });
  assert.equal(stale.failure?.code, 'STALE_SEQUENCE');

  const opSource = inspectTransactionAdmission({
    envelopeXdr: makeTx(source, [source], { opSource: source.publicKey() }).toXDR(),
    networkPassphrase: Networks.TESTNET,
  });
  assert.equal(opSource.failure?.code, 'OPERATION_SOURCE_OVERRIDE_UNSUPPORTED');

  const insufficient = inspectTransactionAdmission({
    envelopeXdr: signed.toXDR(),
    networkPassphrase: Networks.TESTNET,
    account: {
      thresholds: { low: 1, med: 1, high: 2 },
      level: 'high',
      signers: [
        { role: 'source', publicKey: source.publicKey(), weight: 1 },
        { role: 'cosigner', publicKey: other.publicKey(), weight: 1 },
      ],
    },
  });
  assert.equal(insufficient.failure?.code, 'INSUFFICIENT_SIGNER_WEIGHT');

  const unsupported = inspectTransactionAdmission({
    envelopeXdr: signed.toXDR(),
    networkPassphrase: Networks.TESTNET,
    account: {
      thresholds: { low: 1, med: 1, high: 2 },
      level: 'high',
      signers: [{ role: 'source', publicKey: source.publicKey(), weight: 1 }],
    },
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
  assert.equal(unsupported.failure?.status, 'unsupported');
  assert.equal(unsupported.failure?.code, 'UNSUPPORTED_SIGNER_THRESHOLDS');
});

test('auth entry inspection distinguishes expiry, nonce reuse, altered trees and structural-only checks', () => {
  const sourceCred = xdr.SorobanCredentials.sorobanCredentialsSourceAccount();
  const contract = xdr.ScAddress.scAddressTypeContract(new xdr.ContractId(Buffer.alloc(32, 4)));
  const authorizeArgs = new xdr.InvokeContractArgs({
    contractAddress: contract,
    functionName: 'transfer',
    args: [],
  });
  const fn = xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(authorizeArgs);
  const invocation = new xdr.SorobanAuthorizedInvocation({ function: fn, subInvocations: [] });
  const sourceEntry = new xdr.SorobanAuthorizationEntry({
    credentials: sourceCred,
    rootInvocation: invocation,
  });
  const sourceXdr = sourceEntry.toXdr('base64');
  const ok = inspectAuthEntries([sourceXdr], {
    networkPassphrase: Networks.TESTNET,
    currentLedger: 100,
  });
  assert.equal(ok.status, 'accepted');
  assert.equal(ok.sourceAccountEntries, 1);

  const address = new Address(Keypair.random().publicKey()).toScAddress();
  const makeAddress = (nonce: string, expiry: number, signature: xdr.ScVal) => {
    const creds = xdr.SorobanCredentials.sorobanCredentialsAddress(
      new xdr.SorobanAddressCredentials({
        address,
        nonce: BigInt(nonce),
        signatureExpirationLedger: expiry,
        signature,
      } as never),
    );
    return new xdr.SorobanAuthorizationEntry({
      credentials: creds,
      rootInvocation: invocation,
    }).toXdr('base64');
  };
  const signedStruct = makeAddress('7', 200, xdr.ScVal.scvBytes(Buffer.alloc(64, 1)));
  const structural = inspectAuthEntries([signedStruct], {
    networkPassphrase: Networks.TESTNET,
    currentLedger: 100,
  });
  assert.equal(structural.status, 'accepted');
  assert.equal(structural.verifiedByHost, false);
  assert.match(structural.message, /structural checks only/i);
  const host = inspectAuthEntries([signedStruct], {
    networkPassphrase: Networks.TESTNET,
    currentLedger: 100,
    enforceHost: true,
  });
  assert.equal(host.status, 'unsupported');
  assert.equal(host.code, 'HOST_CREDENTIAL_ENFORCEMENT_UNAVAILABLE');
  const expired = inspectAuthEntries([makeAddress('8', 100, xdr.ScVal.scvBytes(Buffer.alloc(64, 1)))], {
    networkPassphrase: Networks.TESTNET,
    currentLedger: 100,
  });
  assert.equal(expired.code, 'AUTH_EXPIRED');
  const missing = inspectAuthEntries([makeAddress('9', 200, xdr.ScVal.scvVoid())], {
    networkPassphrase: Networks.TESTNET,
    currentLedger: 100,
  });
  assert.equal(missing.code, 'MISSING_AUTH_SIGNATURE');
  const used = new Set(['7']);
  const replay = inspectAuthEntries([signedStruct], {
    networkPassphrase: Networks.TESTNET,
    currentLedger: 100,
    usedNonces: used,
  });
  assert.equal(replay.code, 'NONCE_REUSE');
  const altered = inspectAuthEntries([sourceXdr], {
    networkPassphrase: Networks.TESTNET,
    currentLedger: 100,
    expectedRootXdr: ['different'],
  });
  assert.equal(altered.code, 'ALTERED_INVOCATION');
});
