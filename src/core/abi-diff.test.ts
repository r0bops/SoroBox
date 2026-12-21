import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compareAbi, abiShapeOf, abiFingerprintShape } from './abi-diff.js';
import type { PlaygroundArtifact } from './playground-types.js';

function artifact(overrides: Partial<PlaygroundArtifact> = {}): PlaygroundArtifact {
  return {
    id: 'art_' + 'a'.repeat(64),
    fileName: 'vault.wasm',
    sizeBytes: 100,
    sha256: 'a'.repeat(64),
    requiredProtocol: 30,
    preRelease: 0,
    backendCeiling: 30,
    compatibility: 'compatible',
    status: 'ready',
    statusLabel: 'Ready',
    deployment: { ready: true },
    functions: [
      {
        name: 'deposit',
        doc: 'Deposit tokens',
        signature: 'deposit(amount: i128)',
        callable: true,
        inputs: [{ name: 'amount', doc: '', type: { display: 'i128', kind: 'primitive', supported: true, node: { kind: 'primitive', name: 'i128' } } }],
        outputs: [{ type: { display: 'void', kind: 'void', supported: true, node: { kind: 'void' } } }],
      },
    ],
    constructor: { present: false, doc: '', inputs: [], signature: '', supported: true },
    types: [
      {
        kind: 'struct',
        name: 'Position',
        doc: '',
        signature: 'Position',
        fields: [
          { name: 'amount', doc: '', type: 'i128', typeNode: { kind: 'primitive', name: 'i128' } },
          {
            name: 'nested',
            doc: '',
            type: 'Position',
            typeNode: { kind: 'udt', name: 'Position' },
          },
        ],
        cases: [],
      },
    ],
    signatures: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    storedBytesVerified: true,
    ...overrides,
  };
}

test('ABI diff classifies identical, additive and breaking deep changes with recursion safety', () => {
  const base = abiShapeOf(artifact());
  assert.equal(compareAbi(base, base).classification, 'identical');
  assert.equal(compareAbi(base, base).behaviorGuarantee, 'none');
  assert.equal(abiFingerprintShape(base), abiFingerprintShape(abiShapeOf(artifact())));

  const additive = artifact();
  additive.functions.push({
    name: 'withdraw',
    doc: '',
    signature: 'withdraw()',
    callable: true,
    inputs: [],
    outputs: [],
  });
  const addResult = compareAbi(base, abiShapeOf(additive));
  assert.equal(addResult.classification, 'additive');
  assert.ok(addResult.changes.some((change) => change.path === 'functions.withdraw'));

  const renamed = artifact();
  renamed.functions[0]!.inputs[0]!.name = 'value';
  const renameResult = compareAbi(base, abiShapeOf(renamed));
  assert.equal(renameResult.classification, 'breaking');
  assert.ok(renameResult.changes.some((change) => change.category === 'binding'));

  const nested = artifact();
  nested.types[0]!.fields[0]!.type = 'u128';
  nested.types[0]!.fields[0]!.typeNode = { kind: 'primitive', name: 'u128' };
  const nestedResult = compareAbi(base, abiShapeOf(nested));
  assert.equal(nestedResult.classification, 'breaking');
  assert.ok(nestedResult.changes.some((change) => /types\.Position\.amount/.test(change.path)));

  const recursiveChange = artifact();
  recursiveChange.types[0]!.fields[0]!.name = 'tokens';
  const recursiveResult = compareAbi(base, abiShapeOf(recursiveChange));
  assert.equal(recursiveResult.classification, 'breaking');
  assert.ok(recursiveResult.changes.length < 20);

  const constructor = artifact();
  constructor.constructor = {
    present: true,
    doc: '',
    signature: '__constructor(admin: address)',
    supported: true,
    inputs: [{ name: 'admin', doc: '', type: { display: 'address', kind: 'primitive', supported: true, node: { kind: 'primitive', name: 'address' } } }],
  };
  assert.equal(compareAbi(base, abiShapeOf(constructor)).classification, 'breaking');

  const unsupported = artifact();
  unsupported.functions[0]!.inputs[0]!.type = { display: 'Unresolved', kind: 'udt', supported: false, reason: 'unsupported' };
  const unsupportedResult = compareAbi(base, abiShapeOf(unsupported));
  assert.ok(['breaking', 'unknown'].includes(unsupportedResult.classification));
});

test('ABI diff identifies affected scenario steps without claiming behavior is equal', () => {
  const base = abiShapeOf(artifact());
  const changed = artifact();
  changed.functions[0]!.inputs[0]!.type = { display: 'u128', kind: 'primitive', supported: true, node: { kind: 'primitive', name: 'u128' } };
  const result = compareAbi(base, abiShapeOf(changed), {
    steps: [
      { id: 'deposit', fn: 'deposit' },
      { id: 'read', fn: 'metadata' },
    ],
  });
  assert.deepEqual(result.affectedSteps?.map((step) => step.stepId), ['deposit']);
  assert.match(result.note, /no guarantee/);
});
