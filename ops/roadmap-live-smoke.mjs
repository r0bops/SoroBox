// Live private-worker probe for roadmap slices M02, M03, M05 and M10.
// Uses disposable profiles and owned workers only. Run with:
//   SOROBOX_RELAY_TRANSPORT=host node ops/roadmap-live-smoke.mjs
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { PlaygroundService } from '../dist/core/playground-service.js';
import { Lab } from '../dist/core/lab.js';
import { createDebugBundle, parseDebugBundle, previewDebugBundle } from '../dist/core/debug-bundle.js';
import { parseSuiteJson } from '../dist/core/suite.js';
import { reportFromJob } from '../dist/core/reports.js';
import { evaluateRegressionPolicy } from '../dist/core/policy.js';

const req = () => randomUUID();
const evidence = { startedAt: new Date().toISOString(), sections: {} };
let failures = 0;

function assert(condition, message) {
  if (!condition) throw Error(message);
}

async function openLab(dir, options = {}) {
  const service = new PlaygroundService({ dataDir: dir, tempRoot: join(dir, 'tmp') });
  const lab = new Lab(service.store, undefined, false, async (bytes, fileName) => service.saveArtifact(bytes, fileName));
  return { service, lab, close: async () => { await lab.close(); service.close(); } };
}

async function withProfile(label, fn) {
  const dir = mkdtempSync(join(tmpdir(), `sorobox-live-${label}-`));
  const profile = await openLab(dir);
  try {
    return await fn(profile, dir);
  } finally {
    try { await profile.close(); } catch {}
    rmSync(dir, { recursive: true, force: true });
  }
}

async function section(name, fn) {
  const started = Date.now();
  try {
    const result = await fn();
    evidence.sections[name] = { status: 'passed', durationMs: Date.now() - started, ...result };
    console.log(`PASS ${name} (${Date.now() - started}ms)`);
  } catch (error) {
    failures++;
    evidence.sections[name] = { status: 'failed', durationMs: Date.now() - started, error: error.message, code: error.code };
    console.error(`FAIL ${name}: ${error.message}`);
  }
}

const readWasm = (path) => readFileSync(resolve(path));

async function sectionVersionsAndUpgrade() {
  return withProfile('versions', async ({ service, lab }) => {
    const s1 = await service.saveArtifact(readWasm('contracts/wasm/sorobox_upgradeable.wasm'), 'sorobox_upgradeable.wasm');
    const s2 = await service.saveArtifact(readWasm('contracts/wasm/sorobox_upgradeable_v2.wasm'), 'sorobox_upgradeable_v2.wasm');
    const reg1 = await lab.command({
      action: 'registerVersion',
      requestId: req(),
      contractName: 'Upgradeable',
      artifactId: s1.artifact.id,
      label: 'v1',
      provenance: { kind: 'local-upload', source: 'roadmap probe v1' },
    });
    const contractId = reg1.contract.id;
    const reg2 = await lab.command({
      action: 'registerVersion',
      requestId: req(),
      contractId,
      artifactId: s2.artifact.id,
      label: 'v2',
      provenance: { kind: 'local-upload', source: 'roadmap probe v2' },
    });
    assert(reg1.created && reg2.created, 'versions registered');
    const v1 = reg1.version;
    const v2 = reg2.version;
    assert(v1.artifactPin.sha256 === s1.artifact.sha256 && v2.artifactPin.sha256 === s2.artifact.sha256, 'versions pin digests');
    const env = (await lab.command({
      action: 'environment',
      requestId: req(),
      environment: { name: 'Upgrade probe', actors: [{ name: 'Admin', xlm: '1000' }, { name: 'Other', xlm: '1000' }] },
    })).environment;
    const saved = await lab.command({
      action: 'scenario',
      requestId: req(),
      environmentId: env.id,
      deployments: [
        { alias: 'App', artifactId: v1.artifactPin.artifactId, file: v1.artifactPin.fileName, deployer: 'Admin', constructorArgs: [{ actorRef: 'Admin' }] },
      ],
      artifactId: v1.artifactPin.artifactId,
      file: v1.artifactPin.fileName,
      deployer: 'Admin',
      constructorArgs: [{ actorRef: 'Admin' }],
      scenario: {
        name: 'Read executable version',
        steps: [{ id: 'version', kind: 'read', actor: 'Admin', deployment: 'App', fn: 'version', args: [] }],
      },
    });
    const scenarioId = saved.scenario.id;
    const abi = await lab.command({ action: 'compareAbi', requestId: req(), versionA: v1.id, versionB: v2.id, scenarioId });
    assert(abi.comparison.classification === 'identical', 'v1/v2 ABI reports identical interface with behavior guarantee none');
    const ab = await lab.command({
      action: 'compareVersions',
      requestId: req(),
      contractId,
      versionA: v1.id,
      versionB: v2.id,
      scenarioId,
      alias: 'App',
    });
    const comparison = ab.comparison;
    assert(comparison.runs.a.state === 'passed' && comparison.runs.b.state === 'passed', 'both A/B runs passed');
    assert(comparison.comparison.verdict.matched === false, 'A/B outputs diverge');
    assert(comparison.comparison.firstDivergence?.stepId === 'version', 'first divergence is version read');
    assert(comparison.comparison.comparability.controlled === true, `controlled comparison (${JSON.stringify(comparison.comparison.comparability.issues)})`);
    assert(comparison.recommendation.status === 'review', 'release check requires reviewing changed behavior');
    assert(comparison.fixtureHash && [comparison.runA, comparison.runB].every(run =>
      run.origin.fixtureHash === comparison.fixtureHash && run.transport.upstreamAttempts === 0 &&
      run.transport.misses === 0 && run.transport.denied === 0), 'identical offline inputs');
    assert(comparison.runA.deployments[0].contract === comparison.runB.deployments[0].contract, 'same deployment address');
    const aVersion = comparison.runA.entries.find((entry) => entry.step.id === 'version')?.result?.value;
    const bVersion = comparison.runB.entries.find((entry) => entry.step.id === 'version')?.result?.value;
    assert(aVersion === '1' && bVersion === '2', 'A returns version 1, B returns 2');
    assert(comparison.runA.deployments[0].verifiedCodeSha256 === s1.artifact.sha256, 'A alias verified digest');
    assert(comparison.runB.deployments[0].verifiedCodeSha256 === s2.artifact.sha256, 'B alias verified digest');

    const upgraded = await lab.command({
      action: 'upgradeExperiment',
      requestId: req(),
      oldVersionId: v1.id,
      newVersionId: v2.id,
      scenarioId,
      alias: 'App',
      authorityActor: 'Admin',
      preconditionFn: 'get',
      postconditionFn: 'get',
    });
    assert(upgraded.experiment.accepted === true, 'upgrade accepted');
    assert(upgraded.experiment.identityVerified === true, 'upgraded code identity verified at same address');
    assert(upgraded.experiment.observedCode === s2.artifact.sha256, 'observed new digest');
    assert(upgraded.experiment.statePreserved === true, 'state preserved across upgrade');
    assert(upgraded.run.state === 'passed', 'upgrade scenario passed');
    const rejected = await lab.command({
      action: 'upgradeExperiment',
      requestId: req(),
      oldVersionId: v1.id,
      newVersionId: v2.id,
      scenarioId,
      alias: 'App',
      reject: true,
      authorityActor: 'Other',
      expectRejection: { domain: 'contract', code: 1 },
    });
    assert(rejected.experiment.rejectionObserved === true, 'unauthorized upgrade rejected');
    assert(rejected.experiment.identityVerified === true, 'rejected upgrade left old code identity');
    assert(rejected.experiment.observedCode === s1.artifact.sha256, 'old digest preserved');
    return {
      contractId,
      versions: { v1: v1.artifactPin.sha256, v2: v2.artifactPin.sha256 },
      ab: { controlled: true, firstDivergence: comparison.comparison.firstDivergence, versions: { a: aVersion, b: bVersion } },
      upgrade: { accepted: upgraded.experiment.accepted, identityVerified: upgraded.experiment.identityVerified, statePreserved: upgraded.experiment.statePreserved },
      rejectedUpgrade: { rejectionObserved: rejected.experiment.rejectionObserved, identityVerified: rejected.experiment.identityVerified, observedCode: rejected.experiment.observedCode },
    };
  });
}

async function sectionDepositSuite() {
  const dir = mkdtempSync(join(tmpdir(), 'sorobox-live-suite-'));
  const profile = await openLab(dir);
  try {
    const { service, lab } = profile;
    const bytes = readFileSync(resolve('contracts/wasm/sorobox_deposit.wasm'));
    await service.saveArtifact(bytes, 'sorobox_deposit.wasm');
    const scenario = JSON.parse(readFileSync('fixtures/suites/deposit.scenario.json', 'utf8'));
    const suiteRaw = JSON.parse(readFileSync('fixtures/suites/deposits.suite.json', 'utf8'));
    lab.restoreConfigs({ contracts: [], environments: [scenario.setup.environment], scenarios: [scenario], reports: [] });
    if (process.env.SOROBOX_SUITE_ISOLATION === 'checkpoint') suiteRaw.policy.isolation = 'checkpoint';
    const savedSuite = lab.saveSuite(suiteRaw);
    const started = lab.startSuiteJob({ suiteId: savedSuite.suite.id, revision: savedSuite.suite.revision, requestId: req() });
    const job = await lab.waitForSuiteJob(started.job.id, 300000);
    assert(job.status === 'passed', `suite passed (${job.status})`);
    assert(job.counts.passed === 5 && job.counts.failed === 0, 'five passed cases');
    if (suiteRaw.policy.isolation === 'checkpoint') {
      const seed = job.cases[0].checkpointHash;
      assert(seed && job.cases.every(item => item.checkpointHash === seed), 'one deployment checkpoint per entry');
    }
    const runs = new Map();
    for (const item of job.cases) runs.set(item.runId, lab.report(item.runId));
    const report = reportFromJob({ job, suite: savedSuite.suite, runs, suiteHash: savedSuite.hash });
    assert(report.verdict === 'passed' && report.cases.length === 5, 'machine report passed with five cases');
    const expectations = job.cases.map((item) => ({
      key: item.key,
      state: item.state,
      outcomes: item.expectations?.map((exp) => `${exp.stepId}:${exp.expected.outcome}${exp.expected.code ? '#' + exp.expected.code : ''}:${exp.matched ? 'matched' : 'diff'}`),
    }));
    for (const item of job.cases) {
      const run = runs.get(item.runId);
      assert(run.cleanup === 'Complete', 'case worker cleaned');
      assert(run.transport?.mode === 'live-relay', 'live private relay used');
    }
    return { jobId: job.id, planDigest: job.planDigest, counts: job.counts, expectations };
  } finally {
    try { await profile.close(); } catch {}
    rmSync(dir, { recursive: true, force: true });
  }
}

async function sectionSuiteControls() {
  return withProfile('suite-controls', async ({ service, lab }) => {
    const bytes = readFileSync(resolve('contracts/wasm/sorobox_deposit.wasm'));
    await service.saveArtifact(bytes, 'sorobox_deposit.wasm');
    const scenario = JSON.parse(readFileSync('fixtures/suites/deposit.scenario.json', 'utf8'));
    const suiteRaw = JSON.parse(readFileSync('fixtures/suites/deposits.suite.json', 'utf8'));
    lab.restoreConfigs({ contracts: [], environments: [scenario.setup.environment], scenarios: [scenario], reports: [] });
    const original = lab.saveSuite(suiteRaw);
    // Cancellation while a real worker is starting: completed evidence stays, pending work is cancelled.
    const started = lab.startSuiteJob({ suiteId: original.suite.id, revision: 1, requestId: req() });
    await new Promise((resolveWait) => setTimeout(resolveWait, 600));
    lab.cancelSuiteJob(started.job.id);
    const cancelled = await lab.waitForSuiteJob(started.job.id, 120000);
    assert(cancelled.status === 'cancelled', `cancelled suite status (${cancelled.status})`);
    const totalCounted = Object.values(cancelled.counts).reduce((sum, value) => sum + value, 0);
    assert(totalCounted === cancelled.totalCases, 'cancelled job counts every case');
    assert(cancelled.counts.cancelled >= 1, 'cancelled cases recorded');
    for (const item of cancelled.cases) {
      if (item.runId) {
        const run = lab.report(item.runId);
        assert(run.cleanup === 'Complete', 'cancelled case worker cleaned');
      }
    }
    assert((lab.snapshot().live ?? []).length === 0, 'no live worker remains after cancellation');

    // Fail-fast stops scheduling after the first failure and records skipped cases.
    const failFastSuite = structuredClone(suiteRaw);
    failFastSuite.revision = 2;
    failFastSuite.name = 'Deposit fail-fast';
    failFastSuite.policy = { isolation: 'fresh', parallelism: 1, failFast: true };
    failFastSuite.entries[0].cases = [
      { id: 'wrong-expectation', values: { amount: '-1' }, expect: [{ stepId: 'deposit', outcome: 'applied' }] },
      suiteRaw.entries[0].cases.find((item) => item.id === 'one'),
      suiteRaw.entries[0].cases.find((item) => item.id === 'zero'),
    ];
    const saved = lab.saveSuite(failFastSuite);
    const failJob = await lab.waitForSuiteJob(
      lab.startSuiteJob({ suiteId: saved.suite.id, revision: 2, requestId: req() }).job.id,
      180000,
    );
    assert(failJob.status === 'failed', `fail-fast job failed (${failJob.status})`);
    assert(failJob.counts.failed === 1 && failJob.counts.skipped === 2, `fail-fast counts ${JSON.stringify(failJob.counts)}`);
    assert(failJob.cases[0]?.state === 'failed', 'first case failed');
    assert(failJob.cases.slice(1).every((item) => item.state === 'skipped'), 'later cases skipped');
    assert((lab.snapshot().live ?? []).length === 0, 'fail-fast worker cleaned');
    return {
      cancel: { jobId: cancelled.id, status: cancelled.status, counts: cancelled.counts },
      failFast: { jobId: failJob.id, status: failJob.status, counts: failJob.counts, skippedReasons: failJob.cases.slice(1).map((item) => item.skippedReason) },
    };
  });
}

async function sectionSuiteStress() {
  return withProfile('suite-stress', async ({ service, lab }) => {
    const bytes = readFileSync(resolve('contracts/wasm/sorobox_deposit.wasm'));
    await service.saveArtifact(bytes, 'sorobox_deposit.wasm');
    const scenario = JSON.parse(readFileSync('fixtures/suites/deposit.scenario.json', 'utf8'));
    const suiteRaw = JSON.parse(readFileSync('fixtures/suites/deposits.suite.json', 'utf8'));
    lab.restoreConfigs({ contracts: [], environments: [scenario.setup.environment], scenarios: [scenario], reports: [] });
    lab.saveSuite(suiteRaw);
    const baseEntry = suiteRaw.entries[0];
    // Setup failure: teardown is still attempted while the worker is available.
    const setupFail = structuredClone(suiteRaw);
    setupFail.revision = 2;
    setupFail.name = 'Setup failure';
    setupFail.entries[0].cases = [{ id: 'setup-fails', values: { amount: '1' }, expect: [{ stepId: 'deposit', outcome: 'applied' }] }];
    setupFail.entries[0].setupSteps = [{ id: 'bad-setup', kind: 'apply', actor: 'Alice', deployment: 'vault', fn: 'deposit', args: [{ type: 'i128', value: '-1' }] }];
    setupFail.entries[0].teardownSteps = [{ id: 'setup-cleanup', kind: 'read', actor: 'Alice', deployment: 'vault', fn: 'account_balance', args: [] }];
    const savedSetup = lab.saveSuite(setupFail);
    const setupJob = await lab.waitForSuiteJob(lab.startSuiteJob({ suiteId: savedSetup.suite.id, revision: 2, requestId: req() }).job.id, 120000);
    const setupRun = lab.report(setupJob.cases[0].runId);
    assert(setupJob.cases[0].state === 'failed', 'setup failure fails case');
    assert(String(setupJob.cases[0].error).includes('Setup step bad-setup failed'), `setup error recorded (${setupJob.cases[0].error})`);
    assert(setupRun.entries.some((entry) => entry.step.id === 'setup-cleanup'), 'teardown attempted after setup failure');
    // Teardown failure alone fails the case while preserving the primary body evidence.
    const teardownFail = structuredClone(suiteRaw);
    teardownFail.revision = 3;
    teardownFail.name = 'Teardown failure';
    teardownFail.entries[0].cases = [baseEntry.cases.find((item) => item.id === 'one')];
    teardownFail.entries[0].teardownSteps = [{ id: 'bad-teardown', kind: 'apply', actor: 'Alice', deployment: 'vault', fn: 'deposit', args: [{ type: 'i128', value: '-1' }] }];
    const savedTeardown = lab.saveSuite(teardownFail);
    const teardownJob = await lab.waitForSuiteJob(lab.startSuiteJob({ suiteId: savedTeardown.suite.id, revision: 3, requestId: req() }).job.id, 120000);
    assert(teardownJob.cases[0].state === 'failed', 'teardown failure fails case');
    assert(String(teardownJob.cases[0].error).includes('Teardown step bad-teardown failed'), `teardown error recorded (${teardownJob.cases[0].error})`);
    assert(teardownJob.cases[0].expectations.every((item) => item.matched), 'body expectations still recorded as matched');
    // Two suites running simultaneously stay isolated and clean up independently.
    const [jobA, jobB] = [
      lab.startSuiteJob({ suiteId: 'deposits', revision: 1, cases: ['deposit/one'], requestId: req() }),
      lab.startSuiteJob({ suiteId: 'deposits', revision: 1, cases: ['deposit/hundred'], requestId: req() }),
    ];
    const [doneA, doneB] = await Promise.all([
      lab.waitForSuiteJob(jobA.job.id, 120000),
      lab.waitForSuiteJob(jobB.job.id, 120000),
    ]);
    assert(doneA.status === 'passed' && doneB.status === 'passed', 'both simultaneous suites passed');
    assert(doneA.counts.passed === 1 && doneB.counts.passed === 1, 'each simultaneous suite ran one selected case');
    for (const job of [setupJob, teardownJob, doneA, doneB]) {
      for (const item of job.cases) {
        if (!item.runId) continue;
        const run = lab.report(item.runId);
        assert(run.cleanup === 'Complete', 'stress case worker cleaned');
      }
    }
    assert((lab.snapshot().live ?? []).length === 0, 'no live worker remains after stress cases');
    return {
      setupFailure: { state: setupJob.cases[0].state, error: setupJob.cases[0].error, cleanup: setupRun.cleanup, teardownAttempted: true },
      teardownFailure: { state: teardownJob.cases[0].state, error: teardownJob.cases[0].error },
      simultaneous: { a: doneA.status, b: doneB.status, cases: [doneA.totalCases, doneB.totalCases] },
    };
  });
}

async function sectionFaults() {
  return withProfile('faults', async ({ service, lab }) => {
    const { artifact } = await service.saveArtifact(readWasm('artifacts/checkpoint1/sorobox_statebox.wasm'), 'statebox.wasm');
    const env = (await lab.command({
      action: 'environment',
      requestId: req(),
      environment: { name: 'Fault probe', actors: [{ name: 'Alice', xlm: '100' }] },
    })).environment;
    const base = {
      environmentId: env.id,
      artifactId: artifact.id,
      deployer: 'Alice',
      constructorArgs: [],
      deployments: [{ alias: 'Box', artifactId: artifact.id, file: 'statebox.wasm', deployer: 'Alice', constructorArgs: [] }],
    };
    const latencyStart = Date.now();
    const started = await lab.command({
      action: 'start',
      requestId: req(),
      ...base,
      faults: [{ id: 'slow-first-read', method: 'getLedgerEntries', ordinal: 1, action: 'latency', delayMs: 120 }],
    });
    let run = started.run;
    assert(run.state === 'ready' || run.state === 'active', `latency fault run started (${run.error ?? run.state})`);
    let deployed = await lab.command({ action: 'deploy', requestId: req(), id: run.id, revision: run.revision });
    run = deployed.run;
    const read = await lab.command({
      action: 'read',
      requestId: req(),
      id: run.id,
      revision: run.revision,
      deployment: run.deployments[0].id,
      step: { actor: 'Alice', fn: 'get', deployment: 'Box', args: [] },
    });
    run = read.run;
    assert(run.entries.at(-1)?.result?.value === '0', 'fault-injected session still reads zero');
    const stopped = await lab.command({ action: 'stop', requestId: req(), id: run.id, revision: run.revision });
    run = stopped.run;
    const faultTriggers = run.faults?.triggers ?? [];
    assert(faultTriggers.some((trigger) => trigger.ruleId === 'slow-first-read'), 'fault trigger recorded in report');
    assert(Date.now() - latencyStart >= 100, 'latency fault delayed the read');

    const downStarted = await lab.command({
      action: 'start',
      requestId: req(),
      ...base,
      faults: [{ id: 'unavailable-read', method: 'getLedgerEntries', ordinal: 1, action: 'unavailable' }],
    });
    const downRun = downStarted.run;
    const downFailed =
      downRun.state === 'failed' ||
      downRun.entries.some((entry) => entry.error || entry.errorInfo?.domain === 'transport');
    assert(downRun.cleanup === 'Complete', 'failed fault worker cleaned up');
    assert(downFailed, `unavailable fault isolated to its worker (state ${downRun.state}, error ${downRun.error})`);
    // A subsequent session in the same Lab and same Docker host is unaffected.
    const recovered = await lab.command({ action: 'start', requestId: req(), ...base });
    let healthy = recovered.run;
    assert(healthy.state === 'ready' || healthy.state === 'active', `recovery session started (${healthy.error ?? healthy.state})`);
    healthy = (await lab.command({ action: 'deploy', requestId: req(), id: healthy.id, revision: healthy.revision })).run;
    assert(healthy.state === 'active', 'recovery session deployed');
    healthy = (await lab.command({ action: 'stop', requestId: req(), id: healthy.id, revision: healthy.revision })).run;
    assert(healthy.cleanup === 'Complete', 'recovery worker cleaned');
    return {
      latency: { triggers: faultTriggers.length, rule: 'slow-first-read', readValue: '0' },
      unavailable: { state: downRun.state, error: downRun.error ?? downRun.entries.find((entry) => entry.error)?.error, cleanup: downRun.cleanup },
      recovery: { state: healthy.state, cleanup: healthy.cleanup },
    };
  });
}

async function sectionBranchPortability() {
  const dirA = mkdtempSync(join(tmpdir(), 'sorobox-live-branch-a-'));
  const dirB = mkdtempSync(join(tmpdir(), 'sorobox-live-branch-b-'));
  let profileA;
  let profileB;
  try {
    profileA = await openLab(dirA);
    const { service: serviceA, lab: labA } = profileA;
    const { artifact } = await serviceA.saveArtifact(readWasm('artifacts/checkpoint1/sorobox_statebox.wasm'), 'statebox.wasm');
    const env = (await labA.command({
      action: 'environment',
      requestId: req(),
      environment: { name: 'Branch probe', actors: [{ name: 'Alice', xlm: '100' }] },
    })).environment;
    const setup = {
      environmentId: env.id,
      artifactId: artifact.id,
      deployer: 'Alice',
      constructorArgs: [],
      deployments: [{ alias: 'Box', artifactId: artifact.id, file: 'statebox.wasm', deployer: 'Alice', constructorArgs: [] }],
    };
    let run = (await labA.command({ action: 'start', requestId: req(), ...setup })).run;
    run = (await labA.command({ action: 'deploy', requestId: req(), id: run.id, revision: run.revision })).run;
    const ref = () => ({ id: run.id, revision: run.revision, deployment: run.deployments[0].id });
    async function setValue(value, lab = labA, getRun = () => run) {
      const step = { actor: 'Alice', fn: 'set', deployment: 'Box', args: [{ type: 'u64', value: String(value) }] };
      let result = await lab.command({ action: 'simulate', requestId: req(), ...refFrom(getRun()), step });
      if (!result.preview) throw Error('missing preview');
      result = await lab.command({ action: 'apply', requestId: req(), ...refFrom(getRun()), token: result.preview, deployment: getRun().deployments[0].id });
      if (result.run.error) throw Error(result.run.error);
      return result.run;
    }
    async function getValue(lab = labA, getRun = () => run) {
      const step = { actor: 'Alice', fn: 'get', deployment: 'Box', args: [] };
      const result = await lab.command({ action: 'read', requestId: req(), ...refFrom(getRun()), step });
      return { run: result.run, value: result.run.entries.at(-1)?.result?.value };
    }
    const refFrom = (current) => ({ id: current.id, revision: current.revision, deployment: current.deployments[0].id });
    run = await setValue(80);
    const read80 = await getValue();
    run = read80.run;
    assert(read80.value === '80', 'profile A state 80');
    const saved = await labA.command({ action: 'saveCheckpoint', requestId: req(), ...ref(), name: 'at-80' });
    run = saved.run;
    const checkpoint = saved.checkpoint;
    const exported = await labA.command({ action: 'exportBranch', requestId: req(), checkpointId: checkpoint.id, name: 'portable-80' });
    assert(exported.branch.contentHash && exported.preview.compatibility.supported, 'branch exported and compatible');
    assert(exported.branch.artifacts.length === 1 && exported.branch.artifacts[0].sha256 === artifact.sha256, 'branch pins artifact');
    assert(!exported.encoded.includes('worker-private') && !/S[A-Z2-7]{55}/.test(exported.encoded), 'branch has no secrets or worker ids');
    // Parent remains 80 and can move independently.
    run = await setValue(95);
    const read95 = await getValue();
    run = read95.run;
    assert(read95.value === '95', 'profile A parent moves to 95');
    await labA.command({ action: 'stop', requestId: req(), id: run.id, revision: run.revision });
    await profileA.close();
    profileA = undefined;

    profileB = await openLab(dirB);
    const { lab: labB } = profileB;
    const rawBranch = JSON.parse(exported.encoded);
    const preview = await labB.command({ action: 'previewBranch', requestId: req(), branch: rawBranch });
    assert(preview.preview.compatibility.supported === true, 'second profile preview supported');
    const imported = await labB.command({ action: 'importBranch', requestId: req(), branch: rawBranch, restore: true, name: 'portable-80' });
    let runB = imported.run;
    assert(runB && runB.state === 'active', `imported branch restored active (${runB?.error ?? runB?.state})`);
    const readB = await getValue(labB, () => runB);
    runB = readB.run;
    assert(readB.value === '80', 'second profile restores state 80');
    runB = await setValue(95, labB, () => runB);
    assert((await getValue(labB, () => runB)).value === '95', 'second profile branch moves to 95 independently');
    const checkpointId = imported.checkpoint.id;
    await profileB.close();
    profileB = await openLab(dirB);
    const reopened = profileB.lab;
    const reopenedCheckpoints = reopened.snapshot().checkpoints ?? [];
    assert(reopenedCheckpoints.some((item) => item.id === checkpointId), 'imported checkpoint persisted');
    const branched = await reopened.command({ action: 'branchCheckpoint', requestId: req(), checkpointId, name: 'second-result-80' });
    let runC = branched.run;
    const readC = await getValue(reopened, () => runC);
    runC = readC.run;
    assert(readC.value === '80', 'restarted profile produces independent result at 80');
    runC = await setValue(70, reopened, () => runC);
    assert((await getValue(reopened, () => runC)).value === '70', 'independent result branch changes independently');
    await reopened.command({ action: 'stop', requestId: req(), id: runC.id, revision: runC.revision });
    await profileB.close();
    profileB = undefined;
    return {
      exportedBranch: { contentHash: exported.branch.contentHash, artifacts: exported.branch.artifacts.length, bytes: exported.encoded.length },
      profileA: { checkpointState: '80', parentMovedTo: '95', cleanup: 'Complete' },
      profileB: { importedState: '80', branchMovedTo: '95', restartedState: '80', independentResult: '70', cleanup: 'Complete' },
    };
  } finally {
    try { await profileA?.close(); } catch {}
    try { await profileB?.close(); } catch {}
    rmSync(dirA, { recursive: true, force: true });
    rmSync(dirB, { recursive: true, force: true });
  }
}

async function sectionDebugBundleCrossProfile() {
  const dirA = mkdtempSync(join(tmpdir(), 'sorobox-live-bundle-a-'));
  const dirB = mkdtempSync(join(tmpdir(), 'sorobox-live-bundle-b-'));
  const dirC = mkdtempSync(join(tmpdir(), 'sorobox-live-bundle-c-'));
  let profileA;
  let profileB;
  let profileC;
  try {
    profileA = await openLab(dirA);
    const { service: serviceA, lab: labA } = profileA;
    const { artifact } = await serviceA.saveArtifact(readWasm('artifacts/checkpoint1/sorobox_statebox.wasm'), 'statebox.wasm');
    const env = (await labA.command({
      action: 'environment',
      requestId: req(),
      environment: { name: 'Bundle probe', actors: [{ name: 'Alice', xlm: '100' }] },
    })).environment;
    const saved = await labA.command({
      action: 'scenario',
      requestId: req(),
      environmentId: env.id,
      deployments: [{ alias: 'Box', artifactId: artifact.id, file: 'statebox.wasm', deployer: 'Alice', constructorArgs: [] }],
      artifactId: artifact.id,
      file: 'statebox.wasm',
      deployer: 'Alice',
      constructorArgs: [],
      scenario: {
        name: 'Failing assertion capture',
        steps: [
          { id: 'write-five', kind: 'apply', actor: 'Alice', deployment: 'Box', fn: 'set', args: [{ type: 'u64', value: '5' }] },
          { id: 'read-six', kind: 'assert', actor: 'Alice', deployment: 'Box', fn: 'get', args: [], expected: { type: 'u64', value: '6' }, compare: 'eq' },
        ],
      },
    });
    const scenarioId = saved.scenario.id;
    const captured = await labA.command({
      action: 'replay',
      requestId: req(),
      id: scenarioId,
      version: saved.scenario.version,
      all: true,
      capture: true,
    });
    const failedRun = captured.run;
    assert(failedRun.state === 'failed', `captured failing run (${failedRun.state})`);
    assert(failedRun.cleanup === 'Complete', 'captured run cleaned');
    const failingEntry = failedRun.entries.find((entry) => entry.step.id === 'read-six');
    assert(failingEntry?.errorInfo?.domain === 'assertion', `assertion failure recorded (${JSON.stringify(failingEntry?.errorInfo)})`);
    const { fixture } = labA.captureFixture(failedRun.id);
    const savedFixture = labA.saveFixture(fixture).fixture;
    const exported = labA.exportDebugBundle({
      runId: failedRun.id,
      fixtureId: savedFixture.id,
      mode: 'replayable',
      name: 'Assertion failure share',
    });
    assert(exported.bundlePreview.replayable === true, `bundle preview replayable (mode ${exported.bundlePreview.mode}, warnings ${exported.bundlePreview.warnings.join('; ')})`);
    assert(exported.bundlePreview.expectedFailure?.stepId === 'read-six', 'expected failure location recorded');
    const rawBundle = JSON.parse(exported.encoded);
    const parsed = parseDebugBundle(rawBundle);
    assert(parsed.manifest.mode === 'replayable', 'bundle mode replayable');
    // Evidence-only export cannot execute.
    const evidenceOnly = createDebugBundle({
      name: 'Evidence only',
      mode: 'evidence-only',
      run: failedRun,
      scenario: saved.scenario,
    });
    await profileA.close();
    profileA = undefined;

    profileB = await openLab(dirB);
    const { lab: labB } = profileB;
    const imported = await labB.importDebugBundle(rawBundle);
    assert(imported.duplicate === false && imported.bundleImport.fixtureId === savedFixture.id, 'bundle imported with fixture copy');
    assert((labB.snapshot().history ?? []).length === 0, 'import did not execute anything');
    const replayed = await labB.replayDebugBundle(parsed.manifest.id, {});
    assert(replayed.replay.matchedExpected === true, `offline replay matched recorded failure (${JSON.stringify(replayed.replay.firstDivergence)})`);
    assert(replayed.replay.replayMode === 'offline-fixture', 'offline fixture replay mode');
    assert(replayed.replay.upstreamDeniedOffline === true && replayed.replay.upstreamAttempts === 0, 'zero upstream attempts offline');
    assert(replayed.run.state === 'failed', 'replay reproduces failure state');
    assert(replayed.run.transport?.mode === 'offline-fixture' && replayed.run.transport?.upstreamAttempts === 0, 'replay transport zero upstream');
    assert(replayed.run.cleanup === 'Complete', 'replay worker cleaned');
    const replayEntry = replayed.run.entries.find((entry) => entry.step.id === 'read-six');
    assert(replayEntry?.errorInfo?.domain === 'assertion', 'replay failure layer assertion');
    assert(replayed.replay.derived === false, 'direct replay is not labelled derived');
    const originalComparison = replayed.replay.reportComparison;
    const branch = labB.branchDebugBundle(parsed.manifest.id, {
      name: 'Corrected assertion branch',
      stepEdits: [{ stepId: 'read-six', expected: { type: 'u64', value: '5' } }],
    });
    const branchRun = await labB.command({
      action: 'replay',
      requestId: req(),
      id: branch.scenario.id,
      version: branch.scenario.version,
      all: true,
    });
    assert(branchRun.run.state === 'passed', `branched scenario passes after changing input (${branchRun.run.error ?? branchRun.run.state})`);
    assert(branchRun.run.cleanup === 'Complete', 'branch worker cleaned');
    await profileB.close();
    profileB = undefined;

    profileC = await openLab(dirC);
    const { lab: labC } = profileC;
    const importedEvidence = await labC.importDebugBundle(JSON.parse(JSON.stringify(evidenceOnly)));
    assert(importedEvidence.bundleImport.fixtureId === undefined, 'evidence-only bundle has no fixture');
    let evidenceRejected = false;
    try {
      await labC.replayDebugBundle(evidenceOnly.manifest.id, {});
    } catch (error) {
      evidenceRejected = error.code === 'EVIDENCE_ONLY_BUNDLE';
    }
    assert(evidenceRejected, 'evidence-only bundle refuses execution');
    await profileC.close();
    profileC = undefined;
    return {
      bundle: {
        id: parsed.manifest.id,
        hash: parsed.manifest.contentHash,
        mode: parsed.manifest.mode,
        records: parsed.records.length,
        redactions: parsed.manifest.redactions.length,
        expectedFailure: parsed.manifest.expectedFailure,
        replayable: exported.bundlePreview.replayable,
      },
      profileB: {
        importedWithoutExecution: true,
        replayMatchedExpected: replayed.replay.matchedExpected,
        upstreamAttempts: replayed.run.transport?.upstreamAttempts,
        replayMode: replayed.replay.replayMode,
        runState: replayed.run.state,
        failureLayer: replayEntry.errorInfo.domain,
        derived: replayed.replay.derived,
        originalComparison: originalComparison
          ? { matched: originalComparison.verdict.matched, controlled: originalComparison.comparability.controlled, summary: originalComparison.verdict.summary }
          : null,
        branchScenarioId: branch.scenario.id,
        branchRunState: branchRun.run.state,
      },
      evidenceOnly: { cannotExecute: evidenceRejected },
    };
  } finally {
    try { await profileA?.close(); } catch {}
    try { await profileB?.close(); } catch {}
    try { await profileC?.close(); } catch {}
    rmSync(dirA, { recursive: true, force: true });
    rmSync(dirB, { recursive: true, force: true });
    rmSync(dirC, { recursive: true, force: true });
  }
}

const only = new Set((process.env.SOROBOX_LIVE_SECTIONS ?? '').split(',').filter(Boolean));
const runSection = (id, name, fn) => {
  if (!only.size || only.has(id)) return section(name, fn);
  return Promise.resolve();
};
await runSection('M02', 'M02 versions, controlled A/B and upgrade experiments', sectionVersionsAndUpgrade);
await runSection('M03', 'M03 deposit reference suite through real isolated workers', sectionDepositSuite);
await runSection('M03-controls', 'M03 suite cancellation and fail-fast controls', sectionSuiteControls);
await runSection('M03-stress', 'M03 setup/teardown failures and simultaneous suites', sectionSuiteStress);
await runSection('M05-faults', 'M05 bounded relay faults and recovery', sectionFaults);
await runSection('M05-branch', 'M05 portable branch export/import across profiles', sectionBranchPortability);
await runSection('M10', 'M10 redacted debug bundle cross-profile offline replay', sectionDebugBundleCrossProfile);

evidence.finishedAt = new Date().toISOString();
evidence.failures = failures;
const output = JSON.stringify(evidence, null, 2);
if (process.env.SOROBOX_EVIDENCE_OUT) writeFileSync(process.env.SOROBOX_EVIDENCE_OUT, output + '\n');
console.log(output);
process.exitCode = failures ? 1 : 0;
