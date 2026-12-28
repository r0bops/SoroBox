// Browser-safe guided startup contracts: entry paths, readiness reasons,
// bounded dependency previews, role suggestions and deployment review models.

import type { Actor, Argument, Environment, Scenario, Setup, Step } from './lab-types.js';
import type { PlaygroundArtifact } from './playground-types.js';
import { tokenDisplay } from './token-units.js';

export type OnboardingPathId = 'empty' | 'local-wasm' | 'testnet-contract' | 'template' | 'restore' | 'failed-tx';

export interface OnboardingPath {
  id: OnboardingPathId;
  title: string;
  summary: string;
  outcome: string;
  requiresWorker: boolean;
}

export const ONBOARDING_PATHS: readonly OnboardingPath[] = [
  {
    id: 'empty',
    title: 'Start empty',
    summary: 'Create a named project with no artifact, environment or worker.',
    outcome: 'An empty project with next actions; nothing is generated or started automatically.',
    requiresWorker: false,
  },
  {
    id: 'local-wasm',
    title: 'Upload local WASM',
    summary: 'Validate extension, size, magic, digest, interface, constructor and supported types.',
    outcome: 'A verified local artifact ready for an explicit private deployment plan.',
    requiresWorker: false,
  },
  {
    id: 'testnet-contract',
    title: 'Deployed testnet contract',
    summary: 'Validate an address, preview source ledger and code identity, then import the exact WASM.',
    outcome: 'A pinned artifact copied from verified testnet code, separate from captured state.',
    requiresWorker: false,
  },
  {
    id: 'template',
    title: 'Bundled template',
    summary: 'Review requirements, licenses, roles and steps, then load verified bundled artifacts.',
    outcome: 'A draft environment and scenario with exact artifact digests.',
    requiresWorker: false,
  },
  {
    id: 'failed-tx',
    title: 'Failed TX → Proven Fix',
    summary: 'Inspect a failed Soroban invocation and compare two builds.',
    outcome: 'Explore the recorded proof or reproduce your own call locally.',
    requiresWorker: false,
  },
  {
    id: 'restore',
    title: 'Restore project file',
    summary: 'Preview format, size and counts; validate every reference; import as a new project.',
    outcome: 'A new project kept separate from the current one; runtime state must be rebuilt.',
    requiresWorker: false,
  },
];

export interface ReadinessCheck {
  id: 'api' | 'worker' | 'tool' | 'docker';
  label: string;
  ready: boolean;
  required: boolean;
  detail: string;
  repair?: { linux?: string; macos?: string; windows?: string };
}

export interface ReadinessSummary {
  ready: boolean;
  canDraft: true;
  checks: ReadinessCheck[];
  missing: string[];
  guidance: string;
}

export function summarizeReadiness(checks: ReadinessCheck[]): ReadinessSummary {
  const missing = checks.filter((check) => check.required && !check.ready).map((check) => check.label);
  const ready = missing.length === 0;
  return {
    ready,
    canDraft: true,
    checks,
    missing,
    guidance: ready
      ? 'Private workers are ready. You can review a deployment plan or draft a scenario first.'
      : `Draft scenarios now. To start a private worker, resolve: ${missing.join(', ')}. Saved drafts stay usable without Docker.`,
  };
}

export function repairGuidance(check: ReadinessCheck, platform: 'linux' | 'macos' | 'windows' = 'linux') {
  const primary = check.repair?.[platform] ?? check.repair?.linux ?? check.detail;
  return {
    check: check.id,
    ready: check.ready,
    platform,
    steps: [
      primary,
      'Retry the readiness check after the change.',
      'If you are blocked, use Draft scenario to keep working without starting a worker.',
    ],
  };
}

export interface RoleSuggestion {
  name: string;
  role: string;
  source: 'declared-metadata' | 'constructor' | 'known-interface' | 'environment';
  required: boolean;
  note?: string;
}

const KNOWN_ROLE_HINTS: Array<{ match: RegExp; role: string }> = [
  { match: /^(admin|owner|governor)$/i, role: 'Administrator' },
  { match: /^(client|buyer|payer)$/i, role: 'Client' },
  { match: /^(freelancer|provider|seller|receiver)$/i, role: 'Service provider or receiver' },
  { match: /^(approver|signer|release|releasesigner)$/i, role: 'Release signer or approver' },
  { match: /^(platform|treasury|fee)$/i, role: 'Platform fee recipient' },
  { match: /^(oracle|feed)$/i, role: 'Oracle reporter' },
  { match: /^(issuer)$/i, role: 'Asset issuer' },
  { match: /^(token|asset)$/i, role: 'Asset contract' },
];

function roleForName(name: string): string | undefined {
  return KNOWN_ROLE_HINTS.find((hint) => hint.match.test(name))?.role;
}

/**
 * Suggest roles only from declared metadata, constructor parameters and known
 * interface hints. Ambiguous inputs remain explicit questions.
 */
export function suggestRoles(input: {
  declaredRoles?: Array<{ name: string; role?: string }>;
  constructorInputs?: Array<{ name: string; type?: string }>;
  functions?: Array<{ name: string }>;
  existingActors?: Array<{ name: string; role?: string }>;
}): { roles: RoleSuggestion[]; ambiguous: Array<{ input: string; reason: string; next: string }> } {
  const roles: RoleSuggestion[] = [];
  const seen = new Map<string, RoleSuggestion>();
  const ambiguous: Array<{ input: string; reason: string; next: string }> = [];
  const add = (item: RoleSuggestion) => {
    const key = item.name.toLowerCase();
    const existing = seen.get(key);
    if (existing) {
      if (existing.role !== item.role) {
        ambiguous.push({
          input: item.name,
          reason: `Declared with conflicting roles "${existing.role}" and "${item.role}".`,
          next: 'Keep one role for this actor or rename the actors explicitly.',
        });
      }
      return;
    }
    seen.set(key, item);
    roles.push(item);
  };
  for (const item of input.declaredRoles ?? []) {
    if (!item.name.trim()) continue;
    add({
      name: item.name.trim(),
      role: item.role?.trim() || roleForName(item.name) || 'Declared participant',
      source: 'declared-metadata',
      required: true,
    });
  }
  for (const item of input.existingActors ?? []) {
    if (!item.name.trim()) continue;
    add({
      name: item.name.trim(),
      role: item.role?.trim() || roleForName(item.name) || 'Environment actor',
      source: 'environment',
      required: true,
    });
  }
  for (const param of input.constructorInputs ?? []) {
    const isAddress = /address/i.test(param.type ?? '');
    const hint = roleForName(param.name);
    if (!isAddress && !hint) continue;
    if (!hint) {
      ambiguous.push({
        input: param.name,
        reason: 'Constructor expects an address but its intended role is not declared. SoroBox will not guess which saved actor to use.',
        next: 'Map this constructor parameter to a named actor during deployment review.',
      });
      continue;
    }
    add({
      name: param.name,
      role: hint,
      source: 'constructor',
      required: true,
    });
  }
  const names = new Set((input.functions ?? []).map((fn) => fn.name));
  if (names.has('transfer') || names.has('transfer_from') || names.has('approve'))
    add({ name: 'issuer', role: 'Token administrator or issuer', source: 'known-interface', required: true, note: 'Detected SEP-41-like transfer methods.' });
  if (names.has('eligible')) add({ name: 'oracle', role: 'Oracle contract reference', source: 'known-interface', required: false, note: 'Consumer reads price data from an oracle.' });
  if (names.has('approve_milestone') || names.has('release_funds'))
    add({ name: 'release', role: 'Release signer', source: 'known-interface', required: true });
  return { roles, ambiguous };
}

export interface DependencyPreview {
  nodes: Array<{
    id: string;
    kind: 'artifact' | 'contract-address' | 'dynamic-call' | 'state-read';
    status: 'ready' | 'missing' | 'unknown' | 'cycle';
    label: string;
    depth: number;
    note?: string;
  }>;
  edges: Array<{ from: string; to: string; label: string }>;
  cycles: string[][];
  unresolved: string[];
  truncated: boolean;
}

/**
 * Discover only declared artifact dependencies, explicit address references
 * and approved captured reads. Bound depth to avoid unbounded traversal.
 */
export function previewDependencies(input: {
  rootArtifact: PlaygroundArtifact;
  availableArtifacts?: Array<{ id: string; sha256: string; fileName: string }>;
  declaredDependencies?: Array<{ id: string; kind: 'artifact' | 'address' | 'state-read'; sha256?: string; address?: string; label?: string }>;
  scenario?: { steps: Array<{ id: string; fn: string; args: Argument[] }> };
  maxDepth?: number;
  maxNodes?: number;
}): DependencyPreview {
  const maxDepth = input.maxDepth ?? 6;
  const maxNodes = input.maxNodes ?? 128;
  const nodes: DependencyPreview['nodes'] = [];
  const edges: DependencyPreview['edges'] = [];
  const cycles: string[][] = [];
  const unresolved: string[] = [];
  const available = new Map((input.availableArtifacts ?? []).map((item) => [item.sha256, item]));
  const visit = (id: string, label: string, kind: DependencyPreview['nodes'][number]['kind'], status: DependencyPreview['nodes'][number]['status'], depth: number, note?: string, stack: string[] = []) => {
    if (nodes.length >= maxNodes) return;
    nodes.push({ id, kind, label, status, depth, ...(note ? { note } : {}) });
    if (depth >= maxDepth) {
      unresolved.push(`${id}: dependency depth ${maxDepth} reached`);
      return;
    }
    if (stack.includes(id)) {
      const start = stack.indexOf(id);
      cycles.push([...stack.slice(start), id]);
      return;
    }
  };
  const rootId = input.rootArtifact.id;
  const rootStatus = input.rootArtifact.deployment.ready && input.rootArtifact.storedBytesVerified ? 'ready' : 'missing';
  visit(
    rootId,
    input.rootArtifact.fileName,
    'artifact',
    rootStatus,
    0,
    rootStatus === 'ready' ? undefined : input.rootArtifact.deployment.reason ?? 'Artifact is not ready for deployment.',
  );
  const stack = [rootId];
  for (const dep of input.declaredDependencies ?? []) {
    if (nodes.length >= maxNodes) break;
    if (dep.kind === 'artifact') {
      if (!dep.sha256) {
        unresolved.push(`${dep.id}: artifact dependency has no pinned digest`);
        visit(dep.id, dep.label ?? dep.id, 'artifact', 'unknown', 1, 'Declared dependency has no SHA-256 digest.');
        continue;
      }
      const found = available.get(dep.sha256);
      visit(
        dep.id,
        dep.label ?? found?.fileName ?? `artifact ${dep.sha256.slice(0, 8)}…`,
        'artifact',
        found ? 'ready' : 'missing',
        1,
        found ? undefined : 'Pinned artifact bytes are not registered in this project.',
      );
      edges.push({ from: rootId, to: dep.id, label: 'declared artifact dependency' });
    } else if (dep.kind === 'address') {
      const valid = typeof dep.address === 'string' && /^[GC][A-Z2-7]{55}$/.test(dep.address);
      visit(
        dep.id,
        dep.label ?? dep.address ?? dep.id,
        'contract-address',
        valid ? 'ready' : 'unknown',
        1,
        valid ? 'Reference address only; code is not imported.' : 'Ambiguous or invalid address: ask the user to resolve it.',
      );
      if (!valid) unresolved.push(`${dep.id}: invalid or ambiguous address`);
      edges.push({ from: rootId, to: dep.id, label: 'explicit address reference' });
    } else {
      visit(dep.id, dep.label ?? 'Captured state read', 'state-read', 'ready', 1, 'Uses an approved captured observation; no live read is implied.');
      edges.push({ from: rootId, to: dep.id, label: 'approved captured read' });
    }
  }
  for (const step of input.scenario?.steps ?? []) {
    for (const arg of step.args ?? []) {
      if (arg && typeof arg === 'object' && 'ref' in arg && typeof arg.ref === 'string') {
        const target = arg.ref.split('.')[0] ?? arg.ref;
        if (target === 'steps') continue;
      }
      if (arg && typeof arg === 'object' && 'deploymentRef' in arg) {
        const targetId = 'deployment:' + String((arg as { deploymentRef: unknown }).deploymentRef);
        if (!nodes.some((node) => node.id === targetId)) {
          visit(targetId, 'Deployment reference ' + String((arg as { deploymentRef: unknown }).deploymentRef), 'contract-address', 'unknown', 1, 'Verify the dependency is deployed before this step.');
          edges.push({ from: rootId, to: targetId, label: `step ${step.id} ${step.fn}` });
        }
      }
    }
    if (!input.rootArtifact.functions.some((fn) => fn.name === step.fn)) {
      const dynamicId = `dynamic:${step.fn}`;
      if (!nodes.some((node) => node.id === dynamicId))
        visit(dynamicId, `Unknown call ${step.fn}`, 'dynamic-call', 'unknown', 1, 'Dynamic calls remain unknown until the target interface is reviewed.');
      unresolved.push(`${dynamicId}: function not declared on the root artifact`);
    }
  }
  return { nodes, edges, cycles, unresolved: [...new Set(unresolved)], truncated: nodes.length >= maxNodes };
}

export function deploymentReadinessReasons(artifact: PlaygroundArtifact, targetProtocol = artifact.backendCeiling): string[] {
  const reasons: string[] = [];
  if (!artifact.storedBytesVerified) reasons.push('Stored WASM bytes failed digest verification.');
  if (artifact.requiredProtocol > targetProtocol) reasons.push(`Requires Protocol ${artifact.requiredProtocol}; selected backend runs Protocol ${targetProtocol}.`);
  if (!artifact.deployment.ready && artifact.deployment.reason) reasons.push(artifact.deployment.reason);
  if (artifact.inspectionOnly || artifact.status === 'inspection_only') reasons.push('Inspection only: runtime qualification is missing for this artifact.');
  if (artifact.constructor.present && !artifact.constructor.supported)
    reasons.push(artifact.constructor.reason ?? 'Constructor inputs contain an unsupported type.');
  for (const fn of artifact.functions)
    if (!fn.callable) reasons.push(`Function ${fn.name} is not callable: ${fn.unsupportedReason ?? 'unsupported signature'}.`);
  return [...new Set(reasons)];
}

export interface DeploymentReview {
  canDeploy: boolean;
  inspectionOnlyReasons: string[];
  artifact: { id: string; fileName: string; sha256: string; protocol: number };
  environment: { id: string; name: string; actors: Array<{ name: string; role?: string; address: string }>; signed: boolean };
  constructorInputs: Array<{ name: string; display: string; rawValue?: unknown; tokenDisplay?: string }>;
  invocation: {
    kind: Step['kind'];
    fn: string;
    actor: string;
    args: Array<{ display: string; rawUnits?: string; tokenDisplay?: string }>;
    expectedError?: Step['expectError'];
  };
  simulation: {
    willStartWorker: boolean;
    mutatesOnSimulation: false;
    applyIsSeparate: true;
    estimateNote: string;
  };
  warnings: string[];
}

export function rawAndTokenView(value: unknown, decimals?: number): { raw: string; token?: string } {
  const raw = typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '';
  if (!/^-?\d+$/.test(raw)) return { raw };
  if (decimals === undefined) return { raw };
  try {
    return { raw, token: tokenDisplay(raw, decimals) };
  } catch {
    return { raw };
  }
}

/** Build a reviewable deployment/invocation plan without executing anything. */
export function reviewDeployment(input: {
  artifact: PlaygroundArtifact;
  environment: Environment;
  deployer: string;
  constructorArgs?: Argument[];
  step?: Pick<Step, 'kind' | 'fn' | 'actor' | 'args' | 'expectError'>;
  decimalsByFunction?: Record<string, number>;
  targetProtocol?: number;
}): DeploymentReview {
  const reasons = deploymentReadinessReasons(input.artifact, input.targetProtocol);
  const warnings: string[] = [];
  if (!input.environment.actors.some((actor) => actor.name === input.deployer))
    reasons.push(`Deployer ${input.deployer} is not an actor in this environment.`);
  if (input.step) {
    const fn = input.artifact.functions.find((item) => item.name === input.step!.fn);
    if (!fn) reasons.push(`Function ${input.step.fn} is not in the contract interface.`);
    else if (!fn.callable) reasons.push(`Function ${fn.name} is not callable.`);
    if (!input.environment.actors.some((actor) => actor.name === input.step!.actor))
      reasons.push(`Caller ${input.step.actor} is not an actor in this environment.`);
    if (fn && input.step.args.length !== fn.inputs.length)
      reasons.push(`Function ${input.step.fn} expects ${fn.inputs.length} argument(s); review has ${input.step.args.length}.`);
  }
  const constructorInputs = input.artifact.constructor.inputs.map((item, index) => {
    const supplied = input.constructorArgs?.[index];
    const raw = supplied && typeof supplied === 'object' && 'value' in supplied ? supplied.value : undefined;
    return {
      name: item.name,
      display: item.type.display,
      ...(raw !== undefined ? { rawValue: raw } : {}),
    };
  });
  const fn = input.step ? input.artifact.functions.find((item) => item.name === input.step!.fn) : undefined;
  const decimals = fn && input.decimalsByFunction?.[fn.name];
  const args = (input.step?.args ?? []).map((arg) => {
    const display = typeof arg === 'object' && arg && 'type' in arg ? `${arg.type} ${JSON.stringify(arg.value)}` : 'reference';
    const rawValue =
      typeof arg === 'object' && arg && 'type' in arg && /^(i|u)(32|64|128|256)$/.test(arg.type) && typeof arg.value === 'string'
        ? arg.value
        : undefined;
    const view = rawValue !== undefined ? rawAndTokenView(rawValue, decimals) : undefined;
    return {
      display,
      ...(rawValue !== undefined ? { rawUnits: view!.raw } : {}),
      ...(view?.token !== undefined ? { tokenDisplay: view.token } : {}),
    };
  });
  return {
    canDeploy: reasons.length === 0,
    inspectionOnlyReasons: reasons,
    artifact: {
      id: input.artifact.id,
      fileName: input.artifact.fileName,
      sha256: input.artifact.sha256,
      protocol: input.artifact.requiredProtocol,
    },
    environment: {
      id: input.environment.id,
      name: input.environment.name,
      actors: input.environment.actors.map((actor) => ({
        name: actor.name,
        ...(actor.role ? { role: actor.role } : {}),
        address: actor.address,
      })),
      signed: !!input.environment.signed,
    },
    constructorInputs,
    invocation: {
      kind: input.step?.kind ?? 'simulate',
      fn: input.step?.fn ?? 'deploy',
      actor: input.step?.actor ?? input.deployer,
      args,
      ...(input.step?.expectError ? { expectedError: input.step.expectError } : {}),
    },
    simulation: {
      willStartWorker: false,
      mutatesOnSimulation: false,
      applyIsSeparate: true,
      estimateNote: 'Simulation estimates resources without committing state; Apply is a separate confirmed step.',
    },
    warnings,
  };
}

/** Preview counts of a parsed project file plus runtime state that must be rebuilt. */
export function projectRestorePreview(file: {
  format: 'sorobox';
  version: number;
  name: string;
  savedAt: string;
  local: { entries: unknown[]; metadata: unknown[]; scenarios: unknown[]; previews: unknown[] };
  files?: unknown[];
  playground?: {
    contracts: Array<{ fileName: string; sha256: string }>;
    environments: unknown[];
    scenarios: Array<{ id: string; version: number }>;
    reports: unknown[];
    fixtures?: unknown[];
    collections?: unknown[];
  };
}) {
  const pg = file.playground;
  const roleSuggestions = new Set<string>();
  return {
    format: file.format,
    version: file.version,
    name: file.name,
    savedAt: file.savedAt,
    sizeCategory: 'bounded by 32 MiB project envelope',
    counts: {
      localFiles: file.files?.length ?? 0,
      contracts: pg?.contracts.length ?? 0,
      environments: pg?.environments.length ?? 0,
      scenarios: pg?.scenarios.length ?? 0,
      reports: pg?.reports.length ?? 0,
      fixtures: pg?.fixtures?.length ?? 0,
      collections: pg?.collections?.length ?? 0,
      localRecords: file.local.entries.length + file.local.metadata.length,
      calculations: file.local.scenarios.length,
      localResults: file.local.previews.length,
    },
    runtimeToRebuild: [
      'Private workers are not included; start a new worker for any live run.',
      'Ledger-seeded private state is recreated by replaying setup and saved steps.',
      'Durable checkpoints, worker IDs, ephemeral actor keys and desktop build grants are never in project files.',
      ...(pg?.fixtures?.length ? ['Captured fixtures are included; signed fixtures need explicit signer rebinding.'] : []),
    ],
    isolated: true,
    executesOnImport: false,
    roleSuggestions: [...roleSuggestions],
    referencesCheckedBeforeSave: true,
  };
}

export function mergeEnvironmentRoles(environment: Environment, suggestions: RoleSuggestion[]): Environment {
  const actors: Actor[] = environment.actors.map((actor) => {
    const suggestion = suggestions.find((item) => item.name.toLowerCase() === actor.name.toLowerCase());
    return {
      ...actor,
      ...(actor.role || !suggestion ? {} : { role: suggestion.role }),
    };
  });
  return { ...environment, actors };
}

export function scenarioReadyForSave(scenario: Pick<Scenario, 'steps' | 'setup'>): { ok: boolean; issues: string[] } {
  const issues: string[] = [];
  if (!scenario.steps.length) issues.push('Add at least one step.');
  if (!scenario.setup.environment.actors.length) issues.push('Add at least one actor.');
  const ids = new Set<string>();
  for (const step of scenario.steps) {
    if (ids.has(step.id)) issues.push(`Duplicate step ID ${step.id}.`);
    ids.add(step.id);
  }
  return { ok: issues.length === 0, issues };
}

export function setupSummary(setup: Setup): string {
  const deployments = setup.deployments?.length ?? 1;
  return `${setup.environment.name} · ${setup.environment.actors.length} actor(s) · ${deployments} deployment(s)`;
}
