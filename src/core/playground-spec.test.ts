import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PlaygroundError } from './playground-errors.js';
import { normalizeContractSpec } from './playground-spec.js';
import { PLAYGROUND_MAX_SPEC_ENTRIES } from './playground-types.js';

const stateboxInterface = [
  {
    function_v0: {
      doc: '',
      name: 'add',
      inputs: [{ doc: '', name: 'delta', type_: 'u64' }],
      outputs: ['u64'],
    },
  },
  {
    function_v0: {
      doc: '',
      name: 'get',
      inputs: [],
      outputs: ['u64'],
    },
  },
  {
    function_v0: {
      doc: '',
      name: 'set',
      inputs: [{ doc: '', name: 'value', type_: 'u64' }],
      outputs: [],
    },
  },
];

function invalidMessage(fn: () => unknown): string {
  try {
    fn();
    assert.fail('expected PlaygroundError');
  } catch (error) {
    assert.ok(error instanceof PlaygroundError);
    assert.equal(error.code, 'INVALID_ARTIFACT');
    assert.equal(error.status, 422);
    return error.message;
  }
}

test('normalizes Statebox callable functions and typed signatures', () => {
  const spec = normalizeContractSpec(stateboxInterface);
  assert.deepEqual(
    spec.functions.map((fn) => fn.signature),
    ['add(delta: u64) -> u64', 'get() -> u64', 'set(value: u64) -> void'],
  );
  assert.equal(spec.constructor.present, false);
  assert.equal(spec.constructor.supported, true);
  assert.equal(spec.status, 'ready');
  assert.deepEqual(spec.deployment, { ready: true });
  assert.deepEqual(spec.signatures, ['add(delta: u64) -> u64', 'get() -> u64', 'set(value: u64) -> void']);
  assert.ok(spec.functions.every((fn) => fn.callable));
  assert.deepEqual(
    spec.functions[2]?.inputs.map((input) => [input.name, input.type.display]),
    [['value', 'u64']],
  );
  assert.deepEqual(spec.functions[2]?.outputs, []);
});

test('keeps constructors separate and blocks deployment for unsupported constructors', () => {
  const spec = normalizeContractSpec([
    {
      function_v0: {
        doc: 'Builds the contract.',
        name: '__constructor',
        inputs: [{ doc: '', name: 'seed', type_: 'muxed_address' }],
        outputs: [],
      },
    },
    {
      function_v0: {
        doc: '',
        name: 'ping',
        inputs: [],
        outputs: ['u32'],
      },
    },
  ]);
  assert.equal(spec.constructor.present, true);
  assert.equal(spec.constructor.supported, false);
  assert.equal(spec.constructor.signature, '__constructor(seed: muxed_address)');
  assert.match(spec.constructor.reason ?? '', /deployment is blocked/);
  assert.equal(spec.status, 'unsupported_signature');
  assert.equal(spec.deployment.ready, false);
  assert.equal(spec.functions.length, 1);
  assert.deepEqual(
    spec.functions.map((fn) => fn.name),
    ['ping'],
  );
  assert.deepEqual(spec.signatures, ['__constructor(seed: muxed_address)', 'ping() -> u32']);
});

test('retains referenced type definitions and disables unsupported signatures with reasons', () => {
  const spec = normalizeContractSpec([
    {
      udt_struct_v0: {
        doc: 'A note record.',
        lib: '',
        name: 'Note',
        fields: [
          { doc: '', name: 'count', type_: 'u32' },
          { doc: '', name: 'owner', type_: 'address' },
        ],
      },
    },
    {
      udt_enum_v0: {
        doc: '',
        lib: '',
        name: 'Mode',
        cases: [
          { doc: '', name: 'Fast', value: 0 },
          { doc: '', name: 'Safe', value: 1 },
        ],
      },
    },
    {
      udt_error_enum_v0: {
        doc: '',
        lib: '',
        name: 'Failure',
        cases: [{ doc: '', name: 'Bad', value: 1 }],
      },
    },
    {
      function_v0: {
        doc: 'Adds a note.',
        name: 'note',
        inputs: [
          { doc: '', name: 'mode', type_: { udt: { name: 'Mode' } } },
          { doc: '', name: 'note', type_: { udt: { name: 'Note' } } },
        ],
        outputs: [{ udt: { name: 'Note' } }],
      },
    },
    {
      function_v0: {
        doc: '',
        name: 'echo',
        inputs: [{ doc: '', name: 'data', type_: 'bytes' }],
        outputs: ['bytes'],
      },
    },
    {
      function_v0: {
        doc: '',
        name: 'ping',
        inputs: [],
        outputs: ['u32'],
      },
    },
  ]);
  assert.equal(spec.status, 'ready');
  assert.equal(spec.deployment.ready, true);
  assert.deepEqual(
    spec.types.map((type) => [type.kind, type.name]),
    [
      ['struct', 'Note'],
      ['enum', 'Mode'],
      ['error_enum', 'Failure'],
    ],
  );
  assert.equal(spec.types[0]?.signature, 'struct Note { count: u32; owner: address }');
  assert.equal(spec.types[1]?.signature, 'enum Mode { Fast = 0, Safe = 1 }');
  const note = spec.functions.find((fn) => fn.name === 'note');
  assert.equal(note?.callable, true);
  assert.equal(note?.signature, 'note(mode: Mode, note: Note) -> Note');
  const echo = spec.functions.find((fn) => fn.name === 'echo');
  assert.equal(echo?.callable, true);
  assert.equal(echo?.signature, 'echo(data: bytes) -> bytes');
  const ping = spec.functions.find((fn) => fn.name === 'ping');
  assert.equal(ping?.callable, true);
});

test('bounds and rejects malformed, conflicting or unreasonable specs', () => {
  assert.match(
    invalidMessage(() => normalizeContractSpec({})),
    /JSON array/,
  );
  assert.match(
    invalidMessage(() => normalizeContractSpec([])),
    /missing/,
  );
  assert.match(
    invalidMessage(() =>
      normalizeContractSpec([
        { function_v0: { name: 'a', inputs: [], outputs: [] } },
        { function_v0: { name: 'a', inputs: [], outputs: [] } },
      ]),
    ),
    /conflicting entries for "a"/,
  );
  assert.match(
    invalidMessage(() =>
      normalizeContractSpec([
        {
          function_v0: {
            name: 'bad',
            inputs: [{ name: 'x', type_: { udt: { name: 'Missing' } } }],
            outputs: [],
          },
        },
      ]),
    ),
    /undefined type "Missing"/,
  );
  assert.match(
    invalidMessage(() =>
      normalizeContractSpec([
        { function_v0: { name: 'bad', inputs: [{ name: 'x', type_: { wat: {} } }], outputs: [] } },
      ]),
    ),
    /unsupported type shape/,
  );
  assert.match(
    invalidMessage(() =>
      normalizeContractSpec(
        Array.from({ length: PLAYGROUND_MAX_SPEC_ENTRIES + 1 }, () => ({ event_v0: {} })),
      ),
    ),
    /more than 200 entries/,
  );
  let deeplyNested: unknown = 'u32';
  for (let i = 0; i < 10; i += 1) deeplyNested = { vec: { element_type: deeplyNested } };
  assert.match(
    invalidMessage(() =>
      normalizeContractSpec([
        { function_v0: { name: 'bad', inputs: [{ name: 'x', type_: deeplyNested }], outputs: [] } },
      ]),
    ),
    /nesting exceeds/,
  );
  assert.match(
    invalidMessage(() =>
      normalizeContractSpec([
        {
          function_v0: {
            name: 'bad',
            inputs: [{ name: 'x', type_: { tuple: { value_types: 'nope' } } }],
            outputs: [],
          },
        },
      ]),
    ),
    /tuple type is malformed/,
  );
});

test('treats names and documentation as bounded untrusted text', () => {
  const spec = normalizeContractSpec([
    {
      function_v0: {
        doc: `  Read\u0000s value\n${'x'.repeat(2500)}  `,
        name: 'read_value',
        inputs: [],
        outputs: ['u64'],
      },
    },
  ]);
  const fn = spec.functions[0]!;
  assert.equal(fn.name, 'read_value');
  assert.ok(fn.doc.length <= 2001);
  assert.ok(!fn.doc.includes('\u0000'));
  assert.match(fn.doc, /Read s value/);
});

test('fixed-width byte signatures retain their distinct lengths', () => {
  const sizes = [16, 32].map((n) => ({ name: 'arg' + n, type_: { bytes_n: { n } } }));
  const entry = { function_v0: { name: 'sizes', inputs: sizes, outputs: [sizes[1]!.type_] } };
  const spec = normalizeContractSpec([entry]);
  assert.equal(spec.signatures[0], 'sizes(arg16: BytesN<16>, arg32: BytesN<32>) -> BytesN<32>');
  assert.equal(spec.functions[0]?.callable, true);
  sizes[0]!.type_.bytes_n.n = -1;
  assert.throws(() => normalizeContractSpec([entry]));
});

test('bounds expanded editor shapes while keeping ordinary methods available', () => {
  const node = { udt: { name: 'Node' } };
  const spec = normalizeContractSpec([
    { udt_struct_v0: { name: 'Node', doc: '', lib: '', fields: [{ doc: '', name: 'next', type_: node }] } },
    { function_v0: { name: 'recursive', inputs: [{ name: 'arg', type_: node }], outputs: [] } },
    { function_v0: { name: 'large', inputs: [{ name: 'arg', type_: { bytes_n: { n: 65537 } } }], outputs: [] } },
    stateboxInterface[1],
  ]);
  assert.deepEqual(spec.functions.map(fn => fn.callable), [false, false, true]);
});
