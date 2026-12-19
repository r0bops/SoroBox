import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Address, Keypair, StrKey, scValToNative, xdr } from '@stellar/stellar-sdk';
import { normalizeContractSpec } from './playground-spec.js';
import { encodeTypedValue, decodeTypedValue, typeMapOf } from './typed-values.js';
import { validateDeploymentPlan, deploymentPlans, typeContext } from './lab-values.js';
import { mapContractError } from './lab-errors.js';
import type { PlaygroundArtifact, PlaygroundTypeDefinition } from './playground-types.js';
import type { Argument, DeploymentPlan, Setup, Typed } from './lab-types.js';

const spec = normalizeContractSpec([
  {
    udt_struct_v0: {
      name: 'Request',
      doc: '',
      fields: [
        { name: 'amount', doc: '', type_: 'i128' },
        { name: 'asset', doc: '', type_: 'address' },
      ],
    },
  },
  {
    udt_struct_v0: {
      name: 'Bag',
      doc: '',
      fields: [
        { name: 'requests', doc: '', type_: { vec: { element_type: { udt: { name: 'Request' } } } } },
        { name: 'flags', doc: '', type_: { map: { key_type: 'symbol', value_type: 'bool' } } },
        { name: 'maybe', doc: '', type_: { option: { value_type: 'u64' } } },
        { name: 'pair', doc: '', type_: { tuple: { value_types: ['u32', 'symbol'] } } },
        { name: 'bytes4', doc: '', type_: { bytes_n: { n: 4 } } },
      ],
    },
  },
  {
    udt_enum_v0: {
      name: 'Status',
      doc: '',
      cases: [
        { name: 'Open', doc: '', value: 0 },
        { name: 'Closed', doc: '', value: 5 },
      ],
    },
  },
  {
    udt_union_v0: {
      name: 'Choice',
      doc: '',
      cases: [
        { void_v0: { name: 'None', doc: '' } },
        { tuple_v0: { name: 'Some', doc: '', type_: ['u32', { udt: { name: 'Request' } }] } },
      ],
    },
  },
  {
    udt_error_enum_v0: {
      name: 'Failure',
      doc: '',
      cases: [
        { name: 'Bad', doc: '', value: 7 },
        { name: 'Worse', doc: '', value: 9 },
      ],
    },
  },
  {
    function_v0: {
      name: 'bag',
      doc: '',
      inputs: [
        { name: 'bag', doc: '', type_: { udt: { name: 'Bag' } } },
        { name: 'status', doc: '', type_: { udt: { name: 'Status' } } },
        { name: 'choice', doc: '', type_: { udt: { name: 'Choice' } } },
        { name: 'any', doc: '', type_: 'val' },
        { name: 'maybe', doc: '', type_: { option: { value_type: 'symbol' } } },
      ],
      outputs: [{ result: { ok_type: { udt: { name: 'Bag' } }, error_type: { udt: { name: 'Failure' } } } }],
    },
  },
]);

const artifact = {
  id: 'art_test',
  types: spec.types,
  requiredProtocol: 25,
  functions: spec.functions,
  constructor: spec.constructor,
} as unknown as PlaygroundArtifact;

function ctx() {
  return typeContext(artifact);
}

const addr = Keypair.random().publicKey();

const bagValue: Typed = {
  type: 'Bag',
  value: {
    requests: {
      type: 'Vec<Request>',
      value: [
        {
          type: 'Request',
          value: {
            amount: { type: 'i128', value: '123456789012345678901234567890' },
            asset: { type: 'address', value: addr },
          },
        },
      ],
    },
    flags: {
      type: 'Map<symbol, bool>',
      value: [
        { key: { type: 'symbol', value: 'zeta' }, value: { type: 'bool', value: true } },
        { key: { type: 'symbol', value: 'alpha' }, value: { type: 'bool', value: false } },
      ],
    },
    maybe: { type: 'Option<u64>', value: { present: false } },
    pair: { type: ' (u32, symbol)'.trim(), value: [{ type: 'u32', value: '7' }, { type: 'symbol', value: 'ok' }] },
    bytes4: { type: 'BytesN<4>', value: '00ff80aa' },
  },
};

test('recursive typed values round-trip vectors, maps, tuples, options, structs, enums, unions, bytes and Val', () => {
  const fn = spec.functions[0]!;
  const nodes = fn.inputs.map((input) => input.type.node!);
  const encodedBag = encodeTypedValue(nodes[0]!, bagValue, ctx());
  const decodedBag = decodeTypedValue(nodes[0]!, encodedBag, ctx());
  assert.equal(decodedBag.type, 'Bag');
  const decoded = decodedBag.value as Record<string, Typed>;
  assert.deepEqual(decoded.maybe, { type: 'Option<u64>', value: { present: false } });
  // Maps sort canonically on the wire; decode preserves that order.
  const flags = decoded.flags as Typed;
  const rows = flags.value as Array<{ key: Typed; value: Typed }>;
  assert.deepEqual(rows.map((row) => row.key.value), ['alpha', 'zeta']);
  // Tuple and BytesN are exact.
  assert.deepEqual(decoded.bytes4, { type: 'BytesN<4>', value: '00ff80aa' });
  assert.deepEqual(decoded.pair, {
    type: '(u32, symbol)',
    value: [{ type: 'u32', value: '7' }, { type: 'symbol', value: 'ok' }],
  });
  // Enum encodes as U32 discriminant and decodes by declared value.
  const status = encodeTypedValue(nodes[1]!, { type: 'Status', value: 'Closed' }, ctx());
  assert.equal(status.toXDR('base64'), xdr.ScVal.scvU32(5).toXDR('base64'));
  assert.deepEqual(decodeTypedValue(nodes[1]!, status, ctx()), { type: 'Status', value: 'Closed' });
  // Union encodes as Vec([Symbol(case), ...payload]).
  const union = encodeTypedValue(
    nodes[2]!,
    {
      type: 'Choice',
      value: {
        case: 'Some',
        values: [
          { type: 'u32', value: '9' },
          {
            type: 'Request',
            value: {
              amount: { type: 'i128', value: '-5' },
              asset: { type: 'address', value: addr },
            },
          },
        ],
      },
    },
    ctx(),
  );
  assert.equal(union.type, 'scvVec');
  const unionBack = decodeTypedValue(nodes[2]!, union, ctx());
  assert.equal((unionBack.value as { case: string }).case, 'Some');
  // Generic Val requires explicit safe type tags and round-trips.
  const val = encodeTypedValue(nodes[3]!, { type: 'val', value: { type: 'i32', value: '-12' } }, ctx());
  assert.deepEqual(decodeTypedValue(nodes[3]!, val, ctx()), {
    type: 'val',
    value: { type: 'i32', value: '-12' },
  });
  // Present option encodes as the inner value; empty option as Void.
  const some = encodeTypedValue(
    nodes[4]!,
    { type: 'Option<symbol>', value: { present: true, value: { type: 'symbol', value: 'yes' } } },
    ctx(),
  );
  assert.equal(some.type, 'scvSymbol');
  assert.deepEqual(decodeTypedValue(nodes[4]!, some, ctx()), {
    type: 'Option<symbol>',
    value: { present: true, value: { type: 'symbol', value: 'yes' } },
  });
  const none = encodeTypedValue(nodes[4]!, { type: 'Option<symbol>', value: { present: false } }, ctx());
  assert.equal(none.type, 'scvVoid');
  // Result success decodes using the Ok type, not a wrapper.
  const resultNode = fn.outputs[0]!.type.node!;
  const resultDecoded = decodeTypedValue(resultNode, encodedBag, ctx());
  assert.equal(resultDecoded.type, 'Bag');
});

test('rejects malformed, out-of-range, duplicate and oversized typed values with paths', () => {
  const fn = spec.functions[0]!;
  const bagNode = fn.inputs[0]!.type.node!;
  const badAmount = structuredClone(bagValue) as Typed;
  ((badAmount.value as Record<string, Typed>).requests!.value as Typed[])[0] = {
    type: 'Request',
    value: {
      amount: { type: 'i128', value: '1'.repeat(40) },
      asset: { type: 'address', value: addr },
    },
  };
  assert.throws(
    () => encodeTypedValue(bagNode, badAmount, ctx(), 'bag'),
    /bag\.requests\[0\]\.amount|outside the i128 range/,
  );
  assert.throws(
    () => encodeTypedValue(bagNode, { type: 'Bag', value: { ...(bagValue.value as object), bytes4: { type: 'BytesN<4>', value: 'abcd' } } }, ctx(), 'bag'),
    /Expected exactly 4 bytes/,
  );
  assert.throws(
    () => encodeTypedValue(bagNode, { type: 'Bag', value: { ...(bagValue.value as object), bytes4: { type: 'BytesN<4>', value: 'zzzz' } } }, ctx(), 'bag'),
    /hexadecimal/,
  );
  const dupMap: Typed = {
    type: 'Map<symbol, bool>',
    value: [
      { key: { type: 'symbol', value: 'x' }, value: { type: 'bool', value: true } },
      { key: { type: 'symbol', value: 'x' }, value: { type: 'bool', value: false } },
    ],
  };
  const boolMapNode = fn.inputs[0]!.type.node!;
  // Use a tiny synthetic artifact for the standalone map node.
  const mapCtx = { ...ctx(), types: typeMapOf([]) };
  assert.throws(
    () => encodeTypedValue({ kind: 'map', key: { kind: 'primitive', name: 'symbol' }, value: { kind: 'primitive', name: 'bool' } }, dupMap, mapCtx),
    /Duplicate map key/,
  );
  assert.throws(
    () => encodeTypedValue({ kind: 'primitive', name: 'u64' }, { type: 'u64', value: '9007199254740993.5' }, ctx()),
    /canonical decimal/,
  );
  assert.throws(
    () => encodeTypedValue({ kind: 'primitive', name: 'u32' }, { type: 'u32', value: '-1' }, ctx()),
    /outside the u32 range/,
  );
  assert.throws(
    () => encodeTypedValue({ kind: 'primitive', name: 'val' }, { type: 'val', value: { type: 'Bag', value: {} } }, ctx()),
    /not a safe supported variant/,
  );
  let deep: Typed = { type: 'i32', value: '1' };
  for (let i = 0; i < 16; i += 1) deep = { type: `Vec<${deep.type}>`, value: [deep] };
  let node: import('./playground-types.js').TypeNode = { kind: 'primitive', name: 'i32' };
  for (let i = 0; i < 16; i += 1) node = { kind: 'vec', element: node };
  assert.throws(() => encodeTypedValue(node, deep, ctx()), /depth/);
  void boolMapNode;
});

test('deployment plans validate order, missing dependencies, cycles and identity collisions', () => {
  const fake = (name: string): PlaygroundArtifact => ({
    id: 'art_' + name.padEnd(64, 'a'),
    fileName: name + '.wasm',
    sha256: name.padEnd(64, 'b'),
    requiredProtocol: 25,
    backendCeiling: 25,
    storedBytesVerified: true,
    deployment: { ready: true },
    functions: [],
    constructor: {
      present: true,
      doc: '',
      signature: '__constructor(other: address)',
      supported: true,
      inputs: [{ name: 'other', doc: '', type: { display: 'address', kind: 'primitive', supported: true, node: { kind: 'primitive', name: 'address' } } }],
    },
    types: [],
    signatures: [],
  } as unknown as PlaygroundArtifact);
  const artifacts: Record<string, PlaygroundArtifact> = { a: fake('a'), b: fake('b') };
  const env = { id: 'env', name: 'env', actors: [{ name: 'Alice', address: Keypair.random().publicKey(), xlm: '1000' }] };
  const env2 = { ...env, actors: [...env.actors, { name: 'Bob', address: Keypair.random().publicKey(), xlm: '1000' }] };
  const setup = (deployments: DeploymentPlan[]): Setup => ({
    environment: env2,
    artifactId: deployments[0]?.artifactId ?? artifacts.a!.id,
    file: 'a.wasm',
    deployer: 'Alice',
    constructorArgs: [],
    deployments,
  });
  const plan = (alias: string, artifactId: string, args: Argument[] = []): DeploymentPlan => ({ alias, artifactId, file: 'x.wasm', deployer: 'Alice', constructorArgs: args });
  const valid = validateDeploymentPlan(
    setup([
      plan('first', artifacts.a!.id, [{ type: 'address', value: PLACEHOLDER }]),
      plan('second', artifacts.b!.id, [{ deploymentRef: 'first' }]),
    ]),
    (id) => Object.values(artifacts).find((a) => a.id === id)!,
  );
  assert.deepEqual(valid.order, ['first', 'second']);
  assert.deepEqual(valid.dependencies.second, ['first']);
  assert.throws(
    () => validateDeploymentPlan(setup([plan('second', artifacts.b!.id, [{ deploymentRef: 'missing' }])]), (id) => Object.values(artifacts).find((a) => a.id === id)!),
    /Missing dependency deployment "missing"/,
  );
  assert.throws(
    () => validateDeploymentPlan(
      setup([
        plan('one', artifacts.a!.id, [{ deploymentRef: 'two' }]),
        plan('two', artifacts.b!.id, [{ deploymentRef: 'one' }]),
      ]),
      (id) => Object.values(artifacts).find((a) => a.id === id)!,
    ),
    /cycle|references .* before it is deployed|deployed later/i,
  );
  assert.throws(
    () => validateDeploymentPlan(plan ? setup([plan('dup', artifacts.a!.id), plan('dup', artifacts.b!.id)]) : setup([]), (id) => Object.values(artifacts).find((a) => a.id === id)!),
    /unique/,
  );
  assert.throws(
    () => validateDeploymentPlan(setup([plan('Bob', artifacts.a!.id)]), (id) => Object.values(artifacts).find((a) => a.id === id)!),
    /collides with an actor/,
  );
  assert.throws(
    () => validateDeploymentPlan(setup([plan('first', artifacts.b!.id, [{ deploymentRef: 'first' }])]), (id) => Object.values(artifacts).find((a) => a.id === id)!),
    /cannot reference itself/,
  );
  assert.equal(deploymentPlans({ environment: env, artifactId: artifacts.a!.id, file: 'a.wasm', deployer: 'Alice', constructorArgs: [] }).length, 1);
});

const PLACEHOLDER = StrKey.encodeContract(Buffer.alloc(32, 1));

test('numeric error codes map to the declared error enum and unknown codes stay raw', () => {
  assert.equal(mapContractError(artifact, { kind: 'udt', name: 'Failure' }, 7), 'Bad');
  assert.equal(mapContractError(artifact, { kind: 'udt', name: 'Failure' }, 9), 'Worse');
  assert.equal(mapContractError(artifact, { kind: 'udt', name: 'Failure' }, 999), undefined);
});

test('dynamic Val results respect scalar, collection and cumulative limits', () => {
  const decode = (sc: xdr.ScVal) => decodeTypedValue({ kind: 'primitive', name: 'val' }, sc, ctx());
  const { scvVec, scvI32, scvString, scvBytes } = xdr.ScVal;
  const item = scvI32(1);
  assert.deepEqual(decode(scvVec([item])).value, { type: 'Vec<Val>', value: [{ type: 'i32', value: '1' }] });
  assert.throws(() => decode(scvString('x'.repeat(4097))), { code: 'RESULT_LIMIT' });
  assert.throws(() => decode(scvBytes(Buffer.alloc(65537))), { code: 'RESULT_LIMIT' });
  assert.throws(() => decode(scvVec(Array(257).fill(item))), { code: 'RESULT_LIMIT' });
  const chunk = scvVec(Array(200).fill(item));
  assert.throws(() => decode(scvVec(Array(20).fill(chunk))), { code: 'RESULT_LIMIT' });
});

test('muxed addresses round trip and remain distinct from ordinary addresses', () => {
  const node = { kind:'primitive', name:'muxed_address' } as const;
  const value = StrKey.encodeMed25519PublicKey(Buffer.alloc(40, 7));
  const arg = {type:'muxed_address', value};
  const sc = encodeTypedValue(node, arg, ctx());
  assert.deepEqual(decodeTypedValue(node, sc, ctx()), arg);
  assert.throws(()=>encodeTypedValue(node, {...arg, value:value.slice(1)}, ctx()));
  assert.throws(()=>encodeTypedValue({kind:'primitive',name:'address'}, {type:'address',value}, ctx()));
  assert.throws(()=>decodeTypedValue(node, xdr.ScVal.scvBool(true), ctx()));
});
