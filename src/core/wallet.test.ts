import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  inspectWalletPublicKey,
  isReservedAuthCallback,
  planWalletAuthorization,
  splitWalletInterface,
} from './wallet.js';

test('wallet public-key inspection validates the 65-byte credential encoding', () => {
  assert.equal(inspectWalletPublicKey(Buffer.alloc(64, 1)).valid, false);
  assert.match(inspectWalletPublicKey(Buffer.alloc(64, 1)).errors[0]!, /Expected exactly 65 bytes/);
  assert.equal(inspectWalletPublicKey(Buffer.alloc(65, 0)).valid, false);
  assert.match(inspectWalletPublicKey(Buffer.alloc(65, 0)).errors[0]!, /all zeroes/);
  const key = Buffer.alloc(65, 1);
  key[0] = 0x04;
  const inspected = inspectWalletPublicKey(key);
  assert.equal(inspected.valid, true);
  assert.equal(inspected.schemeHint, 'uncompressed-secp256k1-prefix');
  assert.equal(inspectWalletPublicKey(key.toString('hex')).valid, true);
});

test('reserved host callbacks stay separate from ordinary ABI counts', () => {
  assert.equal(isReservedAuthCallback('__check_auth'), true);
  assert.equal(isReservedAuthCallback('transfer'), false);
  const fn = (name: string, callable: boolean) =>
    ({
      name,
      callable,
      inputs: [],
      outputs: [],
      signature: name + '()',
      doc: '',
    }) as never;
  const result = splitWalletInterface([fn('__check_auth', false), fn('transfer', true), fn('balance', true)]);
  assert.equal(result.ordinary.length, 2);
  assert.equal(result.callbacks.length, 1);
  assert.equal(result.selectableCount, 2);
  assert.equal(result.callbackCount, 1);
});

test('wallet authorization plan requires an advertised host credential capability', () => {
  const plan = planWalletAuthorization({ kind: 'smart-wallet' });
  assert.equal(plan.hostEnforced, false);
  assert.equal(plan.callback, '__check_auth');
  assert.equal(plan.blocker?.code, 'WALLET_CREDENTIAL_BACKEND_REQUIRED');
  assert.match(plan.blocker?.reason ?? '', /custom wallet credentials/);
  const supported = planWalletAuthorization({kind:'smart-wallet',capability:{customWalletCredentials:true}});
  assert.equal(supported.hostEnforced, true);
  assert.equal(supported.blocker, undefined);
  assert.ok(plan.structuralChecks.some((check) => /__check_auth directly/.test(check)));
  const demo = planWalletAuthorization({ kind: 'demo-wallet', credentialLength: 64 });
  assert.ok(demo.structuralChecks.some((check) => /Reject credential length 64/.test(check)));
});
