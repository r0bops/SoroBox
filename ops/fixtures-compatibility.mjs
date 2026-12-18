// Stage 3 compatibility runner. Uses the shared production inspection and
// private lab implementation; test plans live in declarative case files.
import { verifyFile, prerequisites, matchesInterface, missingPrerequisites } from './fixtures/integrity.mjs';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';

const ROOT = resolve(process.cwd());
const MANIFEST_PATH = join(ROOT, 'docs/stage-3/fixtures.json');
const manifest = JSON.parse(readFileSync(MANIFEST_PATH, 'utf8'));
const expected = JSON.parse(readFileSync(join(ROOT, 'docs/stage-3/expected-interfaces.json')));
const dependencies = JSON.parse(readFileSync(join(ROOT, 'docs/stage-3/dependencies.json'))).dependencies;

function argValue(args, name, fallback) {
  const index = args.indexOf(name);
  if (index >= 0 && args[index + 1]) return args[index + 1];
  return fallback;
}

const args = process.argv.slice(2);
const inspectOnly = args.includes('--inspect');
const round = argValue(args, '--round');
const idFilter = argValue(args, '--id');
const ids = Object.keys(expected);
if (
  ids.length !== 27 ||
  manifest.fixtures.length !== ids.length ||
  ids.some((id) => !manifest.fixtures.some((item) => item.id === id))
)
  throw new Error('Incomplete fixture manifest');
if (
  (args.includes('--id') && (!idFilter || idFilter.split(',').some((id) => !ids.includes(id)))) ||
  (args.includes('--round') &&
    (!round || !ids.some((id) => id.toLowerCase().startsWith(round.toLowerCase())))) ||
  (round && idFilter)
)
  throw new Error('Choose valid fixture IDs or one round');
// Each case can have both an interactive worker and a fresh replay.
const concurrency = Number(argValue(args, '--concurrency', '1'));
if (![1, 2].includes(concurrency)) throw new Error('Choose one or two concurrent cases');
const cancellation = new AbortController();
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => {
    cancellation.abort();
    process.exitCode = 1;
    console.error('Stopping compatibility run and cleaning up private workers.');
  });
}
const startedAt = new Date().toISOString();
const runId = startedAt.replace(/[:.]/g, '-') + '-' + Math.random().toString(16).slice(2, 8);
const outDir = join(ROOT, 'artifacts/compatibility', runId);
const dataRoot = mkdtempSync(join(tmpdir(), 'sorobox-compat-'));
mkdirSync(outDir, { recursive: true });

function safeSlug(id) {
  if (!/^[A-Za-z0-9_-]+$/.test(id)) throw new Error(`invalid case id ${id}`);
  return id;
}

function gitHead() {
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim();
  } catch {
    return 'unknown';
  }
}

function toolVersion(bin, args) {
  try {
    return execFileSync(bin, args, { cwd: ROOT, encoding: 'utf8', timeout: 10000 }).trim().split('\n')[0];
  } catch {
    return 'unavailable';
  }
}

function analyzeArtifact(artifact) {
  if (!artifact) return null;
  const functions = artifact.functions ?? [];
  const callable = functions.filter((fn) => fn.callable);
  const unsupported = functions.filter((fn) => !fn.callable);
  const reasons = {};
  for (const fn of unsupported) {
    const reason = fn.unsupportedReason ?? 'unsupported';
    reasons[reason] = (reasons[reason] ?? 0) + 1;
  }
  return {
    id: artifact.id,
    fileName: artifact.fileName,
    sha256: artifact.sha256,
    requiredProtocol: artifact.requiredProtocol,
    backendCeiling: artifact.backendCeiling,
    status: artifact.status,
    deploymentEligible: artifact.deployment.ready === true,
    deploymentReason: artifact.deployment.reason ?? null,
    constructor: {
      present: artifact.constructor?.present ?? false,
      supported: artifact.constructor?.supported ?? true,
      signature: artifact.constructor?.signature ?? '',
    },
    functions: functions.length,
    callable: callable.length,
    callableNames: callable.map((fn) => fn.name),
    unsupportedNames: unsupported.map((fn) => fn.name),
    unsupportedReasons: reasons,
    signatures: artifact.signatures,
    hostCallbacks: artifact.hostCallbacks ?? [],
  };
}

function compareBaseline(current, baseline, item) {
  const checks = [];
  if (item.id === '07e') {
    if (current?.accepted) {
      checks.push({
        check: 'defined_builtin_context',
        status: 'PASS',
        expected: 'known SDK built-in Context resolved for Protocol 23',
        observed: 'accepted with host callback',
        note: 'Resolved from pinned soroban-sdk 25.3.2 auth::Context semantics; __check_auth is not an ordinary callable method',
      });
      if ((current.hostCallbacks ?? []).includes('__check_auth')) {
        checks.push({
          check: 'host_callback_hidden',
          status: 'PASS',
          expected: '__check_auth hidden',
          observed: 'hostCallbacks=[' + current.hostCallbacks.join(',') + ']',
        });
      } else {
        checks.push({
          check: 'host_callback_hidden',
          status: 'FAIL',
          expected: '__check_auth hidden',
          observed: JSON.stringify(current.hostCallbacks ?? []),
        });
      }
    } else {
      checks.push({
        check: 'rejection_baseline',
        status: 'FAIL',
        expected: 'accepted after verified Context built-in',
        observed: current?.rejectionCode ?? current?.reason,
      });
    }
  } else if (item.baseline.accepted) {
    if (!current?.accepted)
      checks.push({
        check: 'accepted',
        status: current?.rejectionCode === 'UNSUPPORTED_PROTOCOL' ? 'BLOCKED' : 'FAIL',
        expected: true,
        observed: false,
        reason: current?.reason,
      });
  } else if (current?.accepted) {
    checks.push({
      check: 'accepted',
      status: 'FAIL',
      expected: false,
      observed: true,
      reason: 'baseline expected rejection, but upload was accepted',
    });
  } else if (item.id === 'SB2') {
    checks.push({
      check: 'rejected_protocol_28_on_25',
      status: current?.rejectionCode === 'UNSUPPORTED_PROTOCOL' ? 'EXPECTED_REJECTION' : 'FAIL',
      expected: 'UNSUPPORTED_PROTOCOL',
      observed: current?.rejectionCode ?? current?.reason,
    });
  } else {
    const ok = current?.rejectionCode === 'UNSUPPORTED_PROTOCOL';
    const newerProtocol = item.requiredProtocol > manifest.baselineProtocol;
    checks.push({
      check: newerProtocol ? 'protocol_rejection_on_25' : 'rejection_baseline',
      status: ok ? 'EXPECTED_REJECTION' : 'FAIL',
      expected: 'UNSUPPORTED_PROTOCOL',
      observed: current?.rejectionCode ?? current?.reason,
    });
  }
  return checks;
}

function writeReports(state) {
  const jsonPath = join(outDir, 'report.json');
  const mdPath = join(outDir, 'report.md');
  writeFileSync(jsonPath, JSON.stringify(state, null, 2) + '\n');
  const allChecks = state.fixtures.flatMap((row) => row.checks.map((check) => ({ id: row.id, ...check })));
  const counts = {};
  for (const check of allChecks) counts[check.status] = (counts[check.status] ?? 0) + 1;
  const lines = [
    `# SoroBox Stage 3 compatibility report · ${state.runId}`,
    '',
    `- Commit: \`${state.commit}\``,
    `- Mode: ${state.mode}`,
    `- Generated: ${state.startedAt}`,
    `- Backend ceiling: Protocol ${state.backendCeiling}`,
    `- Authorization mode: ${state.authorization}`,
    `- Tooling: Node ${state.tools.node} · npm ${state.tools.npm} · Stellar CLI ${state.tools.stellar} · Fork ${state.tools.fork}`,
    '',
    state.inspectOnly
      ? '> Inspection-only run: no contract was deployed or executed. It provides no runtime execution evidence.'
      : '> Execution run: private worker evidence is recorded per fixture under `evidence/`.',
    '',
    '## Summary',
    '',
    `- Fixtures in manifest: ${state.fixtures.length}`,
    `- Unique digests: ${new Set(state.fixtures.map((f) => f.sha256)).size}`,
    `- Accepted (this run): ${state.summary.accepted} (baseline ${state.baseline.accepted})`,
    `- Deployment eligible: ${state.summary.deploymentEligible} (baseline ${state.baseline.deploymentEligible})`,
    `- Eligible with >=1 callable function: ${state.summary.atLeastOneCallable} (baseline ${state.baseline.atLeastOneCallable})`,
    `- Eligible with all ordinary signatures supported: ${state.summary.allCallable} (baseline ${state.baseline.allCallable})`,
    `- Supported ordinary signatures among accepted files: ${state.summary.callable} / ${state.summary.functions} (baseline ${state.baseline.callable} / ${state.baseline.functions})`,
    `- Check statuses: ${
      Object.entries(counts)
        .map(([k, v]) => `${k} ${v}`)
        .join(' · ') || 'none'
    }`,
    state.inspectOnly
      ? '- Inspection only. No execution evidence.'
      : `- Runtime checks passed, excluding inspection and cleanup: ${state.runtime.passed} / ${state.runtime.checks}`,
    `- Cleanup: ${state.cleanup}`,
    '',
    '| ID | Protocol | Accepted | Deploy eligible | Functions | Callable | Statuses |',
    '| --- | ---: | --- | --- | ---: | ---: | --- |',
    ...state.fixtures.map((row) => {
      const statuses = row.checks.map((c) => `${c.phase}:${c.name}=${c.status}`).join('<br>');
      return `| ${row.id} | ${row.requiredProtocol} | ${row.current?.accepted ?? false} | ${row.current?.deploymentEligible ?? false} | ${row.current?.functions ?? '—'} | ${row.current?.callable ?? '—'} | ${statuses || 'none'} |`;
    }),
    '',
    '## Protocol profiles',
    '',
    ...state.profiles.map(
      (profile) =>
        `- **${profile.id}** · ${profile.status} · effective Protocol ${profile.effectiveProtocol} · ${profile.hostVersion} · auth modes: ${profile.capabilities.authorizationModes.join(', ') || 'none'}${profile.reason ? ' — ' + profile.reason : ''}`,
    ),
    '',
    '## Additional dependency artifacts (outside the original 27-fixture comparison)',
    '',
    ...(state.additionalArtifacts?.length
      ? state.additionalArtifacts.map(
          (dep) => `- ${dep.id} · ${dep.status} · \`${dep.path}\` · sha256 \`${dep.sha256}\``,
        )
      : ['- none']),
    '',
    '## Per-fixture evidence',
    '',
    ...state.fixtures.flatMap((row) => {
      const ev = row.evidence.length ? row.evidence.map((e) => `\`${e}\``).join(', ') : 'none';
      return [
        `### ${row.id} · \`${row.sha256}\``,
        '',
        `- Path: \`${row.path}\``,
        `- Dependencies: ${row.dependencies?.length ? row.dependencies.map((d) => '`' + d + '`').join(', ') : 'none'}`,
        `- Inspection-only profile: ${row.inspectionOnly ? 'Protocol ' + row.inspectionOnly.requiredProtocol + ' parsed, not runnable on Protocol ' + row.inspectionOnly.backendCeiling : 'not applicable'}`,
        `- Evidence: ${ev}`,
        ...row.checks.map((c) => {
          const evRef = c.evidence ? ` · evidence \`${c.evidence}\`` : '';
          return `- ${c.phase} / ${c.name}: **${c.status}** — ${c.reason ?? c.observed ?? ''}${evRef}`;
        }),
        '',
      ];
    }),
  ];
  writeFileSync(mdPath, lines.join('\n') + '\n');
  return { jsonPath, mdPath };
}

async function main() {
  const { PlaygroundService } = await import('../dist/core/playground-service.js');
  const { inspectWasmBytes } = await import('../dist/core/playground-inspect.js');
  const { PROTOCOL_PROFILES } = await import('../dist/core/protocol-profiles.js');
  const service = new PlaygroundService({ dataDir: join(dataRoot, 'data'), tempRoot: join(dataRoot, 'tmp') });
  const fixtures = [];
  const verified = new Map();
  const additionalArtifacts = dependencies.map((dep) => {
    try {
      verified.set(dep.id, verifyFile(ROOT, dep));
      return { ...dep, status: 'verified', observedSha256: dep.sha256 };
    } catch (error) {
      return { ...dep, status: 'unavailable', reason: error.message };
    }
  });
  try {
    for (const item of manifest.fixtures) {
      const row = {
        id: safeSlug(item.id),
        path: item.path,
        sha256: item.sha256,
        requiredProtocol: item.requiredProtocol,
        baseline: {
          accepted: item.baseline.accepted === true,
          deploymentEligible: item.baseline.deploymentEligible === true,
          functions: item.baseline.functions ?? null,
          callable: item.baseline.callable?.length ?? null,
        },
        current: null,
        dependencies: [],
        checks: [],
        evidence: [],
      };
      try {
        const bytes = verifyFile(ROOT, item);
        const pin = expected[item.id];
        if (item.sha256 !== pin.sha256 || item.requiredProtocol !== pin.requiredProtocol)
          throw new Error('Fixture manifest disagrees with the interface snapshot');
        verified.set(item.id, bytes);
      } catch (error) {
        row.error = error.message;
        row.checks.push({
          phase: 'inspect',
          name: 'fixture_digest',
          expected: item.sha256,
          status: 'FAIL',
          reason: row.error,
        });
      }
      const bytes = verified.get(item.id);
      if (bytes) {
        try {
          const saved = await service.saveArtifact(bytes, item.id + '.wasm');
          const artifact = saved.artifact;
          const current = analyzeArtifact(artifact);
          current.accepted = true;
          row.current = current;
          row.checks.push({
            phase: 'inspect',
            name: 'inspect_upload',
            expected: 'accepted',
            observed: 'accepted',
            status: 'PASS',
            reason: `${current.functions} functions, ${current.callable} callable, deploymentEligible=${current.deploymentEligible}`,
          });
          if (!saved.created) {
            row.checks.push({
              phase: 'inspect',
              name: 'deduplicate_digest',
              expected: 'digest addressed',
              observed: artifact.id,
              status: 'PASS',
            });
          }
          const matches = matchesInterface(current, expected[item.id]);
          row.checks.push({
            phase: 'inspect',
            name: 'pinned_interface',
            status: matches ? 'PASS' : 'FAIL',
            reason: matches
              ? 'All pinned signatures, callbacks and deployment eligibility verified'
              : 'Interface or eligibility regression',
            expected: expected[item.id],
            observed: current.signatures,
          });
        } catch (error) {
          const code = error?.code ?? 'ERROR';
          const message = error?.message ?? String(error);
          row.current = {
            accepted: false,
            rejectionCode: code,
            reason: message,
            requiredProtocol: item.requiredProtocol,
            backendCeiling: manifest.baselineProtocol,
            deploymentEligible: false,
            functions: 0,
            callable: 0,
            callableNames: [],
            unsupportedNames: [],
            unsupportedReasons: {},
            status: code,
            sha256: item.sha256,
          };
          if (!item.baseline.accepted) {
            row.checks.push({
              phase: 'inspect',
              name: 'inspect_upload',
              expected: 'rejected',
              observed: code,
              status: 'PASS',
              reason: message,
            });
          } else {
            row.checks.push({
              phase: 'inspect',
              name: 'inspect_upload',
              expected: 'accepted',
              observed: code,
              status: 'FAIL',
              reason: message,
            });
          }
        }
        const compare = compareBaseline(row.current, item.baseline, item);
        // Replace duplicate baseline checks with informed ones when rejected.
        if (!row.current?.accepted)
          row.checks = row.checks.filter(
            (c) => !['baseline_accept', 'expected_rejection', 'deployment_eligibility'].includes(c.name),
          );
        row.checks.push(...compare.map((c) => ({ phase: 'inspect', name: c.check, ...c })));
      }
      if (
        bytes &&
        row.current &&
        !row.current.accepted &&
        item.requiredProtocol > manifest.baselineProtocol
      ) {
        try {
          const inspection = await inspectWasmBytes(bytes, {
            tempRoot: join(dataRoot, 'inspection-tmp'),
            backendCeiling: manifest.baselineProtocol,
            allowInspectionOnly: true,
          });
          row.inspectionOnly = {
            sha256: inspection.sha256,
            requiredProtocol: inspection.requiredProtocol,
            backendCeiling: inspection.backendCeiling,
            compatibility: inspection.compatibility,
            functions: inspection.spec.functions.length,
            constructor: inspection.spec.constructor.signature,
            deploymentReady: false,
          };
          row.checks.push({
            phase: 'inspect',
            name: 'inspection_only_profile',
            status: 'PASS',
            reason: `Inspection-only interface parsed for Protocol ${inspection.requiredProtocol}; excluded from runnable catalog on Protocol ${manifest.baselineProtocol}.`,
          });
        } catch (error) {
          row.checks.push({
            phase: 'inspect',
            name: 'inspection_only_profile',
            status: 'BLOCKED',
            reason: error instanceof Error ? error.message : String(error),
          });
        }
      }
      fixtures.push(row);
    }

    if (!inspectOnly) {
      const casesPath = join(ROOT, 'ops/fixtures/cases.mjs');
      const cases = existsSync(casesPath) ? (await import('file://' + casesPath)).CASES : {};
      const { runDeclarativeCase } = await import('./fixtures-execution.mjs');
      const selected = (row) => {
        if (idFilter) return idFilter.split(',').includes(row.id);
        if (round) return row.id.toLowerCase().startsWith(round.toLowerCase());
        return true;
      };
      const queue = fixtures.filter(selected);
      async function executeCase(row) {
        if (cancellation.signal.aborted) {
          row.checks.push({
            phase: 'execute',
            name: 'cancelled',
            status: 'SKIPPED',
            reason: 'Run interrupted',
          });
          return;
        }
        const caseSpec = cases[row.id];
        row.dependencies = caseSpec?.dependencies ?? [];
        const evDir = join(outDir, 'evidence', row.id);
        if (!caseSpec) {
          row.checks.push({
            phase: 'execute',
            name: 'declarative_case',
            status: 'SKIPPED',
            reason: 'no declarative test definition for this fixture',
          });
          return;
        }
        const required = prerequisites(row.id, caseSpec);
        row.dependencies = required.filter((id) => id !== row.id);
        const missing = missingPrerequisites(required, verified, fixtures);
        if (missing.length) {
          row.checks.push({
            phase: 'execute',
            name: 'prerequisites',
            status: 'SKIPPED',
            reason: 'Unverified required artifacts: ' + missing.join(', '),
          });
          return;
        }
        if (caseSpec.sessions?.length && !row.current?.accepted) {
          row.checks.push({
            phase: 'execute',
            name: 'deployment_eligibility',
            status: 'FAIL',
            reason: 'Execution case has no eligible artifact',
          });
          return;
        }
        const result = await runDeclarativeCase({
          signal: cancellation.signal,
          verified,
          root: ROOT,
          dataRoot,
          fixture: stripRow(row),
          caseSpec,
          evidenceDir: evDir,
        });
        for (const file of result.evidence) row.evidence.push(file);
        for (const check of result.checks) row.checks.push(check);
      }
      async function drain() {
        while (queue.length) {
          const row = queue.shift();
          try {
            await executeCase(row);
          } catch (error) {
            row.checks.push({
              phase: 'cleanup',
              name: 'case_interrupted',
              status: 'FAIL',
              reason: error.message,
            });
          }
        }
      }
      await Promise.all(Array.from({ length: concurrency }, drain));
    }
  } finally {
    service.close();
  }

  // Inventory vs baseline counts (computed from observed data, never hard-coded).
  const acceptedRows = fixtures.filter((f) => f.current?.accepted);
  const summary = {
    accepted: acceptedRows.length,
    deploymentEligible: acceptedRows.filter((f) => f.current.deploymentEligible).length,
    atLeastOneCallable: acceptedRows.filter((f) => f.current.deploymentEligible && f.current.callable > 0)
      .length,
    allCallable: acceptedRows.filter(
      (f) =>
        f.current.deploymentEligible && f.current.functions > 0 && f.current.callable === f.current.functions,
    ).length,
    functions: acceptedRows.reduce((n, f) => n + f.current.functions, 0),
    callable: acceptedRows.reduce((n, f) => n + f.current.callable, 0),
  };
  const baseline = {
    unique: manifest.summary.unique,
    accepted: manifest.summary.accepted,
    deploymentEligible: manifest.summary.deploymentEligible,
    atLeastOneCallable: manifest.summary.atLeastOneCallableAndEligible,
    allCallable: manifest.summary.allCallableAndEligible,
    functions: manifest.summary.functions,
    callable: manifest.summary.callable,
  };
  const changed = Object.fromEntries(
    Object.keys(baseline)
      .filter((k) => summary[k] !== undefined && summary[k] !== baseline[k])
      .map((k) => [k, { before: baseline[k], after: summary[k] }]),
  );
  const runtimeChecks = fixtures.flatMap((row) =>
    row.checks.filter((c) => !['inspect', 'cleanup'].includes(c.phase)),
  );
  const runtime = {
    checks: runtimeChecks.length,
    passed: runtimeChecks.filter((c) => c.status === 'PASS').length,
    fixturesWithReceipts: fixtures.filter((row) =>
      row.checks.some((c) => c.phase === 'apply' && c.status === 'PASS'),
    ).length,
  };
  const state = {
    runtime,
    schemaVersion: 1,
    runId,
    commit: gitHead(),
    startedAt,
    finishedAt: new Date().toISOString(),
    mode: inspectOnly ? 'inspect' : round ? `round:${round}` : idFilter ? `id:${idFilter}` : 'full',
    inspectOnly,
    baselineCommit: manifest.baselineCommit,
    baselineProtocol: manifest.baselineProtocol,
    backendCeiling: manifest.baselineProtocol,
    authorization: 'trusted-local (signature enforcement not verified)',
    tools: {
      node: toolVersion('node', ['-v']),
      npm: toolVersion('npm', ['-v']),
      stellar: toolVersion('stellar', ['--version']),
      fork: toolVersion(join(ROOT, '.cache/soroban-fork/target/debug/soroban-fork'), ['--version']),
      sdk: '17.5.0',
      os: `${process.platform} ${process.arch}`,
    },
    summary,
    baseline,
    changed,
    profiles: PROTOCOL_PROFILES,
    additionalArtifacts,
    fixtures,
    cleanup: !fixtures.some((row) => row.checks.some((c) => c.phase === 'cleanup'))
      ? 'not exercised'
      : fixtures.some((row) => row.checks.some((c) => c.phase === 'cleanup' && c.status === 'FAIL'))
        ? 'incomplete'
        : 'complete',
  };
  if (inspectOnly) console.log('Inspection only. No execution evidence.');
  const paths = writeReports(state);
  const allChecks = fixtures.flatMap((row) => row.checks);
  const counts = {};
  for (const check of allChecks) counts[check.status] = (counts[check.status] ?? 0) + 1;
  console.log(`Compatibility ${state.mode} · ${state.runId}`);
  console.log(`Report: ${relative(ROOT, paths.mdPath)} · ${relative(ROOT, paths.jsonPath)}`);
  console.log(
    `Counts: accepted=${summary.accepted}/${baseline.accepted} eligible=${summary.deploymentEligible}/${baseline.deploymentEligible} callableFixtures=${summary.atLeastOneCallable}/${baseline.atLeastOneCallable} signatures=${summary.callable}/${summary.functions} (baseline ${baseline.callable}/${baseline.functions})`,
  );
  console.log(
    `Checks: ${Object.entries(counts)
      .map(([k, v]) => `${k}=${v}`)
      .join(' ')}`,
  );
  if (Object.keys(changed).length) console.log('Changed from baseline:', JSON.stringify(changed));
  if (state.cleanup === 'incomplete') console.error('Retained recovery data at', dataRoot);
  else rmSync(dataRoot, { recursive: true, force: true });
  const hasFailure = (counts.FAIL ?? 0) > 0 || (counts.BLOCKED ?? 0) > 0 || (counts.SKIPPED ?? 0) > 0;
  if (additionalArtifacts.some((dep) => dep.status !== 'verified')) process.exitCode = 1;
  if (inspectOnly) {
    if (hasFailure) process.exitCode = 1;
  } else if (hasFailure) process.exitCode = 1;
}

function stripRow(row) {
  return JSON.parse(JSON.stringify(row));
}

await main();
