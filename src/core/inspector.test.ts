import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildInspector, compareReports, sanitizeText } from './inspector.js';
import type { Entry, LabRun } from './lab-types.js';

const actorAddress = 'GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7';

function entry(overrides: Partial<Entry> & { step: Entry['step'] }): Entry {
  return { at: new Date().toISOString(), duration: 3, ...overrides };
}

function run(entries: Entry[], overrides: Partial<LabRun> = {}): LabRun {
  return {
    id: 'lab-' + 'a'.repeat(32),
    launchId: 'launch',
    revision: 1,
    name: 'Baseline',
    state: 'passed',
    started: new Date().toISOString(),
    expires: new Date().toISOString(),
    setup: {
      environment: { id: 'env', name: 'Env', actors: [{ name: 'Alice', address: actorAddress, xlm: '100' }] },
      artifactId: 'art_' + 'a'.repeat(64),
      file: 'vault.wasm',
      deployer: 'Alice',
      constructorArgs: [],
    },
    deployments: [
      {
        id: 'dep-1',
        alias: 'vault',
        contract: 'CAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7',
        upload: 'u',
        deploy: 'd',
        ledger: 10,
        artifactSha256: 'a'.repeat(64),
        verifiedCodeSha256: 'a'.repeat(64),
      },
    ],
    entries,
    logs: ['log line'],
    protocol: 30,
    backend: '0.9.5',
    authorizationMode: 'trusted-local',
    stateMode: 'live-lazy-reads',
    ...overrides,
  };
}

const readStep = (id = 'balance') => ({ id, kind: 'read' as const, actor: 'Alice', fn: 'balance', args: [] });

test('inspector selects the first failure and marks unavailable nested frames', () => {
  const failing = run([
    entry({ step: readStep('first'), result: { type: 'i128', value: '100' }, evidence: { trace: 'unavailable' } }),
    entry({
      step: { id: 'deposit', kind: 'simulate', actor: 'Alice', fn: 'deposit', args: [{ type: 'i128', value: '1' }] },
      rejected: true,
      expectedErrorMatched: { code: 2, name: 'NegativeAmount' },
      evidence: { trace: 'unavailable' },
    }),
    entry({
      step: { id: 'withdraw', kind: 'apply', actor: 'Alice', fn: 'withdraw', args: [] },
      error: 'contract error 3',
      errorInfo: { domain: 'contract', code: '3', message: 'contract error 3', next: 'Review allowance.' },
      receipt: { hash: 'abc', ledger: 11, status: 'success' },
      storage: [{ key: 'bal', before: '100', after: '99' }],
    }),
  ]);
  const view = buildInspector(failing);
  // Expected rejection passes its assertion, so the first real failure is withdraw.
  assert.equal(view.timeline[1]?.status, 'expected-rejection');
  assert.equal(view.selectedIndex, 2);
  assert.equal(view.timeline[2]?.isFirstFailure, true);
  assert.equal(view.frames.available, false);
  assert.equal(view.frames.nested, false);
  assert.match(view.notices[0] ?? '', /flat ordered timeline/);
  assert.equal(view.selected?.tabs.storage.status, 'reverted');
  assert.equal(view.selected?.recovery, 'Review allowance.');
  assert.equal(sanitizeText('S' + 'A'.repeat(55) + ' api_key=abc123'), '[redacted secret] api_key: [redacted]');
});

test('inspector marks proposed simulation writes, committed receipt writes and missing evidence distinctly', () => {
  const base = run([
    entry({
      step: { id: 'sim', kind: 'simulate', actor: 'Alice', fn: 'deposit', args: [] },
      result: { type: 'bool', value: true },
      storage: [{ key: 'k', before: '0', after: '1' }],
      evidence: { trace: 'unavailable' },
    }),
    entry({
      step: { id: 'write', kind: 'apply', actor: 'Alice', fn: 'deposit', args: [] },
      result: { type: 'bool', value: true },
      receipt: { hash: 'h', ledger: 12, status: 'success' },
      storage: [{ key: 'k', before: '0', after: '1' }],
      evidence: { trace: 'unavailable' },
    }),
    entry({
      step: { id: 'read', kind: 'read', actor: 'Alice', fn: 'balance', args: [] },
      result: { type: 'i128', value: '1' },
      evidence: { trace: 'unavailable' },
    }),
  ]);
  assert.equal(buildInspector(base, 'sim').selected?.tabs.storage.status, 'proposed');
  assert.equal(buildInspector(base, 'write').selected?.tabs.storage.status, 'committed');
  const noStorage = buildInspector(base, 'read').selected!;
  assert.equal(noStorage.tabs.storage.status, 'not-recorded');
  assert.match(noStorage.tabs.storage.note, /not proof/);
  assert.equal(noStorage.tabs.resources.estimates, true);
  assert.equal(noStorage.tabs.resources.fee, null);
  assert.ok(noStorage.completeness.missing.includes('trace'));
});

test('inspector exposes nested frames only with genuine trace provenance', () => {
  const traced = run([
    entry({
      step: readStep(),
      result: { type: 'i128', value: '1' },
      evidence: {
        trace: 'provided',
        frames: [
          { id: 'root', parentId: null, label: 'root', depth: 0 },
          { id: 'child', parentId: 'root', label: 'nested call', depth: 1 },
        ],
      } as Entry['evidence'],
    }),
  ]);
  const view = buildInspector(traced);
  assert.equal(view.frames.available, true);
  assert.equal(view.frames.nested, true);
  assert.equal(view.frames.items.length, 2);
});

test('report comparison aligns stable steps, detects reordered/equal-count payload changes and evidence gaps', () => {
  const stepA = { id: 'deposit', kind: 'simulate' as const, actor: 'Alice', fn: 'deposit', args: [{ type: 'i128', value: '1' }] };
  const stepB = readStep();
  const base = run([
    entry({ step: stepA, args: stepA.args, result: { type: 'i128', value: '99' }, simulation: { fee: '100', ledger: 10, auth: 0, diagnostics: null, events: 2 } }),
    entry({ step: stepB, result: { type: 'i128', value: '99' }, simulation: { fee: '100', ledger: 10, auth: 0, diagnostics: null, events: 2 } }),
  ]);
  const same = structuredClone(base);
  same.id = 'lab-' + 'b'.repeat(32);
  const equal = compareReports(base, same);
  assert.equal(equal.verdict.matched, true);
  assert.equal(equal.aligned.length, 2);

  const changed = structuredClone(base);
  changed.id = 'lab-' + 'c'.repeat(32);
  changed.entries[0]!.simulation!.events = 2; // same count, different payload in result below
  changed.entries[0]!.result = { type: 'i128', value: '100' };
  const diff = compareReports(base, changed);
  assert.equal(diff.verdict.matched, false);
  assert.equal(diff.firstDivergence?.stepId, 'deposit');
  assert.equal(diff.firstDivergence?.field, 'output');
  const fee = diff.metrics.byStep['deposit#1']?.fee;
  assert.ok(fee);

  // Zero baseline emits no percentage.
  const zero = compareReports(
    run([entry({ step: readStep(), result: { type: 'i128', value: '0' }, simulation: { fee: '0', ledger: 1, auth: 0, diagnostics: null } })]),
    run([entry({ step: readStep(), result: { type: 'i128', value: '0' }, simulation: { fee: '5', ledger: 1, auth: 0, diagnostics: null } })]),
  );
  const zeroFee = zero.metrics.byStep['balance#1']?.fee;
  assert.equal(zeroFee?.absolute, '5');
  assert.equal(zeroFee?.percent, null);
  assert.match(zeroFee?.note ?? '', /Zero baseline/);

  // Missing storage evidence on one side cannot imply equality.
  const missing = structuredClone(base);
  missing.entries[0]!.storage = [{ key: 'k', before: '0', after: '1' }];
  const gap = compareReports(base, missing);
  assert.equal(gap.verdict.matched, false);
  assert.ok(gap.verdict.evidenceGaps.some((item) => /storage diff missing/.test(item)));

  // Uncontrolled differences are reported.
  const signed = structuredClone(base);
  signed.setup.environment.signed = true;
  signed.authorizationMode = 'verified-signatures';
  const uncontrolled = compareReports(base, signed);
  assert.equal(uncontrolled.comparability.controlled, false);
  assert.ok(uncontrolled.comparability.issues.some((issue) => issue.code === 'SIGNER_DIFFERENCE'));

  // Reordered steps are flagged rather than treated as identical.
  const reordered = structuredClone(base);
  reordered.entries.reverse();
  const reorder = compareReports(base, reordered);
  assert.ok(reorder.aligned.some((item) => item.status === 'reordered' || item.status === 'changed'));

  // Added and removed steps.
  const added = structuredClone(base);
  added.entries.push(entry({ step: readStep('extra'), result: { type: 'i128', value: '1' } }));
  const addResult = compareReports(base, added);
  assert.ok(addResult.aligned.some((item) => item.status === 'only-branch'));
});

test('inspector scopes host calls to the selected step and rejects incomplete trees', () => {
  const input = run([
    entry({ step: readStep('first'), evidence: {
      trace: 'provided', frames: [{ id: 'call', label: 'vault.balance', depth: 0 }],
    } }),
    entry({ step: readStep('second'), evidence: { trace: 'unavailable', traceReason: 'No matching return' },
      debug: [{ label: 'Event 1', decoded: 'first event' }, { label: 'Event 2', decoded: 'second event' }] }),
    entry({ step: readStep('third'), evidence: {
      trace: 'provided', frames: [{ id: 'orphan', parentId: 'call', label: 'bad', depth: 1 }],
    } }),
  ]);
  assert.equal(buildInspector(input, 'first').frames.items.length, 1);
  const second = buildInspector(input, 'second');
  assert.equal(second.frames.reason, 'No matching return');
  assert.deepEqual(second.frames.items, []);
  assert.deepEqual(second.selected?.tabs.events.map(item => item.decoded), ['first event', 'second event']);
  assert.equal(buildInspector(input, 'third').frames.available, false);
});

test('comparison distinguishes reordered events, signers and initial timestamps', () => {
  const base = run([entry({step: readStep(), debug: [
    { label: 'Event 1', decoded: 'event', raw: 'first' },
    { label: 'Event 2', decoded: 'event', raw: 'second' },
  ]})], { initialClock: { sequence: 1, timestamp: '100' } });
  const changed = structuredClone(base);
  changed.entries[0]!.debug!.reverse();
  assert.equal(compareReports(base, changed).firstDivergence?.field, 'eventPayloads');
  changed.entries[0]!.step.signers = ['co'];
  assert.equal(compareReports(base, changed).firstDivergence?.field, 'signers');
  changed.initialClock!.timestamp = '101';
  assert.equal(compareReports(base, changed).comparability.controlled, false);
});

test('inspector reads authorization previews, complete event hashes and recorded storage lifetimes', () => {
  const base = run([entry({
    step: readStep(),
    evidence: { eventStreamSha256: 'f'.repeat(64) },
    debug: [{ label: 'Requested authorization', decoded: 'authorize transfer' }],
    storage: [{ key: 'balance', before: 'Absent', after: 'value\nSHA-256 ' + 'c'.repeat(64) + ' · Live through 81' }],
  })], { stateMode: 'captured-observations' });
  const view = buildInspector(base);
  assert.equal(view.selected?.tabs.authorizations[0]?.entries[0], 'authorize transfer');
  assert.equal(view.selected?.tabs.ttl[0]?.liveUntilLedgerSeq, 81);
  const other = structuredClone(base);
  other.entries[0]!.evidence!.eventStreamSha256 = 'e'.repeat(64);
  other.entries[0]!.storage![0]!.after = base.entries[0]!.storage![0]!.after.replace('through 81', 'through 82');
  const fields = compareReports(base, other).aligned[0]!.differences.map(item => item.field);
  assert.deepEqual(fields, ['eventPayloads', 'storageLifetime']);
});
