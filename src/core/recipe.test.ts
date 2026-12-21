import { test } from 'node:test';
import assert from 'node:assert/strict';
import { xdr } from '@stellar/stellar-sdk';
import { environment } from './lab-values.js';
import { encodeStorageInput } from './storage-view.js';
import type { Environment } from './lab-types.js';

const data: Environment = {
  id: 'private',
  name: 'Token testing',
  signed: true,
  actors: [{ name: 'Operator', xlm: '2', address: '' }],
  signerPolicy: { threshold: 3, sourceWeight: 1, cosigners: [{ name: 'Reviewer', weight: 2 }] },
  recipe: {
    version: 1,
    deployments: [
      { alias: 'Box', file: 'state.wasm', deployer: 'Operator', artifactId: 'a', constructorArgs: [] },
    ],
    initialSteps: [],
  },
};
test('recipe and weights are retained without sharing mutable plan fields', () => {
  const copy = environment(data.id, data);
  assert.deepEqual(copy.signerPolicy, data.signerPolicy);
  assert.deepEqual(copy.recipe, data.recipe);
  copy.recipe!.deployments.pop();
  assert.equal(data.recipe!.deployments.length, 1);
  const policy = data.signerPolicy!;
  for (const changes of [
    { threshold: 4 },
    { threshold: 1 },
    { threshold: 1.5 },
    { sourceWeight: 0 },
    { cosigners: [{ name: 'Operator', weight: 3 }] },
  ]) {
    assert.throws(() => environment(data.id, { ...data, signerPolicy: { ...policy, ...changes } }));
  }
  assert.throws(() => environment(data.id, { ...data, signed: false }));
  assert.throws(() => environment(data.id, { ...data, cosigned: true }));
  assert.throws(() => environment(data.id, { ...data, recipe: { ...data.recipe!, deployments: [] } }));
  assert.throws(() =>
    environment(data.id, { ...data, recipe: { ...data.recipe!, installations: ['S' + 'A'.repeat(55)] } }),
  );
});
test('scalar storage edits use the contract codec and keep integer precision', () => {
  const encoded = encodeStorageInput({ type: 'u64', text: '18446744073709551615' });
  const parsed = xdr.ScVal.fromXdr(encoded, 'base64');
  assert.ok(parsed.type === 'scvU64');
  assert.equal(parsed.u64.toString(), '18446744073709551615');
  assert.equal(encodeStorageInput({ type: 'bool', text: 'false' }), xdr.ScVal.scvBool(false).toXdr('base64'));
  for (const [type, text] of [
    ['bool', '1'],
    ['i32', '2147483648'],
    ['u32', '-1'],
    ['bytes', '01'],
    ['u64', '18446744073709551616'],
  ])
    assert.throws(() => encodeStorageInput({ type, text }));
});
