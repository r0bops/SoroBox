import { randomUUID } from 'node:crypto';
import { mkdtemp, open, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { restoreScenarioData } from '../core/projects.js';
import { Lab } from '../core/lab.js';
import { PlaygroundService } from '../core/playground-service.js';
import { parseProject, PROJECT_LIMIT } from '../core/project-file.js';
import {
  fixtureToProject,
  inspectFixture,
  parseFixture,
  type FixtureManifestV1,
} from '../core/fixture.js';
import { PlaygroundError } from '../core/playground-errors.js';
import { compareRuns } from '../core/run-compare.js';
import { LocalHistoryProvider, createConnectedHistoryProvider } from '../core/history.js';
import type { LabRun } from '../core/lab-types.js';

export async function readBounded(path: string, limit = PROJECT_LIMIT): Promise<string> {
  const source = await open(path, 'r');
  try {
    const info = await source.stat();
    if (!info.isFile() || info.size > limit)
      throw Error('Expected a SoroBox JSON file up to 32 MiB.');
    return await source.readFile('utf8');
  } finally {
    await source.close();
  }
}

export function summarizeRun(run: LabRun) {
  return {
    id: run.id,
    scenario: run.scenario?.name ?? run.name,
    state: run.state,
    cleanup: run.cleanup,
    error: run.error,
    authorizationMode: run.authorizationMode,
    stateMode: run.stateMode,
    origin: run.origin,
    branch: run.branch,
    transport: run.transport,
    protocol: run.protocol,
    backend: run.backend,
    ledger: run.ledger,
    clock: run.clock,
    errorInfo: undefined,
    overrides: run.overrides?.map((op) => ({
      id: op.id,
      kind: op.kind,
      target: op.target,
      oldValue: op.oldValue,
      proposedValue: op.proposedValue,
      restorePointId: op.restorePointId,
      provenance: op.provenance,
    })),
    steps: run.entries.map(({ step, args, expected, storage, artifactSha256, result, error, errorInfo, skipped, rejected, expectedErrorMatched, receipt, simulation, clock }) => ({
      args: args ?? step.args,
      expected: expected ?? step.expected,
      compare: step.compare,
      storage,
      artifactSha256,
      expectedRejection: rejected,
      id: step.id,
      deployment: step.deployment,
      actor: step.actor,
      method: step.fn,
      kind: step.kind,
      result,
      error,
      errorInfo,
      skipped,
      rejected,
      expectedErrorMatched,
      receipt: receipt
        ? { hash: receipt.hash, status: receipt.status, ledger: receipt.ledger, appliedChanges: receipt.appliedChanges }
        : undefined,
      simulation: simulation
        ? {
            fee: simulation.fee,
            ledger: simulation.ledger,
            events: simulation.events,
            auth: simulation.auth,
            resources: simulation.resources,
            result: simulation.result,
          }
        : undefined,
      clock,
    })),
  };
}

async function regressionReport(raw: unknown, validateOnly: boolean) {
  const { parseRegression, verifyRegression } = await import('../core/regression.js');
  const bundle = parseRegression(raw);
  const result = validateOnly ? bundle.result : await verifyRegression(bundle);
  return {
    kind: 'regression',
    state: validateOnly ? 'validated' : 'passed',
    execution: validateOnly ? 'recorded-only' : 'offline',
    digest: bundle.digest,
    tx: bundle.tx.hash,
    contract: bundle.tx.contract,
    function: bundle.tx.fn,
    source: bundle.origin.kind,
    ledger: result.original.ledger,
    ...(validateOnly ? {} : { cleanup: 'Complete', upstreamAttempts: 0 }),
    result,
  };
}

export async function runScenario(
  path: string,
  validateOnly = false,
  options: { offline?: boolean; rebindSigners?: boolean } = {},
) {
  const text = await readBounded(path);
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw Error('Invalid JSON file.');
  }
  const format = raw && typeof raw === 'object' ? (raw as Record<string, unknown>).format : undefined;
  if (format === 'sorobox-regression') {
    if (options.rebindSigners) throw Error('Regression calls preserve the original invocation.');
    if (!validateOnly && !options.offline) throw Error('Run the regression with --offline or validate it with --check.');
    return regressionReport(raw, validateOnly);
  }
  if (format === 'sorobox-fixture') return runFixture(raw, validateOnly, options);
  if (options.offline)
    throw new PlaygroundError(
      'LEGACY_SCENARIO_NOT_FIXTURE',
      422,
      'A SoroBox project/scenario is not an offline fixture. Legacy scenarios are never reinterpreted as captured fixtures.',
      'Capture a fixture first or replay the scenario with the live read relay (omit --offline).',
    );
  const project = parseProject(await readBounded(path)).playground;
  if (!project || project.scenarios.length !== 1)
    throw Error('Export exactly one saved scenario with Export scenario JSON.');
  const scenario = project.scenarios[0]!;
  const dir = await mkdtemp(join(tmpdir(), 'sorobox-cli-'));
  try {
    const service = new PlaygroundService({ dataDir: dir });
    try {
      const lab = new Lab(service.store, undefined, false);
      try {
        await restoreScenarioData(project, service, lab);
        if (validateOnly)
          return { state: 'validated', scenario: scenario.name, steps: scenario.steps.length };
        const { run } = await lab.command({
          action: 'replay',
          requestId: randomUUID(),
          id: scenario.id,
          version: scenario.version,
          all: true,
        });
        if (!run) throw Error('Missing scenario report.');
        return summarizeRun(run);
      } finally {
        await lab.close();
      }
    } finally {
      service.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function runFixture(
  raw: unknown,
  validateOnly: boolean,
  options: { offline?: boolean; rebindSigners?: boolean },
) {
  const fixture = parseFixture(raw);
  const dir = await mkdtemp(join(tmpdir(), 'sorobox-fixture-cli-'));
  try {
    const service = new PlaygroundService({ dataDir: dir });
    try {
      const lab = new Lab(service.store, undefined, false);
      try {
        await restoreScenarioData(fixtureToProject(fixture), service, lab);
        if (validateOnly) {
          const inspection = inspectFixture(fixture);
          return {
            state: 'validated',
            kind: 'fixture',
            scenario: fixture.scenario.name,
            steps: fixture.scenario.steps.length,
            fixture: {
              id: fixture.id,
              contentHash: fixture.contentHash,
              capture: fixture.capture,
              observations: inspection.observations,
              dependencies: inspection.dependencies,
            },
          };
        }
        if (!options.offline)
          throw new PlaygroundError(
            'OFFLINE_FLAG_REQUIRED',
            422,
            'Fixtures are captured observations and replay without upstream access. Pass --offline explicitly.',
            `Run: sorobox run ${fixture.name}.json --offline`,
          );
        const { run } = await lab.command({
          action: 'replayFixture',
          requestId: randomUUID(),
          fixture,
          rebind: options.rebindSigners === true,
        });
        if (!run) throw Error('Missing fixture replay report.');
        return {
          ...summarizeRun(run),
          fixture: {
            id: fixture.id,
            contentHash: fixture.contentHash,
            mixedLedger: fixture.capture.mixedLedger,
            ledgerRange: fixture.capture.sourceLedgerRange,
            coherentPointInTime: fixture.capture.coherentPointInTime,
          },
        };
      } finally {
        await lab.close();
      }
    } finally {
      service.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export async function captureScenario(path: string, outPath: string, parentPath?: string) {
  if (!outPath) throw Error('Pass --out <fixture.json>.');
  const parsed = parseProject(await readBounded(path)).playground;
  if (!parsed || parsed.scenarios.length !== 1)
    throw Error('Export exactly one saved scenario with Export scenario JSON.');
  const scenario = parsed.scenarios[0]!;
  const dir = await mkdtemp(join(tmpdir(), 'sorobox-capture-cli-'));
  try {
    const service = new PlaygroundService({ dataDir: dir });
    try {
      const lab = new Lab(service.store, undefined, false);
      try {
        await restoreScenarioData(parsed, service, lab);
        const { run } = await lab.command({
          action: 'replay',
          requestId: randomUUID(),
          id: scenario.id,
          version: scenario.version,
          all: true,
          capture: true,
        });
        if (!run) throw Error('Missing capture run report.');
        let parent: FixtureManifestV1['parent'] | undefined;
        if (parentPath) {
          const parsedParent = parseFixture(JSON.parse(await readBounded(parentPath)));
          parent = { id: parsedParent.id, contentHash: parsedParent.contentHash, kind: 'recapture' };
        }
        const { fixture } = lab.captureFixture(run.id, parent);
        const saved = lab.saveFixture(fixture);
        const sealed = saved.fixture;
        const body = JSON.stringify(sealed, null, 2);
        const pending = outPath + '.' + randomUUID();
        await writeFile(pending, body, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
        await rename(pending, outPath);
        return {
          state: run.state,
          cleanup: run.cleanup,
          fixture: {
            path: outPath,
            id: sealed.id,
            contentHash: sealed.contentHash,
            bytes: Buffer.byteLength(body),
            observations: sealed.observations.length,
            coherentPointInTime: sealed.capture.coherentPointInTime,
            mixedLedger: sealed.capture.mixedLedger,
          },
          inspection: inspectFixture(sealed),
          run: summarizeRun(run),
        };
      } finally {
        await lab.close();
      }
    } finally {
      service.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export async function inspectFixtureFile(path: string) {
  const raw = JSON.parse(await readBounded(path));
  if (raw?.format === 'sorobox-regression') return regressionReport(raw, true);
  const fixture = parseFixture(raw);
  return inspectFixture(fixture);
}

export async function compareReportFiles(aPath: string, bPath: string) {
  const read = async (path: string) => {
    const raw = JSON.parse(await readBounded(path));
    const run = raw?.run ?? raw;
    // Native reports retain entries. CLI reports expose the same evidence as
    // flattened steps. Older CLI exports only have their order as an identifier.
    if (Array.isArray(run?.steps) && !run.entries) {
      run.name = run.scenario;
      run.entries = run.steps.map((row: Record<string, unknown>, i: number) => ({
        ...row,
        rejected: row.rejected ?? row.expectedRejection,
        step: { ...row, id: row.id ?? String(i + 1), fn: row.method },
      }));
    }
    const ids = new Set<string>();
    if (!Array.isArray(run?.entries) || typeof run.state !== 'string')
      throw Error(`Not a SoroBox run report: ${path}`);
    for (const entry of run.entries) {
      const step = entry?.step;
      if (!step || typeof step.id !== 'string' || !step.id || ids.has(step.id) ||
          !['read', 'simulate', 'apply', 'assert', 'advance', 'override'].includes(step.kind) ||
          (step.kind !== 'advance' && typeof step.fn !== 'string') ||
          (entry.storage !== undefined && !Array.isArray(entry.storage)))
        throw Error(`Invalid or duplicate step in report: ${path}`);
      ids.add(step.id);
    }
    return run as LabRun;
  };
  return compareRuns(await read(aPath), await read(bPath));
}

export async function historyInspect(
  path: string,
  range?: { fromLedger: number; toLedger: number },
) {
  const raw = JSON.parse(await readBounded(path));
  const provider = new LocalHistoryProvider(raw);
  const ledgers = provider.dataset.ledgers.map((record) => record.header.sequence);
  const fromLedger = range?.fromLedger ?? Math.min(...ledgers);
  const toLedger = range?.toLedger ?? Math.max(...ledgers);
  const preflight = await provider.preflight({ fromLedger, toLedger });
  return {
    provider: provider.id,
    verificationLevel: provider.verificationLevel,
    contentHash: provider.dataset.contentHash,
    network: provider.dataset.network,
    continuity: provider.dataset.continuity,
    preflight,
    connected: createConnectedHistoryProvider(),
  };
}
