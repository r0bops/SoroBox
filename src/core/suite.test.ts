import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  applySuiteBindings,
  boundaryRows,
  expandSuite,
  parseCsv,
  parseJsonExact,
  parseSuite,
  parseSuiteJson,
  scalarToTyped,
  validateSuite,
} from './suite.js';

const scenarioId = '11111111-1111-4111-8111-111111111111';
const rawSuite = {
  format: 'sorobox-suite',
  version: 1,
  id: 'deposits',
  revision: 1,
  name: 'Deposit boundaries',
  policy: { isolation: 'fresh', parallelism: 1, failFast: false },
  entries: [
    {
      id: 'deposit',
      scenario: { id: scenarioId, revision: 1 },
      bindings: [{ name: 'amount', type: 'i128', stepId: 'deposit', path: ['args', 0] }],
      cases: [
        { id: 'one', values: { amount: '1' }, expect: [{ stepId: 'deposit', outcome: 'applied' }] },
        {
          id: 'zero',
          values: { amount: '0' },
          expect: [{ stepId: 'deposit', outcome: 'rejected', domain: 'contract', code: 2 }],
        },
      ],
    },
  ],
};

const scenario = {
  id: scenarioId,
  version: 1,
  name: 'Deposit and read',
  setup: { artifactId: 'art_' + 'a'.repeat(64), deployments: [{ alias: 'vault', artifactId: 'art_' + 'a'.repeat(64) }] },
  steps: [
    { id: 'deposit', kind: 'apply', fn: 'deposit', actor: 'Alice', deployment: 'vault', args: [{ type: 'i128', value: '100' }] },
    { id: 'balance', kind: 'assert', fn: 'balance', actor: 'Alice', deployment: 'vault', args: [] },
  ],
};

const artifact = {
  functions: [
    { name: 'deposit', inputs: [{ name: 'amount', type: { display: 'i128' } }] },
    { name: 'balance', inputs: [] },
  ],
};

test('suite validates typed bindings, pins and value precedence before execution', () => {
  const suite = parseSuite(rawSuite);
  assert.equal(suite.entries[0]?.cases.length, 2);
  const issues = validateSuite(suite, {
    scenario: (id, revision) => (id === scenarioId && revision === 1 ? scenario : undefined),
    artifact: () => artifact,
  });
  assert.deepEqual(issues, []);
  const expanded = expandSuite(suite);
  assert.deepEqual(expanded.map((item) => `${item.entryId}/${item.caseId}`), ['deposit/one', 'deposit/zero']);
  assert.equal(expanded[0]?.typed.amount?.value, '1');
  const bound = applySuiteBindings(scenario, suite.entries[0]!, expanded[1]!.typed);
  assert.deepEqual((bound.steps[0]!.args as Array<{ value: string }>)[0], { type: 'i128', value: '0' });
  // Original scenario remains unchanged.
  assert.equal((scenario.steps[0]!.args[0] as { value: string }).value, '100');

  const missing = parseSuite({
    ...rawSuite,
    entries: [{ ...rawSuite.entries[0], scenario: { id: scenarioId, revision: 9 } }],
  });
  assert.match(
    validateSuite(missing, {
      scenario: (id, revision) => (id === scenarioId && revision === 1 ? scenario : undefined),
      artifact: () => artifact,
    })[0]?.code ?? '',
    /SCENARIO_PIN_MISSING/,
  );
  const badUnsigned = {
    ...rawSuite,
    entries: [
      {
        ...rawSuite.entries[0],
        bindings: [{ name: 'amount', type: 'u64', stepId: 'deposit', path: ['args', 0] }],
        cases: [{ id: 'negative', values: { amount: '-1' } }],
      },
    ],
  };
  assert.throws(() => parseSuite(badUnsigned), /outside the u64 range/);
  const typed = scalarToTyped('u64', '-1');
  assert.equal(typed.ok, false);
  assert.equal(scalarToTyped('u64', '0').ok, true);
  assert.equal(scalarToTyped('bool', false).ok, true);
  assert.equal(scalarToTyped('i128', '170141183460469231731687303715884105727').ok, true);
  assert.equal(scalarToTyped('i128', '170141183460469231731687303715884105728').ok, false);
});

test('suite rejects duplicate IDs, unknown bindings, cycles via prototype keys and oversized expansion', () => {
  assert.throws(() => parseSuite({ ...rawSuite, format: 'sorobox-suite', entries: [] }), /1–32 entries/);
  assert.throws(
    () =>
      parseSuite({
        ...rawSuite,
        entries: [
          rawSuite.entries[0],
          { ...rawSuite.entries[0], id: 'deposit', scenario: { id: scenarioId, revision: 1 } },
        ],
      }),
    /Duplicate entry id/,
  );
  assert.throws(
    () =>
      parseSuite({
        ...rawSuite,
        entries: [
          {
            ...rawSuite.entries[0],
            cases: [{ id: 'x', values: { unknown: '1' } }],
          },
        ],
      }),
    /unknown binding/,
  );
  assert.throws(
    () =>
      parseSuite({
        ...rawSuite,
        entries: [
          {
            ...rawSuite.entries[0],
            bindings: [{ name: 'amount', type: 'i128', stepId: 'deposit', path: ['args', 0, '__proto__'] }],
          },
        ],
      }),
    /invalid field segment/,
  );
  const many = Array.from({ length: 1001 }, (_, i) => ({ id: `c${i}`, values: { amount: '1' } }));
  assert.throws(() => parseSuite({ ...rawSuite, entries: [{ ...rawSuite.entries[0], cases: many }] }), /1000/);
});

test('JSON parsing preserves exact integer lexemes and rejects unsafe structures', () => {
  const parsed = parseJsonExact('{"big":90071992547409931234567890,"ok":true}') as Record<string, unknown>;
  assert.notEqual(typeof parsed.big, 'number');
  const suite = parseSuiteJson(JSON.stringify(rawSuite).replace('"amount":"1"', '"amount":1'));
  assert.equal(expandSuite(suite)[0]?.typed.amount?.value, '1');
  assert.throws(() => parseJsonExact('{"a":1,"a":2}'), /Duplicate object key/);
  assert.throws(() => parseJsonExact('[1,2'), /offset/);
});

test('CSV import handles quoted fields, CRLF, formula literals and rejects corruption', () => {
  const table = parseCsv('amount,note\r\n1,"hello, ""world"""\r\n-1,=SUM(A1)\r\n');
  assert.deepEqual(table.headers, ['amount', 'note']);
  assert.equal(table.rows[1]?.values[1], '=SUM(A1)');
  assert.equal(table.warnings[0]?.code, 'FORMULA_LIKE_CELL_LITERAL');
  assert.throws(() => parseCsv('a,b\n1\n'), /expected 2/);
  assert.throws(() => parseCsv('a\n"open'), /unterminated/);
  assert.throws(() => parseCsv('a,a\n1,2\n'), /unique/);
  assert.throws(() => parseCsv('a\n' + 'x'.repeat(33 * 1024) + '\n'), /32 KiB/);
});

test('boundary generator is deterministic, deduplicated and bounded', () => {
  const suite = parseSuite(rawSuite);
  const rows = boundaryRows(suite);
  assert.ok(rows.length > 3);
  assert.ok(rows.length < 100);
  assert.deepEqual(
    rows.map((row) => row.id),
    boundaryRows(suite).map((row) => row.id),
  );
  for (const row of rows) assert.equal(scalarToTyped('i128', row.values.amount).ok, true);
  const unsigned = parseSuite({
    ...rawSuite,
    entries: [
      {
        ...rawSuite.entries[0],
        bindings: [{ name: 'amount', type: 'u64', stepId: 'deposit', path: ['args', 0] }],
      },
    ],
  });
  const unsignedRows = boundaryRows(unsigned);
  assert.equal(unsignedRows.some((row) => row.values.amount === '-1'), false);
  assert.equal(scalarToTyped('u64', '-1').ok, false);
});

test('suite setup and teardown lifecycle steps are bounded, sanitized and validated before allocation', () => {
  const withLifecycle = parseSuite({
    ...rawSuite,
    entries: [
      {
        ...rawSuite.entries[0],
        setupSteps: [{ id: 'seed', kind: 'read', actor: 'Alice', fn: 'balance', args: [] }],
        teardownSteps: [{ id: 'cleanup', kind: 'apply', actor: 'Alice', fn: 'reset', args: [] }],
      },
    ],
  });
  assert.equal(withLifecycle.entries[0]?.setupSteps?.[0]?.id, 'seed');
  assert.equal(withLifecycle.entries[0]?.teardownSteps?.[0]?.kind, 'apply');
  const bad = (patch: Record<string, unknown>) => ({
    ...rawSuite,
    entries: [{ ...rawSuite.entries[0], ...patch }],
  });
  assert.throws(
    () => parseSuite(bad({ setupSteps: [{ id: 'x', kind: 'shell', actor: 'Alice', fn: 'rm', args: [] }] })),
    /unsupported kind/i,
  );
  assert.throws(
    () => parseSuite(bad({ setupSteps: [{ id: 'x', kind: 'read', actor: 'Alice', fn: 'get', args: [], url: 'https://evil.example' }] })),
    /unsupported field url/i,
  );
  assert.throws(
    () =>
      parseSuite(
        bad({
          setupSteps: [{ id: 'same', kind: 'read', actor: 'Alice', fn: 'get', args: [] }],
          teardownSteps: [{ id: 'same', kind: 'read', actor: 'Alice', fn: 'get', args: [] }],
        }),
      ),
    /both setup and teardown/i,
  );
  assert.throws(
    () =>
      parseSuite(
        bad({
          setupSteps: Array.from({ length: 11 }, (_, index) => ({
            id: `s${index}`,
            kind: 'read',
            actor: 'Alice',
            fn: 'get',
            args: [],
          })),
        }),
      ),
    /at most 10 steps/i,
  );
  // Lifecycle steps cannot smuggle secret seeds into a suite file.
  assert.throws(
    () =>
      parseSuite(
        bad({
          setupSteps: [{ id: 'leak', kind: 'read', actor: 'Alice', fn: 'get', args: [{ type: 'string', value: 'S' + 'A'.repeat(55) }] }],
        }),
      ),
    /secret keys are forbidden/i,
  );
});
