// Browser-safe inspector view model and report comparison helpers.
// Never decodes native objects or trusts labels/raw XDR text.

import type { Entry, LabRun, StorageChange } from './lab-types.js';
import { evidenceFromEntry, type EvidenceCompleteness, type ExecutionOutcome, type FailureLayer, type AssertionOutcome } from './evidence.js';
import { compareRuns, type ComparisonResult } from './run-compare.js';
import { stableJson } from './revisions.js';

export interface InspectorTimelineItem {
  index: number;
  stepId: string;
  kind: string;
  fn: string;
  actor: string;
  phase: 'setup' | 'deploy' | 'simulate' | 'apply' | 'read' | 'assert' | 'advance' | 'other';
  execution: ExecutionOutcome;
  assertion: AssertionOutcome;
  failureLayer: FailureLayer;
  status: 'passed' | 'failed' | 'expected-rejection' | 'unexpected-rejection' | 'skipped' | 'pending' | 'interrupted';
  label: string;
  durationMs: number;
  hasReceipt: boolean;
  hasResult: boolean;
  isFirstFailure: boolean;
}

export interface InspectorFrame {
  id: string;
  parentId: string | null;
  label: string;
  depth: number;
  provenance: 'host-trace';
}

export interface InspectorRawRecord {
  label: string;
  raw?: string;
  decoded: string;
  truncated: boolean;
  malformed: boolean;
}

export interface InspectorStorageView {
  status: 'committed' | 'proposed' | 'reverted' | 'not-recorded';
  changes: StorageChange[];
  note: string;
}

export interface InspectorTabs {
  events: InspectorRawRecord[];
  logs: string[];
  authorizations: { count: number | null; entries: string[]; note: string }[];
  resources: {
    fee: string | null;
    cpuInsns: string | null;
    memBytes: string | null;
    readBytes: string | null;
    writeBytes: string | null;
    instructions: string | null;
    estimates: boolean;
  };
  footprint: { available: boolean; raw?: string; note: string };
  storage: InspectorStorageView;
  ttl: Array<{ key: string; liveUntilLedgerSeq: number | null }>;
  raw: InspectorRawRecord[];
}

export interface InspectorStepDetail {
  item: InspectorTimelineItem;
  step: Entry['step'];
  args: unknown;
  result: unknown;
  expected: unknown;
  error?: string;
  errorInfo?: unknown;
  receipt?: Entry['receipt'];
  simulation?: Entry['simulation'];
  evidence: ReturnType<typeof evidenceFromEntry>;
  completeness: EvidenceCompleteness;
  provenance: {
    mode?: string;
    source?: string;
    network?: string;
    ledger?: number | null;
    backend?: string;
    protocol?: number;
    authorizationMode?: string;
    clock?: { sequence: number; timestamp: string };
  };
  recovery: string;
  contextLink: { runId: string; stepId: string; kind: string };
  tabs: InspectorTabs;
}

export interface InspectorView {
  run: {
    id: string;
    name: string;
    state: string;
    mode?: string;
    backend?: string;
    protocol?: number;
    authorizationMode?: string;
    ledger?: number | null;
    clock?: { sequence: number; timestamp: string };
    source?: LabRun['origin'];
    evidenceCompleteness: EvidenceCompleteness;
  };
  timeline: InspectorTimelineItem[];
  frames: { available: boolean; reason?: string; items: InspectorFrame[]; nested: boolean };
  selectedIndex: number;
  selected?: InspectorStepDetail;
  notices: string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function sanitizeText(value: unknown, max = 2000): string {
  const text =
    typeof value === 'string'
      ? value
      : value === undefined || value === null
        ? ''
        : (() => {
            try {
              return JSON.stringify(value);
            } catch {
              return '[unserializable]';
            }
          })();
  const cleaned = text
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ')
    .replace(/S[A-Z2-7]{55}/g, '[redacted secret]')
    .replace(/\b(api[_ -]?key|token|secret|authorization)\s*[:=]\s*\S+/gi, '$1: [redacted]');
  return cleaned.length > max ? cleaned.slice(0, max) + '…' : cleaned;
}

function stepPhase(entry: Entry): InspectorTimelineItem['phase'] {
  if (entry.step.id === 'deploy' || entry.step.id === 'restore') return 'deploy';
  switch (entry.step.kind) {
    case 'simulate':
      return 'simulate';
    case 'apply':
      return 'apply';
    case 'read':
      return 'read';
    case 'assert':
      return 'assert';
    case 'advance':
      return 'advance';
    default:
      return 'other';
  }
}

function itemFor(entry: Entry, index: number, mode?: string): InspectorTimelineItem {
  const evidence = evidenceFromEntry(entry, { mode });
  let status: InspectorTimelineItem['status'];
  if (entry.skipped) status = 'skipped';
  else if (entry.pending) status = 'pending';
  else if (entry.rejected) status = evidence.assertion === 'passed' ? 'expected-rejection' : 'failed';
  else if (entry.error) status = 'failed';
  else if (evidence.execution === 'interrupted') status = 'interrupted';
  else status = evidence.assertion === 'passed' || evidence.failureLayer === 'none' ? 'passed' : 'failed';
  return {
    index,
    stepId: entry.step.id,
    kind: entry.step.kind,
    fn: entry.step.fn,
    actor: entry.step.actor,
    phase: stepPhase(entry),
    execution: evidence.execution,
    assertion: evidence.assertion,
    failureLayer: evidence.failureLayer,
    status,
    label: `${entry.step.id} · ${entry.step.fn} (${entry.step.kind})`,
    durationMs: Number.isFinite(entry.duration) ? entry.duration : 0,
    hasReceipt: Boolean(entry.receipt),
    hasResult: 'result' in entry && entry.result !== undefined,
    isFirstFailure: false,
  };
}

// Only parse the suffix appended by storageDiff, never text inside a contract value.
function liveUntil(value: string) {
  const match = /(?:^|\n)SHA-256 [a-f0-9]{64} · Live through (\d{1,10})$/.exec(value);
  return match && Number(match[1]) <= 0xffffffff ? Number(match[1]) : null;
}

function storageView(entry: Entry): InspectorStorageView {
  const changes = Array.isArray(entry.storage) ? entry.storage : [];
  if (!changes.length) {
    return {
      status: 'not-recorded',
      changes: [],
      note: 'No storage changes were recorded for this step; this is not proof that state was unchanged.',
    };
  }
  const receipt = entry.receipt;
  if (receipt && receipt.status === 'success' && !entry.error) {
    return {
      status: 'committed',
      changes,
      note: 'Committed changes backed by a confirmed private receipt for this worker.',
    };
  }
  if (entry.error || entry.rejected) {
    return {
      status: 'reverted',
      changes,
      note: 'Failed or rejected execution: effects listed here did not persist.',
    };
  }
  return {
    status: 'proposed',
    changes,
    note: 'Simulation-only write set. Nothing was committed to persistent state.',
  };
}

function rawRecords(entry: Entry): InspectorRawRecord[] {
  const debug = Array.isArray(entry.debug) ? entry.debug : [];
  return debug.map((item) => {
    const label = sanitizeText(item.label, 120);
    const raw = typeof item.raw === 'string' ? sanitizeText(item.raw, 16384) : undefined;
    const decoded = sanitizeText(item.decoded, 8192);
    const malformed = /could not decode|malformed|omitted/i.test(decoded);
    return {
      label,
      ...(raw ? { raw } : {}),
      decoded,
      truncated: /… \(truncated\)|truncated|omitted due to/i.test(decoded),
      malformed,
    };
  });
}

export function buildInspector(run: LabRun, selectedStepId?: string): InspectorView {
  const timeline = run.entries.map((entry, index) => itemFor(entry, index, run.stateMode ?? run.origin?.mode));
  const firstFailure = timeline.findIndex((item) => item.status === 'failed' || item.status === 'unexpected-rejection');
  if (firstFailure >= 0) timeline[firstFailure]!.isFirstFailure = true;
  let selectedIndex = selectedStepId
    ? timeline.findIndex((item) => item.stepId === selectedStepId)
    : firstFailure >= 0
      ? firstFailure
      : 0;
  if (selectedIndex < 0) selectedIndex = timeline.length ? 0 : -1;
  const selectedEntry = selectedIndex >= 0 ? run.entries[selectedIndex] : undefined;
  const selectedItem = selectedIndex >= 0 ? timeline[selectedIndex] : undefined;

  // Frame IDs and the call stack are scoped to one simulation. Imported
  // evidence can contain truncated or inconsistent trees, so never repair it.
  const trace = selectedEntry?.evidence;
  const items: InspectorFrame[] = [];
  const stack: string[] = [];
  const ids = new Set<string>();
  if (trace?.trace === 'provided' && Array.isArray(trace.frames) && trace.frames.length <= 128) {
    for (const frame of trace.frames) {
      if (!frame || !Number.isInteger(frame.depth) || frame.depth < 0 || frame.depth >= 32 ||
          frame.depth > stack.length || (frame.parentId ?? null) !== (stack[frame.depth - 1] ?? null) ||
          typeof frame.id !== 'string' || !frame.id || ids.has(frame.id) ||
          typeof frame.label !== 'string' || !frame.label) {
        items.length = 0;
        break;
      }
      stack.length = frame.depth;
      stack.push(frame.id);
      ids.add(frame.id);
      items.push({
        id: sanitizeText(frame.id, 120),
        parentId: frame.parentId ? sanitizeText(frame.parentId, 120) : null,
        label: sanitizeText(frame.label, 200),
        depth: frame.depth,
        provenance: 'host-trace',
      });
    }
  }
  const framesAvailable = items.length > 0;
  const notices: string[] = [];
  if (selectedEntry && !framesAvailable)
    notices.push('Showing a flat ordered timeline for the selected step.');
  if (run.entries.some((entry) => entry.skipped)) notices.push('Some steps were skipped and are not recorded as passes.');
  if (run.entries.some((entry) => entry.pending))
    notices.push('A step was still pending when the report was recorded; its write outcome is unknown.');
  if (!selectedEntry || !selectedItem) {
    notices.push('This report has no execution steps.');
    return {
      run: {
        id: run.id,
        name: run.name,
        state: run.state,
        ...(run.stateMode ? { mode: run.stateMode } : {}),
        ...(run.backend ? { backend: run.backend } : {}),
        ...(run.protocol !== undefined ? { protocol: run.protocol } : {}),
        ...(run.authorizationMode ? { authorizationMode: run.authorizationMode } : {}),
        ledger: run.ledger ?? null,
        ...(run.clock ? { clock: run.clock } : {}),
        ...(run.origin ? { source: run.origin } : {}),
        evidenceCompleteness: { level: 'missing', missing: ['entries'] },
      },
      timeline,
      frames: {
        available: false,
        reason: 'No trace evidence in report.',
        items: [],
        nested: false,
      },
      selectedIndex: -1,
      notices,
    };
  }
  const evidence = evidenceFromEntry(selectedEntry, { mode: run.stateMode });
  const records = rawRecords(selectedEntry);
  const simulation = selectedEntry.simulation;
  const authEntries = simulation?.authEntries?.length ? simulation.authEntries.slice(0, 16)
    : records.filter(record => /requested authorization/i.test(record.label)).map(record => record.decoded);
  const tabs: InspectorTabs = {
    events: records.filter((record) => /event/i.test(record.label)),
    logs: run.logs.slice(-80).map((line) => sanitizeText(line, 400)),
    authorizations: [
      {
        count: simulation ? simulation.auth : null,
        entries: authEntries.map((item) => sanitizeText(item, 8192)),
        note: simulation
          ? simulation.auth > authEntries.length
            ? `Showing ${authEntries.length} of ${simulation.auth} authorization entries.`
            : 'Requested authorization entries supplied with simulation evidence.'
          : 'Authorization evidence was not supplied for this step.',
      },
    ],
    resources: {
      fee: simulation?.fee ?? null,
      cpuInsns: simulation?.resources?.cpuInsns ?? null,
      memBytes: simulation?.resources?.memBytes ?? null,
      readBytes: simulation?.resources?.readBytes ?? null,
      writeBytes: simulation?.resources?.writeBytes ?? null,
      instructions: simulation?.resources?.instructions ?? null,
      estimates: true,
    },
    footprint: {
      available: records.some((record) => /footprint/i.test(record.label)),
      ...(records.find((record) => /footprint/i.test(record.label))?.raw
        ? { raw: records.find((record) => /footprint/i.test(record.label))!.raw }
        : {}),
      note: records.some((record) => /footprint/i.test(record.label))
        ? 'Decoded from simulation transaction data; this is a resource footprint, not a complete storage diff.'
        : 'No simulation footprint XDR was recorded for this step.',
    },
    storage: storageView(selectedEntry),
    ttl: (selectedEntry.storage ?? []).slice(0, 64).map((change) => ({
      key: sanitizeText(change.key, 256),
      liveUntilLedgerSeq: liveUntil(change.after),
    })),
    raw: records,
  };
  const missing = evidence.completeness.missing;
  return {
    run: {
      id: run.id,
      name: run.name,
      state: run.state,
      ...(run.stateMode ? { mode: run.stateMode } : {}),
      ...(run.backend ? { backend: run.backend } : {}),
      ...(run.protocol !== undefined ? { protocol: run.protocol } : {}),
      ...(run.authorizationMode ? { authorizationMode: run.authorizationMode } : {}),
      ledger: run.ledger ?? null,
      ...(run.clock ? { clock: run.clock } : {}),
      ...(run.origin ? { source: run.origin } : {}),
      evidenceCompleteness: { level: records.length && !missing.length ? 'complete' : 'partial', missing },
    },
    timeline,
    frames: framesAvailable
      ? { available: true, items, nested: items.some((item) => item.depth > 0) }
      : {
          available: false,
          reason: trace?.trace === 'provided'
            ? 'The selected trace is incomplete or inconsistent.'
            : sanitizeText(trace?.traceReason ?? 'No host trace was recorded for this step.', 300),
          items: [],
          nested: false,
        },
    selectedIndex,
    selected: {
      item: selectedItem,
      step: selectedEntry.step,
      args: selectedEntry.args ?? selectedEntry.evidence?.resolvedArgs ?? null,
      result: selectedEntry.result ?? null,
      expected: selectedEntry.expected ?? null,
      ...(selectedEntry.error ? { error: sanitizeText(selectedEntry.error, 1000) } : {}),
      ...(selectedEntry.errorInfo ? { errorInfo: selectedEntry.errorInfo } : {}),
      ...(selectedEntry.receipt ? { receipt: selectedEntry.receipt } : {}),
      ...(selectedEntry.simulation ? { simulation: selectedEntry.simulation } : {}),
      evidence,
      completeness: evidence.completeness,
      provenance: {
        ...(run.stateMode ? { mode: run.stateMode } : {}),
        ...(run.origin?.source ? { source: run.origin.source } : {}),
        ...(run.origin?.network ? { network: run.origin.network } : {}),
        ledger: run.origin?.ledger ?? run.ledger ?? null,
        ...(run.backend ? { backend: run.backend } : {}),
        ...(run.protocol !== undefined ? { protocol: run.protocol } : {}),
        ...(run.authorizationMode ? { authorizationMode: run.authorizationMode } : {}),
        ...(run.clock ? { clock: run.clock } : {}),
      },
      recovery: recoveryGuidance(selectedEntry, evidence),
      contextLink: { runId: run.id, stepId: selectedEntry.step.id, kind: selectedEntry.step.kind },
      tabs,
    },
    notices,
  };
}

function recoveryGuidance(entry: Entry, evidence: ReturnType<typeof evidenceFromEntry>): string {
  if (entry.rejected && evidence.assertion === 'passed')
    return 'Expected rejection matched. Check that dependent state assertions still pass.';
  if (entry.errorInfo?.next) return sanitizeText(entry.errorInfo.next, 500);
  switch (evidence.failureLayer) {
    case 'assertion':
      return 'Compare expected and actual values, then edit the exact step in a copy and rerun only failures.';
    case 'contract_logic':
      return 'Review contract state and error code. If this change is intended, update the expectation in a new revision.';
    case 'host_budget':
      return 'The host exceeded its budget before producing a supported result. Reduce loop or storage work; default limits are not raised.';
    case 'transport':
      return 'Inspect connectivity or relay evidence. The outcome may be ambiguous; do not blindly resubmit writes.';
    case 'unsupported':
      return 'Select a qualified backend/profile or remove the unsupported requirement.';
    case 'validation':
      return 'Correct the typed input value before re-running.';
    case 'none':
      return 'Open the relevant raw and event tabs, or branch before this step for a controlled change.';
    default:
      return 'Inspect raw evidence, compare against a baseline report, or branch before this step.';
  }
}

export interface MetricDelta {
  baseline: string | null;
  branch: string | null;
  absolute: string | null;
  percent: string | null;
  note?: string;
  unit: string;
}

function numericDelta(
  a: string | null | undefined,
  b: string | null | undefined,
  unit: string,
): MetricDelta {
  const base = a ?? null;
  const next = b ?? null;
  if (base === null || next === null)
    return {
      baseline: base,
      branch: next,
      absolute: null,
      percent: null,
      note: base === next ? 'Both runs lack this measurement.' : 'At least one run lacks this measurement; evidence is incomplete.',
      unit,
    };
  if (!/^-?\d+$/.test(base) || !/^-?\d+$/.test(next))
    return { baseline: base, branch: next, absolute: null, percent: null, note: 'Non-integer measurement.', unit };
  const left = BigInt(base);
  const right = BigInt(next);
  const absolute = right - left;
  let percent: string | null = null;
  let note: string | undefined;
  if (left === 0n) note = 'Zero baseline has no relative percentage.';
  else {
    const scaled = (absolute * 1000000n) / (left < 0n ? -left : left);
    percent = (Number(scaled) / 10000).toFixed(2) + '%';
    if (left < 0n) note = 'Percentage uses the absolute baseline magnitude.';
  }
  return {
    baseline: base,
    branch: next,
    absolute: absolute.toString(),
    percent,
    ...(note ? { note } : {}),
    unit,
  };
}

export interface ComparabilityIssue {
  code: string;
  message: string;
  field: string;
}

export interface ReportComparison {
  baseline: { id: string; name: string; state: string; mode?: string; authorizationMode?: string; backend?: string; protocol?: number };
  branch: { id: string; name: string; state: string; mode?: string; authorizationMode?: string; backend?: string; protocol?: number };
  comparability: {
    controlled: boolean;
    issues: ComparabilityIssue[];
    notes: string[];
  };
  aligned: Array<{
    stepId: string;
    occurrence: number;
    status: 'identical' | 'changed' | 'only-baseline' | 'only-branch' | 'reordered';
    baselineIndex?: number;
    branchIndex?: number;
    differences: Array<{
      field: string;
      kind: 'input' | 'signer' | 'time' | 'dependency' | 'backend' | 'output' | 'error' | 'assertion' | 'state' | 'evidence';
      baseline: unknown;
      branch: unknown;
      explanation: string;
      missingEvidence?: boolean;
    }>;
  }>;
  firstDivergence?: {
    stepId: string;
    occurrence: number;
    field: string;
    kind: string;
    explanation: string;
    baseline: unknown;
    branch: unknown;
  };
  metrics: {
    byStep: Record<string, { fee?: MetricDelta; cpuInsns?: MetricDelta; memBytes?: MetricDelta; events?: MetricDelta; authEntries?: MetricDelta }>;
  };
  legacy: ComparisonResult;
  verdict: {
    matched: boolean;
    controlled: boolean;
    summary: string;
    evidenceGaps: string[];
  };
}

function canonicalTyped(value: unknown): string {
  return stableJson(value ?? null);
}

function maybeMissing(value: unknown): boolean {
  return value === undefined || value === null;
}

/** Structured, aligned, evidence-aware report comparison. */
function normalizeStorageForCompare(
  run: LabRun,
  rows: Array<{ key: string; before: string; after: string }>,
) {
  const replacements = new Map<string, string>();
  for (const deployment of [run.deployment, ...(run.deployments ?? [])]) {
    if (deployment?.contract) replacements.set(deployment.contract, `<contract:${deployment.alias}>`);
  }
  const replace = (text: string) => {
    let out = text;
    for (const [address, label] of replacements) out = out.split(address).join(label);
    // The worker appends a content digest over the raw entry (including salt and
    // TTL) and the live-until ledger. Those change across fresh workers even when
    // decoded state is identical, so strip them from semantic comparison while
    // preserving raw values in displayed evidence.
    out = out.replace(/\nSHA-256 [a-f0-9]{64}(?: · Live through \d+)?$/gm, '');
    return out.trim();
  };
  const summaryOnly = (value: string) =>
    /^SHA-256 [a-f0-9]{64}(?: · Live through \d+)?$/.test(value.trim());
  const unverifiable = rows.some((row) => summaryOnly(row.before) || summaryOnly(row.after));
  const normalized = rows
    .map((row) => ({ key: replace(row.key), before: replace(row.before), after: replace(row.after) }))
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  return { normalized, unverifiable };
}

export function compareReports(baseline: LabRun, branch: LabRun): ReportComparison {
  const legacy = compareRuns(baseline, branch);
  const issues: ComparabilityIssue[] = [];
  const addIssue = (field: string, code: string, message: string) => {
    if (!issues.some((item) => item.field === field && item.code === code)) issues.push({ field, code, message });
  };
  if (baseline.stateMode !== branch.stateMode)
    addIssue('state.mode', 'MODE_DIFFERENCE', `Run modes differ: ${baseline.stateMode ?? 'live'} vs ${branch.stateMode ?? 'live'}.`);
  if (baseline.authorizationMode && branch.authorizationMode && baseline.authorizationMode !== branch.authorizationMode)
    addIssue('authorization.profile', 'PROFILE_DIFFERENCE', `Authorization profiles differ: ${baseline.authorizationMode} vs ${branch.authorizationMode}.`);
  if (baseline.backend && branch.backend && baseline.backend !== branch.backend)
    addIssue('backend', 'BACKEND_DIFFERENCE', `Backends differ: ${baseline.backend} vs ${branch.backend}.`);
  if (baseline.protocol !== undefined && branch.protocol !== undefined && baseline.protocol !== branch.protocol)
    addIssue('protocol', 'PROTOCOL_DIFFERENCE', `Backend protocol differs: ${baseline.protocol} vs ${branch.protocol}.`);
  if (baseline.setup.environment.signed !== branch.setup.environment.signed)
    addIssue('signer', 'SIGNER_DIFFERENCE', 'One run used trusted-local mode and the other verified signatures.');
  const baseActors = new Map(baseline.setup.environment.actors.map((actor) => [actor.name, actor]));
  const branchActors = new Map(branch.setup.environment.actors.map((actor) => [actor.name, actor]));
  for (const [name, actor] of baseActors) {
    const other = branchActors.get(name);
    if (!other) addIssue(`actor.${name}`, 'ACTOR_MISSING', `Actor ${name} is missing from the candidate environment.`);
    else if (actor.address !== other.address)
      addIssue(`actor.${name}`, 'ACTOR_IDENTITY_DIFFERENCE', `Actor ${name} has a different address (fresh identities are expected across workers).`);
    if (other && actor.role !== other.role)
      addIssue('actor.' + name, 'ACTOR_ROLE_DIFFERENCE', 'Actor ' + name + ' has a different role.');
    if (other && actor.xlm !== other.xlm)
      addIssue(`actor.${name}.xlm`, 'ACTOR_BALANCE_DIFFERENCE', `Actor ${name} starts with ${actor.xlm} XLM vs ${other.xlm} XLM.`);
  }
  for (const name of branchActors.keys())
    if (!baseActors.has(name)) addIssue(`actor.${name}`, 'ACTOR_ADDED', `Actor ${name} is only in the candidate environment.`);
  if (baseline.initialClock && branch.initialClock && canonicalTyped(baseline.initialClock) !== canonicalTyped(branch.initialClock))
    addIssue('clock', 'STARTING_CLOCK_DIFFERENCE', 'Starting ledger or timestamp differs.');
  if (baseline.ledger !== undefined && branch.ledger !== undefined && baseline.ledger !== branch.ledger)
    addIssue('ledger', 'STARTING_LEDGER_DIFFERENCE', `Runs started or ended on different ledgers (${baseline.ledger} vs ${branch.ledger}); private fork ledgers are independent.`);
  if (baseline.origin?.fixtureHash && branch.origin?.fixtureHash && baseline.origin.fixtureHash !== branch.origin.fixtureHash)
    addIssue('source.fixture', 'SOURCE_DIFFERENCE', 'Runs used different captured fixtures.');
  if (baseline.origin?.ledger != null && branch.origin?.ledger != null && baseline.origin.ledger !== branch.origin.ledger)
    addIssue('source.ledger', 'SOURCE_LEDGER_DIFFERENCE', `Captured source ledgers differ (${baseline.origin.ledger} vs ${branch.origin.ledger}).`);
  const baseDeploy = new Map(
    (baseline.deployments ?? []).map((dep) => [dep.alias, dep.verifiedCodeSha256 ?? dep.artifactSha256 ?? '']),
  );
  const branchDeploy = new Map(
    (branch.deployments ?? []).map((dep) => [dep.alias, dep.verifiedCodeSha256 ?? dep.artifactSha256 ?? '']),
  );
  for (const [alias, digest] of baseDeploy) {
    const other = branchDeploy.get(alias);
    if (other === undefined)
      addIssue('deployment.' + alias, 'DEPENDENCY_MISSING', 'Deployment ' + alias + ' is missing from the candidate.');
    if (other !== undefined && other !== digest)
      addIssue(`deployment.${alias}`, 'DEPENDENCY_DIFFERENCE', `Deployment ${alias} runs different code digests (${digest.slice(0, 8)} vs ${other.slice(0, 8)}).`);
  }
  for (const [alias] of branchDeploy)
    if (!baseDeploy.has(alias))
      addIssue(`deployment.${alias}`, 'DEPENDENCY_ADDED', `Deployment ${alias} exists only in the candidate.`);

  // Align by stable step ID and observed occurrence.
  const positions = (run: LabRun) => {
    const counts = new Map<string, number>();
    return run.entries.map((entry, index) => {
      const occurrence = (counts.get(entry.step.id) ?? 0) + 1;
      counts.set(entry.step.id, occurrence);
      return { key: `${entry.step.id}#${occurrence}`, entry, index, occurrence };
    });
  };
  const basePositions = positions(baseline);
  const branchPositions = positions(branch);
  const baseByKey = new Map(basePositions.map((item) => [item.key, item]));
  const branchByKey = new Map(branchPositions.map((item) => [item.key, item]));
  const order = [...basePositions.map((item) => item.key), ...branchPositions.map((item) => item.key).filter((key) => !baseByKey.has(key))];
  const aligned: ReportComparison['aligned'] = [];
  const metricsByStep: ReportComparison['metrics']['byStep'] = {};
  const evidenceGaps: string[] = [];
  for (const key of order) {
    const left = baseByKey.get(key);
    const right = branchByKey.get(key);
    if (!left || !right) {
      aligned.push({
        stepId: (left ?? right)!.entry.step.id,
        occurrence: (left ?? right)!.occurrence,
        status: left ? 'only-baseline' : 'only-branch',
        ...(left ? { baselineIndex: left.index } : { branchIndex: right!.index }),
        differences: [
          {
            field: 'entry',
            kind: 'output',
            baseline: left ? 'present' : 'missing',
            branch: right ? 'present' : 'missing',
            explanation: left
              ? 'The candidate stopped before this baseline step.'
              : 'The candidate contains a step that is absent from the baseline.',
          },
        ],
      });
      continue;
    }
    const a = left.entry;
    const b = right.entry;
    const differences: ReportComparison['aligned'][number]['differences'] = [];
    const diffAdd = (
      field: string,
      kind: ReportComparison['aligned'][number]['differences'][number]['kind'],
      av: unknown,
      bv: unknown,
      explanation: string,
    ) => {
      if (canonicalTyped(av) === canonicalTyped(bv)) return;
      const missing = maybeMissing(av) || maybeMissing(bv);
      if (missing) evidenceGaps.push(`${key}: ${field} evidence missing on ${maybeMissing(av) ? 'baseline' : 'candidate'}`);
      differences.push({
        field,
        kind,
        baseline: av,
        branch: bv,
        explanation,
        ...(missing ? { missingEvidence: true } : {}),
      });
    };
    diffAdd('order', 'input', left.index, right.index, 'Step order differs.');
    diffAdd('operation', 'input', a.step.kind, b.step.kind, 'Operation differs.');
    diffAdd('function', 'input', a.step.fn, b.step.fn, 'Function differs.');
    diffAdd('inputs', 'input', a.args ?? a.step.args, b.args ?? b.step.args, 'Resolved inputs differ.');
    diffAdd('override', 'input', a.step.override ?? null, b.step.override ?? null, 'Ledger override differs.');
    diffAdd('signers', 'signer', a.step.signers ?? null, b.step.signers ?? null, 'Selected signers differ.');
    diffAdd('walletAuth', 'signer', a.step.walletAuth ?? null, b.step.walletAuth ?? null, 'Wallet authorization differs.');
    diffAdd('authActors', 'signer', a.step.authActors ?? null, b.step.authActors ?? null, 'Address authorizers differ.');
    diffAdd('signer', 'signer', !!a.step.omitSignature, !!b.step.omitSignature, 'Signature requirement differs.');
    diffAdd('actor', 'signer', a.step.actor, b.step.actor, 'Calling actor differs.');
    diffAdd('target', 'dependency', a.step.deployment ?? null, b.step.deployment ?? null, 'Requested deployment differs.');
    diffAdd('binding', 'dependency', a.deployment ?? a.step.deployment ?? null, b.deployment ?? b.step.deployment ?? null, 'Deployment binding differs.');
    diffAdd('contractDigest', 'dependency', a.artifactSha256 ?? null, b.artifactSha256 ?? null, 'Artifact digest differs.');
    diffAdd('clock', 'time', a.clock ?? null, b.clock ?? null, 'Requested or observed clock differs.');
    diffAdd('output', 'output', a.result ?? null, b.result ?? null, 'Typed return value differs.');
    const baseEvidence = evidenceFromEntry(a, { mode: baseline.stateMode });
    const branchEvidence = evidenceFromEntry(b, { mode: branch.stateMode });
    diffAdd('errorDomain', 'error', a.errorInfo?.domain ?? null, b.errorInfo?.domain ?? null, 'Error domain differs.');
    diffAdd('errorCode', 'error', a.errorInfo?.code ?? null, b.errorInfo?.code ?? null, 'Stable error code differs.');
    diffAdd('error', 'error', a.error ?? null, b.error ?? null, 'Execution error message differs.');
    diffAdd('assertionOutcome', 'assertion', baseEvidence.assertion, branchEvidence.assertion, 'Assertion outcome differs.');
    diffAdd('failureLayer', 'error', baseEvidence.failureLayer, branchEvidence.failureLayer, 'Failure layer differs.');
    diffAdd('rejected', 'error', Boolean(a.rejected), Boolean(b.rejected), 'Expected rejection classification differs.');
    diffAdd('expectedErrorMatched', 'assertion', a.expectedErrorMatched ?? null, b.expectedErrorMatched ?? null, 'Matched rejection evidence differs.');
    diffAdd('expected', 'assertion', a.expected ?? null, b.expected ?? null, 'Expected assertion value differs.');
    const stateA = (a.storage ?? []).map((row) => ({ key: row.key, before: row.before, after: row.after }));
    const stateB = (b.storage ?? []).map((row) => ({ key: row.key, before: row.before, after: row.after }));
    const normalizedA = normalizeStorageForCompare(baseline, stateA);
    const normalizedB = normalizeStorageForCompare(branch, stateB);
    if (a.storage === undefined || b.storage === undefined) {
      if ((a.storage !== undefined) !== (b.storage !== undefined)) {
        evidenceGaps.push(`${key}: storage diff missing on ${a.storage === undefined ? 'baseline' : 'candidate'}`);
        differences.push({
          field: 'storage',
          kind: 'evidence',
          baseline: a.storage === undefined ? 'not recorded' : stateA,
          branch: b.storage === undefined ? 'not recorded' : stateB,
          explanation: 'Storage evidence is missing from one run; missing evidence cannot imply equality.',
          missingEvidence: true,
        });
      }
    } else if (normalizedA.unverifiable || normalizedB.unverifiable) {
      evidenceGaps.push(`${key}: storage value summary only on ${normalizedA.unverifiable ? 'baseline' : 'candidate'}; decoded value missing`);
      differences.push({
        field: 'storage',
        kind: 'evidence',
        baseline: stateA,
        branch: stateB,
        explanation: 'Storage value was truncated to a raw digest summary; missing decoded evidence cannot imply equality across fresh workers.',
        missingEvidence: true,
      });
    } else if (canonicalTyped(normalizedA.normalized) !== canonicalTyped(normalizedB.normalized)) {
      // Raw addresses are preserved in the displayed evidence; normalized
      // contract aliases decide equality so fresh deployments compare fairly.
      differences.push({
        field: 'storage',
        kind: 'state',
        baseline: stateA,
        branch: stateB,
        explanation: 'Per-key before/after state writes differ.',
      });
    }
    diffAdd('receipt', 'evidence', a.receipt?.status ?? null, b.receipt?.status ?? null, 'Receipt status differs.');
    diffAdd('events', 'output', a.simulation?.events ?? null, b.simulation?.events ?? null, 'Ordered event count differs.');
    const orderedEvents = (entry: Entry) => rawRecords(entry)
      .filter((record) => /event/i.test(record.label)).map((record) => record.raw ?? record.decoded);
    if (a.evidence?.eventStreamSha256 && b.evidence?.eventStreamSha256)
      diffAdd('eventPayloads', 'output', a.evidence.eventStreamSha256, b.evidence.eventStreamSha256, 'Ordered event payloads differ.');
    else
      diffAdd('eventPayloads', 'output', orderedEvents(a), orderedEvents(b), 'Ordered event payloads differ.');
    if (baseline.stateMode === 'captured-observations' && branch.stateMode === 'captured-observations') {
      const lifetimes = (rows: typeof stateA) => rows
        .map(row => [row.key, liveUntil(row.before), liveUntil(row.after)] as const)
        .filter(([, before, after]) => before !== null || after !== null)
        .sort(([keyA], [keyB]) => keyA < keyB ? -1 : keyA > keyB ? 1 : 0);
      diffAdd('storageLifetime', 'state', lifetimes(stateA), lifetimes(stateB), 'Recorded live-until ledger differs.');
    }
    diffAdd('authEntries', 'signer', a.simulation?.authEntries ?? null, b.simulation?.authEntries ?? null, 'Authorization entries differ.');
    diffAdd('authCount', 'signer', a.simulation?.auth ?? null, b.simulation?.auth ?? null, 'Authorization entry count differs.');
    diffAdd('fee', 'output', a.simulation?.fee ?? null, b.simulation?.fee ?? null, 'Estimated fee differs.');

    const metric: NonNullable<ReportComparison['metrics']['byStep'][string]> = {};
    const fee = numericDelta(a.simulation?.fee ?? null, b.simulation?.fee ?? null, 'stroops (estimated)');
    if (fee.absolute !== null || fee.note) metric.fee = fee;
    const cpu = numericDelta(a.simulation?.resources?.cpuInsns ?? null, b.simulation?.resources?.cpuInsns ?? null, 'instructions (estimated)');
    if (cpu.absolute !== null || cpu.note) metric.cpuInsns = cpu;
    const mem = numericDelta(a.simulation?.resources?.memBytes ?? null, b.simulation?.resources?.memBytes ?? null, 'bytes (estimated)');
    if (mem.absolute !== null || mem.note) metric.memBytes = mem;
    const events = numericDelta(
      a.simulation?.events === null || a.simulation?.events === undefined ? null : String(a.simulation.events),
      b.simulation?.events === null || b.simulation?.events === undefined ? null : String(b.simulation.events),
      'events',
    );
    if (events.absolute !== null || events.note) metric.events = events;
    const auth = numericDelta(String(a.simulation?.auth ?? 0), String(b.simulation?.auth ?? 0), 'authorization entries');
    if (auth.absolute !== null && auth.absolute !== '0') metric.authEntries = auth;
    if (Object.keys(metric).length) metricsByStep[key] = metric;

    let status: ReportComparison['aligned'][number]['status'] = differences.length ? 'changed' : 'identical';
    if (
      status === 'identical' &&
      left.index !== right.index &&
      baseline.entries[left.index] &&
      branch.entries[right.index] &&
      baseline.entries[left.index]!.step.id !== branch.entries[right.index]!.step.id
    )
      status = 'reordered';
    aligned.push({
      stepId: a.step.id,
      occurrence: left.occurrence,
      status,
      baselineIndex: left.index,
      branchIndex: right.index,
      differences,
    });
  }
  // Reordered steps: same set of step IDs but different ordered sequence.
  const baseOrder = baseline.entries.map((entry) => entry.step.id).join('|');
  const branchOrder = branch.entries.map((entry) => entry.step.id).join('|');
  if (baseOrder !== branchOrder && aligned.every((item) => item.status === 'identical' || item.status === 'changed')) {
    for (const item of aligned) if (item.status === 'identical') item.status = 'reordered';
  }
  const firstChanged = aligned.find((item) => item.status !== 'identical');
  const firstDivergence =
    firstChanged && firstChanged.differences[0]
      ? {
          stepId: firstChanged.stepId,
          occurrence: firstChanged.occurrence,
          field: firstChanged.differences[0].field,
          kind: firstChanged.differences[0].kind,
          explanation: firstChanged.differences[0].explanation,
          baseline: firstChanged.differences[0].baseline,
          branch: firstChanged.differences[0].branch,
        }
      : undefined;
  if (!aligned.some((item) => item.baselineIndex !== undefined && item.branchIndex !== undefined))
    addIssue('entries', 'NO_COMMON_STEPS', 'Reports have no shared step evidence.');
  const controlled = issues.length === 0;
  const notes: string[] = [];
  if (issues.some((issue) => issue.code === 'ACTOR_IDENTITY_DIFFERENCE'))
    notes.push('Fresh private workers derive different actor addresses; raw addresses are preserved in evidence while bindings use actor names.');
  notes.push('Fees and resources are simulation estimates unless a confirmed measurement label is shown.');
  notes.push('Wall durations and worker IDs are excluded from semantic equality.');
  const matched = aligned.length > 0 && Boolean(legacy.summary.matched) && differencesCount(aligned) === 0;
  const summary = !matched
    ? firstDivergence
      ? `First divergence at step "${firstDivergence.stepId}" (${firstDivergence.field}): ${firstDivergence.explanation}`
      : legacy.summary.explanation
    : controlled
      ? legacy.summary.explanation
      : `Outputs matched but the comparison had uncontrolled differences: ${issues.map((issue) => issue.message).join(' ')}`;
  return {
    baseline: {
      id: baseline.id,
      name: baseline.name,
      state: baseline.state,
      ...(baseline.stateMode ? { mode: baseline.stateMode } : {}),
      ...(baseline.authorizationMode ? { authorizationMode: baseline.authorizationMode } : {}),
      ...(baseline.backend ? { backend: baseline.backend } : {}),
      ...(baseline.protocol !== undefined ? { protocol: baseline.protocol } : {}),
    },
    branch: {
      id: branch.id,
      name: branch.name,
      state: branch.state,
      ...(branch.stateMode ? { mode: branch.stateMode } : {}),
      ...(branch.authorizationMode ? { authorizationMode: branch.authorizationMode } : {}),
      ...(branch.backend ? { backend: branch.backend } : {}),
      ...(branch.protocol !== undefined ? { protocol: branch.protocol } : {}),
    },
    comparability: { controlled, issues, notes },
    aligned,
    ...(firstDivergence ? { firstDivergence } : {}),
    metrics: { byStep: metricsByStep },
    legacy,
    verdict: {
      matched,
      controlled,
      summary,
      evidenceGaps: [...new Set(evidenceGaps)].slice(0, 64),
    },
  };
}

function differencesCount(aligned: ReportComparison['aligned']): number {
  return aligned.reduce((sum, item) => sum + (item.status === 'identical' ? 0 : 1), 0);
}
