import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Address, StrKey, xdr } from '@stellar/stellar-sdk';
import type { LabRun, Setup, Step } from './lab-types.js';
import { recordOverride, resolveOverride, reboundState } from './replay-state.js';
import { sha256Hex } from './fixture.js';
import { storageLedgerKey } from './overrides.js';
import { checkRequirements, replayCapabilityMatrix } from './capabilities.js';

const account = (i: number) => StrKey.encodeEd25519PublicKey(Buffer.alloc(32, i));
const deployed = (i: number) => StrKey.encodeContract(Buffer.alloc(32, i));
const actor = (i: number, name = 'Alice') => ({ name, address: account(i), xlm: '100' });
const address = (value: string) => new Address(value).toScVal();
const val = (value: string) => address(value).toXdr('base64');
const setup: Setup = {
  environment: { name: 'Audit', id: 'source', signed: true, actors: [actor(4), actor(5, 'Bob')] },
  file: 'box.wasm',
  artifactId: 'box',
  deployer: 'Alice',
  constructorArgs: [],
  deployments: [
    { alias: 'box', file: 'box.wasm', artifactId: 'box', deployer: 'Alice', constructorArgs: [] },
  ],
};
const run = { setup, clock: { sequence: 80, timestamp: '100' } } as LabRun;
const old = [{ alias: 'box', contract: deployed(8) }];
const fresh = [{ alias: 'box', contract: deployed(9) }];
const rebound = { ...setup, environment: { ...setup.environment, actors: [actor(7), actor(6, 'Bob')] } };
const storage = (valueXdr: string | null) =>
  recordOverride(
    {
      kind: 'contract-storage',
      contract: deployed(8),
      durability: 'persistent',
      keyXdr: val(account(4)),
      valueXdr,
      liveUntilLedgerSeq: 90,
    },
    run,
    old,
  );

test('recorded overrides resolve stable aliases, nested keys and relative lifetimes after redeployment', () => {
  const step = storage(val(deployed(8)));
  const original = structuredClone(step);
  assert.deepEqual(resolveOverride(step, rebound, fresh, 200), {
    kind: 'contract-storage',
    contract: deployed(9),
    durability: 'persistent',
    keyXdr: val(account(7)),
    valueXdr: val(deployed(9)),
    liveUntilLedgerSeq: 210,
  });
  assert.deepEqual(step, original);
  const key = storageLedgerKey(deployed(8), val(account(4)), 'persistent');
  const lifetime = recordOverride(
    {
      kind: 'lifetime',
      entryId: sha256Hex(Buffer.from(key, 'base64')),
      restore: true,
      liveUntilLedgerSeq: 105,
    },
    run,
    old,
    key,
  );
  assert.deepEqual(resolveOverride(lifetime, rebound, fresh, 500), {
    kind: 'lifetime',
    restore: true,
    liveUntilLedgerSeq: 525,
    entryId: sha256Hex(Buffer.from(storageLedgerKey(deployed(9), val(account(7)), 'persistent'), 'base64')),
  });
  lifetime.override!.lifetimeKey = storageLedgerKey(deployed(8), val(account(5)), 'persistent');
  assert.throws(() => resolveOverride(lifetime, rebound), /does not match/);
});

test('address maps are reordered, opaque address blobs and ambiguous overrides are refused', () => {
  const map = (numbers: number[]) =>
    xdr.ScVal.scvMap(
      numbers.map((i) => new xdr.ScMapEntry({ key: address(account(i)), val: xdr.ScVal.scvU32(1) })),
    ).toXdr('base64');
  const result = resolveOverride(storage(map([4, 5])), rebound, fresh, 500);
  assert.ok(result.kind === 'contract-storage');
  assert.equal(result.valueXdr, map([6, 7]));
  assert.throws(
    () => resolveOverride(storage(xdr.ScVal.scvBytes(Buffer.alloc(32, 4)).toXdr('base64')), rebound),
    /opaque/,
  );
  const step = storage(null);
  assert.throws(() => resolveOverride(step, rebound, [], 500), /Unknown actor or deployment/);
  assert.throws(
    () => resolveOverride({ ...step, expected: { type: 'i32', value: '1' } }, rebound),
    /Invalid private/,
  );
  assert.throws(() => resolveOverride(step, rebound, fresh, 0xffffffff), /out of range/);
  const malformed = structuredClone(step);
  delete (malformed.override!.request as { valueXdr?: string | null }).valueXdr;
  assert.throws(() => resolveOverride(malformed, rebound), /explicit null/);
  assert.throws(() => reboundState({ entries: [] }, [actor(4)], [actor(4)]), /fresh test identities/);
  assert.throws(() => reboundState({ entries: [] }, [actor(4)], [actor(7)]), /lacks the funded account/);
});

test('recipe token and credit overrides accept actor names and enforce balances and capabilities', () => {
  const token: Step = {
    kind: 'override',
    actor: 'Alice',
    id: 'balance',
    fn: 'override',
    args: [],
    override: { request: { kind: 'sep41-token', contract: 'box', address: 'Alice', amount: '12' } },
  };
  assert.deepEqual(resolveOverride(token, rebound, fresh, 500), {
    kind: 'sep41-token',
    tokenKind: 'sep41',
    contract: deployed(9),
    address: account(7),
    amount: '12',
  });
  token.override!.request = {
    kind: 'classic-credit',
    issuer: 'Bob',
    actor: 'Alice',
    amountStroops: '500',
    creditLimit: '50',
    code: 'USD',
  };
  assert.throws(() => resolveOverride(token, rebound), /credit limit/i);
  const expected = [
    'ttl.expiryEnforcement',
    'ttl.extension',
    'ttl.restoration',
    'overrides.creditTrustline',
    'tracing.nestedCalls',
  ];
  for (const env of [
    {},
    { signed: true },
    { signed: true, cosigned: true },
    { signed: true, signerPolicy: {} },
  ])
    assert.ok(checkRequirements(replayCapabilityMatrix(env), expected).supported);
  assert.ok(
    checkRequirements(replayCapabilityMatrix({ signed: true }), [
      'auth.customWalletCredentials',
      'auth.addressCredentials',
    ]).supported,
  );
  assert.ok(
    !checkRequirements(replayCapabilityMatrix({ signed: true, cosigned: true }), [
      'auth.customWalletCredentials',
    ]).supported,
  );
  assert.ok(!checkRequirements(replayCapabilityMatrix({ signed: true }), ['auth.thresholds']).supported);
});
