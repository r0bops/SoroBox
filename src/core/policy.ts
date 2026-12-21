// Regression policies evaluated with exact integer/rational arithmetic over
// immutable reports. Missing metrics fail closed as unevaluable; zero
// baselines never emit a percentage.

import { compareReports, type ReportComparison } from './inspector.js';
import type { LabRun } from './lab-types.js';
import type { ManifestBudgetRule, ManifestPolicy } from './policy-types.js';

export type BudgetMetric = 'fee' | 'cpuInsns' | 'memBytes';
export const BUDGET_METRIC_UNITS: Record<BudgetMetric, string> = {
  fee: 'stroops',
  cpuInsns: 'instructions',
  memBytes: 'bytes',
};

export interface PolicyCaseInput {
  key: string;
  entryId?: string;
  caseId?: string;
  state: string;
  failureLayer?: string;
  error?: string;
  skippedReason?: string;
  runId?: string;
  report?: LabRun;
}

export interface PolicyReportInput {
  cases: PolicyCaseInput[];
  profile?: { backend?: string; protocol?: number; authorizationMode?: string; connectivity?: string };
  suite?: { hash?: string };
  inputs?: { artifacts?: string[]; scenarioRevisions?: string[]; suite?: string };
  stateMode?: string;
  schema?: string | { report: number; backend: string; profile: string };
}

export interface PolicyViolation {
  caseKey: string;
  rule:
    | 'new-failure'
    | 'changed-assertion'
    | 'changed-output'
    | 'storage-change'
    | 'auth-change'
    | 'budget-absolute'
    | 'budget-percent'
    | 'missing-evidence'
    | 'incomparable';
  message: string;
  metric?: BudgetMetric;
  unit?: string;
  baseline?: unknown;
  candidate?: unknown;
  actual?: unknown;
  limit?: string;
}

export interface PolicyUnevaluable {
  caseKey: string;
  rule: string;
  metric?: BudgetMetric;
  reason: string;
}

export interface BudgetResult {
  caseKey: string;
  metric: BudgetMetric;
  unit: string;
  baseline: string | null;
  candidate: string | null;
  absoluteDelta: string | null;
  percent: string | null;
  absolute?: string;
  percentLimit?: string;
  verdict: 'pass' | 'fail' | 'unevaluable';
  note?: string;
}

export interface PolicyEvaluation {
  verdict: 'pass' | 'fail' | 'unevaluable';
  policyVersion: 1;
  cases: number;
  comparedCases: number;
  violations: PolicyViolation[];
  unevaluable: PolicyUnevaluable[];
  budgets: BudgetResult[];
  addedCases: string[];
  removedCases: string[];
  summary: string;
}

export interface RegressionPolicyInput {
  version?: 1;
  failOnNewFailures?: boolean;
  allowChangedAssertions?: boolean;
  allowChangedOutputs?: boolean;
  allowStorageChanges?: boolean;
  allowAuthChanges?: boolean;
  budgets?: Partial<Record<BudgetMetric, ManifestBudgetRule>>;
}

export function normalizePolicy(policy: ManifestPolicy | RegressionPolicyInput | undefined): Required<
  Pick<
    RegressionPolicyInput,
    'failOnNewFailures' | 'allowChangedAssertions' | 'allowChangedOutputs' | 'allowStorageChanges' | 'allowAuthChanges'
  >
> & { version: 1; budgets: Partial<Record<BudgetMetric, ManifestBudgetRule>> } {
  return {
    version: 1,
    failOnNewFailures: policy?.failOnNewFailures ?? true,
    allowChangedAssertions: policy?.allowChangedAssertions ?? false,
    allowChangedOutputs: policy?.allowChangedOutputs ?? false,
    allowStorageChanges: policy?.allowStorageChanges ?? false,
    allowAuthChanges: policy?.allowAuthChanges ?? false,
    budgets: policy?.budgets ?? {},
  };
}

const FAILED_STATES = new Set(['failed', 'invalid', 'blocked', 'interrupted', 'cancelled']);

/** Sum an exact integer simulation metric across a run; null if any step lacks it. */
export function sumRunMetric(run: LabRun, metric: BudgetMetric): { value: string | null; missingSteps: string[] } {
  if (!Array.isArray(run.entries) || !run.entries.length) return { value: null, missingSteps: ['run'] };
  let total = 0n;
  const missing: string[] = [];
  for (const entry of run.entries) {
    if (entry.skipped) continue;
    const raw =
      metric === 'fee'
        ? entry.simulation?.fee
        : metric === 'cpuInsns'
          ? entry.simulation?.resources?.cpuInsns
          : entry.simulation?.resources?.memBytes;
    if (raw === undefined || raw === null || !/^-?\d+$/.test(String(raw))) {
      missing.push(entry.step.id);
      continue;
    }
    total += BigInt(String(raw));
  }
  return { value: missing.length ? null : total.toString(), missingSteps: missing };
}

function parseDecimal(value: string): { numerator: bigint; denominator: bigint } {
  const [whole, fraction = ''] = value.split('.');
  const denominator = 10n ** BigInt(fraction.length);
  return { numerator: BigInt(whole!) * denominator + BigInt(fraction || '0'), denominator };
}

function percentString(delta: bigint, base: bigint): string | null {
  if (base === 0n) return null;
  // Exact to four decimal places for display only; comparisons use exact rationals.
  const scaled = (delta * 1000000n) / base;
  const negative = scaled < 0n;
  const abs = negative ? -scaled : scaled;
  const whole = abs / 10000n;
  const fraction = (abs % 10000n).toString().padStart(4, '0').replace(/0+$/, '');
  return `${negative ? '-' : ''}${whole}${fraction ? '.' + fraction : ''}`;
}

export function evaluateRegressionPolicy(
  baseline: PolicyReportInput,
  candidate: PolicyReportInput,
  policyInput?: ManifestPolicy | RegressionPolicyInput,
  options: { versionComparison?: boolean } = {},
): PolicyEvaluation {
  const policy = normalizePolicy(policyInput);
  const violations: PolicyViolation[] = [];
  const unevaluable: PolicyUnevaluable[] = [];
  const budgets: BudgetResult[] = [];
  // Report-level comparability: schema, profile, protocol, state mode and pins.
  const compatIssues: string[] = [];
  const schemaKey = (value: PolicyReportInput['schema']) =>
    typeof value === 'string' ? value : value ? `${value.report}:${value.backend}:${value.profile}` : undefined;
  if (schemaKey(baseline.schema) && schemaKey(candidate.schema) && schemaKey(baseline.schema) !== schemaKey(candidate.schema))
    compatIssues.push(`Report schema differs (${schemaKey(baseline.schema)} vs ${schemaKey(candidate.schema)}).`);
  if (baseline.profile && candidate.profile) {
    for (const key of ['backend', 'protocol', 'authorizationMode'] as const) {
      if (baseline.profile[key] !== undefined && candidate.profile[key] !== undefined && baseline.profile[key] !== candidate.profile[key])
        compatIssues.push(`Backend ${key} differs (${String(baseline.profile[key])} vs ${String(candidate.profile[key])}).`);
    }
  }
  if (baseline.stateMode && candidate.stateMode && baseline.stateMode !== candidate.stateMode)
    compatIssues.push(`State mode differs (${baseline.stateMode} vs ${candidate.stateMode}).`);
  if (baseline.suite?.hash && candidate.suite?.hash && baseline.suite.hash !== candidate.suite.hash)
    compatIssues.push('Pinned suite definitions differ.');
  if (baseline.inputs?.suite !== candidate.inputs?.suite)
    compatIssues.push('Suite revision differs between reports.');
  if (baseline.inputs?.artifacts && candidate.inputs?.artifacts && options.versionComparison !== true) {
    const a = [...baseline.inputs.artifacts].sort().join(',');
    const b = [...candidate.inputs.artifacts].sort().join(',');
    if (a !== b) compatIssues.push('Artifact digest sets differ between reports.');
  }
  if (compatIssues.length) {
    for (const reason of compatIssues) unevaluable.push({ caseKey: '$report', rule: 'incomparable-reports', reason });
  }
  const baselineByKey = new Map(baseline.cases.map((item) => [item.key, item]));
  const candidateByKey = new Map(candidate.cases.map((item) => [item.key, item]));
  const addedCases = candidate.cases.filter((item) => !baselineByKey.has(item.key)).map((item) => item.key);
  const removedCases = baseline.cases.filter((item) => !candidateByKey.has(item.key)).map((item) => item.key);
  if (baselineByKey.size !== baseline.cases.length || candidateByKey.size !== candidate.cases.length)
    unevaluable.push({ caseKey: '$report', rule: 'duplicate-case', reason: 'Case keys must be unique in both reports.' });
  for (const key of removedCases)
    unevaluable.push({ caseKey: key, rule: 'missing-case', reason: 'Candidate is missing a baseline case. Run both reports with the same selection.' });
  let comparedCases = 0;
  for (const candidateCase of candidate.cases) {
    const baseCase = baselineByKey.get(candidateCase.key);
    if (!baseCase) {
      if (policy.failOnNewFailures && FAILED_STATES.has(candidateCase.state))
        violations.push({
          caseKey: candidateCase.key,
          rule: 'new-failure',
          message: `New case ${candidateCase.key} failed (${candidateCase.state}${candidateCase.error ? `: ${candidateCase.error}` : ''}) with no baseline result.`,
          candidate: candidateCase.state,
        });
      continue;
    }
    if (baseCase.state === 'skipped' && candidateCase.state === 'skipped'
      && baseCase.skippedReason === 'Not selected for this run.' && candidateCase.skippedReason === baseCase.skippedReason) continue;
    if (![baseCase, candidateCase].every((item) => ['passed', 'failed'].includes(item.state))) {
      unevaluable.push({ caseKey: candidateCase.key, rule: 'incomplete-case', reason: 'One or both cases did not execute to completion.' });
    } else if (baseCase.report?.entries?.length && candidateCase.report?.entries?.length) {
      comparedCases++;
    } else {
      unevaluable.push({ caseKey: candidateCase.key, rule: 'missing-report', reason: 'Comparison requires step evidence from both runs.' });
    }
    const baseFailed = FAILED_STATES.has(baseCase.state);
    const candFailed = FAILED_STATES.has(candidateCase.state);
    if (policy.failOnNewFailures && !baseFailed && candFailed)
      violations.push({
        caseKey: candidateCase.key,
        rule: 'new-failure',
        message: `Case ${candidateCase.key} regressed from ${baseCase.state} to ${candidateCase.state}${candidateCase.failureLayer ? ` (${candidateCase.failureLayer})` : ''}.`,
        baseline: baseCase.state,
        candidate: candidateCase.state,
        ...(candidateCase.error ? { actual: candidateCase.error } : {}),
      });
    for (const item of [baseCase, candidateCase]) {
      if (item.report && (item.report.entries?.every((entry) => entry.skipped) ||
          (item.report.stateMode === 'captured-observations' && (item.report.transport?.mode !== 'offline-fixture'
            || item.report.transport.upstreamAttempts !== 0 || item.report.transport.misses !== 0)))) {
        unevaluable.push({ caseKey: item.key, rule: 'missing-evidence', reason: 'Execution evidence is empty or the offline capture was incomplete.' });
      }
      if (item.state === 'passed' && item.report && (item.report.state !== 'passed' || item.report.cleanup !== 'Complete'
        || item.report.entries?.some((entry) => entry.pending))) {
        unevaluable.push({ caseKey: item.key, rule: 'incomplete-run', reason: 'Passing cases require completed runs and cleanup.' });
      }
    }
    let comparison: ReportComparison | undefined;
    if (baseCase.report && candidateCase.report) {
      try {
        comparison = compareReports(baseCase.report, candidateCase.report);
      } catch {
        unevaluable.push({
          caseKey: candidateCase.key,
          rule: 'comparison',
          reason: 'Reports could not be aligned for policy evaluation.',
        });
      }
    }
    if (comparison) {
      const baseReport = baseCase.report!;
      const candReport = candidateCase.report!;
      const clockSensitive = [...baseReport.entries, ...candReport.entries].some(
        (entry) => entry.step.kind === 'advance' || entry.clock !== undefined,
      );
      const freshPrivate = (baseReport.stateMode ?? 'live-lazy-reads') === 'live-lazy-reads'
        && (candReport.stateMode ?? 'live-lazy-reads') === 'live-lazy-reads';
      const relevantIssues = comparison.comparability.issues.filter(
        (issue) =>
          !(['STARTING_LEDGER_DIFFERENCE', 'STARTING_CLOCK_DIFFERENCE'].includes(issue.code) && freshPrivate && !clockSensitive) &&
          !(options.versionComparison && issue.code === 'DEPENDENCY_DIFFERENCE' && issue.field.startsWith('deployment.')),
      );
      for (const issue of relevantIssues) {
        if (issue.code === 'SIGNER_DIFFERENCE' || issue.field.startsWith('authorization')) {
          if (!policy.allowAuthChanges)
            violations.push({
              caseKey: candidateCase.key,
              rule: 'auth-change',
              message: `Authorization context changed for ${candidateCase.key}: ${issue.message}`,
            });
        } else {
          unevaluable.push({
            caseKey: candidateCase.key,
            rule: 'incomparable-case',
            reason: `Comparison is not controlled: ${issue.message}`,
          });
        }
      }
      for (const aligned of comparison.aligned) {
        for (const diff of aligned.differences) {
          const where = `${candidateCase.key} step ${aligned.stepId}#${aligned.occurrence}`;
          if (['entry', 'operation', 'function', 'order', 'binding', 'target', 'inputs', 'override', 'clock'].includes(diff.field)
            || (diff.field === 'contractDigest' && !options.versionComparison)) {
            unevaluable.push({ caseKey: candidateCase.key, rule: 'incomparable-step', reason: where + ': ' + diff.explanation });
            continue;
          }
          if (diff.kind === 'evidence' || diff.missingEvidence) {
            violations.push({
              caseKey: candidateCase.key,
              rule: 'missing-evidence',
              message: `${where}: ${diff.explanation}`,
              baseline: diff.baseline,
              candidate: diff.branch,
            });
            continue;
          }
          if (['storage', 'storageMissing', 'storageLifetime'].includes(diff.field)) {
            if (!policy.allowStorageChanges)
              violations.push({
                caseKey: candidateCase.key,
                rule: 'storage-change',
                message: `${where}: storage changed (${diff.explanation}).`,
                baseline: diff.baseline,
                candidate: diff.branch,
              });
            continue;
          }
          if (diff.field === 'authEntries' || diff.field === 'authCount' || ['signer', 'signers', 'authActors', 'walletAuth', 'actor'].includes(diff.field)) {
            if (!policy.allowAuthChanges)
              violations.push({
                caseKey: candidateCase.key,
                rule: 'auth-change',
                message: `${where}: signing/auth context changed (${diff.explanation}).`,
                baseline: diff.baseline,
                candidate: diff.branch,
              });
            continue;
          }
          if (
            ['assertionOutcome', 'expected', 'expectedErrorMatched', 'rejected', 'failureLayer'].includes(diff.field)
          ) {
            if (!policy.allowChangedAssertions)
              violations.push({
                caseKey: candidateCase.key,
                rule: 'changed-assertion',
                message: `${where}: assertion changed (${diff.explanation}).`,
                baseline: diff.baseline,
                candidate: diff.branch,
              });
            continue;
          }
          if (
            ['output', 'events', 'eventPayloads', 'receipt', 'error', 'errorDomain', 'errorCode'].includes(diff.field)
          ) {
            if (!policy.allowChangedOutputs)
              violations.push({
                caseKey: candidateCase.key,
                rule: 'changed-output',
                message: `${where}: output or execution evidence changed (${diff.field}: ${diff.explanation}).`,
                baseline: diff.baseline,
                candidate: diff.branch,
              });
          }
        }
      }
      // Budgets are evaluated per case against comparable measurement sums.
      for (const metric of Object.keys(policy.budgets) as BudgetMetric[]) {
        const rule = policy.budgets[metric]!;
        const expectedUnit = BUDGET_METRIC_UNITS[metric];
        if (rule.unit !== expectedUnit) {
          unevaluable.push({
            caseKey: candidateCase.key,
            rule: `budget-${metric}`,
            metric,
            reason: `Budget ${metric} declares unit "${rule.unit}" but measurements use explicit unit "${expectedUnit}".`,
          });
          continue;
        }
        const baseSum = sumRunMetric(baseCase.report!, metric);
        const candSum = sumRunMetric(candidateCase.report!, metric);
        if (baseSum.value === null || candSum.value === null) {
          unevaluable.push({
            caseKey: candidateCase.key,
            rule: `budget-${metric}`,
            metric,
            reason: `Metric ${metric} (${expectedUnit}) is missing on ${baseSum.value === null ? 'baseline' : 'candidate'} steps: ${[...baseSum.missingSteps, ...candSum.missingSteps].slice(0, 6).join(', ')}.`,
          });
          budgets.push({
            caseKey: candidateCase.key,
            metric,
            unit: expectedUnit,
            baseline: baseSum.value,
            candidate: candSum.value,
            absoluteDelta: null,
            percent: null,
            ...(rule.absolute !== undefined ? { absolute: rule.absolute } : {}),
            ...(rule.percent !== undefined ? { percentLimit: rule.percent } : {}),
            verdict: 'unevaluable',
            note: 'Required metric is missing; absence is not treated as zero.',
          });
          continue;
        }
        const base = BigInt(baseSum.value);
        const cand = BigInt(candSum.value);
        const delta = cand - base;
        const percent = percentString(delta, base);
        const result: BudgetResult = {
          caseKey: candidateCase.key,
          metric,
          unit: expectedUnit,
          baseline: base.toString(),
          candidate: cand.toString(),
          absoluteDelta: delta.toString(),
          percent,
          ...(rule.absolute !== undefined ? { absolute: rule.absolute } : {}),
          ...(rule.percent !== undefined ? { percentLimit: rule.percent } : {}),
          verdict: 'pass',
        };
        let evaluated = false;
        if (rule.absolute !== undefined) {
          const limit = BigInt(rule.absolute);
          evaluated = true;
          if (delta > limit) {
            result.verdict = 'fail';
            violations.push({
              caseKey: candidateCase.key,
              rule: 'budget-absolute',
              metric,
              unit: expectedUnit,
              message: `Case ${candidateCase.key}: ${metric} absolute regression ${delta} ${expectedUnit} exceeds ${rule.absolute} ${expectedUnit} (baseline ${base}, candidate ${cand}).`,
              baseline: base.toString(),
              candidate: cand.toString(),
              actual: delta.toString(),
              limit: rule.absolute,
            });
          }
        }
        if (rule.percent !== undefined) {
          if (base === 0n) {
            if (rule.absolute === undefined) {
              result.verdict = 'unevaluable';
              result.note = 'Zero baseline has no percentage; provide an explicit absolute budget.';
              unevaluable.push({
                caseKey: candidateCase.key,
                rule: 'budget-percent',
                metric,
                reason: `Case ${candidateCase.key}: zero ${metric} baseline cannot be evaluated with a percentage budget.`,
              });
            } else {
              result.note = 'Zero baseline: relative budget ignored because an explicit absolute budget was evaluated.';
            }
          } else {
            const { numerator, denominator } = parseDecimal(rule.percent);
            // delta / base <= numerator / (100 * denominator)
            if (delta * 100n * denominator > base * numerator) {
              result.verdict = 'fail';
              violations.push({
                caseKey: candidateCase.key,
                rule: 'budget-percent',
                metric,
                unit: expectedUnit,
                message: `Case ${candidateCase.key}: ${metric} regression ${percent ?? 'n/a'}% exceeds ${rule.percent}% (baseline ${base}, candidate ${cand}).`,
                baseline: base.toString(),
                candidate: cand.toString(),
                actual: delta.toString(),
                limit: `${rule.percent}%`,
              });
            }
            evaluated = true;
          }
        }
        if (!evaluated && result.verdict === 'pass') result.verdict = 'unevaluable';
        budgets.push(result);
      }
    }
  }
  if (!comparedCases)
    unevaluable.push({ caseKey: '$report', rule: 'no-overlap', reason: 'No completed cases with matching keys and run evidence.' });
  const verdict: PolicyEvaluation['verdict'] =
    violations.length > 0 ? 'fail' : unevaluable.length > 0 ? 'unevaluable' : 'pass';
  const summary =
    verdict === 'pass'
      ? `Policy passed across ${comparedCases} comparable case(s).`
      : verdict === 'fail'
        ? `Policy failed with ${violations.length} violation(s) across ${comparedCases} case(s).`
        : `Policy could not be fully evaluated (${unevaluable.length} unevaluable check(s)); evidence is incomplete or incomparable.`;
  return {
    verdict,
    policyVersion: 1,
    cases: candidate.cases.length,
    comparedCases,
    violations,
    unevaluable,
    budgets,
    addedCases,
    removedCases,
    summary,
  };
}
