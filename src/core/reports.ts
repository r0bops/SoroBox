// Versioned machine reports, text summaries and JUnit output. Every serializer
// sanitizes untrusted labels, XML characters and formula-like text.

import type { LabRun } from './lab-types.js';
import type { SuiteDefinition, SuiteJob, SuiteCaseResult } from './suite.js';
import type { PolicyEvaluation } from './policy.js';
import { authorizationMode } from './admission.js';
import { PlaygroundError } from './playground-errors.js';

export const REPORT_FORMAT = 'sorobox-report' as const;
export const REPORT_VERSION = 1 as const;
export const REPORT_LIMIT = 32 * 1024 * 1024;

export type ReportVerdict = 'passed' | 'failed' | 'blocked' | 'cancelled' | 'interrupted';

export interface MachineReportProfile {
  backend: string;
  protocol: number;
  authorizationMode: string;
  connectivity: string;
  signed: boolean;
  profileId?: string;
}

export interface MachineReportProvenance {
  stateMode?: string;
  origin?: unknown;
  fixtureHash?: string;
  synthetic: boolean;
  note: string;
}

export interface MachineReportCase {
  key: string;
  entryId?: string;
  caseId?: string;
  state: SuiteCaseResult['state'] | 'passed' | 'failed';
  runId?: string;
  runState?: string;
  failureLayer?: string;
  error?: string;
  skippedReason?: string;
  durationMs?: number;
  expectations?: SuiteCaseResult['expectations'];
  report?: LabRun;
}

export interface MachineReportV1 {
  format: typeof REPORT_FORMAT;
  version: typeof REPORT_VERSION;
  id: string;
  name: string;
  createdAt: string;
  tool: { name: 'sorobox'; version: string };
  planHash?: string;
  suite?: { id: string; revision: number; name: string; hash?: string };
  job?: {
    id: string;
    status: string;
    attempt: number;
    parentJobId?: string;
    counts: SuiteJob['counts'];
    startedAt: string;
    finishedAt?: string;
    cleanup?: string;
    error?: string;
  };
  schema: { report: 1; backend: string; profile: string };
  profile: MachineReportProfile;
  provenance: MachineReportProvenance;
  inputs: { artifacts: string[]; scenarioRevisions: string[]; suite?: string };
  cases: MachineReportCase[];
  verdict: ReportVerdict;
  durationMs: number;
  skippedReasons: string[];
  policy?: PolicyEvaluation;
  comparison?: { baselineReportId: string; matched: boolean; controlled: boolean; summary: string };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function cleanLabel(value: unknown, max = 200): string {
  return String(value ?? '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\x00-\x1f\x7f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

/** Neutralise spreadsheet-formula-like cells for CSV/TSV exports. */
export function formulaSafeCell(value: unknown): string {
  const text = String(value ?? '');
  return /^[=+@\t\r]/.test(text) || /^-(?!\d)/.test(text) ? "'" + text : text;
}

export function sanitizeXmlText(value: unknown, max = 4000): string {
  return String(value ?? '')
    .slice(0, max)
    // XML 1.0 forbids most control characters.
    // eslint-disable-next-line no-control-regex
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\ufffe\uffff]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function defaultProfile(signed = false, backend = 'soroban-fork-private', protocol = 30): MachineReportProfile {
  return {
    backend,
    protocol,
    authorizationMode: signed ? 'verified-signatures' : 'trusted-local',
    connectivity: 'private',
    signed,
    profileId: signed ? 'private-source-signature-v1' : 'trusted-local',
  };
}

function profileFromRuns(runs: LabRun[], fallback?: Partial<MachineReportProfile>): MachineReportProfile {
  const first = runs.find((run) => run.authorizationMode || run.backend || run.protocol !== undefined);
  const signed = Boolean(first?.setup.environment.signed ?? fallback?.signed);
  const mode = first?.authorizationMode ?? authorizationMode(first?.setup.environment ?? { signed });
  const backend = first?.backend ?? fallback?.backend ?? 'soroban-fork-private';
  const protocol = first?.protocol ?? fallback?.protocol ?? 30;
  return {
    backend: String(backend),
    protocol: Number(protocol),
    authorizationMode: mode,
    connectivity: first?.stateMode === 'captured-observations' ? 'offline-fixture' : (fallback?.connectivity ?? 'private'),
    signed,
    profileId: mode === 'weighted-signatures' ? 'private-weighted-v1' : mode === 'two-of-two'
      ? 'private-two-of-two-v1'
      : fallback?.profileId ?? (signed ? 'private-source-signature-v1' : 'trusted-local'),
  };
}

function collectArtifacts(runs: LabRun[]): string[] {
  const shas = new Set<string>();
  for (const run of runs) {
    for (const dep of [run.deployment, ...(run.deployments ?? [])]) {
      if (!dep) continue;
      const sha = dep.verifiedCodeSha256 ?? dep.artifactSha256;
      if (sha) shas.add(sha);
    }
    for (const step of run.scenario?.steps ?? []) {
      if (step.registerChild) shas.add(step.registerChild.artifactId.replace(/^art_/, ''));
      if (step.expectedCode) shas.add(step.expectedCode);
    }
  }
  return [...shas].sort();
}

function scenarioRevisions(runs: LabRun[]): string[] {
  const ids = new Set<string>();
  for (const run of runs) if (run.scenario) ids.add(`${run.scenario.id}@${run.scenario.version}`);
  return [...ids].sort();
}

function verdictForCases(cases: MachineReportCase[]): ReportVerdict {
  if (cases.some((item) => item.state === 'interrupted')) return 'interrupted';
  if (cases.some((item) => item.state === 'failed' || item.state === 'invalid')) return 'failed';
  if (cases.some((item) => item.state === 'blocked')) return 'blocked';
  if (cases.length && cases.every((item) => item.state === 'cancelled')) return 'cancelled';
  if (cases.some((item) => item.state === 'cancelled')) return 'cancelled';
  if (cases.length && cases.every((item) => item.state === 'skipped')) return 'cancelled';
  return 'passed';
}

export function createMachineReport(input: {
  id?: string;
  name: string;
  createdAt?: string;
  toolVersion?: string;
  planHash?: string;
  suite?: MachineReportV1['suite'];
  job?: MachineReportV1['job'];
  cases: MachineReportCase[];
  profile?: Partial<MachineReportProfile>;
  provenance?: Partial<MachineReportProvenance>;
  inputs?: { artifacts?: string[]; scenarioRevisions?: string[]; suite?: string };
  verdict?: ReportVerdict;
  durationMs?: number;
  policy?: PolicyEvaluation;
}): MachineReportV1 {
  const runs = input.cases.map((item) => item.report).filter((item): item is LabRun => Boolean(item));
  const profile = profileFromRuns(runs, input.profile);
  const durationMs =
    input.durationMs ??
    input.cases.reduce((sum, item) => sum + (item.durationMs ?? 0), 0);
  const skippedReasons = [
    ...new Set(
      input.cases
        .filter((item) => item.skippedReason || item.state === 'skipped' || item.state === 'cancelled')
        .map((item) => `${item.key}: ${item.skippedReason ?? item.state}`),
    ),
  ];
  const firstRun = runs[0];
  const fixtureHash = firstRun?.origin?.fixtureHash;
  return {
    format: REPORT_FORMAT,
    version: REPORT_VERSION,
    id: input.id ?? 'rep-' + globalThis.crypto.randomUUID(),
    name: cleanLabel(input.name, 120) || 'SoroBox report',
    createdAt: input.createdAt ?? new Date().toISOString(),
    tool: { name: 'sorobox', version: input.toolVersion ?? '0.1.0' },
    ...(input.planHash ? { planHash: input.planHash } : {}),
    ...(input.suite ? { suite: input.suite } : {}),
    ...(input.job ? { job: input.job } : {}),
    schema: { report: 1, backend: profile.backend, profile: profile.profileId ?? profile.authorizationMode },
    profile,
    provenance: {
      ...(firstRun?.stateMode ? { stateMode: firstRun.stateMode } : {}),
      ...(firstRun?.origin ? { origin: firstRun.origin } : {}),
      ...(fixtureHash ? { fixtureHash } : {}),
      synthetic: Boolean(fixtureHash && firstRun?.stateMode === 'captured-observations' && firstRun.origin?.source?.includes('fixture')),
      note: 'Local private execution evidence; not a public network receipt.',
      ...(input.provenance ?? {}),
    },
    inputs: {
      artifacts: input.inputs?.artifacts ?? collectArtifacts(runs),
      scenarioRevisions: input.inputs?.scenarioRevisions ?? scenarioRevisions(runs),
      ...(input.inputs?.suite ? { suite: input.inputs.suite } : {}),
    },
    cases: input.cases,
    verdict: input.verdict ?? (input.job ? verdictFromJobStatus(input.job.status) : verdictForCases(input.cases)),
    durationMs,
    skippedReasons,
    ...(input.policy ? { policy: input.policy } : {}),
  };
}

export function verdictFromJobStatus(status: string): ReportVerdict {
  if (status === 'passed') return 'passed';
  if (status === 'failed' || status === 'invalid') return 'failed';
  if (status === 'blocked') return 'blocked';
  if (status === 'cancelled') return 'cancelled';
  if (status === 'interrupted') return 'interrupted';
  return 'blocked';
}

export function reportFromJob(input: {
  job: SuiteJob;
  suite: SuiteDefinition;
  runs: Map<string, LabRun>;
  policy?: PolicyEvaluation;
  suiteHash?: string;
}): MachineReportV1 {
  const cases: MachineReportCase[] = input.job.cases.map((item) => {
    const run = item.runId ? input.runs.get(item.runId) : undefined;
    return {
      key: item.key,
      entryId: item.entryId,
      caseId: item.caseId,
      state: item.state,
      ...(item.runId ? { runId: item.runId } : {}),
      ...(item.runState ? { runState: item.runState } : {}),
      ...(item.failureLayer ? { failureLayer: item.failureLayer } : {}),
      ...(item.error ? { error: item.error } : {}),
      ...(item.skippedReason ? { skippedReason: item.skippedReason } : {}),
      ...(item.durationMs !== undefined ? { durationMs: item.durationMs } : {}),
      ...(item.expectations ? { expectations: item.expectations } : {}),
      ...(run ? { report: run } : {}),
    };
  });
  return createMachineReport({
    name: `${input.suite.name} · revision ${input.suite.revision}`,
    planHash: input.job.planDigest,
    suite: {
      id: input.suite.id,
      revision: input.suite.revision,
      name: input.suite.name,
      ...(input.suiteHash ? { hash: input.suiteHash } : {}),
    },
    job: {
      id: input.job.id,
      status: input.job.status,
      attempt: input.job.attempt,
      ...(input.job.parentJobId ? { parentJobId: input.job.parentJobId } : {}),
      counts: input.job.counts,
      startedAt: input.job.startedAt,
      ...(input.job.finishedAt ? { finishedAt: input.job.finishedAt } : {}),
      ...(input.job.cleanup ? { cleanup: input.job.cleanup } : {}),
      ...(input.job.error ? { error: input.job.error } : {}),
    },
    cases,
    inputs: { suite: `${input.suite.id}@${input.suite.revision}` },
    verdict: verdictFromJobStatus(input.job.status),
    durationMs:
      input.job.finishedAt && input.job.startedAt
        ? Math.max(0, Date.parse(input.job.finishedAt) - Date.parse(input.job.startedAt))
        : undefined,
    ...(input.policy ? { policy: input.policy } : {}),
  });
}

export function reportFromRun(input: {
  run: LabRun;
  name?: string;
  caseKey?: string;
  policy?: PolicyEvaluation;
  suite?: MachineReportV1['suite'];
}): MachineReportV1 {
  const { run } = input;
  const caseState: MachineReportCase['state'] =
    run.state === 'passed' || run.state === 'active' || run.state === 'ready'
      ? 'passed'
      : run.state === 'interrupted'
        ? 'interrupted'
        : run.state === 'stopped'
          ? 'cancelled'
          : 'failed';
  const failedEntry = [...run.entries].reverse().find((entry) => entry.error || entry.errorInfo?.domain);
  const failureMessage = run.error ?? failedEntry?.error ?? failedEntry?.errorInfo?.message;
  const cases: MachineReportCase[] = [
    {
      key: input.caseKey ?? run.scenario?.id ?? run.id,
      ...(run.scenario?.name ? { caseId: run.scenario.name } : {}),
      state: caseState,
      runId: run.id,
      runState: run.state,
      ...(failureMessage ? { error: failureMessage } : {}),
      ...(failedEntry?.errorInfo?.domain ? { failureLayer: failedEntry.errorInfo.domain } : {}),
      report: run,
    },
  ];
  return createMachineReport({
    name: input.name ?? run.scenario?.name ?? run.name,
    cases,
    ...(input.policy ? { policy: input.policy } : {}),
    ...(input.suite ? { suite: input.suite } : {}),
    verdict: caseState === 'passed' ? 'passed' : caseState === 'failed' ? 'failed' : caseState,
  });
}

export function attachPolicy(report: MachineReportV1, policy: PolicyEvaluation): MachineReportV1 {
  const verdict: ReportVerdict =
    policy.verdict !== 'pass' && report.verdict === 'passed' ? 'failed' : report.verdict;
  const parsed = parseMachineReport({ ...report, policy, verdict });
  return parsed;
}

function bounded(value: unknown, depth = 0, nodes = { count: 0 }): void {
  if (++nodes.count > 500_000) throw new PlaygroundError('INVALID_REPORT', 422, 'Report exceeds the object limit.', 'Export a smaller selection.');
  if (depth > 64) throw new PlaygroundError('INVALID_REPORT', 422, 'Report exceeds the nesting limit.', 'Export a smaller selection.');
  if (Array.isArray(value)) for (const item of value) bounded(item, depth + 1, nodes);
  else if (isRecord(value))
    for (const [key, item] of Object.entries(value)) {
      if (key === '__proto__' || key === 'prototype' || key === 'constructor')
        throw new PlaygroundError('INVALID_REPORT', 422, 'Report contains a forbidden key.', 'Use a trusted report.');
      bounded(item, depth + 1, nodes);
    }
}

export function parseMachineReport(raw: unknown): MachineReportV1 {
  if (typeof raw === 'string') {
    if (new TextEncoder().encode(raw).length > REPORT_LIMIT)
      throw new PlaygroundError('REPORT_TOO_LARGE', 413, 'Report exceeds the 32 MiB limit.', 'Reduce the report selection.');
    try {
      raw = JSON.parse(raw);
    } catch {
      throw new PlaygroundError('INVALID_REPORT', 422, 'Report is not valid JSON.', 'Choose a SoroBox JSON report.');
    }
  }
  if (!isRecord(raw)) throw new PlaygroundError('INVALID_REPORT', 422, 'Report must be an object.', 'Choose a SoroBox JSON report.');
  bounded(raw);
  if (raw.format !== REPORT_FORMAT)
    throw new PlaygroundError('INVALID_REPORT', 422, 'Unsupported report format.', 'Use a sorobox-report file.');
  if (raw.version !== REPORT_VERSION) {
    if (typeof raw.version === 'number' && raw.version > REPORT_VERSION)
      throw new PlaygroundError('UNSUPPORTED_REPORT_VERSION', 422, `Report version ${raw.version} is newer than supported version ${REPORT_VERSION}.`, 'Upgrade SoroBox or ask for a compatible report.');
    throw new PlaygroundError('UNSUPPORTED_REPORT_VERSION', 422, 'Unsupported report version.', 'Use a version 1 report.');
  }
  if (!Array.isArray(raw.cases))
    throw new PlaygroundError('INVALID_REPORT', 422, 'Report cases are missing.', 'Use a SoroBox machine report.');
  if (raw.cases.length > 2000)
    throw new PlaygroundError('INVALID_REPORT', 422, 'Report contains more than 2000 cases.', 'Split the run into smaller reports.');
  if (!isRecord(raw.profile) || !isRecord(raw.schema))
    throw new PlaygroundError('INVALID_REPORT', 422, 'Report profile or schema is missing.', 'Include backend, protocol and profile metadata.');
  for (const item of raw.cases)
    if (!isRecord(item) || typeof item.key !== 'string' || typeof item.state !== 'string')
      throw new PlaygroundError('INVALID_REPORT', 422, 'Report case is malformed.', 'Re-export the report.');
  return raw as unknown as MachineReportV1;
}

export function renderTextReport(report: MachineReportV1): string {
  const lines: string[] = [];
  lines.push(`${report.name}`);
  lines.push(`Verdict: ${report.verdict.toUpperCase()} · ${report.cases.length} case(s) · ${report.profile.backend} · Protocol ${report.profile.protocol} · ${report.profile.authorizationMode}`);
  if (report.planHash) lines.push(`Plan: ${report.planHash}`);
  const counts: Record<string, number> = {};
  for (const item of report.cases) counts[item.state] = (counts[item.state] ?? 0) + 1;
  lines.push(
    'Counts: ' +
      Object.entries(counts)
        .sort()
        .map(([state, count]) => `${state}=${count}`)
        .join(' '),
  );
  for (const item of report.cases) {
    const mark =
      item.state === 'passed' ? 'PASS' : item.state === 'failed' ? 'FAIL' : item.state.toUpperCase();
    lines.push(
      `  [${mark}] ${cleanLabel(item.key, 80)}${item.durationMs !== undefined ? ` (${item.durationMs}ms)` : ''}${item.failureLayer ? ` · layer=${item.failureLayer}` : ''}${item.error ? ` · ${cleanLabel(item.error, 160)}` : ''}${item.skippedReason && item.state !== 'passed' ? ` · ${cleanLabel(item.skippedReason, 120)}` : ''}`,
    );
  }
  if (report.policy) {
    lines.push(`Policy: ${report.policy.verdict.toUpperCase()} · ${report.policy.summary}`);
    for (const violation of report.policy.violations) lines.push(`  - ${violation.rule} [${cleanLabel(violation.caseKey, 60)}]: ${cleanLabel(violation.message, 220)}`);
    for (const item of report.policy.unevaluable) lines.push(`  ? ${item.rule} [${cleanLabel(item.caseKey, 60)}]: ${cleanLabel(item.reason, 220)}`);
  }
  if (report.provenance.note) lines.push(`Provenance: ${report.provenance.note}`);
  return lines.join('\n') + '\n';
}

const INFRA_LAYERS = new Set([
  'transport',
  'worker',
  'host_budget',
  'host',
  'unsupported',
  'unknown',
  'unknown_write',
  'protocol_mismatch',
  'missing_dependency',
  'conflict',
]);

function junitOutcome(item: MachineReportCase, violations: PolicyEvaluation['violations']) {
  const caseViolations = violations.filter((violation) => violation.caseKey === item.key);
  const failures: Array<{ type: string; message: string; body?: string }> = [];
  const errors: Array<{ type: string; message: string; body?: string }> = [];
  if (item.state === 'failed' || item.state === 'invalid') {
    const layer = item.failureLayer ?? '';
    const detail = item.error ?? (item.state === 'invalid' ? 'Case definition or inputs were invalid.' : 'Case failed.');
    if (item.state === 'invalid' || !INFRA_LAYERS.has(layer)) failures.push({ type: 'AssertionFailure', message: cleanLabel(detail, 500), body: detail });
    else errors.push({ type: 'InfrastructureError', message: cleanLabel(detail, 500), body: detail });
  } else if (item.state === 'blocked' || item.state === 'interrupted') {
    errors.push({
      type: item.state === 'blocked' ? 'Blocked' : 'Interrupted',
      message: cleanLabel(item.error ?? item.skippedReason ?? `Case ${item.state}.`, 500),
      body: item.error ?? item.skippedReason,
    });
  }
  for (const violation of caseViolations)
    failures.push({
      type: `Policy:${violation.rule}`,
      message: cleanLabel(violation.message, 500),
      body: JSON.stringify({ rule: violation.rule, baseline: violation.baseline, candidate: violation.candidate, metric: violation.metric, unit: violation.unit }),
    });
  const skipped =
    item.state === 'skipped' || item.state === 'cancelled'
      ? item.skippedReason ?? (item.state === 'cancelled' ? 'Cancelled before completion.' : 'Not run.')
      : undefined;
  return { failures, errors, skipped, expectationFailures: item.expectations?.filter((expectation) => !expectation.matched) ?? [] };
}

export function serializeJUnit(report: MachineReportV1): string {
  const violations: PolicyEvaluation['violations'] = [
    ...(report.policy?.violations ?? []),
    ...(report.policy?.unevaluable ?? []).map((issue) => ({
      caseKey: issue.caseKey, rule: 'incomparable' as const, message: issue.reason,
    })),
  ];
  const reportLevel = violations.filter((violation) => violation.caseKey === '$report' || !report.cases.some((item) => item.key === violation.caseKey));
  const rows = report.cases.map((item) => ({ item, outcome: junitOutcome(item, violations) }));
  const synthetic = reportLevel.length
    ? [
        {
          item: { key: 'policy', caseId: 'policy', state: 'failed' as const, entryId: 'policy', durationMs: 0 },
          outcome: {
            failures: reportLevel.map((violation) => ({
              type: `Policy:${violation.rule}`,
              message: cleanLabel(violation.message, 500),
              body: JSON.stringify(violation),
            })),
            errors: [],
            skipped: undefined,
            expectationFailures: [],
          },
        },
      ]
    : [];
  const all = [...rows, ...synthetic];
  const failures = all.filter((row) => row.outcome.failures.length > 0).length;
  const errors = all.filter((row) => row.outcome.failures.length === 0 && row.outcome.errors.length > 0).length;
  const skipped = all.filter((row) => row.outcome.skipped !== undefined && row.outcome.failures.length === 0 && row.outcome.errors.length === 0).length;
  const totalSeconds = ((report.durationMs ?? 0) / 1000).toFixed(3);
  const suiteName = report.suite ? `${report.suite.id}@${report.suite.revision} · ${report.suite.name}` : report.name;
  const lines: string[] = [];
  lines.push('<?xml version="1.0" encoding="UTF-8"?>');
  lines.push(
    `<testsuites name="SoroBox" tests="${all.length}" failures="${failures}" errors="${errors}" skipped="${skipped}" time="${totalSeconds}">`,
  );
  lines.push(
    `  <testsuite name="${sanitizeXmlText(suiteName, 200)}" tests="${all.length}" failures="${failures}" errors="${errors}" skipped="${skipped}" time="${totalSeconds}" timestamp="${sanitizeXmlText(report.createdAt, 40)}">`,
  );
  lines.push('    <properties>');
  const props: Array<[string, string]> = [
    ['sorobox.report.id', report.id],
    ['sorobox.report.version', String(report.version)],
    ['sorobox.verdict', report.verdict],
    ['sorobox.schema', `${report.schema.report}:${report.schema.backend}:${report.schema.profile}`],
    ['sorobox.profile', `${report.profile.backend} protocol=${report.profile.protocol} auth=${report.profile.authorizationMode} connectivity=${report.profile.connectivity}`],
    ['sorobox.planHash', report.planHash ?? ''],
    ['sorobox.provenance', `${report.provenance.stateMode ?? 'unknown'} synthetic=${report.provenance.synthetic} ${report.provenance.note}`],
    ['sorobox.policy', report.policy ? `${report.policy.verdict}:${report.policy.policyVersion}` : 'none'],
  ];
  for (const [name, value] of props)
    lines.push(`      <property name="${sanitizeXmlText(name, 80)}" value="${sanitizeXmlText(value, 1000)}"/>`);
  lines.push('    </properties>');
  for (const { item, outcome } of all) {
    const className = sanitizeXmlText(item.entryId ?? report.suite?.id ?? 'scenario', 120);
    const name = sanitizeXmlText(item.caseId ?? item.key, 200);
    lines.push(
      `    <testcase classname="${className}" name="${name}" time="${((item.durationMs ?? 0) / 1000).toFixed(3)}">`,
    );
    if (outcome.failures.length === 0 && outcome.errors.length === 0 && outcome.skipped !== undefined) {
      lines.push(`      <skipped message="${sanitizeXmlText(outcome.skipped, 500)}"/>`);
    } else {
      for (const failure of outcome.failures) {
        lines.push(`      <failure type="${sanitizeXmlText(failure.type, 80)}" message="${sanitizeXmlText(failure.message, 500)}">${sanitizeXmlText(failure.body ?? failure.message, 4000)}</failure>`);
      }
      for (const error of outcome.errors) {
        lines.push(`      <error type="${sanitizeXmlText(error.type, 80)}" message="${sanitizeXmlText(error.message, 500)}">${sanitizeXmlText(error.body ?? error.message, 4000)}</error>`);
      }
    }
    if (outcome.expectationFailures.length) {
      lines.push(`      <system-out>${sanitizeXmlText(JSON.stringify(outcome.expectationFailures.map((item) => ({ stepId: item.stepId, reason: item.reason }))), 2000)}</system-out>`);
    }
    lines.push('    </testcase>');
  }
  if (report.skippedReasons.length) {
    lines.push(`    <system-out>${sanitizeXmlText(report.skippedReasons.join('\n'), 4000)}</system-out>`);
  }
  lines.push('  </testsuite>');
  lines.push('</testsuites>');
  return lines.join('\n') + '\n';
}

/** Minimal independent JUnit reader used for round-trip tests and report checks. */
export function parseJUnitCounts(xml: string): { tests: number; failures: number; errors: number; skipped: number; cases: Array<{ name: string; hasFailure: boolean; hasError: boolean; skipped?: string }> } {
  const attr = (tag: string, name: string) => {
    const match = new RegExp(`\\b${name}="([^"]*)"`).exec(tag);
    return match?.[1];
  };
  const suiteTag = /<testsuite\b[^>]*>/.exec(xml)?.[0];
  if (!suiteTag) throw new Error('JUnit output has no testsuite element.');
  const cases: Array<{ name: string; hasFailure: boolean; hasError: boolean; skipped?: string }> = [];
  const casePattern = /<testcase\b([^>]*?)(\/>|>([\s\S]*?)<\/testcase>)/g;
  for (const match of xml.matchAll(casePattern)) {
    const attrs = match[1] ?? '';
    const body = match[3] ?? '';
    const name = attr(attrs, 'name') ?? '';
    const skippedMatch = /<skipped\b[^>]*message="([^"]*)"/.exec(body) ?? /<skipped\b[^>]*\/>/.exec(body);
    cases.push({
      name,
      hasFailure: /<failure\b/.test(body),
      hasError: /<error\b/.test(body),
      ...(skippedMatch ? { skipped: skippedMatch[1] ?? 'skipped' } : {}),
    });
  }
  return {
    tests: Number(attr(suiteTag, 'tests') ?? 0),
    failures: Number(attr(suiteTag, 'failures') ?? 0),
    errors: Number(attr(suiteTag, 'errors') ?? 0),
    skipped: Number(attr(suiteTag, 'skipped') ?? 0),
    cases,
  };
}
