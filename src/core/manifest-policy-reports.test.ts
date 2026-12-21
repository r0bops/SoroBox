import { reviewSuiteBuild, releaseRecommendation } from './release-review.js';
import { compareReports } from './inspector.js';
import { scenarioFingerprint } from './fixture.js';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import {
  initManifest,
  parseManifest,
  readManifestFile,
  resolveManifestPath,
  validateManifest,
  validateRelativeRepoPath,
} from './manifest.js';
import { evaluateRegressionPolicy, sumRunMetric } from './policy.js';
import {
  attachPolicy,
  createMachineReport,
  parseJUnitCounts,
  parseMachineReport,
  renderTextReport,
  reportFromJob,
  reportFromRun,
  serializeJUnit,
} from './reports.js';
import type { LabRun, Entry, Step } from './lab-types.js';
import type { SuiteJob } from './suite.js';

const sha = (value: Buffer | string) => createHash('sha256').update(value).digest('hex');
const actor = 'GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7';

function entry(step: Step, overrides: Partial<Entry> = {}): Entry {
  return { step, at: new Date().toISOString(), duration: 5, ...overrides };
}

function makeRun(kind: 'base' | 'regressed' | 'zero' = 'base'): LabRun {
  const depositStep: Step = {
    id: 'deposit',
    kind: 'apply',
    actor: 'Alice',
    fn: 'deposit',
    args: [{ type: 'i128', value: '10' }],
  };
  const readStep: Step = { id: 'balance', kind: 'read', actor: 'Alice', fn: 'balance', args: [] };
  const baseEntries: Entry[] = [
    entry(depositStep, {
      receipt: { hash: 'h1', ledger: 10, status: 'success' },
      result: { type: 'i128', value: '10' },
      simulation: { fee: '100', ledger: 10, auth: 0, diagnostics: null, events: 1, resources: { cpuInsns: '1000', memBytes: '200' } },
      storage: [{ key: 'vault', before: '0', after: '10' }],
      evidence: { trace: 'unavailable', target: 'vault' },
    }),
    entry(readStep, {
      result: { type: 'i128', value: '10' },
      simulation: { fee: '50', ledger: 10, auth: 0, diagnostics: null, events: 0, resources: { cpuInsns: '500', memBytes: '100' } },
      evidence: { trace: 'unavailable', target: 'vault' },
    }),
  ];
  const entries = structuredClone(baseEntries);
  if (kind === 'regressed') {
    entries[0]!.simulation!.fee = '160';
    entries[0]!.simulation!.resources!.cpuInsns = '1300';
    entries[0]!.result = { type: 'i128', value: '9' };
    entries[0]!.storage = [{ key: 'vault', before: '0', after: '9' }];
  }
  if (kind === 'zero') {
    entries[0]!.simulation!.fee = '0';
    entries[0]!.simulation!.resources = { cpuInsns: '0', memBytes: '0' };
    entries[1]!.simulation!.fee = '0';
    entries[1]!.simulation!.resources = { cpuInsns: '0', memBytes: '0' };
  }
  return {
    id: 'lab-' + (kind === 'base' ? 'a' : kind === 'regressed' ? 'b' : 'c').repeat(32),
    launchId: 'launch',
    revision: 1,
    name: `Run ${kind}`,
    state: 'passed',
    started: new Date().toISOString(),
    expires: new Date().toISOString(),
    finished: new Date().toISOString(),
    cleanup: 'Complete',
    protocol: 30,
    backend: '0.9.5',
    authorizationMode: 'trusted-local',
    stateMode: 'live-lazy-reads',
    setup: {
      environment: { id: 'env', name: 'Env', actors: [{ name: 'Alice', address: actor, xlm: '1000' }] },
      artifactId: 'art_' + 'a'.repeat(64),
      file: 'vault.wasm',
      deployer: 'Alice',
      constructorArgs: [],
    },
    deployments: [
      {
        id: 'dep',
        alias: 'vault',
        contract: 'CAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7',
        upload: 'u',
        deploy: 'd',
        ledger: 10,
        artifactSha256: 'a'.repeat(64),
        verifiedCodeSha256: 'a'.repeat(64),
      },
    ],
    scenario: {
      id: '11111111-1111-4111-8111-111111111111',
      version: 1,
      name: 'Deposit',
      setup: {
        environment: { id: 'env', name: 'Env', actors: [{ name: 'Alice', address: actor, xlm: '1000' }] },
        artifactId: 'art_' + 'a'.repeat(64),
        file: 'vault.wasm',
        deployer: 'Alice',
        constructorArgs: [],
      },
      steps: [depositStep, readStep],
    },
    entries,
    logs: kind === 'regressed' ? ['⚠ failure <script> & "quotes"'] : ['ok'],
  };
}

test('manifest init never overwrites and validates relative paths, digests and policy units', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sorobox-manifest-'));
  try {
    const created = initManifest(dir, { name: 'demo-repo' });
    assert.equal(created.written, true);
    assert.ok(readFileSync(join(dir, 'sorobox.json'), 'utf8').includes('sorobox-manifest'));
    assert.throws(() => initManifest(dir), /already exists/i);
    const manifestText = readFileSync(join(dir, 'sorobox.json'), 'utf8');
    const parsed = parseManifest(manifestText);
    assert.equal(parsed.name, 'demo-repo');
    assert.deepEqual(validateManifest(dir, parsed).errors, []);
    for (const bad of ['/etc/passwd', '../secret.wasm', 'https://example.com/a.wasm', 'a\\b.wasm', 'artifacts/playground/x.wasm', '.git/config'])
      assert.throws(() => validateRelativeRepoPath(bad, 'path'), /relative|traversal|generated|absolute/i);
    // Missing and mismatched pins fail validation.
    mkdirSync(join(dir, 'contracts'));
    writeFileSync(join(dir, 'contracts/a.wasm'), Buffer.from('abc'));
    const manifest = parseManifest({
      ...parsed,
      contracts: {
        vault: {
          name: 'vault',
          versions: {
            v1: { label: 'v1', artifact: { path: 'contracts/a.wasm', sha256: sha('different') } },
            v2: { label: 'v2', artifact: { path: 'contracts/missing.wasm', sha256: 'b'.repeat(64) } },
          },
        },
      },
      suites: [{ id: 'deposits', path: 'fixtures/deposits.suite.json', sha256: 'c'.repeat(64) }],
      fixtures: [{ id: 'add', path: 'fixtures/add.json', sha256: 'd'.repeat(64) }],
    });
    const report = validateManifest(dir, manifest);
    assert.equal(report.valid, false);
    assert.ok(report.errors.some((item) => item.code === 'DIGEST_MISMATCH'));
    assert.ok(report.errors.some((item) => item.code === 'MISSING_PINNED_FILE'));
    // Symlinks escaping the repository are rejected.
    const outside = mkdtempSync(join(tmpdir(), 'sorobox-outside-'));
    try {
      writeFileSync(join(outside, 'x.wasm'), 'x');
      symlinkSync(join(outside, 'x.wasm'), join(dir, 'contracts/escape.wasm'));
      assert.throws(() => resolveManifestPath(dir, 'contracts/escape.wasm'), /outside|symlink/i);
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
    // Secret keys and future versions are rejected.
    assert.throws(() => parseManifest(manifestText.replace('demo-repo', 'S' + 'A'.repeat(55))), /secret/i);
    assert.throws(() => parseManifest({ ...parsed, version: 7 }), /newer than supported/i);
    // Budgets require explicit correct units and non-negative decimal values.
    assert.throws(
      () => parseManifest({ ...parsed, policy: { version: 1, budgets: { fee: { absolute: '10', unit: 'bytes' } } } }),
      /explicit unit/i,
    );
    assert.throws(
      () => parseManifest({ ...parsed, policy: { version: 1, budgets: { cpuInsns: { percent: '-1', unit: 'instructions' } } } }),
      /non-negative/i,
    );
    const policyManifest = parseManifest({
      ...parsed,
      policy: { version: 1, budgets: { fee: { absolute: '50', percent: '10.5', unit: 'stroops' }, memBytes: { percent: '5', unit: 'bytes' } } },
    });
    assert.equal(policyManifest.policy.budgets?.fee?.absolute, '50');
    const onDisk = readManifestFile(dir, 'sorobox.json').manifest;
    assert.equal(onDisk.format, 'sorobox-manifest');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('regression policy detects new failures, changed outputs, storage, budgets and missing evidence', () => {
  const base = reportFromRun({ run: makeRun('base'), name: 'Baseline' });
  const regressed = reportFromRun({ run: makeRun('regressed'), name: 'Candidate' });
  const policy = evaluateRegressionPolicy(base, regressed, {
    version: 1,
    failOnNewFailures: true,
    budgets: { fee: { absolute: '50', unit: 'stroops' } },
  });
  assert.equal(policy.verdict, 'fail');
  const rules = new Set(policy.violations.map((item) => item.rule));
  assert.ok(rules.has('changed-output'));
  assert.ok(rules.has('storage-change'));
  assert.ok(rules.has('budget-absolute'));
  assert.ok(policy.budgets.some((item) => item.metric === 'fee' && item.absoluteDelta === '60' && item.verdict === 'fail'));
  assert.equal(policy.budgets.find((item) => item.metric === 'fee')?.percent, '40');
  assert.ok(policy.violations.some((item) => item.rule === 'budget-absolute' && item.unit === 'stroops' && /exceeds 50 stroops/.test(item.message)));

  // Explicit allowances let changed outputs/storage pass while budgets still enforce.
  const allowed = evaluateRegressionPolicy(
    base,
    regressed,
    { version: 1, allowChangedOutputs: true, allowStorageChanges: true, allowChangedAssertions: true, allowAuthChanges: true },
  );
  assert.equal(allowed.verdict, 'pass');

  // Percentage budget uses exact rational arithmetic and passes at equality.
  const percentPolicy = { version: 1 as const, allowChangedOutputs: true, allowStorageChanges: true, budgets: { fee: { percent: '40.0001', unit: 'stroops' } } };
  assert.equal(evaluateRegressionPolicy(base, regressed, percentPolicy).verdict, 'pass');
  const exact = evaluateRegressionPolicy(base, regressed, {
    version: 1,
    allowChangedOutputs: true,
    allowStorageChanges: true,
    budgets: { fee: { percent: '40', unit: 'stroops' } },
  });
  assert.equal(exact.verdict, 'pass', 'equality is allowed');
  const breach = evaluateRegressionPolicy(base, regressed, {
    version: 1,
    allowChangedOutputs: true,
    allowStorageChanges: true,
    budgets: { fee: { percent: '39.999', unit: 'stroops' } },
  });
  assert.equal(breach.verdict, 'fail');

  // Zero baseline has no percentage; an explicit absolute budget is required.
  const zero = reportFromRun({ run: makeRun('zero'), name: 'Zero baseline' });
  const zeroPercent = evaluateRegressionPolicy(zero, base, {
    version: 1,
    allowChangedOutputs: true,
    allowStorageChanges: true,
    budgets: { fee: { percent: '10', unit: 'stroops' } },
  });
  assert.equal(zeroPercent.verdict, 'unevaluable');
  assert.equal(zeroPercent.budgets[0]?.percent, null);
  assert.ok(zeroPercent.unevaluable.some((item) => /zero/i.test(item.reason)));
  const zeroAbsolute = evaluateRegressionPolicy(zero, base, {
    version: 1,
    allowChangedOutputs: true,
    allowStorageChanges: true,
    budgets: { fee: { absolute: '150', percent: '1', unit: 'stroops' } },
  });
  assert.equal(zeroAbsolute.verdict, 'pass');
  assert.match(zeroAbsolute.budgets[0]?.note ?? '', /Zero baseline/i);

  // Missing metrics or missing reports are incomplete evidence, never zero.
  const missing = structuredClone(makeRun('base'));
  delete missing.entries[0]!.simulation!.resources!.cpuInsns;
  const missingPolicy = evaluateRegressionPolicy(
    base,
    reportFromRun({ run: missing }),
    { version: 1, allowChangedOutputs: true, allowStorageChanges: true, budgets: { cpuInsns: { absolute: '10', unit: 'instructions' } } },
  );
  assert.equal(missingPolicy.verdict, 'unevaluable');
  assert.ok(missingPolicy.unevaluable.some((item) => item.metric === 'cpuInsns' && /missing/i.test(item.reason)));
  assert.equal(sumRunMetric(missing, 'cpuInsns').value, null);

  // Missing storage evidence on one run cannot imply equality.
  const gap = structuredClone(makeRun('base'));
  delete gap.entries[0]!.storage;
  const gapPolicy = evaluateRegressionPolicy(base, reportFromRun({ run: gap }), { version: 1, allowChangedOutputs: true, allowStorageChanges: true, allowChangedAssertions: true });
  assert.equal(gapPolicy.verdict, 'fail');
  assert.ok(gapPolicy.violations.some((item) => item.rule === 'missing-evidence'));

  // Incomparable profiles are unevaluable.
  const signed = structuredClone(makeRun('base'));
  signed.setup.environment.signed = true;
  signed.authorizationMode = 'verified-signatures';
  const incomparable = evaluateRegressionPolicy(base, reportFromRun({ run: signed }), { version: 1, allowChangedAssertions: true, allowChangedOutputs: true, allowStorageChanges: true, allowAuthChanges: true });
  assert.equal(incomparable.verdict, 'unevaluable');

  const pair = structuredClone(signed);
  pair.authorizationMode = 'two-of-two';
  pair.setup.environment.cosigned = true;
  const report = parseMachineReport(JSON.stringify(reportFromRun({ run: pair })));
  assert.equal(report.profile.authorizationMode, 'two-of-two');
  assert.equal(report.schema.profile, 'private-two-of-two-v1');
  const single = reportFromRun({ run: signed });
  const changed = evaluateRegressionPolicy(single, report, { version: 1 });
  assert.equal(changed.verdict, 'fail');
  assert.ok(changed.violations.some(({ rule }) => rule === 'auth-change'));
  const allowedAuthChange = evaluateRegressionPolicy(single, report, { version: 1, allowAuthChanges: true });
  assert.equal(allowedAuthChange.verdict, 'unevaluable');
  assert.ok(allowedAuthChange.unevaluable.some(({ rule }) => rule === 'incomparable-reports'));

  // Version comparison permits artifact digest set differences.
  const candidateV2 = structuredClone(makeRun('base'));
  candidateV2.deployments![0]!.artifactSha256 = 'b'.repeat(64);
  candidateV2.deployments![0]!.verifiedCodeSha256 = 'b'.repeat(64);
  const versionReports = evaluateRegressionPolicy(base, reportFromRun({ run: candidateV2 }), { version: 1, allowChangedOutputs: true, allowStorageChanges: true }, { versionComparison: true });
  assert.equal(versionReports.verdict, 'pass');
});

test('machine reports serialize sanitized JUnit with one testcase per case and preserve verdicts', () => {
  const base = reportFromRun({ run: makeRun('base'), name: 'Baseline' });
  assert.equal(parseMachineReport(JSON.stringify(base)).verdict, 'passed');
  const job: SuiteJob = {
    id: 'job-1',
    suiteId: 'deposits',
    suiteRevision: 1,
    suiteHash: 'a'.repeat(64),
    requestId: 'req',
    status: 'failed',
    totalCases: 5,
    counts: { passed: 2, failed: 1, invalid: 0, blocked: 1, interrupted: 0, cancelled: 0, skipped: 1 },
    cases: [
      { entryId: 'deposit', caseId: 'one', key: 'deposit/one', state: 'passed', runId: 'lab-1', durationMs: 12, runState: 'passed' },
      { entryId: 'deposit', caseId: 'zero', key: 'deposit/zero', state: 'failed', failureLayer: 'contract_logic', error: 'Expected ZeroAmount, observed NegativeAmount <bad> & "quote"', durationMs: 15 },
      { entryId: 'deposit', caseId: 'hundred', key: 'deposit/hundred', state: 'blocked', error: 'Worker unavailable', durationMs: 2 },
      { entryId: 'deposit', caseId: 'over', key: 'deposit/over', state: 'skipped', skippedReason: 'Fail-fast stopped scheduling' },
      { entryId: 'deposit', caseId: 'neg', key: 'deposit/neg', state: 'skipped', skippedReason: 'Not selected for this run.' },
    ],
    planDigest: 'b'.repeat(64),
    revision: 1,
    startedAt: new Date().toISOString(),
    finishedAt: new Date(Date.now() + 100).toISOString(),
    attempt: 1,
  };
  const suite = {
    format: 'sorobox-suite' as const,
    version: 1 as const,
    id: 'deposits',
    revision: 1,
    name: 'Deposit boundaries',
    policy: { isolation: 'fresh' as const, parallelism: 1 as const, failFast: true },
    entries: [],
  };
  const report = reportFromJob({ job, suite, runs: new Map(), suiteHash: 'a'.repeat(64) });
  assert.equal(report.verdict, 'failed');
  assert.equal(report.suite?.revision, 1);
  assert.equal(report.planHash, 'b'.repeat(64));
  const mono = serializeJUnit(report);
  const counts = parseJUnitCounts(mono);
  assert.equal(counts.tests, 5);
  assert.equal(counts.failures, 1);
  assert.equal(counts.errors, 1);
  assert.equal(counts.skipped, 2);
  assert.ok(mono.includes('&lt;bad&gt; &amp; &quot;quote&quot;'));
  assert.ok(!mono.includes('<bad>'));
  assert.equal(counts.cases.find((item) => item.name === 'zero')?.hasFailure, true);
  assert.equal(counts.cases.find((item) => item.name === 'hundred')?.hasError, true);
  assert.equal(counts.cases.find((item) => item.name === 'over')?.skipped, 'Fail-fast stopped scheduling');
  // Policy failures attach to their case as failure in JUnit and change the verdict.
  const policy = evaluateRegressionPolicy(base, reportFromRun({ run: makeRun('regressed') }), {
    version: 1,
    budgets: { fee: { absolute: '1', unit: 'stroops' } },
  });
  const candidate = attachPolicy(reportFromRun({ run: makeRun('regressed'), name: 'Candidate' }), policy);
  assert.equal(candidate.verdict, 'failed');
  const withPolicy = serializeJUnit(candidate);
  assert.ok(withPolicy.includes('Policy:budget-absolute'));
  assert.ok(parseJUnitCounts(withPolicy).failures >= 1);
  assert.match(renderTextReport(candidate), /Verdict: FAILED/);
  assert.throws(() => parseMachineReport({ format: 'sorobox-report', version: 99 }), /newer than supported/i);
  assert.throws(() => parseMachineReport({ format: 'nope' }), /Unsupported report format/i);
  // Report-level validation preserves evidence completeness fields.
  const created = createMachineReport({
    name: 'Manual',
    cases: [{ key: 'k', state: 'passed', durationMs: 1 }],
    profile: { backend: 'sorobox-fork-private', protocol: 30, signed: false },
    provenance: { synthetic: true, note: 'synthetic fixture' },
  });
  assert.equal(created.verdict, 'passed');
  assert.equal(created.provenance.synthetic, true);
  assert.equal(created.profile.authorizationMode, 'trusted-local');
});

test('CI refuses incomplete comparisons, duplicate keys and changed call identity without budgets', () => {
  const base = reportFromRun({ run: makeRun(), caseKey: 'vault/deposit' });
  const mutations: Array<(report: typeof base) => void> = [
    (r) => { r.cases[0]!.key = 'unrelated'; },
    (r) => { r.cases.push(r.cases[0]!); },
    (r) => { delete r.cases[0]!.report; },
    (r) => { r.cases[0]!.report!.entries = []; },
    (r) => { r.cases[0]!.report!.entries[0]!.step.fn = 'withdraw'; },
    (r) => { r.cases[0]!.report!.entries[0]!.step.kind = 'simulate'; },
    (r) => { r.cases[0]!.report!.entries[0]!.step.deployment = 'another'; },
    (r) => { r.cases[0]!.report!.setup.environment.actors[0]!.address = 'other'; },
    (r) => { r.cases[0]!.report!.entries.reverse(); },
  ];
  for (const mutate of mutations) {
    const candidate = structuredClone(base);
    mutate(candidate);
    const policy = evaluateRegressionPolicy(base, candidate);
    assert.notEqual(policy.verdict, 'pass');
    const marked = attachPolicy(base, policy);
    assert.equal(marked.verdict, 'failed');
    assert.ok(parseJUnitCounts(serializeJUnit(marked)).failures > 0);
  }
  assert.equal(evaluateRegressionPolicy(base, base).verdict, 'pass');
  const larger = structuredClone(base);
  larger.cases.push({ ...base.cases[0]!, key: 'vault/withdraw' });
  assert.equal(evaluateRegressionPolicy(larger, base).verdict, 'unevaluable');
});

test('resolved plans distinguish code, environment, steps and time independently of job ID', () => {
  const original = makeRun().setup;
  const scenario = {
    setup: original, id: 's', version: 1, name: 's', steps: makeRun().entries.map((item) => item.step),
  };
  const fingerprint = scenarioFingerprint(scenario);
  assert.equal(fingerprint, scenarioFingerprint({ ...scenario, metadata: { suiteJobId: 'another' } }));
  for (const mutate of [
    (s: typeof scenario) => { s.setup.artifactId = 'art_' + 'b'.repeat(64); },
    (s: typeof scenario) => { s.setup.environment.actors[0]!.xlm = '77'; },
    (s: typeof scenario) => { s.steps[0]!.fn = 'another'; },
    (s: typeof scenario) => { s.steps[0]!.kind = 'advance'; },
  ]) {
    const next = structuredClone(scenario);
    mutate(next);
    assert.notEqual(fingerprint, scenarioFingerprint(next));
  }
});

test('release checks require successful complete runs and exact offline candidate evidence', () => {
  const base = makeRun();
  base.stateMode = 'captured-observations';
  base.initialClock = { sequence: 10, timestamp: '100' };
  base.origin = { mode: base.stateMode, source: 'capture', fixtureHash: 'c'.repeat(64), liveSourceReachable: false };
  base.transport = { mode: 'offline-fixture', upstreamAttempts: 0, misses: 0, denied: 0 };
  const changed = structuredClone(base);
  assert.equal(releaseRecommendation(base, changed, compareReports(base, changed)).status, 'pass');
  changed.state = 'failed';
  assert.equal(releaseRecommendation(base, changed, compareReports(base, changed)).status, 'hold');
  changed.state = 'passed';
  const pin = { alias: 'vault', sha256: 'b'.repeat(64) };
  changed.deployments![0]!.artifactSha256 = pin.sha256;
  changed.deployments![0]!.verifiedCodeSha256 = pin.sha256;
  const report = (run: LabRun) => ({
    ...reportFromRun({run}), suite: { id: 'deposits', name: 'Deposits', revision: 1, hash: 'a'.repeat(64) },
  });
  const review = () => reviewSuiteBuild(report(base), report(changed), pin).status;
  assert.equal(review(), 'pass');
  changed.entries[1]!.result = { type: 'i128', value: '11' };
  assert.equal(review(), 'review');
  changed.origin!.fixtureHash = 'd'.repeat(64);
  assert.equal(review(), 'blocked');
  changed.origin!.fixtureHash = base.origin.fixtureHash;
  changed.transport!.misses = 1;
  assert.equal(review(), 'blocked');
  changed.transport!.misses = 0;
  changed.deployments![0]!.artifactSha256 = 'e'.repeat(64);
  assert.equal(review(), 'blocked');
});
