import type { Entry, LabRun, SimulationEvidence } from './lab-types.js';

export interface RunDifference {
  stepId: string;
  field: string;
  baseline: unknown;
  branch: unknown;
  explanation: string;
}

export interface ComparisonResult {
  baseline: { id: string; name: string; state: string; mode?: string };
  branch: { id: string; name: string; state: string; mode?: string };
  steps: Array<{
    stepId: string;
    binding: string;
    status: 'identical' | 'changed' | 'only-baseline' | 'only-branch';
    differences: RunDifference[];
    resourceDelta?: {
      fee?: { baseline: string | null; branch: string | null; estimateOnly: true };
      cpuInsns?: { baseline: string | null; branch: string | null };
      memBytes?: { baseline: string | null; branch: string | null };
      events?: { baseline: number | null; branch: number | null };
      authEntries?: { baseline: number; branch: number };
      appliedChanges?: { baseline: number | null; branch: number | null };
    };
  }>;
  summary: {
    matched: boolean;
    changedSteps: number;
    totalSteps: number;
    explanation: string;
    estimatesVsMeasured: string;
  };
}

function stable(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value ?? null);
  if (Array.isArray(value)) return '[' + value.map(stable).join(',') + ']';
  return (
    '{' +
    Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, item]) => JSON.stringify(key) + ':' + stable(item))
      .join(',') +
    '}'
  );
}

function resourceDelta(a?: SimulationEvidence, b?: SimulationEvidence, ea?: Entry, eb?: Entry) {
  const delta: NonNullable<ComparisonResult['steps'][number]['resourceDelta']> = {};
  if (a || b) {
    const feeA = a?.fee ?? null;
    const feeB = b?.fee ?? null;
    const cpuA = a?.resources?.cpuInsns ?? null;
    const cpuB = b?.resources?.cpuInsns ?? null;
    const memA = a?.resources?.memBytes ?? null;
    const memB = b?.resources?.memBytes ?? null;
    const evA = a?.events ?? null;
    const evB = b?.events ?? null;
    const auA = a?.auth ?? 0;
    const auB = b?.auth ?? 0;
    if (feeA !== feeB)
      delta.fee = { baseline: feeA, branch: feeB, estimateOnly: true };
    if (cpuA !== cpuB) delta.cpuInsns = { baseline: cpuA, branch: cpuB };
    if (memA !== memB) delta.memBytes = { baseline: memA, branch: memB };
    if (evA !== evB) delta.events = { baseline: evA, branch: evB };
    if (auA !== auB) delta.authEntries = { baseline: auA, branch: auB };
  }
  const changesA = ea?.receipt?.appliedChanges ?? null;
  const changesB = eb?.receipt?.appliedChanges ?? null;
  if (changesA !== changesB)
    delta.appliedChanges = { baseline: changesA, branch: changesB };
  return Object.keys(delta).length ? delta : undefined;
}

function stepBinding(entry: Entry): string {
  const step = entry.step;
  return [step.id, step.kind, entry.deployment ?? step.deployment ?? 'default', step.actor, step.fn].join('::');
}

function fieldDifferences(base: Entry | undefined, branch: Entry | undefined, stepId: string): RunDifference[] {
  if (!base || !branch) {
    return [
      {
        stepId,
        field: 'entry',
        baseline: base ? 'present' : 'missing',
        branch: branch ? 'present' : 'missing',
        explanation: base
          ? 'The branch stopped before this baseline step.'
          : 'The branch contains a step that is absent from the baseline.',
      },
    ];
  }
  const diffs: RunDifference[] = [];
  const add = (field: string, left: unknown, right: unknown, explanation: string) => {
    if (stable(left) !== stable(right)) diffs.push({ stepId, field, baseline: left, branch: right, explanation });
  };
  add('inputs', base.args ?? base.step.args, branch.args ?? branch.step.args, 'Resolved input arguments differ.');
  add('comparison', base.step.compare, branch.step.compare, 'The assertion operator differs.');
  add('skipped', Boolean(base.skipped), Boolean(branch.skipped), 'Execution was skipped in one run.');
  add('actor', base.step.actor, branch.step.actor, 'The calling actor differs.');
  add('deployment', base.deployment ?? null, branch.deployment ?? null, 'The target deployment binding differs.');
  add('contractDigest', base.artifactSha256 ?? null, branch.artifactSha256 ?? null, 'The deployed code digest differs.');
  add('clock', base.clock ?? null, branch.clock ?? null, 'The requested or observed ledger clock differs.');
  add('output', base.result ?? null, branch.result ?? null, 'The typed return value differs.');
  add('expected', base.expected ?? null, branch.expected ?? null, 'The expected assertion value differs.');
  add('assertion', base.errorInfo?.domain === 'assertion' ? base.error : null, branch.errorInfo?.domain === 'assertion' ? branch.error : null, 'Assertion outcome differs.');
  add('rejected', Boolean(base.rejected), Boolean(branch.rejected), 'Expected rejection classification differs.');
  add('error', base.error ?? null, branch.error ?? null, 'Execution error differs.');
  add(
    'state',
    (base.storage ?? []).map((row) => ({ key: row.key, before: row.before, after: row.after })),
    (branch.storage ?? []).map((row) => ({ key: row.key, before: row.before, after: row.after })),
    'Observed private state writes differ.',
  );
  add('expectedError', base.expectedErrorMatched ?? null, branch.expectedErrorMatched ?? null, 'Matched expected error evidence differs.');
  return diffs;
}

export function compareRuns(baseline: LabRun, branch: LabRun): ComparisonResult {
  const baseById = new Map(baseline.entries.map((entry) => [entry.step.id, entry]));
  const branchById = new Map(branch.entries.map((entry) => [entry.step.id, entry]));
  const ids = [...new Set([...baseById.keys(), ...branchById.keys()])];
  const steps: ComparisonResult['steps'] = [];
  let changedSteps = 0;
  for (const id of ids) {
    const a = baseById.get(id);
    const b = branchById.get(id);
    if (a && b && stepBinding(a) !== stepBinding(b)) {
      const differences = fieldDifferences(a, b, id);
      differences.unshift({
        stepId: id,
        field: 'binding',
        baseline: stepBinding(a),
        branch: stepBinding(b),
        explanation: 'The stable step binding (kind, target, actor or function) changed.',
      });
      changedSteps++;
      steps.push({ stepId: id, binding: stepBinding(b), status: 'changed', differences });
      continue;
    }
    const differences = fieldDifferences(a, b, id);
    const status = !a ? 'only-branch' : !b ? 'only-baseline' : differences.length ? 'changed' : 'identical';
    if (status !== 'identical') changedSteps++;
    const resource = resourceDelta(a?.simulation, b?.simulation, a, b);
    steps.push({
      stepId: id,
      binding: stepBinding(a ?? b!),
      status,
      differences,
      ...(resource ? { resourceDelta: resource } : {}),
    });
  }
  const firstChanged = steps.find((step) => step.status !== 'identical');
  const sameOutcome = baseline.state === branch.state && baseline.error === branch.error;
  const explanation =
    !sameOutcome ? 'Run outcomes differ. Check the run status and errors.' :
    changedSteps === 0
      ? 'All matched steps produced identical deterministic outputs, assertions, state writes and errors.'
      : firstChanged
        ? `Step "${firstChanged.stepId}" differs first: ${(firstChanged.differences[0]?.explanation ?? 'input or state changed')}` +
          (firstChanged.differences[0]
            ? ` (${firstChanged.differences[0].field}: ${JSON.stringify(firstChanged.differences[0].baseline)} → ${JSON.stringify(firstChanged.differences[0].branch)})`
            : '')
        : 'Runs differ.';
  const budget = budgetExplanation(branch);
  return {
    baseline: {
      id: baseline.id,
      name: baseline.name,
      state: baseline.state,
      ...(baseline.stateMode ? { mode: baseline.stateMode } : {}),
    },
    branch: {
      id: branch.id,
      name: branch.name,
      state: branch.state,
      ...(branch.stateMode ? { mode: branch.stateMode } : {}),
    },
    steps,
    summary: {
      matched: changedSteps === 0 && sameOutcome,
      changedSteps,
      totalSteps: ids.length,
      explanation: budget ? `${explanation} ${budget}` : explanation,
      estimatesVsMeasured:
        'Fees and CPU/memory figures are simulation estimates. Applied changes come from private receipts. Resource limits are reported separately only when the backend supplies them.',
    },
  };
}

/** Turn a host budget failure into a concrete, non-synthetic explanation. */
export function budgetExplanation(run: LabRun): string | undefined {
  const failed = run.entries.find(
    (entry) =>
      entry.error &&
      /budget|ExceededLimit|resource limit|out of budget/i.test(entry.error),
  );
  if (!failed) return undefined;
  const step = failed.step;
  const resources = failed.simulation?.resources;
  const observed = resources
    ? ` Observed simulation counters: CPU=${resources.cpuInsns ?? 'unavailable'}, memory=${resources.memBytes ?? 'unavailable'}.`
    : ' The backend did not supply resource counters for the failing attempt.';
  return (
    `Budget exhaustion at step "${step.id}" (${step.actor} · ${step.fn}): the host rejected the invocation before a successful result was produced.` +
    observed +
    ' Review loop counts or storage iteration in the contract; this report does not substitute a result or raise the default budget.'
  );
}
