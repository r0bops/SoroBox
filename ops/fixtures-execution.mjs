// Declarative execution engine for Stage 3 compatibility cases.
// Contract workflows live in ops/fixtures/cases.mjs; this module interprets
// generic operations through the shared production Lab/PlaygroundService.
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { StrKey } from '@stellar/stellar-sdk';

const manifest = JSON.parse(readFileSync(join(process.cwd(), 'docs/stage-3/fixtures.json'), 'utf8'));
const fixtureById = new Map(manifest.fixtures.map((item) => [item.id, item]));
const dependenciesPath = join(process.cwd(), 'docs/stage-3/dependencies.json');
const dependencyById = new Map();
if (existsSync(dependenciesPath)) {
  for (const item of JSON.parse(readFileSync(dependenciesPath, 'utf8')).dependencies ?? [])
    dependencyById.set(item.id, item);
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    const out = {};
    for (const key of Object.keys(value).sort()) out[key] = canonical(value[key]);
    return out;
  }
  return value;
}
function sameTyped(a, b) {
  return JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
}
function sanitize(value, depth = 0) {
  if (depth > 8) return '[truncated]';
  if (typeof value === 'string') {
    if (/S[A-Z2-7]{55}/.test(value)) return '[redacted-secret]';
    return value.length > 4000 ? value.slice(0, 4000) + '…' : value;
  }
  if (Array.isArray(value)) return value.map((item) => sanitize(item, depth + 1));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [key, item] of Object.entries(value)) {
      if (/secret|keypair|seed|privateKey/i.test(key)) continue;
      if (key === 'authEntries' && Array.isArray(item)) {
        out.authEntries = item.length;
        continue;
      }
      out[key] = sanitize(item, depth + 1);
    }
    return out;
  }
  return value;
}
function slug(name) {
  return String(name ?? 'case')
    .replace(/[^A-Za-z0-9_-]+/g, '_')
    .slice(0, 80);
}
function defaultPhase(op) {
  if (op === 'simulate' || op === 'read') return 'simulate';
  if (op === 'apply') return 'apply';
  if (op === 'deploy' || op === 'add_deployment') return 'deploy';
  if (op === 'save_scenario' || op === 'replay_scenario' || op === 'reload') return 'replay';
  if (op === 'verify_code') return 'assert';
  if (op === 'reset') return 'cleanup';
  return 'execute';
}

export async function runDeclarativeCase({
  signal,
  verified,
  root,
  dataRoot,
  fixture,
  caseSpec,
  evidenceDir,
}) {
  const { PlaygroundService } = await import('../dist/core/playground-service.js');
  const { Lab } = await import('../dist/core/lab.js');
  const caseDir = join(dataRoot, fixture.id);
  const service = new PlaygroundService({ dataDir: join(caseDir, 'data'), tempRoot: join(caseDir, 'tmp') });
  await service.ready;
  let lab = new Lab(service.store);
  const checks = [];
  const evidencePaths = new Set();
  const artifactCache = new Map();
  let checkIndex = 0;
  let evidenceCounter = 0;

  mkdirSync(evidenceDir, { recursive: true });
  function writeEvidence(label, payload) {
    evidenceCounter += 1;
    const file = join(evidenceDir, `${String(evidenceCounter).padStart(2, '0')}-${slug(label)}.json`);
    writeFileSync(file, JSON.stringify(sanitize(payload), null, 2) + '\n');
    const rel = relative(root, file);
    evidencePaths.add(rel);
    return rel;
  }
  function addCheck(phase, name, status, reason, evidence, extra = {}) {
    checkIndex += 1;
    checks.push({
      phase,
      name,
      status,
      ...(reason ? { reason } : {}),
      ...(evidence ? { evidence } : {}),
      ...extra,
    });
  }
  async function artifactFor(fixtureId) {
    if (artifactCache.has(fixtureId)) return artifactCache.get(fixtureId);
    const item = fixtureById.get(fixtureId) ?? dependencyById.get(fixtureId);
    if (!item) throw new Error(`unknown fixture dependency ${fixtureId}`);
    const saved = await service.saveArtifact(verified.get(fixtureId), `${fixtureId}.wasm`);
    artifactCache.set(fixtureId, saved.artifact);
    return saved.artifact;
  }
  const cmd = async (action, body = {}) => {
    if (action !== 'stop') signal.throwIfAborted();
    return lab.command({ action, requestId: randomUUID(), ...body });
  };
  const runtime = { run: null, scenario: null, env: null, memory: {}, lastReplayContracts: null };

  function placeholder(value) {
    if (Array.isArray(value)) return value.map(placeholder);
    if (value && typeof value === 'object') {
      const keys = Object.keys(value);
      if (keys.length === 1) {
        if ('actorAddress' in value) {
          // A signed run replaces template addresses with temporary identities.
          const env = runtime.run?.setup.environment.id === runtime.env?.id ? runtime.run.setup.environment : runtime.env;
          const actor = env?.actors.find((item) => item.name === value.actorAddress);
          if (!actor) throw new Error(`unknown actor ${value.actorAddress}`);
          return actor.address;
        }
        if ('deploymentAddress' in value) {
          const dep = (runtime.run?.deployments ?? []).find((item) => item.alias === value.deploymentAddress);
          if (!dep) throw new Error(`unknown deployment ${value.deploymentAddress}`);
          return dep.contract;
        }
        if ('fixtureSha256' in value) {
          const artifact = artifactCache.get(value.fixtureSha256);
          if (!artifact) throw new Error(`fixture ${value.fixtureSha256} not loaded`);
          return artifact.sha256;
        }
        if ('memoryTyped' in value) {
          const stored = runtime.memory[value.memoryTyped];
          if (!stored) throw new Error(`missing remembered result ${value.memoryTyped}`);
          return stored;
        }
        if ('ledgerPlus' in value) {
          const base = Number(runtime.run?.ledger ?? 0);
          return String(base + Number(value.ledgerPlus));
        }
        if ('sortedDeploymentAddress' in value) {
          const spec = value.sortedDeploymentAddress;
          const addresses = spec.aliases.map((alias) => {
            const dep = (runtime.run?.deployments ?? []).find((item) => item.alias === alias);
            if (!dep) throw new Error(`unknown deployment ${alias}`);
            return dep.contract;
          });
          addresses.sort((a, b) =>
            Buffer.compare(Buffer.from(StrKey.decodeContract(a)), Buffer.from(StrKey.decodeContract(b))),
          );
          return addresses[spec.index ?? 0];
        }
      }
      const out = {};
      for (const [key, item] of Object.entries(value)) out[key] = placeholder(item);
      return out;
    }
    return value;
  }
  async function resolveDeployments(deployments) {
    const resolved = [];
    for (const item of deployments ?? []) {
      const artifact = await artifactFor(item.fixture ?? fixture.id);
      const plan = placeholder(item);
      resolved.push({
        alias: plan.alias,
        artifactId: artifact.id,
        file: artifact.fileName,
        deployer: plan.deployer ?? 'Alice',
        constructorArgs: plan.constructorArgs ?? [],
        ...(plan.dependsOn?.length ? { dependsOn: plan.dependsOn } : {}),
      });
    }
    return resolved;
  }

  const ctx = {
    cmd,
    artifactFor,
    placeholder,
    writeEvidence,
    ref(run) {
      return { id: run.id, revision: run.revision, deployment: run.deployment?.id };
    },
    currentScenario: () => runtime.scenario,
    setScenario: (scenario) => {
      runtime.scenario = scenario;
    },
    findScenario: (id) => lab.snapshot().scenarios.find((item) => item.id === id),
    memory: runtime.memory,
    runtime,
    report: (id) => lab.report(id),
    reload: async () => {
      await lab.close();
      lab = new Lab(service.store);
    },
  };

  try {
    for (let sIndex = 0; sIndex < (caseSpec.sessions ?? []).length; sIndex += 1) {
      const session = caseSpec.sessions[sIndex];
      const envResult = await cmd('environment', {
        environment: {
          name: session.name ?? `${fixture.id}-${sIndex + 1}`,
          signed: session.signed === true,
          actors: session.actors ?? [{ name: 'Alice', xlm: '1000' }],
        },
      });
      runtime.env = envResult.environment;
      const deployments = await resolveDeployments(session.deployments ?? []);
      const first = deployments[0];
      let run = null;
      try {
        let started;
        try {
          started = await cmd('start', {
            environmentId: runtime.env.id,
            deployments,
            artifactId: first?.artifactId,
            file: first?.file,
            deployer: first?.deployer,
            constructorArgs: [],
          });
        } catch (error) {
          if (session.expectStartError) {
            const message = error instanceof Error ? error.message : String(error);
            const match =
              !session.expectStartError || new RegExp(session.expectStartError, 'i').test(message);
            addCheck(
              'deploy',
              session.name + '_plan_rejected',
              match ? 'EXPECTED_REJECTION' : 'FAIL',
              message,
              writeEvidence(session.name + '_plan', { error: message }),
            );
            continue;
          }
          throw error;
        }
        run = started.run;
        runtime.run = run;
        if (session.expectStartError) {
          addCheck(
            'deploy',
            session.name + '_plan_rejected',
            'FAIL',
            'start was unexpectedly accepted',
            writeEvidence(session.name + '_plan', { run }),
          );
          continue;
        }
        if (run.state === 'failed') {
          addCheck(
            'deploy',
            session.name + '_start',
            'FAIL',
            run.error ?? 'worker start failed',
            writeEvidence(session.name + '_start', { run }),
          );
          continue;
        }
        if (session.autoDeploy !== false && deployments.length) {
          const deployed = await cmd('deploy', { id: run.id, revision: run.revision });
          run = deployed.run;
          runtime.run = run;
          const ok = run.state === 'active' && (run.deployments?.length ?? 0) === deployments.length;
          const sample = session.sampleDeployments !== false;
          const evidence = writeEvidence(session.name + '_deploy', {
            ...(sample ? { deployments: run.deployments } : { deploymentCount: run.deployments?.length }),
            uploads: run.uploads,
            worker: run.worker,
            backend: run.backend,
            protocol: run.protocol,
            authorizationMode: run.authorizationMode,
            cleanup: run.cleanup,
          });
          addCheck(
            'deploy',
            session.name + '_deploy',
            ok ? 'PASS' : 'FAIL',
            ok
              ? `${run.deployments?.length ?? 0} deployment(s) confirmed with distinct receipts`
              : (run.error ?? 'deployment did not reach active state'),
            evidence,
            {
              backend: run.backend,
              protocol: run.protocol,
              deployments: (run.deployments ?? []).map((d) => ({
                alias: d.alias,
                contract: d.contract,
                codeIdentity: d.verifiedCodeSha256,
                artifactSha256: d.artifactSha256,
              })),
            },
          );
          if (!ok) {
            for (const op of session.operations ?? [])
              addCheck(op.phase ?? defaultPhase(op.op), op.name ?? op.op, 'SKIPPED', 'deployment failed');
            continue;
          }
        }
        for (const op of session.operations ?? []) {
          const result = await runOperation(op, {
            fx: fixture,
            session,
            run,
            plans: deployments,
            updateRun: (next) => {
              run = next;
              runtime.run = next;
            },
            ctx,
          });
          if (result) checks.push(result);
        }
      } finally {
        const active = run ?? runtime.run;
        if (active && lab) {
          try {
            const latest = lab.report(active.id);
            if (latest && !latest.finished) {
              await cmd('stop', { id: active.id, revision: latest.revision });
            }
            const finalRun = lab.report(active.id);
            const complete = finalRun?.cleanup === 'Complete';
            const evidence = writeEvidence(session.name + '_cleanup', {
              cleanup: finalRun?.cleanup,
              state: finalRun?.state,
              worker: finalRun?.worker,
              backend: finalRun?.backend,
              protocol: finalRun?.protocol,
            });
            addCheck(
              'cleanup',
              session.name + '_cleanup',
              complete ? 'PASS' : 'FAIL',
              complete ? 'worker, relay and network removed' : (finalRun?.cleanup ?? 'cleanup missing'),
              evidence,
            );
          } catch (error) {
            addCheck(
              'cleanup',
              session.name + '_cleanup',
              'FAIL',
              error instanceof Error ? error.message : String(error),
            );
          }
        }
      }
    }
    if (caseSpec.walletReplay) {
      const { walletScenario } = await import('../dist/core/wallet-scenarios.js');
      const { checkWalletReplay } = await import('./fixtures/wallet-replay.mjs');
      const { name, funds } = caseSpec.walletReplay;
      const plan = walletScenario(fixture.id);
      const ids = [fixture.id, funds];
      for (const [index, id] of ids.entries()) {
        const artifact = await artifactFor(id);
        if (artifact.sha256 !== plan.digests[index])
          throw Error('Verified wallet fixture differs from the scenario digest.');
      }
      const run = await checkWalletReplay(cmd, fixture.id, plan);
      addCheck('authorization', name, 'PASS',
        'Host denied missing and incorrect credentials, accepted the signed transfer and verified both balances.',
        writeEvidence(name, run));
    }
    for (const blocked of caseSpec.blocked ?? []) {
      addCheck(
        blocked.phase ?? 'authorization',
        blocked.name ?? 'blocked',
        'BLOCKED',
        blocked.reason,
        null,
        blocked.details ? { details: blocked.details } : {},
      );
    }
    for (const extra of caseSpec.staticChecks ?? []) {
      addCheck(
        extra.phase ?? 'inspect',
        extra.name ?? 'check',
        extra.status ?? 'PASS',
        extra.reason,
        null,
        extra.extra ?? {},
      );
    }
  } catch (error) {
    addCheck(
      'execute',
      'harness_error',
      'FAIL',
      error instanceof Error ? error.message : String(error),
      writeEvidence('harness_error', {
        error: error instanceof Error ? { message: error.message, stack: error.stack } : error,
      }),
    );
  } finally {
    try {
      await lab.close();
    } catch (error) {
      addCheck('cleanup', 'lab_close', 'FAIL', String(error));
    }
    service.close();
  }
  // Check every persisted worker, including resets, replays and early failures.
  const db = new DatabaseSync(join(caseDir, 'data', 'sessions.sqlite'), { readOnly: true });
  try {
    const rows = db.prepare("SELECT id, owner, json_extract(body, '$.cleanup') AS cleanup FROM runs").all();
    if (rows.length) {
      const ok = rows.every((row) => row.owner === null && row.cleanup === 'Complete');
      const evidence = writeEvidence(
        'all_worker_cleanup',
        rows.map(({ id, cleanup }) => ({ id, cleanup })),
      );
      addCheck(
        'cleanup',
        'all_worker_cleanup',
        ok ? 'PASS' : 'FAIL',
        ok ? `All ${rows.length} recorded sessions cleaned up` : 'Worker recovery still required',
        evidence,
      );
    }
  } finally {
    db.close();
  }
  return { checks, evidence: [...evidencePaths] };
}

async function runOperation(op, { fx, session, run, plans, updateRun, ctx }) {
  const { cmd, placeholder, writeEvidence, ref } = ctx;
  const phase = op.phase ?? defaultPhase(op.op);
  const name = op.name ?? op.op;
  const writeLocal = (label, payload) => writeEvidence(`${session.name ?? fx.id}_${label}`, payload);

  async function invoke(mode, argsOverride) {
    const step = {
      actor: op.actor ?? session.actors?.[0]?.name ?? 'Alice',
      deployment: op.deployment ?? run.deployments?.[0]?.alias ?? plans[0]?.alias,
      fn: op.fn,
      args: placeholder(argsOverride ?? op.args ?? []),
      ...(op.expectFailure ? { expectFailure: true } : {}),
      ...(op.expectError ? { expectError: placeholder(op.expectError) } : {}),
    };
    const response = await cmd(mode, { id: run.id, revision: run.revision, step });
    updateRun(response.run);
    const entry = response.run.entries.at(-1);
    if (op.saveResultAs && entry?.result) ctx.memory[op.saveResultAs] = entry.result;
    return { response, entry };
  }
  function checkEntry(entry, label) {
    if (op.expectEntryError) {
      if (entry.rejected || !entry.error) {
        return {
          phase,
          name,
          status: 'FAIL',
          reason: `expected a step error but observed ${entry.error ?? 'success/rejection'}`,
          evidence: writeLocal(label, { entry }),
        };
      }
      if (!new RegExp(op.expectEntryError, 'i').test(entry.error)) {
        return {
          phase,
          name,
          status: 'FAIL',
          reason: `step error did not match ${op.expectEntryError}: ${entry.error}`,
          evidence: writeLocal(label, { entry }),
        };
      }
      return {
        phase,
        name,
        status: 'PASS',
        reason: `observed expected step error: ${entry.error}`,
        evidence: writeLocal(label, { entry }),
      };
    }
    if (op.expectFailure) {
      if (!entry.rejected) {
        return {
          phase,
          name,
          status: 'FAIL',
          reason: `expected rejection was not observed (${entry.error ?? 'simulate succeeded'})`,
          evidence: writeLocal(label, { entry }),
        };
      }
      if (op.expectErrorCode !== undefined && entry.expectedErrorMatched?.code !== op.expectErrorCode) {
        return {
          phase,
          name,
          status: 'FAIL',
          reason: `expected contract error #${op.expectErrorCode}, observed ${JSON.stringify(entry.expectedErrorMatched)}`,
          evidence: writeLocal(label, { entry }),
        };
      }
      if (op.expectErrorName && entry.expectedErrorMatched?.name !== op.expectErrorName) {
        return {
          phase,
          name,
          status: 'FAIL',
          reason: `expected contract error ${op.expectErrorName}, observed ${JSON.stringify(entry.expectedErrorMatched)}`,
          evidence: writeLocal(label, { entry }),
        };
      }
      if (op.expectNoErrorName && entry.expectedErrorMatched?.name !== undefined) {
        return {
          phase,
          name,
          status: 'FAIL',
          reason: `expected no mapped error name, observed ${entry.expectedErrorMatched.name}`,
          evidence: writeLocal(label, { entry }),
        };
      }
      return {
        phase,
        name,
        status: 'EXPECTED_REJECTION',
        reason: `matched expected rejection ${JSON.stringify(op.expectError ?? 'contract rejection')}`,
        evidence: writeLocal(label, { entry }),
        expected: 'rejection',
        observed: entry.expectedErrorMatched ?? 'rejected',
      };
    }
    if (entry.error)
      return { phase, name, status: 'FAIL', reason: entry.error, evidence: writeLocal(label, { entry }) };
    if (op.expectResult !== undefined) {
      const expected = placeholder(op.expectResult);
      if (!sameTyped(entry.result, expected)) {
        return {
          phase,
          name,
          status: 'FAIL',
          reason: `expected ${JSON.stringify(expected)}, observed ${JSON.stringify(entry.result)}`,
          evidence: writeLocal(label, { entry, expected }),
        };
      }
    }
    if (op.expectNoReceipt && entry.receipt) {
      return {
        phase,
        name,
        status: 'FAIL',
        reason: 'simulation/read produced a write receipt',
        evidence: writeLocal(label, { entry }),
      };
    }
    return {
      phase,
      name,
      status: 'PASS',
      reason: op.reason ?? `observed ${JSON.stringify(entry.result)}`,
      evidence: writeLocal(label, { entry }),
      observed: entry.result,
    };
  }

  if (op.op === 'deploy') {
    const response = await cmd('deploy', { id: run.id, revision: run.revision });
    updateRun(response.run);
    const ok = response.run.state === 'active';
    return {
      phase,
      name,
      status: ok ? 'PASS' : 'FAIL',
      reason: ok ? 'deployment confirmed' : response.run.error,
      evidence: writeLocal(name, { deployments: response.run.deployments }),
    };
  }
  if (op.op === 'add_deployment') {
    const artifact = await ctx.artifactFor(op.fixture ?? fx.id);
    const plan = {
      alias: op.alias,
      artifactId: artifact.id,
      file: artifact.fileName,
      deployer: op.deployer ?? 'Alice',
      constructorArgs: placeholder(op.constructorArgs ?? []),
      ...(op.dependsOn ? { dependsOn: op.dependsOn } : {}),
    };
    const response = await cmd('addDeployment', { id: run.id, revision: run.revision, deploymentPlan: plan });
    updateRun(response.run);
    const ok = response.run.state === 'active' && response.run.deployments?.some((d) => d.alias === op.alias);
    return {
      phase,
      name,
      status: ok ? 'PASS' : 'FAIL',
      reason: ok ? `added deployment ${op.alias}` : response.run.error,
      evidence: writeLocal(name, { deployments: response.run.deployments }),
      observed: response.run.deployments,
    };
  }
  if (op.op === 'simulate' || op.op === 'read') {
    const { entry } = await invoke(op.op);
    return checkEntry(entry, name);
  }
  if (op.op === 'apply') {
    const { response, entry } = await invoke('simulate');
    if (entry.error || entry.rejected) {
      return {
        phase,
        name,
        status: 'FAIL',
        reason: entry.error ?? 'simulation rejected before apply',
        evidence: writeLocal(name + '_simulate', { entry }),
      };
    }
    if (!response.preview) {
      return {
        phase,
        name,
        status: 'FAIL',
        reason: 'simulation produced no one-use preview',
        evidence: writeLocal(name + '_simulate', { entry }),
      };
    }
    const applied = await cmd('apply', {
      id: response.run.id,
      revision: response.run.revision,
      deployment: response.run.deployments.find((d) => d.alias === entry.deployment)?.id,
      token: response.preview,
    });
    updateRun(applied.run);
    const appliedEntry = applied.run.entries.at(-1);
    if (op.saveResultAs && appliedEntry?.result) ctx.memory[op.saveResultAs] = appliedEntry.result;
    if (!appliedEntry.receipt) {
      return {
        phase,
        name,
        status: 'FAIL',
        reason: appliedEntry.error ?? 'apply produced no receipt',
        evidence: writeLocal(name, { simulate: entry, apply: appliedEntry }),
      };
    }
    if (op.expectResult !== undefined) {
      const expected = placeholder(op.expectResult);
      if (!sameTyped(appliedEntry.result, expected)) {
        return {
          phase,
          name,
          status: 'FAIL',
          reason: `expected ${JSON.stringify(expected)}, observed ${JSON.stringify(appliedEntry.result)}`,
          evidence: writeLocal(name, { simulate: entry, apply: appliedEntry }),
        };
      }
    }
    if (op.expectNoSimulationReceipt && entry.receipt) {
      return {
        phase,
        name,
        status: 'FAIL',
        reason: 'simulation produced a receipt',
        evidence: writeLocal(name, { simulate: entry, apply: appliedEntry }),
      };
    }
    return {
      phase,
      name,
      status: 'PASS',
      reason: `applied privately · receipt ${appliedEntry.receipt.hash}`,
      evidence: writeLocal(name, { simulate: entry, apply: appliedEntry }),
      observed: appliedEntry.result,
    };
  }
  if (op.op === 'reset') {
    const oldWorker = run.worker;
    const oldId = run.id;
    const response = await cmd('reset', ref(run));
    updateRun(response.run);
    let oldRejected = false;
    try {
      await cmd('read', {
        id: oldId,
        revision: response.run.revision,
        step: {
          actor: 'Alice',
          deployment: response.run.deployments?.[0]?.alias,
          fn: op.probeFn ?? 'get',
          args: [],
        },
      });
    } catch {
      oldRejected = true;
    }
    const ok = response.run.state === 'active' && response.run.worker !== oldWorker && oldRejected;
    return {
      phase,
      name,
      status: ok ? 'PASS' : 'FAIL',
      reason: ok
        ? 'fresh worker active with new deployments; old handle rejected'
        : 'reset did not isolate the old worker',
      evidence: writeLocal(name, {
        oldWorker,
        newWorker: response.run.worker,
        oldRejected,
        deployments: response.run.deployments,
      }),
    };
  }
  if (op.op === 'save_scenario') {
    const current = ctx.currentScenario();
    const scenario = {
      name: op.scenarioName ?? name,
      steps: placeholder(op.steps ?? []),
      ...(op.metadata ? { metadata: placeholder(op.metadata) } : {}),
      ...(current ? { id: current.id, version: current.version } : {}),
    };
    const response = await cmd('scenario', {
      environmentId: run.setup.environment.id,
      deployments: run.setup.deployments ?? plans,
      scenario,
    });
    ctx.setScenario(response.scenario);
    return {
      phase,
      name,
      status: 'PASS',
      reason: `saved scenario v${response.scenario.version}`,
      evidence: writeLocal(name, {
        scenarioId: response.scenario.id,
        version: response.scenario.version,
        steps: response.scenario.steps,
      }),
      observed: response.scenario,
    };
  }
  if (op.op === 'replay_scenario') {
    const scenario = ctx.currentScenario();
    if (!scenario) return { phase, name, status: 'FAIL', reason: 'no saved scenario to replay' };
    const response = await cmd('replay', {
      id: scenario.id,
      version: scenario.version,
      all: op.all !== false,
    });
    const replayRun = response.run;
    const expectedState = op.expectState ?? 'passed';
    const entries = replayRun.entries ?? [];
    const mismatch = [];
    if (op.expectNewAddresses && ctx.runtime.lastReplayContracts) {
      const now = (replayRun.deployments ?? []).map((d) => `${d.alias}:${d.contract}`);
      const before = ctx.runtime.lastReplayContracts;
      if (
        now.length !== before.length ||
        now.some((item, i) => item.split(':')[0] !== before[i].split(':')[0] || item === before[i])
      ) {
        mismatch.push(
          `fresh replay deployment addresses did not change: before=${JSON.stringify(before)} after=${JSON.stringify(now)}`,
        );
      }
    }
    if (op.assertRememberedUnchanged) {
      const remembered = ctx.memory[op.assertRememberedUnchanged];
      if (!remembered) mismatch.push('remembered report missing');
      else {
        const currentReport = JSON.stringify(ctx.report(remembered.runId));
        if (currentReport !== remembered.json)
          mismatch.push(`earlier report ${remembered.runId} changed after replay`);
      }
    }
    if (op.rememberReports) {
      ctx.memory[op.rememberReports.runIdKey ?? 'reportRunId'] = {
        runId: replayRun.id,
        json: JSON.stringify(ctx.report(replayRun.id)),
        version: scenario.version,
        scenarioId: scenario.id,
      };
    }
    if (op.rememberContracts)
      ctx.runtime.lastReplayContracts = (replayRun.deployments ?? []).map((d) => `${d.alias}:${d.contract}`);
    if (Array.isArray(op.expectResults)) {
      op.expectResults.forEach((expectedRaw, index) => {
        if (expectedRaw === null || expectedRaw === 'skipped') {
          if (!entries[index]?.skipped) mismatch.push(`step ${index + 1}: expected skipped`);
          return;
        }
        if (expectedRaw === 'rejected') {
          if (!entries[index]?.rejected) mismatch.push(`step ${index + 1}: expected rejected`);
          return;
        }
        const expected = placeholder(expectedRaw);
        if (!sameTyped(entries[index]?.result, expected)) {
          mismatch.push(
            `step ${index + 1}: expected ${JSON.stringify(expected)}, observed ${JSON.stringify(entries[index]?.result)}`,
          );
        }
      });
    }
    const ok = replayRun.state === expectedState && mismatch.length === 0 && replayRun.cleanup === 'Complete';
    return {
      phase,
      name,
      status: ok ? 'PASS' : 'FAIL',
      reason: ok
        ? `fresh replay ${replayRun.state} · ${entries.length} steps · cleanup ${replayRun.cleanup}`
        : `replay ${replayRun.state} ${mismatch.join('; ')} ${replayRun.error ?? ''}`.trim(),
      evidence: writeLocal(name, {
        runId: replayRun.id,
        state: replayRun.state,
        cleanup: replayRun.cleanup,
        worker: replayRun.worker,
        deployments: replayRun.deployments,
        entries,
      }),
      observed: entries.map(
        (e) => e.result ?? (e.rejected ? 'rejected' : (e.error ?? (e.skipped ? 'skipped' : null))),
      ),
    };
  }
  if (op.op === 'reload') {
    const oldId = run.id;
    const oldWorker = run.worker;
    const scenario = ctx.currentScenario();
    await ctx.reload();
    let oldRejected = false;
    try {
      await ctx.cmd('read', {
        id: oldId,
        revision: 999,
        step: {
          actor: 'Alice',
          deployment: op.deployment ?? run.deployments?.[0]?.alias,
          fn: op.probeFn ?? 'get',
          args: [],
        },
      });
    } catch {
      oldRejected = true;
    }
    const persisted = scenario ? ctx.findScenario(scenario.id) : null;
    const ok = oldRejected && (!scenario || persisted?.version === scenario.version);
    return {
      phase,
      name,
      status: ok ? 'PASS' : 'FAIL',
      reason: ok
        ? 'saved scenario and report remained readable after service restart; old handle rejected'
        : 'reload persistence/stale-handle check failed',
      evidence: writeLocal(name, {
        oldId,
        oldWorker,
        oldRejected,
        scenarioPersisted: !!persisted,
        scenarioVersion: persisted?.version,
      }),
    };
  }
  if (op.op === 'verify_code') {
    const response = await cmd('verifyCode', {
      ...ref(run),
      alias: op.deployment ?? run.deployments?.[0]?.alias,
    });
    updateRun(response.run);
    const expected = placeholder(op.expectedSha256);
    const verification = response.verification;
    const ok =
      !!verification && (expected ? verification.observed === expected : verification.matches === true);
    return {
      phase,
      name,
      status: ok ? 'PASS' : 'FAIL',
      reason: ok
        ? `code identity verified ${verification.observed}`
        : `code identity mismatch ${JSON.stringify(verification)}`,
      evidence: writeLocal(name, { verification }),
      observed: verification,
    };
  }
  if (op.op === 'expect_command_reject') {
    let rejected = false;
    let message = '';
    try {
      await cmd(op.command, placeholder(op.body ?? {}));
    } catch (error) {
      rejected = true;
      message = error instanceof Error ? error.message : String(error);
    }
    const ok = rejected && (!op.match || new RegExp(op.match, 'i').test(message));
    return {
      phase,
      name,
      status: ok ? 'EXPECTED_REJECTION' : 'FAIL',
      reason: ok ? message : `command was not rejected as expected (${message})`,
      evidence: writeLocal(name, { command: op.command, rejected, message }),
    };
  }
  if (op.op === 'expect_preview_rejected') {
    const { response, entry } = await invoke('simulate');
    if (!response.preview) {
      return {
        phase,
        name,
        status: 'FAIL',
        reason: entry.error ?? 'simulate produced no preview',
        evidence: writeLocal(name, { entry }),
      };
    }
    let activeRun = response.run;
    if (op.applyOnce) {
      const applied = await cmd('apply', {
        id: activeRun.id,
        revision: activeRun.revision,
        deployment: activeRun.deployments.find((d) => d.alias === entry.deployment)?.id,
        token: response.preview,
      });
      activeRun = applied.run;
      updateRun(applied.run);
    }
    let rejected = false;
    let message = '';
    try {
      await cmd('apply', {
        id: activeRun.id,
        revision: activeRun.revision,
        deployment: activeRun.deployments.find((d) => d.alias === entry.deployment)?.id,
        token: response.preview,
      });
    } catch (error) {
      rejected = true;
      message = error instanceof Error ? error.message : String(error);
    }
    return {
      phase,
      name,
      status: rejected ? 'EXPECTED_REJECTION' : 'FAIL',
      reason: rejected ? message : 'preview was unexpectedly accepted twice',
      evidence: writeLocal(name, { rejected, message }),
    };
  }
  if (op.op === 'expect_input_reject') {
    const step = {
      actor: op.actor ?? session.actors?.[0]?.name ?? 'Alice',
      deployment: op.deployment ?? run.deployments?.[0]?.alias ?? plans[0]?.alias,
      fn: op.fn,
      args: op.args ?? [],
    };
    let rejected = false;
    let message = '';
    try {
      await cmd(op.command ?? 'simulate', { id: run.id, revision: run.revision, step });
    } catch (error) {
      rejected = true;
      message = error instanceof Error ? error.message : String(error);
    }
    const ok = rejected && (!op.match || new RegExp(op.match, 'i').test(message));
    return {
      phase,
      name,
      status: ok ? 'EXPECTED_REJECTION' : 'FAIL',
      reason: ok ? message : `input was not rejected as expected (${message})`,
      evidence: writeLocal(name, { rejected, message }),
    };
  }
  if (op.op === 'expect_step_reject') {
    let rejected = false;
    let message = '';
    try {
      await cmd(op.command ?? 'simulate', { id: run.id, revision: run.revision, step: placeholder(op.step) });
    } catch (error) {
      rejected = true;
      message = error instanceof Error ? error.message : String(error);
    }
    const ok = rejected && (!op.match || new RegExp(op.match, 'i').test(message));
    return {
      phase,
      name,
      status: ok ? 'EXPECTED_REJECTION' : 'FAIL',
      reason: ok ? message : `step was not rejected as expected (${message})`,
      evidence: writeLocal(name, { rejected, message }),
    };
  }
  if (op.op === 'expect_scenario_reject') {
    let rejected = false;
    let message = '';
    try {
      await cmd('scenario', {
        environmentId: run.setup.environment.id,
        deployments: op.deployments
          ? await resolveRawDeployments(op.deployments)
          : (run.setup.deployments ?? plans),
        scenario: { name: op.scenarioName ?? 'invalid-case', steps: placeholder(op.steps ?? []) },
      });
    } catch (error) {
      rejected = true;
      message = error instanceof Error ? error.message : String(error);
    }
    const ok = rejected && (!op.match || new RegExp(op.match, 'i').test(message));
    return {
      phase,
      name,
      status: ok ? 'EXPECTED_REJECTION' : 'FAIL',
      reason: ok ? message : `scenario was not rejected as expected (${message})`,
      evidence: writeLocal(name, { rejected, message }),
    };
  }
  if (op.op === 'expect_plan_reject') {
    let rejected = false;
    let message = '';
    let started = null;
    try {
      const deployments = await resolveRawDeployments(op.deployments ?? []);
      const first = deployments[0];
      const response = await cmd('start', {
        environmentId: run.setup.environment.id,
        deployments,
        artifactId: first?.artifactId,
        file: first?.file,
        deployer: first?.deployer,
        constructorArgs: [],
      });
      started = response.run;
    } catch (error) {
      rejected = true;
      message = error instanceof Error ? error.message : String(error);
    }
    if (started && !started.finished) {
      try {
        await cmd('stop', { id: started.id, revision: started.revision });
      } catch {}
    }
    const ok = rejected && (!op.match || new RegExp(op.match, 'i').test(message));
    return {
      phase,
      name,
      status: ok ? 'EXPECTED_REJECTION' : 'FAIL',
      reason: ok ? message : `deployment plan was not rejected as expected (${message})`,
      evidence: writeLocal(name, { rejected, message }),
    };
  }
  if (op.op === 'verify_address_code') {
    const stored = ctx.memory[op.addressFrom];
    const contract = stored?.type === 'address' ? stored.value : stored;
    const response = await cmd('verifyAddressCode', { ...ref(run), contract });
    updateRun(response.run);
    const expected = op.expectedSha256 ? placeholder(op.expectedSha256) : undefined;
    const ok = !!response.verification && response.verification.observed === expected;
    return {
      phase,
      name,
      status: ok ? 'PASS' : 'FAIL',
      reason: ok
        ? `child address ${contract} uses expected code ${expected}`
        : `unexpected child code identity ${JSON.stringify(response.verification)}`,
      evidence: writeLocal(name, { verification: response.verification, expected }),
    };
  }
  if (op.op === 'assert_deployments') {
    const list = run.deployments ?? [];
    const aliases = op.aliases ?? list.map((d) => d.alias);
    const missing = aliases.filter((alias) => !list.some((d) => d.alias === alias));
    const distinctContracts = new Set(list.map((d) => d.contract)).size === list.length;
    const receipts = list.every(
      (d) =>
        /^[0-9a-f]{64}$/.test(d.upload) &&
        /^[0-9a-f]{64}$/.test(d.deploy) &&
        d.uploadReceipt &&
        /^C[A-Z0-9]{55}$/.test(d.contract),
    );
    const codesOk = list.every((d) => !d.artifactSha256 || d.verifiedCodeSha256 === d.artifactSha256);
    const ok =
      missing.length === 0 && distinctContracts && receipts && codesOk && list.length === aliases.length;
    return {
      phase,
      name,
      status: ok ? 'PASS' : 'FAIL',
      reason: ok
        ? `${list.length} deployment(s) on one runtime with distinct contract IDs and per-deployment receipts`
        : `missing=${JSON.stringify(missing)} distinct=${distinctContracts} receipts=${receipts} codes=${codesOk}`,
      evidence: writeLocal(name, { worker: run.worker, deployments: list }),
      observed: list.map((d) => ({ alias: d.alias, contract: d.contract })),
    };
  }
  if (op.op === 'assert_distinct_address') {
    const stored = ctx.memory[op.addressFrom];
    const address = stored?.value;
    const conflicts = (run.deployments ?? []).filter((d) => d.contract === address).map((d) => d.alias);
    const ok = typeof address === 'string' && /^C[A-Z0-9]{55}$/.test(address) && conflicts.length === 0;
    return {
      phase,
      name,
      status: ok ? 'PASS' : 'FAIL',
      reason: ok
        ? `returned child address ${address} is distinct from existing deployments`
        : `returned address conflicts: ${JSON.stringify(conflicts)}`,
      evidence: writeLocal(name, { address, conflicts }),
    };
  }
  if (op.op === 'assert_memory_changed') {
    const before = ctx.memory[op.before];
    const after = ctx.memory[op.after];
    const ok = !!before && !!after && !sameTyped(before, after);
    return {
      phase,
      name,
      status: ok ? 'PASS' : 'FAIL',
      reason: ok
        ? `${op.after} changed from ${JSON.stringify(before)} to ${JSON.stringify(after)}`
        : `${op.after} did not change from ${JSON.stringify(before)}`,
      evidence: writeLocal(name, { before, after }),
    };
  }
  if (op.op === 'compare_memory') {
    const left = ctx.memory[op.left];
    const right = ctx.memory[op.right];
    const ok = !!left && !!right && sameTyped(left, right);
    return {
      phase,
      name,
      status: ok ? 'PASS' : 'FAIL',
      reason: ok
        ? `${op.left} equals ${op.right}`
        : `${op.left}=${JSON.stringify(left)} differs from ${op.right}=${JSON.stringify(right)}`,
      evidence: writeLocal(name, { left, right }),
    };
  }
  if (op.op === 'observe_runtime') {
    const mode = op.mode === 'simulate' ? 'simulate' : 'read';
    const step = {
      actor: op.actor ?? session.actors?.[0]?.name ?? 'Alice',
      deployment: op.deployment ?? run.deployments?.[0]?.alias ?? plans[0]?.alias,
      fn: op.fn,
      args: placeholder(op.args ?? []),
    };
    let response;
    try {
      response = await cmd(mode, { id: run.id, revision: run.revision, step });
      updateRun(response.run);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return {
        phase,
        name,
        status: 'BLOCKED',
        reason: message,
        evidence: writeLocal(name, { error: message }),
      };
    }
    const entry = response.run.entries.at(-1);
    if (entry?.error) {
      const matches = !op.matchError || new RegExp(op.matchError, 'i').test(entry.error);
      return {
        phase,
        name,
        status: matches ? (op.errorStatus ?? 'BLOCKED') : 'FAIL',
        reason: entry.error,
        evidence: writeLocal(name, { entry }),
        observed: entry.errorInfo,
      };
    }
    if (op.expectResult !== undefined && !sameTyped(entry?.result, placeholder(op.expectResult))) {
      return {
        phase,
        name,
        status: 'FAIL',
        reason: `expected ${JSON.stringify(placeholder(op.expectResult))}, observed ${JSON.stringify(entry?.result)}`,
        evidence: writeLocal(name, { entry }),
      };
    }
    return {
      phase,
      name,
      status: 'PASS',
      reason: op.reason ?? `observed ${JSON.stringify(entry?.result)}`,
      evidence: writeLocal(name, { entry }),
      observed: entry?.result,
    };
  }
  return { phase, name, status: 'FAIL', reason: `unknown operation ${op.op}` };

  async function resolveRawDeployments(raw) {
    const resolved = [];
    for (const item of raw ?? []) {
      const artifact = await ctx.artifactFor(item.fixture ?? fx.id);
      const plan = placeholder(item);
      resolved.push({
        alias: plan.alias,
        artifactId: plan.artifactId ?? artifact.id,
        file: artifact.fileName,
        deployer: plan.deployer ?? 'Alice',
        constructorArgs: plan.constructorArgs ?? [],
        ...(plan.dependsOn?.length ? { dependsOn: plan.dependsOn } : {}),
      });
    }
    return resolved;
  }
}
