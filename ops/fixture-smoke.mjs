#!/usr/bin/env node
// End-to-end reproducibility probe:
// capture a real multi-contract scenario -> replay offline twice in separate
// empty profiles with upstream transport counters -> verify deterministic
// outputs -> verify precise offline misses, corrupt bytes, unsupported versions
// and legacy-scenario boundaries.
import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { canonicalHash, parseFixture, fixtureToProject } from '../dist/core/fixture.js';

const args = process.argv.slice(2);
const flag = (name) => {
  const index = args.indexOf('--' + name);
  return index >= 0 ? args[index + 1] : undefined;
};
const work = mkdtempSync(join(tmpdir(), 'sorobox-fixture-smoke-'));
const evidenceDir = resolve(flag('evidence') ?? 'artifacts/repro');
mkdirSync(evidenceDir, { recursive: true });
const cli = resolve('dist/cli/main.js');

function runCli(argsList, env = {}) {
  const started = Date.now();
  const result = spawnSync(process.execPath, [cli, ...argsList], {
    encoding: 'utf8',
    timeout: 180000,
    env: { ...process.env, ...env },
  });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr, durationMs: Date.now() - started };
}
function parseStdout(result) {
  try {
    return JSON.parse(result.stdout);
  } catch {
    throw Error('CLI stdout was not JSON: ' + result.stdout.slice(0, 300));
  }
}
function deterministicProjection(report) {
  return report.steps.map((step) => ({
    id: step.id,
    deployment: step.deployment ?? null,
    actor: step.actor ?? null,
    method: step.method,
    kind: step.kind,
    result: step.result ?? null,
    error: step.error ?? null,
    errorInfo: step.errorInfo ?? null,
    skipped: Boolean(step.skipped),
    rejected: Boolean(step.rejected),
    expectedErrorMatched: step.expectedErrorMatched ?? null,
  }));
}

try {
  const scenarioPath = flag('scenario') ? resolve(flag('scenario')) : join(work, 'add-sum.json');
  if (!flag('scenario')) {
    const sample = parseFixture(JSON.parse(readFileSync('fixtures/examples/add-sum.fixture.json', 'utf8')));
    const playground = fixtureToProject(sample);
    if (args.includes('--signed')) {
      playground.environments[0].signed = true;
      playground.scenarios[0].setup.environment.signed = true;
    }
    writeFileSync(scenarioPath, JSON.stringify({
      format: 'sorobox', version: 1, name: 'Add and Sum', savedAt: new Date().toISOString(),
      local: { entries: [], metadata: [], scenarios: [], previews: [] }, playground,
    }));
  }
  const fixturePath = flag('fixture') ? resolve(flag('fixture')) : join(work, 'addsum.fixture.json');
  let capture;
  if (!flag('fixture')) {
    console.error('Capturing scenario with real private worker…');
    capture = runCli(['capture', scenarioPath, '--out', fixturePath], {
      SOROBOX_RELAY_TRANSPORT: process.env.SOROBOX_RELAY_TRANSPORT ?? 'host',
    });
    if (capture.status !== 0) {
      console.error(capture.stdout);
      console.error(capture.stderr);
      throw Error('Fixture capture failed with exit ' + capture.status);
    }
  }
  const fixtureRaw = JSON.parse(readFileSync(fixturePath, 'utf8'));
  const fixture = parseFixture(fixtureRaw);
  if (flag('save-capture'))
    writeFileSync(resolve(flag('save-capture')), JSON.stringify(fixture), { flag: 'wx', mode: 0o600 });
  if (fixture.capture.coherentPointInTime === true && fixture.capture.mixedLedger)
    throw Error('Fixture claimed coherence while mixed-ledger.');

  // Two separate empty profiles, two offline replays with the Docker relay
  // transport toggled to prove no upstream egress is used.
  const replayFlags = fixture.setup.environment.signed ? ['--offline', '--rebind-signers'] : ['--offline'];
  if (fixture.setup.environment.signed) {
    const denied = runCli(['run', fixturePath, '--offline']);
    if (!denied.status || parseStdout(denied).error?.code !== 'SIGNER_REBIND_REQUIRED')
      throw Error('Signed replay must require explicit rebinding.');
  }
  const offlineA = runCli(['run', fixturePath, ...replayFlags], { SOROBOX_RELAY_TRANSPORT: 'host' });
  const offlineB = runCli(['run', fixturePath, ...replayFlags], { SOROBOX_RELAY_TRANSPORT: 'docker' });
  if (offlineA.status !== 0) {
    console.error(offlineA.stdout, offlineA.stderr);
    throw Error('Offline replay A failed.');
  }
  if (offlineB.status !== 0) {
    console.error(offlineB.stdout, offlineB.stderr);
    throw Error('Offline replay B failed.');
  }
  const reportA = parseStdout(offlineA);
  const reportB = parseStdout(offlineB);
  for (const [name, report] of [
    ['A', reportA],
    ['B', reportB],
  ]) {
    if (report.state !== 'passed' || report.cleanup !== 'Complete')
      throw Error(`Offline replay ${name} did not pass cleanly.`);
    if (report.transport?.mode !== 'offline-fixture' || report.transport?.upstreamAttempts !== 0)
      throw Error(`Offline replay ${name} did not prove zero upstream attempts.`);
    if (!report.transport?.matched || report.transport.matched <= 0)
      throw Error(`Offline replay ${name} did not record matched offline observations.`);
    if (report.origin?.liveSourceReachable !== false)
      throw Error(`Offline replay ${name} reported a reachable live source.`);
  }
  const reports = [offlineA, offlineB].map((result, i) => {
    const path = join(work, 'report-' + i + '.json');
    writeFileSync(path, result.stdout);
    return path;
  });
  const comparison = runCli(['compare', ...reports]);
  // CLI compare returns 1 for an observed difference. Signed fixture replay
  // explicitly rebinds credentials, so resolved contract addresses must differ.
  const expectedStatus = fixture.setup.environment.signed ? 1 : 0;
  if (comparison.status !== expectedStatus)
    throw Error('CLI comparison exited ' + comparison.status + ': ' + (comparison.stderr || comparison.stdout.slice(0, 800)));
  const comparisonReport = parseStdout(comparison);
  if (fixture.setup.environment.signed) {
    if (!reportA.branch?.rebound || !reportB.branch?.rebound)
      throw Error('Signed replay did not disclose fresh identities.');
    // Fresh actor keys also change the derived deployment addresses. These
    // resolved inputs must remain visible in the comparison.
    const differences = comparisonReport.steps.flatMap((step) => step.differences);
    const onlyReboundInputs = (diff) => {
      if (diff.field !== 'inputs' || !Array.isArray(diff.baseline) || !Array.isArray(diff.branch)) return false;
      const args = fixture.scenario.steps.find(step => step.id === diff.stepId)?.args;
      if (!args || args.length !== diff.baseline.length || args.length !== diff.branch.length) return false;
      return args.every((binding, index) => {
        const a = diff.baseline[index], b = diff.branch[index];
        if (canonicalHash(a) === canonicalHash(b)) return true;
        const pattern = binding.deploymentRef ? /^C[A-Z2-7]{55}$/ : binding.actorRef ? /^G[A-Z2-7]{55}$/ : null;
        return pattern && [a, b].every(value => value?.type === 'address' && pattern.test(value.value));
      });
    };
    if (comparisonReport.summary.matched || !differences.length || !differences.every(onlyReboundInputs))
      throw Error('Unexpected comparison for rebound Add + Sum: ' + comparison.stdout.slice(0, 800));
  } else if (!comparisonReport.summary.matched) {
    throw Error('Offline replay differences: ' + comparison.stdout.slice(0, 800));
  }
  const compared = JSON.stringify(deterministicProjection(reportA)) === JSON.stringify(deterministicProjection(reportB));
  if (!compared) throw Error('Offline replay outputs differ between the two fresh profiles.');
  if (!reportA.steps.some((step) => step.result?.type === 'i32' || step.result?.type === 'u32' || step.result?.type === 'i64' || step.result?.type))
    throw Error('Replay produced no typed outputs.');

  // Structurally valid fixture with a required observation removed: reseal so
  // the manifest hash matches, then verify replay fails closed with a precise key.
  const missingRaw = structuredClone(fixtureRaw);
  const entryObservations = missingRaw.observations.filter((o) => o.kind === 'entry');
  const removed = entryObservations.find((o) => o.entry !== null) ?? entryObservations[0];
  if (!removed) throw Error('Fixture has no entry observations to test an offline miss.');
  missingRaw.observations = missingRaw.observations.filter((o) => o !== removed);
  const oldHash = missingRaw.contentHash;
  const { contentHash: _old, ...missingBody } = missingRaw;
  missingRaw.contentHash = canonicalHash(missingBody);
  if (missingRaw.contentHash === oldHash) throw Error('Fixture body did not change.');
  const missingPath = join(work, 'missing.fixture.json');
  writeFileSync(missingPath, JSON.stringify(missingRaw, null, 2));
  const missing = runCli(['run', missingPath, ...replayFlags]);
  const missingReport = parseStdout(missing);
  if (missing.status === 0) throw Error('Offline replay unexpectedly passed with a missing observation.');
  const missText = JSON.stringify(missingReport);
  if (!/OFFLINE_MISS/.test(missText))
    throw Error('Missing observation did not produce a precise OFFLINE_MISS: ' + missText.slice(0, 400));

  // Corrupt bytes.
  const corruptRaw = structuredClone(fixtureRaw);
  corruptRaw.artifacts[0].wasmBase64 = Buffer.from('corrupted bytes').toString('base64');
  const corruptPath = join(work, 'corrupt.fixture.json');
  writeFileSync(corruptPath, JSON.stringify(corruptRaw, null, 2));
  const corrupt = runCli(['run', corruptPath, '--offline']);
  const corruptReport = parseStdout(corrupt);
  if (corrupt.status === 0 || corruptReport.error?.code !== 'INVALID_FIXTURE')
    throw Error('Corrupt fixture bytes were not rejected with INVALID_FIXTURE.');

  // Unsupported version.
  const versionPath = join(work, 'version.fixture.json');
  writeFileSync(versionPath, JSON.stringify({ ...fixtureRaw, version: 99 }));
  const version = runCli(['run', versionPath, '--offline']);
  const versionReport = parseStdout(version);
  if (version.status === 0 || versionReport.error?.code !== 'UNSUPPORTED_FIXTURE_VERSION')
    throw Error('Unsupported fixture version was not rejected precisely.');

  // Legacy scenario is never silently reinterpreted as a fixture.
  const legacy = runCli(['run', scenarioPath, '--offline']);
  const legacyReport = parseStdout(legacy);
  if (legacy.status === 0 || legacyReport.error?.code !== 'LEGACY_SCENARIO_NOT_FIXTURE')
    throw Error('Legacy scenario was not rejected for --offline.');

  // Actual absence (fixture recorded an authoritative absent key) is preserved.
  const absenceCount = fixture.absentKeys.length;
  const fixtureInspect = parseStdout(runCli(['fixture', 'inspect', fixturePath]));
  if (fixtureInspect.observations.absentKeys !== absenceCount)
    throw Error('Inspect did not preserve authoritative absent keys.');

  const summary = {
    format: 'sorobox-fixture-smoke',
    version: 1,
    signerRebinding: !!reportA.branch?.rebound,
    comparison: comparisonReport.summary,
    fixture: {
      id: fixture.id,
      contentHash: fixture.contentHash,
      observations: fixture.observations.length,
      entryObservations: entryObservations.length,
      absentKeys: absenceCount,
      ledgerRange: fixture.capture.sourceLedgerRange,
      mixedLedger: fixture.capture.mixedLedger,
      coherentPointInTime: fixture.capture.coherentPointInTime,
    },
    replayA: {
      state: reportA.state,
      cleanup: reportA.cleanup,
      transport: reportA.transport,
      steps: reportA.steps.length,
    },
    replayB: {
      state: reportB.state,
      cleanup: reportB.cleanup,
      transport: reportB.transport,
      steps: reportB.steps.length,
    },
    deterministicOutputsMatch: compared,
    offlineMiss: {
      exitCode: missing.status,
      code: 'OFFLINE_MISS',
      message: reportA === missingReport ? '' : missingReport.error ?? missingReport.steps?.find((s) => s.errorInfo?.code)?.errorInfo?.code,
    },
    corruptBytes: { exitCode: corrupt.status, code: corruptReport.error?.code },
    unsupportedVersion: { exitCode: version.status, code: versionReport.error?.code },
    legacyScenarioBoundary: { exitCode: legacy.status, code: legacyReport.error?.code },
    removedObservationKey: String(removed.key).slice(0, 32) + '…',
  };
  const evidencePath = join(evidenceDir, 'fixture-smoke-' + new Date().toISOString().replace(/[:.]/g, '-') + '.json');
  writeFileSync(evidencePath, JSON.stringify(summary, null, 2));
  console.log(JSON.stringify({ evidence: evidencePath, ...summary }, null, 2));
} finally {
  if (!flag('keep')) rmSync(work, { recursive: true, force: true });
  else console.error('Kept work directory ' + work);
}
