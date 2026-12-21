import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Keypair, StrKey, xdr } from '@stellar/stellar-sdk';
import {
  describeOverride,
  storageLedgerKey,
  validateOverrideHistory,
  validateOverrideRequest,
} from './overrides.js';
import { compareRuns, budgetExplanation } from './run-compare.js';
import type { LabRun } from './lab-types.js';

const contract = StrKey.encodeContract(Buffer.alloc(32, 3));
const token = StrKey.encodeContract(Buffer.alloc(32, 4));
const actorAddress = Keypair.random().publicKey();
const context = {
  actors: [{ name: 'Alice', address: actorAddress, xlm: '10' }],
  contracts: [contract, token],
  signed: false,
};
const validKey = xdr.ScVal.scvSymbol('score').toXdr('base64');
const validValue = xdr.ScVal.scvU32(42).toXdr('base64');

test('storage overrides validate target scope, key/value XDR, durability and deletion', () => {
  const request = validateOverrideRequest(
    {
      kind: 'contract-storage',
      contract,
      keyXdr: validKey,
      valueXdr: validValue,
      durability: 'persistent',
      liveUntilLedgerSeq: 500,
    },
    context,
  );
  assert.equal(request.kind, 'contract-storage');
  assert.match(describeOverride(request).target, /storage key/);
  const key = storageLedgerKey(contract, validKey, 'persistent');
  const parsed = xdr.LedgerKey.fromXdr(Buffer.from(key, 'base64'));
  assert.equal(String(parsed.type), 'contractData');
  const deleted = validateOverrideRequest(
    { kind: 'contract-storage', contract, keyXdr: validKey, valueXdr: null, durability: 'temporary' },
    context,
  );
  assert.equal(deleted.kind === 'contract-storage' && deleted.valueXdr, null);
  assert.throws(
    () =>
      validateOverrideRequest(
        {
          kind: 'contract-storage',
          contract: StrKey.encodeContract(Buffer.alloc(32, 8)),
          keyXdr: validKey,
          valueXdr: validValue,
          durability: 'persistent',
        },
        context,
      ),
    /not active in this private run/i,
  );
  assert.throws(
    () =>
      validateOverrideRequest(
        {
          kind: 'contract-storage',
          contract,
          keyXdr: 'not-base64',
          valueXdr: validValue,
          durability: 'persistent',
        },
        context,
      ),
    /bounded base64 XDR/i,
  );
  assert.throws(
    () =>
      validateOverrideRequest(
        { kind: 'contract-storage', contract, keyXdr: validKey, valueXdr: validValue, durability: 'archive' },
        context,
      ),
    /persistent or temporary/i,
  );
  assert.throws(
    () =>
      validateOverrideRequest(
        {
          kind: 'contract-storage',
          contract,
          keyXdr: validKey,
          valueXdr: validValue,
          durability: 'persistent',
          extra: true,
        },
        context,
      ),
    /Unknown override field/i,
  );
});

test('native and token overrides reject negative, overflowing, wrong-actor and unsupported layouts', () => {
  const xlm = validateOverrideRequest(
    { kind: 'native-xlm', actor: 'Alice', amountStroops: '1234567890' },
    context,
  );
  assert.equal(xlm.kind, 'native-xlm');
  assert.throws(
    () => validateOverrideRequest({ kind: 'native-xlm', actor: 'Alice', amountStroops: '-1' }, context),
    /canonical non-negative/i,
  );
  assert.throws(
    () =>
      validateOverrideRequest(
        { kind: 'native-xlm', actor: 'Alice', amountStroops: '9223372036854775808' },
        context,
      ),
    /exceeds the supported range/i,
  );
  assert.throws(
    () => validateOverrideRequest({ kind: 'native-xlm', actor: 'Mallory', amountStroops: '1' }, context),
    /must be an actor in this run/i,
  );
  const sep41 = validateOverrideRequest(
    { kind: 'sep41-token', contract: token, address: actorAddress, amount: '10000000', tokenKind: 'sep41' },
    context,
  );
  assert.equal(sep41.kind, 'sep41-token');
  assert.throws(
    () =>
      validateOverrideRequest({ kind: 'sep41-token', contract: token, address: 'bad', amount: '1' }, context),
    /valid account or contract/i,
  );
  assert.throws(
    () =>
      validateOverrideRequest(
        { kind: 'sep41-token', contract: token, address: actorAddress, amount: '1e6' },
        context,
      ),
    /canonical non-negative/i,
  );
  assert.throws(
    () =>
      validateOverrideRequest(
        { kind: 'sep41-token', contract: token, address: actorAddress, amount: (1n << 127n).toString() },
        context,
      ),
    /exceeds the supported range/i,
  );
  assert.throws(
    () => validateOverrideRequest({ kind: 'code', contract }, context),
    /Unsupported override kind/,
  );
  assert.deepEqual(validateOverrideHistory([]), []);
  assert.throws(
    () => validateOverrideHistory([{ kind: 'native-xlm' }]),
    /Invalid recorded override|provenance/i,
  );
});

test('comparison reports input/result/state explanations and concrete budget failures', () => {
  const step = { id: 's1', kind: 'read' as const, actor: 'Alice', fn: 'get', args: [] };
  const base: LabRun = {
    id: 'lab-a',
    launchId: 'l1',
    revision: 1,
    name: 'baseline',
    state: 'passed',
    started: new Date().toISOString(),
    expires: new Date().toISOString(),
    setup: {
      environment: { id: 'e', name: 'e', actors: [{ name: 'Alice', address: actorAddress, xlm: '10' }] },
      artifactId: 'a',
      file: 'a.wasm',
      deployer: 'Alice',
      constructorArgs: [],
    },
    entries: [
      {
        step,
        at: new Date().toISOString(),
        duration: 1,
        result: { type: 'i128', value: '80' },
        simulation: { fee: '100', ledger: 5, auth: 0, diagnostics: null, events: 1 },
      },
    ],
    logs: [],
  };
  const branch = structuredClone(base);
  branch.entries[0]!.result = { type: 'i128', value: '95' };
  branch.entries[0]!.simulation!.fee = '120';
  const result = compareRuns(base, branch);
  assert.equal(result.summary.matched, false);
  assert.equal(result.summary.changedSteps, 1);
  assert.match(result.summary.explanation, /s1/);
  assert.deepEqual(result.steps[0]!.resourceDelta?.fee, {
    baseline: '100',
    branch: '120',
    estimateOnly: true,
  });
  const failed: LabRun = structuredClone(base);
  failed.entries[0]!.error = 'HostError: Error(Budget, ExceededLimit)';
  failed.entries[0]!.errorInfo = { domain: 'host', message: failed.entries[0]!.error! };
  assert.match(budgetExplanation(failed) ?? '', /Budget exhaustion at step "s1"/);
});

test('instance value edits cannot target the executable or set a per-member TTL', () => {
  const request = {
    kind: 'contract-storage',
    contract,
    durability: 'instance',
    keyXdr: validKey,
    valueXdr: validValue,
  };
  assert.deepEqual(validateOverrideRequest(request, context), request);
  assert.throws(
    () => validateOverrideRequest({ ...request, valueXdr: undefined }, context),
    /Missing storage value/,
  );
  assert.throws(() => validateOverrideRequest({ ...request, liveUntilLedgerSeq: 20 }, context), /shared/);
  const keyXdr = xdr.ScVal.scvLedgerKeyContractInstance().toXdr('base64');
  for (const durability of ['instance', 'persistent', 'temporary'])
    assert.throws(
      () => validateOverrideRequest({ ...request, keyXdr, durability }, context),
      /Reserved ledger key/,
    );
});
