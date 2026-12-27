import {encodeStorageInput} from './storage-view.js';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { releaseRecommendation } from './release-review.js';
import { checkpointTransport, freezeSource } from './checkpoint-source.js';
import { SuiteCheckpoint } from './suite-checkpoint.js';
import { StrKey } from '@stellar/stellar-sdk';
import { projectIdPattern, type PlaygroundProject } from './project-file.js';
import { PlaygroundError } from './playground-errors.js';
import { LabStore, type CheckpointBody } from './lab-store.js';
import {
  buildFixture,
  canonicalHash,
  scenarioFingerprint,
  canonicalJson,
  inspectFixture,
  parseFixture,
  sha256Hex,
  type FixtureManifestV1,
} from './fixture.js';
import { reboundState, recordOverride, resolveOverride } from './replay-state.js';
import { checkRequirements, replayCapabilityMatrix } from './capabilities.js';
import {
  describeOverride,
  validateOverrideHistory,
  validateOverrideRequest,
  type OverrideOperation,
} from './overrides.js';
import { DEFAULT_PUBLIC_RPC, TESTNET_PASSPHRASE } from './public-rpc.js';
import { PROTOCOL_PROFILES } from './protocol-profiles.js';
import { compareRuns } from './run-compare.js';
import { buildInspector, compareReports } from './inspector.js';
import { evidenceFromEntry } from './evidence.js';
import { renderTextReport, reportFromJob, serializeJUnit } from './reports.js';
import { validateFaultRules } from './faults.js';
import { ADMISSION_PROFILES, authorizationMode } from './admission.js';
import { CONNECTED_ARCHIVE_REQUIREMENTS } from './archive.js';
import { DEFAULT_STANDALONE_QUALIFICATION, StandaloneBackend } from '../backends/standalone/quickstart.js';
import {
  bundleSummary,
  compareReplayExpectation,
  createDebugBundle,
  decodedArtifacts,
  decodedRecord,
  parseDebugBundle,
  previewDebugBundle,
  type DebugBundleMode,
  type DebugBundleV1,
  type DebugStatePredicate,
} from './debug-bundle.js';
import { Versions, type ContractWithVersions } from './versions.js';
import {
  applySuiteBindings,
  boundaryRows,
  expandSuite,
  parseSuite,
  parseSuiteJson,
  validateSuite,
  type SuiteCase,
  type SuiteCaseResult,
  type SuiteDefinition,
  type SuiteDiagnostic,
  type SuiteEntry,
  type SuiteExpectation,
  type SuiteJob,
} from './suite.js';
import {
  encodeBranch,
  parseBranch,
  previewBranch,
  sealBranch,
  type BranchManifestV1,
  type BranchPreview,
} from './branch.js';
import { validateContractVersion, type ContractRecord, type ContractVersionRecord } from './revisions.js';
import { loadBundledCollections, parseCollection } from './collections.js';
import type { CollectionDefinition, InstalledCollection } from './collection-types.js';
import { captureReflectorQuote, validateSavedReflectorCapture } from './reflector-live.js';
import { LabWorker } from './lab-worker.js';
import { recoverOrphans, reconcile } from './lab-recovery.js';
import {
  aliasLabel,
  atLedger,
  check,
  defaultDeploymentAlias,
  deploymentPlans,
  environment,
  label,
  resultMatchesExpected,
  resultValueNode,
  resolveArgumentWithRefs,
  resolveValueForNode,
  validateDeploymentPlan,
  validateStep,
  type PriorInfo,
} from './lab-values.js';
import { classifyRuntimeError, type ClassifiedError } from './lab-errors.js';
import type { PlaygroundStore } from './playground-store.js';
import type { PlaygroundArtifact } from './playground-types.js';
import { PLAYGROUND_BACKEND_PROTOCOL } from './playground-types.js';
import type {
  Argument,
  Deployment,
  DeploymentPlan,
  Entry,
  Environment,
  LabResponse,
  LabRun,
  LabState,
  Scenario,
  Setup,
  Step,
  Typed,
} from './lab-types.js';

interface Session {
  snapshots?: Map<string, LabRun>;
  run: LabRun;
  worker: LabWorker;
  busy: boolean;
  cancel: boolean;
  preview?: { token: string; step: Step; revision: number; entry: Entry };
  overridePreview?: {
    token: string;
    request: ReturnType<typeof validateOverrideRequest>;
    oldValue: string;
    ttl: number | null;
    detail: string;
    revision: number;
  };
  captureFile?: string;
  restoring?: boolean;
}
interface Command {
  standalone?: {fn:string; values:string[]; apply:boolean};
  resource: 'artifact' | 'environment' | 'scenario' | 'run' | 'checkpoint';
  snapshotId: string;
  name: string;
  ledgers: number;
  seconds: number;
  action: string;
  requestId: string;
  id: string;
  revision: number;
  deployment: string;
  alias?: string;
  token: string;
  contract?: string;
  environment: Environment;
  environmentId: string;
  refreshEnvironment?: boolean;
  reviewedEnvironment?: Environment;
  installations?: string[];
  artifactId: string;
  deployer: string;
  constructorArgs: Argument[];
  deployments: DeploymentPlan[];
  deploymentPlan: DeploymentPlan;
  initialSteps?: Step[];
  scenario: Scenario;
  version: number;
  step: Step;
  all: boolean;
  capture?: boolean;
  fixture?: unknown;
  fixtureId?: string;
  rebind?: boolean;
  checkpointId?: string;
  parentCheckpointId?: string;
  override?: unknown;
  parentFixtureId?: string;
  targetSequence?: number;
  targetTimestamp?: string;
  baselineId?: string;
  branchId?: string;
  runId?: string;
  collectionId?: string;
  replace?: boolean;
  collection?: unknown;
  suite?: unknown;
  source?: string;
  candidate?: SuiteJob['candidate'];
  suiteId?: string;
  jobId?: string;
  cases?: string[];
  keys?: string[];
  selectedStepId?: string;
  stepId?: string;
  contractId?: string;
  contractName?: string;
  versionId?: string;
  versionA?: string;
  versionB?: string;
  scenarioId?: string;
  pointer?: string;
  archived?: boolean;
  label?: string;
  provenance?: { kind?: unknown; source?: unknown; note?: unknown };
  expectedRevision?: number;
  oldVersionId?: string;
  newVersionId?: string;
  upgradeFn?: string;
  authorityActor?: string;
  unauthorizedActor?: string;
  preconditionFn?: string;
  postconditionFn?: string;
  expectRejection?: { actor?: string; domain?: string; code?: number; name?: string };
  branch?: unknown;
  checkpointName?: string;
  rebindSigners?: boolean;
  bundle?: unknown;
  bundleId?: string;
  raw?: unknown;
  options?: Record<string, unknown>;
  reject?: boolean;
  restore?: boolean;
  stepIds?: string[];
  bundleMode?: string;
  mode?: string;
  includeDependencies?: string[];
  statePredicates?: DebugStatePredicate[];
  suiteKey?: string;
  stepEdits?: Array<{ stepId: string; argIndex?: number; value?: Typed; expected?: Typed; kind?: Step['kind'] }>;
  faults?: unknown;
}

const now = () => new Date().toISOString();
const expiry = () => new Date(Date.now() + 900000).toISOString();
const conflict = (ok: unknown, message = 'This session changed. Refresh before trying again.') =>
  check(ok, message, 'CONFLICT');
function log(run: LabRun, text: string) {
  run.logs.push(now() + ' · ' + text);
  if (run.logs.length > 150) run.logs.shift();
}

function runtimeDeployments(run: LabRun): Deployment[] {
  if (run.deployments?.length) return run.deployments;
  return run.deployment ? [run.deployment] : [];
}

function deploymentMap(run: LabRun): Record<string, { contract: string; id: string }> {
  return Object.fromEntries(
    runtimeDeployments(run).map((dep) => [dep.alias, { contract: dep.contract, id: dep.id }]),
  );
}

// Startup is an editable template. A run or a single-scenario export must
// only reference the deployments and calls that were actually selected.
function runtimeEnvironment({recipe: _recipe, ...env}: Environment): Environment {
  return env;
}

const WORKER_LIMIT = 4;

export class Lab {
  readonly csrf = randomUUID();
  private store: LabStore;
  private live = new Map<string, Session>();
  private seen = new Set<string>();
  private timer: NodeJS.Timeout;
  private warning?: string;
  private recovery: Promise<void>;
  private closing = false;
  private transientWorkerBusy = false;
  private versions: Versions;
  // A fixture file supplied by an importer must never be able to claim a
  // locally recorded run. Only bind captures built from this lab's relay log.
  private captureSources = new WeakMap<FixtureManifestV1, { id: string; hash: string }>();
  private suiteControls = new Map<string, { cancel: boolean; activeRunId?: string }>();
  constructor(
    private artifacts: PlaygroundStore,
    private workerCount = () => this.liveCount,
    // Standalone test stores stay isolated. Projects enables discovery once
    // for the service root, including a custom SOROBOX_PLAYGROUND_DATA.
    discoverOrphans = resolve(artifacts.dataDir) === resolve('artifacts/playground'),
    // Optional importer lets branch and debug-bundle imports register verified
    // WASM through the same inspection pipeline as ordinary uploads.
    private importArtifact?: (
      bytes: Buffer,
      fileName: string,
    ) => Promise<{ artifact: PlaygroundArtifact; created?: boolean }>,
  ) {
    this.store = new LabStore(artifacts.dataDir);
    this.versions = new Versions(artifacts, this.store);
    this.recovery = this.recover(discoverOrphans);
    this.timer = setInterval(() => void this.expire(), 5000);
    this.timer.unref();
  }
  get liveCount() {
    return this.live.size + Number(this.transientWorkerBusy);
  }
  private async recover(discoverOrphans: boolean) {
    for (const run of this.store.abandoned()) {
      if (!run.finished) {
        const last = run.entries.at(-1);
        if (last?.pending) {
          delete last.pending;
          last.error = 'Service interrupted. Outcome unconfirmed. Check the last receipt before retrying.';
          last.errorInfo = { domain: 'unknown_write', code: 'WRITE_OUTCOME_UNKNOWN', message: last.error };
        }
        this.skipRemaining(run);
        run.state = 'interrupted';
        run.finished = now();
        log(run, 'Previous service stopped before completion. Check the last receipt before retrying.');
      }
      try {
        await reconcile(run.id);
        run.cleanup = 'Complete';
      } catch {
        run.cleanup = 'Incomplete';
        this.warning = 'Recovery incomplete. Check Docker and restart the playground.';
      }
      this.store.write(run);
    }
    try {
      this.store.interruptRunningSuiteJobs();
    } catch {
      this.warning = 'Could not reconcile interrupted suite jobs. Inspect suite history.';
    }
    if (discoverOrphans) {
      try {
        await recoverOrphans(this.store.tracked());
      } catch {
        this.warning = 'Could not verify orphaned workers. Check Docker and restart the playground.';
      }
    }
  }
  async expire(time = Date.now()) {
    for (const s of this.live.values())
      if (!s.busy && Date.parse(s.run.expires) <= time) await this.finish(s, 'expired');
  }
  async close() {
    if (this.closing) return;
    this.closing = true;
    clearInterval(this.timer);
    await this.recovery;
    for (const control of this.suiteControls.values()) control.cancel = true;
    for (const s of this.live.values()) s.cancel = true;
    while (this.transientWorkerBusy || [...this.live.values()].some((s) => s.busy))
      await new Promise((resolve) => setTimeout(resolve, 100));
    for (const s of this.live.values()) await this.finish(s, 'interrupted');
    this.store.close();
  }
  snapshot(): LabState {
    return {
      workers: { used: this.workerCount(), limit: WORKER_LIMIT },
      environments: this.store.configs<Environment>('environment'),
      scenarios: this.store.configs<Scenario>('scenario'),
      history: this.store.history(),
      live: [...this.live.values()].map((s) => ({ ...s.run, busy: s.busy })),
      warning: this.warning,
      profiles: PROTOCOL_PROFILES.map((profile) => ({
        id: profile.id,
        protocol: profile.effectiveProtocol,
        status: profile.status,
        ...(profile.reason ? { reason: profile.reason } : {}),
      })),
      checkpoints: this.store.listCheckpoints(),
      fixtures: this.store.listFixtures(),
      capabilities: [...this.live.values()].find((s) => s.run.capabilities)?.run.capabilities,
      collections: this.collectionsState(),
      observations: this.observations() as unknown as LabState['observations'],
      contracts: this.store.listContracts(true),
      versions: this.store.listVersions(),
      suites: this.store.listSuites(),
      suiteJobs: this.store.listSuiteJobs().slice(0, 50),
      admissionProfiles: [...ADMISSION_PROFILES],
      backends: [
        {
          id: 'soroban-fork-private',
          label: 'Private Soroban Fork 0.9.5 · Protocol 30',
          qualified: true,
          reason: 'Pinned source worker verified by compatibility fixtures; source-signature profile only.',
        },
        {
          id: 'soroban-standalone-quickstart',
          label: 'Standalone Quickstart · full environment controls',
          qualified: StandaloneBackend.selectable(DEFAULT_STANDALONE_QUALIFICATION),
          reason: DEFAULT_STANDALONE_QUALIFICATION.reason,
          next: DEFAULT_STANDALONE_QUALIFICATION.next,
        },
      ],
      connectedArchive: CONNECTED_ARCHIVE_REQUIREMENTS,
    };
  }
  exportRegistry(): {
    contracts: ContractRecord[];
    versions: ContractVersionRecord[];
    suites: SuiteDefinition[];
    scenarioRevisions: Scenario[];
  } {
    const suites = this.store.listSuites().map((item) => item.suite);
    const pinned = new Map<string, Scenario>();
    for (const { entries } of suites) for (const { scenario: pin } of entries) {
      const current = this.store.config<Scenario>('scenario', pin.id);
      if (current?.version === pin.revision) continue;
      const revision = this.store.getScenarioRevision(pin.id, pin.revision);
      check(revision, 'Cannot export a suite with a missing scenario revision.');
      pinned.set(pin.id + '@' + pin.revision, revision);
    }
    check(pinned.size <= 1024, 'Too many pinned scenario revisions. Split the project before export.');
    return {
      contracts: this.store.listContracts(true),
      versions: this.store.listVersions(),
      suites,
      scenarioRevisions: [...pinned.values()],
    };
  }
  restoreRegistry(registry: unknown) {
    if (registry === undefined) return;
    check(registry && typeof registry === 'object' && !Array.isArray(registry), 'Invalid project registry.');
    const raw = registry as {
      contracts?: unknown;
      versions?: unknown;
      suites?: unknown;
    };
    const contracts = Array.isArray(raw.contracts) ? raw.contracts : [];
    const versions = Array.isArray(raw.versions) ? raw.versions : [];
    const suites = Array.isArray(raw.suites) ? raw.suites : [];
    check(contracts.length <= 256 && versions.length <= 1024 && suites.length <= 128, 'Project registry exceeds limits.');
    const contractIds = new Set<string>();
    for (const item of contracts) {
      check(item && typeof item === 'object', 'Invalid contract record.');
      const record = item as ContractRecord;
      check(
        typeof record.id === 'string' && /^[a-f0-9-]{36}$/.test(record.id) &&
          typeof record.name === 'string' && record.name.length <= 80 &&
          Number.isSafeInteger(record.revision) && record.revision > 0,
        'Invalid contract record.',
      );
      contractIds.add(record.id);
      this.store.saveContract(record);
    }
    for (const item of versions) {
      check(item && typeof item === 'object', 'Invalid contract version record.');
      const record = item as ContractVersionRecord;
      const issues = validateContractVersion(record);
      check(issues.length === 0, issues[0] ?? 'Invalid contract version.');
      check(contractIds.has(record.contractId), 'Contract version references an unknown contract.');
      try {
        check(this.artifacts.getArtifact(record.artifactPin.artifactId).storedBytesVerified, 'Artifact bytes are not verified.');
      } catch {
        check(false, `Contract version ${record.label} references an artifact that is not registered in this project.`);
      }
      this.store.saveVersion(record);
    }
    for (const item of suites) {
      this.saveSuite(item);
    }
  }
  collectionsState() {
    let bundled: CollectionDefinition[] = [];
    try {
      bundled = loadBundledCollections();
    } catch {}
    return { bundled, installed: this.store.listCollections() };
  }
  installCollection(raw: unknown, options: { replace?: boolean } = {}) {
    const parsed = parseCollection(raw);
    for (const artifact of parsed.artifacts) {
      let stored;
      try {
        stored = this.artifacts.getArtifact('art_' + artifact.sha256);
      } catch {
        stored = undefined;
      }
      check(
        stored && stored.storedBytesVerified,
        `Collection ${parsed.name} needs pinned artifact ${artifact.fileName} (${artifact.sha256.slice(0, 12)}…).`,
        'MISSING_DEPENDENCY',
      );
    }
    const result = this.store.installCollection(parsed, options);
    return {
      status: result.status,
      collection: result.collection,
      ...('diff' in result && result.diff ? { diff: result.diff } : {}),
      collections: this.collectionsState(),
      observations: this.observations() as unknown as LabState['observations'],
    };
  }
  editCollection(id: string, raw: unknown) {
    const parsed = parseCollection(raw);
    if (parsed.id !== id) check(false, 'An installed collection copy keeps its identifier.');
    const collection = this.store.editCollection(id, parsed);
    return { collection, collections: this.collectionsState() };
  }
  copyCollection(id: string) {
    const collection = this.store.copyCollection(id);
    return { collection, collections: this.collectionsState() };
  }
  removeCollection(id: string) {
    check(this.store.removeCollection(id), 'Collection no longer exists.');
    return { collections: this.collectionsState() };
  }
  rollbackCollection(id: string) {
    const existing = this.store.getCollection(id);
    check(existing, 'Collection is not installed.');
    const history = this.store.collectionHistory(id);
    check(history.length >= 2, 'No previous collection version is recorded to roll back to.');
    const previous = history[history.length - 2]!;
    for (const artifact of previous.definition.artifacts) {
      let stored;
      try {
        stored = this.artifacts.getArtifact('art_' + artifact.sha256);
      } catch {
        stored = undefined;
      }
      check(
        stored && stored.storedBytesVerified,
        `Rollback needs pinned artifact ${artifact.fileName} (${artifact.sha256.slice(0, 12)}…).`,
        'MISSING_DEPENDENCY',
      );
    }
    const result = this.store.rollbackCollection(id);
    return { collection: result.collection, history: result.history, collections: this.collectionsState() };
  }
  collectionHistory(id: string) {
    return { history: this.store.collectionHistory(id) };
  }
  exportCollections(): InstalledCollection[] {
    return this.store.listCollections();
  }
  importCollection(record: InstalledCollection) {
    const parsed = parseCollection(record.definition);
    check(parsed.id === record.collectionId, 'Imported collection ID is inconsistent.');
    const existing = this.store.getCollection(parsed.id);
    if (existing) {
      this.store.installCollection(parsed, { replace: true });
      if (record.edited) this.store.editCollection(parsed.id, record.definition);
    } else {
      this.store.installCollection(parsed);
      if (record.edited) this.store.editCollection(parsed.id, record.definition);
    }
  }
  capturePath(runId: string) {
    check(/^lab-[a-f0-9]{32}$/.test(runId), 'Invalid run ID.');
    return resolve(this.store.dataDir, 'runs', runId, 'worker-private', 'capture.jsonl');
  }
  private captureArtifacts(run: LabRun) {
    const scenario = run.scenario;
    check(scenario, 'Save and run a scenario before capturing a fixture.');
    const artifacts = new Map<
      string,
      { fileName: string; sha256: string; bytes: Buffer; protocol?: number }
    >();
    const add = (artifactId: string) => {
      if (artifacts.has(artifactId)) return;
      const { artifact, bytes } = this.artifacts.getArtifactWithBytes(artifactId);
      artifacts.set(artifactId, {
        fileName: artifact.fileName,
        sha256: artifact.sha256,
        bytes,
        protocol: artifact.requiredProtocol,
      });
    };
    for (const plan of deploymentPlans(scenario.setup)) add(plan.artifactId);
    for (const id of scenario.setup.installations ?? []) add(id);
    for (const step of scenario.steps) {
      if (step.registerChild) add(step.registerChild.artifactId);
      if (step.expectedCode && /^[a-f0-9]{64}$/.test(step.expectedCode))
        add('art_' + step.expectedCode);
    }
    return [...artifacts.values()];
  }
  captureFixture(runId: string, parent?: FixtureManifestV1['parent']) {
    const run = this.report(runId);
    check(run.scenario, 'Only scenario runs can be captured as offline fixtures.');
    const captureFile = this.capturePath(run.id);
    check(
      existsSync(captureFile),
      'No upstream capture log exists for this run. Replay the scenario with capture enabled.',
    );
    const log = readFileSync(captureFile, 'utf8');
    const profile = PROTOCOL_PROFILES[0];
    const fixture = buildFixture({
      id: 'fix-' + randomUUID().slice(0, 18),
      name: run.scenario.name,
      createdAt: now(),
      network: {
        name: 'Stellar testnet',
        passphrase: TESTNET_PASSPHRASE,
        networkId: run.capabilities?.host.networkId ?? sha256Hex(TESTNET_PASSPHRASE),
        rpcUrl: DEFAULT_PUBLIC_RPC,
      },
      protocol: run.protocol ?? profile?.effectiveProtocol ?? 30,
      backend: run.backend ?? profile?.forkVersion ?? '0.9.5',
      workerVersion: profile?.forkVersion ?? '0.9.5',
      workerRevision: profile?.forkRevision ?? '4c42410df21711fb49d7b936e0017b35b3d933f0',
      setup: structuredClone(run.scenario.setup),
      scenario: structuredClone(run.scenario),
      artifacts: this.captureArtifacts(run),
      captureLog: log,
      overrideOperations: structuredClone(run.overrides ?? []),
      ...(run.deployments?.length
        ? {
            contracts: run.deployments.map((dep) => ({
              alias: dep.alias,
              ...(dep.contract ? { contract: dep.contract } : {}),
              ...(dep.verifiedCodeSha256 ?? dep.artifactSha256
                ? { artifactSha256: dep.verifiedCodeSha256 ?? dep.artifactSha256 }
                : {}),
              ...(dep.deployer ? { deployer: dep.deployer } : {}),
              ...(dep.salt ? { salt: dep.salt } : {}),
              kind: 'derived' as const,
            })),
          }
        : {}),
      ...(parent ? { parent } : {}),
      requiredCapabilities: run.scenario.requiredCapabilities ?? ['state.captured-offline'],
    });
    if (run.finished && run.cleanup === 'Complete' && run.origin?.mode === 'live-lazy-reads')
      this.captureSources.set(fixture, { id: run.id, hash: fixture.contentHash });
    return { fixture, run };
  }
  saveFixture(fixture: FixtureManifestV1) {
    const parsed = parseFixture(fixture);
    const summary = this.store.saveFixture({
      id: parsed.id,
      hash: parsed.contentHash,
      name: parsed.name,
      body: JSON.stringify(parsed),
    });
    const source = this.captureSources.get(fixture);
    if (source?.hash === parsed.contentHash) this.store.pinRunCapture(source.id, parsed.id, parsed.contentHash);
    return { fixture: parsed, summary };
  }
  async captureReflectorLive() {
    const observation = await captureReflectorQuote();
    const recorded = this.store.saveObservation({
      id: 'obs-reflector-live-' + observation.contentHash.slice(0, 16),
      kind: 'reflector-live-capture',
      hash: observation.contentHash,
      observedAt: observation.observedAt,
      body: observation,
    });
    return { observation, recorded };
  }
  useSavedReflectorCapture() {
    const path = resolve('contracts', 'reflector-btc-usd.json');
    check(existsSync(path), 'The dated saved Reflector capture is missing from this checkout.');
    const raw = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
    const saved = validateSavedReflectorCapture(raw);
    const hash = sha256Hex(canonicalJson(saved));
    const recorded = this.store.saveObservation({
      id: 'obs-reflector-saved-' + hash.slice(0, 12),
      kind: 'reflector-saved-capture',
      hash,
      observedAt: new Date((saved.observedAt as number) * 1000).toISOString(),
      body: { ...saved, provenance: 'dated-saved-capture', sourceFile: 'contracts/reflector-btc-usd.json', synthetic: false },
    });
    return { observation: raw, saved, recorded };
  }
  observations() {
    return this.store.listObservations();
  }
  exportFixtures(): FixtureManifestV1[] {
    return this.store.listFixtures().map((summary) => {
      const stored = this.store.getFixture(summary.id);
      check(stored, 'Fixture disappeared during export.');
      return parseFixture(JSON.parse(stored.body));
    });
  }
  private async durableCheckpointForSession(
    s: Session,
    name: string,
    parentCheckpointId?: string,
  ) {
    const frozenSource = freezeSource(s.worker.options);
    check(!!frozenSource === (s.run.origin?.liveSourceReachable === false),
      'The active read source is inconsistent. Reopen the original recording.');
    check(!s.run.entries.some((entry) => entry.pending), 'Finish the active step before saving a checkpoint.');
    const exported = await s.worker.exportCheckpoint();
    const run = s.run;
    const body: CheckpointBody = {
      version: 2,
      worker: exported.checkpoint,
      ...(frozenSource ? { frozenSource } : {}),
      run: {
        setup: structuredClone(run.setup),
        ...(run.scenario ? { scenario: structuredClone(run.scenario) } : {}),
        ...(run.deployments ? { deployments: structuredClone(run.deployments) } : {}),
        ...(run.deployment ? { deployment: structuredClone(run.deployment) } : {}),
        ...(run.uploads ? { uploads: structuredClone(run.uploads) } : {}),
        entries: structuredClone(run.entries),
        logs: [...run.logs],
        ...(run.lastAdvance ? { lastAdvance: structuredClone(run.lastAdvance) } : {}),
        ...(run.overrides ? { overrides: structuredClone(run.overrides) } : {}),
        ...(run.clock ? { clock: structuredClone(run.clock) } : {}),
        ...(run.ledger !== undefined ? { ledger: run.ledger } : {}),
        ...(run.protocol !== undefined ? { protocol: run.protocol } : {}),
        ...(run.backend ? { backend: run.backend } : {}),
        ...(run.authorizationMode ? { authorizationMode: run.authorizationMode } : {}),
        revision: run.revision,
      },
      meta: {
        signed: !!run.setup.environment.signed,
        protocol: run.protocol ?? 0,
        networkPassphrase: run.capabilities?.host.networkPassphrase ?? TESTNET_PASSPHRASE,
        runId: run.id,
        sequence: exported.sequence,
        timestamp: exported.timestamp,
        steps: run.entries.length,
        uncachedReadsReachable: !frozenSource,
        ...(frozenSource ? { sourceHash: frozenSource.kind === 'fixture'
          ? frozenSource.fixture.contentHash : frozenSource.dataset.contentHash } : {}),
      },
    };
    const id = 'cp-' + randomUUID();
    const meta = this.store.saveCheckpoint({
      id,
      name: label(String(name).replace(/[\x00-\x1f\x7f]/g, ' ').slice(0, 60).trim() || 'Checkpoint'),
      ...(parentCheckpointId ? { parentCheckpointId } : {}),
      body,
    });
    log(run, `Saved durable checkpoint · ${meta.name} · ${meta.sizeBytes} bytes`);
    this.store.write(run);
    return meta;
  }
  private restoredRunFromCheckpoint(
    launchId: string,
    record: { meta: ReturnType<LabStore['listCheckpoints']>[number]; body: CheckpointBody },
    name: string,
    rebind: boolean,
  ): LabRun {
    const { meta, body } = record;
    check(
      meta.protocol === PROTOCOL_PROFILES[0]?.effectiveProtocol ||
        meta.protocol === 0,
      `Checkpoint was captured on Protocol ${meta.protocol}; this backend runs Protocol ${PROTOCOL_PROFILES[0]?.effectiveProtocol ?? 30}.`,
    );
    check(
      meta.networkPassphrase === TESTNET_PASSPHRASE,
      'Checkpoint belongs to a different network.',
    );
    const signed = meta.signed;
    check(signed === body.meta.signed && signed === !!body.run.setup.environment.signed,
      'Checkpoint signing mode disagrees with the saved environment.');
    if (signed && !rebind)
      throw new PlaygroundError(
        'SIGNER_REBIND_REQUIRED',
        409,
        'This checkpoint came from a signed run. Temporary test signing keys are intentionally not stored in checkpoints.',
        'Restore explicitly with signer rebinding; it creates a separately identified rebound run with new test identities.',
      );
    const run: LabRun = {
      launchId,
      id: 'lab-' + randomBytes(16).toString('hex'),
      revision: body.run.revision ?? 0,
      state: 'starting',
      started: now(),
      expires: expiry(),
      name: label(name),
      setup: structuredClone(body.run.setup),
      ...(body.run.scenario ? { scenario: structuredClone(body.run.scenario) } : {}),
      deployments: structuredClone(body.run.deployments ?? []),
      ...(body.run.deployment ? { deployment: structuredClone(body.run.deployment) } : {}),
      uploads: structuredClone(body.run.uploads ?? {}),
      entries: structuredClone(body.run.entries),
      logs: [
        ...body.run.logs,
        now() + ' · Restored durable checkpoint ' + meta.name + ' into a fresh worker',
        ...(signed
          ? [
              now() +
                ' · Rebound signed test identities. Original temporary keys were not exported; this run is not identical for signature enforcement.',
            ]
          : []),
      ],
      ...(body.run.lastAdvance ? { lastAdvance: structuredClone(body.run.lastAdvance) } : {}),
      ...(body.run.overrides ? { overrides: structuredClone(body.run.overrides) } : {}),
      ...(body.run.clock ? { clock: structuredClone(body.run.clock) } : {}),
      ...(body.run.ledger !== undefined ? { ledger: body.run.ledger } : {}),
      ...(body.run.protocol !== undefined ? { protocol: body.run.protocol } : {}),
      ...(body.run.backend ? { backend: body.run.backend } : {}),
      ...(body.run.authorizationMode ? { authorizationMode: body.run.authorizationMode } : {}),
      stateMode: 'restorable-checkpoint',
      origin: {
        mode: 'restorable-checkpoint',
        source: 'durable checkpoint · fresh worker',
        network: 'Stellar testnet',
        ledger: meta.sequence,
        capturedAt: meta.createdAt,
        liveSourceReachable: meta.uncachedReadsReachable,
      },
      branch: {
        parentRunId: meta.runId,
        parentCheckpointId: meta.id,
        forkedAt: now(),
        ...(signed ? { rebound: true } : {}),
        note: signed
          ? 'Signed checkpoint restored with deliberate signer rebinding into new backend-managed test identities.'
          : 'Unsigned checkpoint restored into a fresh worker from complete persisted state.',
      },
    };
    if (body.run.deployment) run.deployment = run.deployments?.[0] ?? body.run.deployment;
    return run;
  }
  private async startRestoredSession(
    run: LabRun,
    record: { meta: ReturnType<LabStore['listCheckpoints']>[number]; body: CheckpointBody },
    rebind: boolean,
  ) {
    const checkpoint = record;
    const transport = checkpointTransport(checkpoint.body);
    if (transport.offlineFixture) this.validateReplayFixture(transport.offlineFixture, rebind);
    check(
      this.workerCount() < WORKER_LIMIT,
      'Stop a session before starting another. Four private workers are allowed across projects.',
    );
    const s: Session = {
      run,
      worker: new LabWorker(run, this.artifacts, { restoring: true, ...transport }),
      busy: true,
      cancel: false,
      restoring: true,
    };
    this.live.set(run.id, s);
    this.store.write(run);
    try {
      await s.worker.start();
      const rebound = checkpoint.meta.signed ? reboundState(
        checkpoint.body.worker, checkpoint.body.run.setup.environment.actors, run.setup.environment.actors,
      ) : undefined;
      await s.worker.importCheckpoint(rebound?.checkpoint ?? checkpoint.body.worker, {
        sequence: checkpoint.meta.sequence,
        timestamp: checkpoint.meta.timestamp,
      });
      s.worker.restoreUploads();
      if (rebound) {
        const balances = await s.worker.actorBalances();
        check(balances.every(({address, stroops}) => rebound.balances.get(address) === stroops),
          'Rebound actor balances differ from the saved ledger. Restore stopped.');
        log(run, 'Verified checkpoint balances after remapping signed actor addresses.');
      }
      // Re-validate active code identity against the restored state before switching.
      for (const dep of runtimeDeployments(run)) {
        const identity = await s.worker.verifyCodeIdentity(dep.alias);
        check(
          identity.matches,
          `Restored worker code identity mismatch for ${dep.alias}. Keep the original session and inspect the checkpoint.`,
        );
      }
      run.clock = { sequence: checkpoint.meta.sequence, timestamp: checkpoint.meta.timestamp };
      run.ledger = checkpoint.meta.sequence;
      run.transport = s.worker.transportStats();
      check((run.transport.mode === 'live-relay') === checkpoint.meta.uncachedReadsReachable,
        'Restored read transport differs from the checkpoint.');
      run.state = 'active';
      run.revision = (run.revision ?? 0) + 1;
      s.busy = false;
      this.store.write(run);
      log(
        run,
        `Checkpoint restored · ${checkpoint.meta.name} · Ledger ${checkpoint.meta.sequence} · Unix time ${checkpoint.meta.timestamp}`,
      );
      this.store.write(run);
      return s;
    } catch (error) {
      // Fresh restoration failed: discard only the new worker, keep existing sessions intact.
      this.live.delete(run.id);
      s.busy = false;
      const classified = classifyRuntimeError(error, {});
      run.error = classified.message;
      run.entries.push({
        step: { id: 'restore', kind: 'apply', actor: run.setup.deployer, fn: 'restoreCheckpoint', args: [] },
        at: now(),
        duration: 0,
        error: run.error,
        errorInfo: classified.info,
      });
      run.state = 'failed';
      run.finished = now();
      log(run, run.error);
      try {
        await s.worker.stop();
        run.cleanup = 'Complete';
      } catch {
        run.cleanup = 'Incomplete';
        run.state = 'failed';
      }
      this.store.write(run);
      throw error;
    }
  }
  report(id: string) {
    const session = this.live.get(id);
    if (session) return { ...session.run, busy: session.busy };
    const run = this.store.read(id);
    check(run, 'Run not found.');
    return run;
  }
  private skipRemaining(run: LabRun) {
    if (run.scenario) {
      const done = new Set(run.entries.map((entry) => entry.step.id));
      for (const step of run.scenario.steps)
        if (!done.has(step.id)) run.entries.push({ step, at: now(), duration: 0, skipped: true });
    }
  }
  private async finish(s: Session, state: LabRun['state']) {
    s.busy = true;
    const { run } = s;
    run.state = 'stopping';
    delete run.snapshots;
    s.snapshots?.clear();
    delete s.preview;
    this.skipRemaining(run);
    log(run, 'Removing worker, relay and network');
    try {
      run.transport = s.worker.transportStats();
    } catch {}
    this.store.write(run);
    try {
      await s.worker.stop();
      run.cleanup = 'Complete';
      log(run, 'Cleanup complete');
    } catch {
      run.cleanup = 'Incomplete';
      this.warning = 'Cleanup incomplete. Check Docker and restart the playground.';
      log(run, this.warning);
    }
    run.state = run.cleanup === 'Incomplete' && state === 'passed' ? 'failed' : state;
    run.finished = now();
    this.store.write(run);
    this.live.delete(run.id);
    s.busy = false;
  }
  private normalizePlans(rawPlans: DeploymentPlan[]): DeploymentPlan[] {
    check(rawPlans.length > 0 && rawPlans.length <= 16, 'Choose 1–16 deployments in this environment.');
    return rawPlans.map((plan, index) => {
      check(
        plan &&
          typeof plan.artifactId === 'string' &&
          (plan.constructorArgs === undefined || Array.isArray(plan.constructorArgs)) &&
          (plan.dependsOn === undefined ||
            (Array.isArray(plan.dependsOn) &&
              plan.dependsOn.length <= 16 &&
              plan.dependsOn.every((alias) => typeof alias === 'string'))),
        'Invalid deployment plan.',
      );
      const artifact = this.artifacts.getArtifact(plan.artifactId);
      const alias = plan.alias
        ? aliasLabel(plan.alias)
        : index === 0
          ? 'contract'
          : `deployment_${index + 1}`;
      return {
        alias,
        artifactId: artifact.id,
        file: artifact.fileName,
        deployer: plan.deployer,
        constructorArgs: plan.constructorArgs ?? [],
        ...(plan.testnet !== undefined ? { testnet: plan.testnet } : {}),
        ...(plan.dependsOn?.length ? { dependsOn: plan.dependsOn } : {}),
      };
    });
  }
  private plan(
    data: Pick<Command, 'environmentId' | 'artifactId' | 'deployer' | 'constructorArgs' | 'installations'> & {
      deployments?: DeploymentPlan[];
      faults?: unknown;
      initialSteps?: Step[];
    },
    snapshot?: Environment,
  ): Setup {
    check(typeof data.environmentId === 'string', 'Select a saved environment.');
    const env = snapshot ?? this.store.config<Environment>('environment', data.environmentId);
    check(env, 'Save an environment first.');
    check(
      data.deployments === undefined || (Array.isArray(data.deployments) && data.deployments.length > 0),
      'Choose a valid deployment plan.',
    );
    const rawPlans: DeploymentPlan[] =
      Array.isArray(data.deployments) && data.deployments.length
        ? data.deployments
        : [
            {
              alias: 'contract',
              artifactId: data.artifactId,
              file: this.artifacts.getArtifact(data.artifactId).fileName,
              deployer: data.deployer,
              constructorArgs: data.constructorArgs ?? [],
            },
          ];
    const deployments = this.normalizePlans(rawPlans);
    const first = deployments[0]!;
    const faults = data.faults === undefined || (Array.isArray(data.faults) && data.faults.length === 0)
      ? undefined
      : validateFaultRules(data.faults);
    const setup: Setup = {
      environment: runtimeEnvironment(env),
      installations: data.installations,
      artifactId: first.artifactId,
      file: first.file,
      deployer: first.deployer,
      constructorArgs: first.constructorArgs,
      deployments,
      ...(faults?.length ? { faults } : {}),
    };
    validateDeploymentPlan(setup, (id) => this.artifacts.getArtifact(id));
    if (data.initialSteps !== undefined) {
      this.validateSteps(data.initialSteps, setup);
      setup.initialSteps = structuredClone(data.initialSteps);
    }
    return setup;
  }
  private storedSetup(setup: Setup): Setup {
    const env = setup.environment;
    const plans = deploymentPlans(setup).map((plan) => ({
      ...plan,
      file: plan.file || setup.file || 'contract.wasm',
    }));
    const first = plans[0]!;
    const faults = setup.faults === undefined ? undefined : validateFaultRules(setup.faults);
    return {
      installations: setup.installations,
      environment: runtimeEnvironment(env),
      artifactId: first.artifactId,
      file: first.file,
      deployer: first.deployer,
      constructorArgs: first.constructorArgs,
      deployments: plans,
      ...(setup.initialSteps ? {initialSteps: setup.initialSteps} : {}),
      ...(faults?.length ? { faults } : {}),
    };
  }
  private validateTransition(step: Step, setup: Setup, output: ReturnType<typeof validateStep>) {
    if (!step.registerChild && !step.expectedCode) return;
    check(
      step.kind === 'apply' && !(step.registerChild && step.expectedCode),
      'Choose one post-write code check.',
    );
    const plans = deploymentPlans(setup);
    const id = step.registerChild?.artifactId ?? `art_${step.expectedCode}`;
    const artifact = this.artifacts.getArtifact(id);
    check(
      (setup.installations?.includes(id) || plans.some((p) => p.artifactId === id)) &&
        artifact.storedBytesVerified &&
        artifact.deployment.ready,
      'Install the expected WASM before the write.',
    );
    if (step.registerChild) {
      const alias = aliasLabel(step.registerChild.alias);
      check(alias === step.registerChild.alias, 'Use a child alias without surrounding spaces.');
      check(
        output.kind === 'primitive' && output.name === 'address',
        'Child registration requires an address result.',
      );
      check(
        plans.length < 16 &&
          !plans.some((p) => p.alias === alias) &&
          !setup.environment.actors.some((a) => a.name === alias),
        'Choose a unique child alias within the deployment limit.',
      );
      plans.push({
        alias,
        artifactId: id,
        file: artifact.fileName,
        deployer: step.actor,
        constructorArgs: [],
      });
    } else {
      const target = plans.find((p) => p.alias === (step.deployment ?? plans[0]?.alias))!;
      target.artifactId = id;
      target.file = artifact.fileName;
    }
  }
  private saveScenario(data: Command) {
    check(data.initialSteps === undefined && !data.scenario?.setup?.initialSteps,
      'Include setup steps in the saved scenario exactly once.');
    const draft = data.scenario;
    check(
      draft && Array.isArray(draft.steps) && draft.steps.length > 0 && draft.steps.length <= 50,
      'Use 1–50 steps.',
    );
    check(draft.id === undefined || typeof draft.id === 'string', 'Invalid scenario ID.');
    check(
      data.refreshEnvironment === undefined || typeof data.refreshEnvironment === 'boolean',
      'Invalid environment refresh choice.',
    );
    const old = draft.id ? this.store.config<Scenario>('scenario', draft.id) : undefined;
    if (draft.id) conflict(old?.version === draft.version && old);
    const snapshot = old?.setup.environment;
    if (snapshot && data.environmentId !== snapshot.id)
      check(
        data.refreshEnvironment === true && data.reviewedEnvironment,
        'Review the replacement environment before saving.',
      );
    const setup = this.plan(
      { ...data, faults: data.faults ?? draft.setup?.faults },
      snapshot?.id === data.environmentId && !data.refreshEnvironment ? snapshot : undefined,
    );
    if (data.reviewedEnvironment)
      conflict(
        JSON.stringify(runtimeEnvironment(data.reviewedEnvironment)) === JSON.stringify(setup.environment),
        'Environment changed during review. Reload before saving.',
      );
    return this.persistScenario(draft, setup, old?.id ?? randomUUID(), (old?.version ?? 0) + 1);
  }
  private validateClock(step: Step) {
    check(
      step.fn === 'advance' &&
        Array.isArray(step.args) &&
        !step.args.length &&
        Object.keys(step).every((k) =>
          [
            'actor',
            'kind',
            'fn',
            'id',
            'args',
            'ledgers',
            'seconds',
            'targetSequence',
            'targetTimestamp',
          ].includes(k),
        ),
      'Invalid ledger step.',
    );
    const hasTarget = step.targetSequence !== undefined || step.targetTimestamp !== undefined;
    if (hasTarget) {
      check(
        step.targetSequence !== undefined && step.targetTimestamp !== undefined,
        'Provide both a guarded target sequence and target timestamp.',
      );
      check(
        Number.isSafeInteger(step.targetSequence) &&
          step.targetSequence! >= 1 &&
          step.targetSequence! <= 0xffffffff,
        'Target sequence must be a positive 32-bit ledger sequence.',
      );
      check(
        typeof step.targetTimestamp === 'string' &&
          /^\d{1,20}$/.test(step.targetTimestamp) &&
          BigInt(step.targetTimestamp) >= 0n &&
          BigInt(step.targetTimestamp) <= 18446744073709551615n,
        'Target timestamp must be a canonical unsigned 64-bit Unix time string.',
      );
      if (step.ledgers !== undefined)
        check(
          Number.isSafeInteger(step.ledgers) && step.ledgers >= 1 && step.ledgers <= 1000000,
          'Choose 1 to 1,000,000 ledgers.',
        );
      if (step.seconds !== undefined)
        check(
          Number.isSafeInteger(step.seconds) && step.seconds >= 1 && step.seconds <= 31536000,
          'Choose 1 to 31,536,000 seconds.',
        );
      return;
    }
    check(
      Number.isSafeInteger(step.ledgers) && step.ledgers! >= 1 && step.ledgers! <= 1000000,
      'Choose 1 to 1,000,000 ledgers.',
    );
    check(
      Number.isSafeInteger(step.seconds) && step.seconds! >= 1 && step.seconds! <= 31536000,
      'Choose 1 to 31,536,000 seconds.',
    );
  }
  private async moveClock(s: Session, step: Step) {
    this.validateClock(step);
    const { run } = s;
    const before = run.clock ?? { sequence: run.ledger ?? 0, timestamp: '0' };
    let ledgers: number;
    let seconds: number;
    if (step.targetSequence !== undefined && step.targetTimestamp !== undefined) {
      const seqDelta = BigInt(step.targetSequence) - BigInt(before.sequence);
      if (seqDelta <= 0n)
        throw new PlaygroundError(
          'CLOCK_REWIND_REQUIRES_CHECKPOINT',
          422,
          `Target ledger ${step.targetSequence} is not ahead of the current ledger ${before.sequence}.`,
          'Restore a durable checkpoint or create a new branch to rewind.',
        );
      const beforeTs = BigInt(before.timestamp);
      const timeDelta = BigInt(step.targetTimestamp) - beforeTs;
      if (timeDelta <= 0n)
        throw new PlaygroundError(
          'CLOCK_REWIND_REQUIRES_CHECKPOINT',
          422,
          `Target timestamp ${step.targetTimestamp} is not ahead of the current time ${before.timestamp}.`,
          'Restore a durable checkpoint or create a new branch to rewind.',
        );
      if (seqDelta > 1000000n || timeDelta > 31536000n)
        throw new PlaygroundError(
          'CLOCK_RANGE',
          422,
          'Target advance exceeds the worker bounds (1,000,000 ledgers or 31,536,000 seconds).',
          'Choose a closer target or advance in bounded steps.',
        );
      const targetSeq = BigInt(before.sequence) + seqDelta;
      const targetTs = beforeTs + timeDelta;
      if (targetSeq > 0xffffffffn || targetTs > 18446744073709551615n)
        throw new PlaygroundError(
          'CLOCK_OVERFLOW',
          422,
          'Target clock arithmetic overflowed the ledger bounds.',
          'Choose a smaller target.',
        );
      ledgers = Number(seqDelta);
      seconds = Number(timeDelta);
      if (step.ledgers !== undefined && step.ledgers !== ledgers)
        throw new PlaygroundError(
          'CLOCK_CONFLICT',
          422,
          'Relative ledger advance disagrees with the guarded target sequence.',
          'Remove the conflicting relative value or update it to match the target.',
        );
      if (step.seconds !== undefined && step.seconds !== seconds)
        throw new PlaygroundError(
          'CLOCK_CONFLICT',
          422,
          'Relative time advance disagrees with the guarded target timestamp.',
          'Remove the conflicting relative value or update it to match the target.',
        );
    } else {
      ledgers = step.ledgers!;
      seconds = step.seconds!;
    }
    delete s.preview;
    delete s.overridePreview;
    run.revision++;
    const start = Date.now();
    const clock = await s.worker.advance(ledgers, seconds);
    if (
      step.targetSequence !== undefined &&
      (clock.sequence !== step.targetSequence || clock.timestamp !== step.targetTimestamp)
    )
      throw new PlaygroundError(
        'CLOCK_TARGET_UNMET',
        422,
        `Requested ledger ${step.targetSequence} at ${step.targetTimestamp}, observed ${clock.sequence} at ${clock.timestamp}.`,
        'Inspect the worker clock and retry with a valid target; no preview remains valid.',
      );
    if (clock.sequence <= before.sequence && step.targetSequence === undefined)
      throw new PlaygroundError(
        'CLOCK_NOT_MONOTONIC',
        422,
        'Worker ledger sequence did not advance.',
        'Inspect the worker runtime before continuing.',
      );
    run.ledger = clock.sequence;
    run.clock = { sequence: clock.sequence, timestamp: clock.timestamp };
    const entry: Entry = {
      step,
      at: now(),
      duration: Date.now() - start,
      clock: {
        requested: {
          ledgers,
          seconds,
          ...(step.targetSequence !== undefined ? { targetSequence: step.targetSequence } : {}),
          ...(step.targetTimestamp !== undefined ? { targetTimestamp: step.targetTimestamp } : {}),
        },
        before,
        after: { sequence: clock.sequence, timestamp: clock.timestamp },
      },
    };
    run.entries.push(entry);
    run.lastAdvance = { ...clock, afterEntries: run.entries.length };
    log(
      run,
      'Advanced ' +
        ledgers +
        ' ledgers and ' +
        seconds +
        ' seconds · Ledger ' +
        clock.sequence +
        ' · Unix time ' +
        clock.timestamp,
    );
    return entry;
  }

  private validateSigners(step: Step, setup: Setup) {
    if (step.signers !== undefined) {
      const policy = setup.environment.signerPolicy;
      check(policy && !step.omitSignature && Array.isArray(step.signers) &&
        step.signers.length <= policy.cosigners.length && new Set(step.signers).size === step.signers.length &&
        step.signers.every(name => policy.cosigners.some(c => c.name === name)),
        'Select distinct cosigners from the active policy, or test a missing signature separately.');
    }
  }

  private validateSteps(steps: Step[], setup: Setup) {
    check(Array.isArray(steps) && steps.length > 0 && steps.length <= 50, 'Use 1–50 steps.');
    const prior = new Map<string, PriorInfo>();
    const evolving = structuredClone(setup);
    const ids = new Set<string>();
    for (const step of steps) {
      check(
        step && typeof step.id === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(step.id) && !ids.has(step.id),
        'Use a unique step ID.',
      );
      ids.add(step.id);
      this.validateSigners(step, evolving);
      if (step.kind === 'override') {
        resolveOverride(step, evolving);
        continue;
      }
      check(step.override === undefined, 'Only override steps can contain private state changes.');
      if (step.kind === 'advance') {
        check(
          setup.environment.actors.some((actor) => actor.name === step.actor),
          'Choose a saved actor for the ledger step.',
        );
        this.validateClock(step);
        continue;
      }
      const output = validateStep(step, evolving, (id) => this.artifacts.getArtifact(id), prior);
      this.validateTransition(step, evolving, output);
    }
  }
  private persistScenario(draft: Scenario, setup: Setup, id: string, version: number, historical = false) {
    check(setup.initialSteps === undefined, 'Include initial steps once in the saved scenario sequence.');
    this.validateSteps(draft.steps, setup);
    const scenario: Scenario = {
      name: label(draft.name),
      id,
      version,
      steps: draft.steps,
      setup,
      ...(draft.metadata ? { metadata: draft.metadata } : {}),
      ...(draft.requiredCapabilities ? { requiredCapabilities: draft.requiredCapabilities } : {}),
    };
    if (!historical) this.store.save('scenario', scenario);
    this.store.saveScenarioRevision(scenario);
    return { scenario };
  }
  // Only used inside a new, unpublished project. IDs stay stable inside that
  // project so literal addresses, saved revisions and actor references agree.
  restoreConfigs(project: PlaygroundProject) {
    const used = new Set<string>();
    const unique = (id: string) => {
      check(
        typeof id === 'string' && projectIdPattern.test(id) && !used.has(id),
        'Invalid or duplicate project record ID.',
      );
      used.add(id);
    };
    for (const env of project.environments.slice().reverse()) {
      unique(env.id);
      const imported = this.importEnvironment(env);
      this.checkRecipe(imported);
      this.store.save('environment', imported);
    }
    for (const draft of project.scenarios.slice().reverse()) {
      unique(draft.id);
      check(Number.isSafeInteger(draft.version) && draft.version > 0, 'Invalid scenario revision.');
      check(Buffer.byteLength(JSON.stringify(draft)) <= 256 * 1024, 'The saved scenario is too large.');
      this.persistScenario(draft, this.importSetup(draft.setup), draft.id, draft.version);
    }
    for (const draft of project.registry?.scenarioRevisions ?? []) {
      check(projectIdPattern.test(draft.id) && Number.isSafeInteger(draft.version) && draft.version > 0, 'Invalid scenario pin.');
      check(!this.store.getScenarioRevision(draft.id, draft.version), 'Duplicate scenario revision.');
      check(Buffer.byteLength(JSON.stringify(draft)) <= 256 * 1024, 'The pinned scenario is too large.');
      this.persistScenario(draft, this.importSetup(draft.setup), draft.id, draft.version, true);
    }
    this.restoreRegistry(project.registry);
  }
  private checkRecipe(env: Environment) {
    const recipe = env.recipe;
    if (!recipe) return;
    const first = recipe.deployments[0]!;
    const setup = this.plan({environmentId:env.id, artifactId:first.artifactId, deployer:first.deployer,
      constructorArgs:first.constructorArgs, deployments:recipe.deployments, installations:recipe.installations,
      faults:recipe.faults},env);
    if (recipe.initialSteps.length) this.validateSteps(recipe.initialSteps,setup);
  }
  private importEnvironment(raw: Environment) {
    const env = environment(raw.id, raw, raw);
    check(
      new Set(env.actors.map((a) => a.address)).size === env.actors.length &&
        env.actors.every(
          (a, i) => a.address === raw.actors[i]?.address && StrKey.isValidEd25519PublicKey(a.address),
        ),
      'Use distinct public sandbox actor addresses.',
    );
    return env;
  }
  importSetup(raw: Setup) {
    const env = this.importEnvironment(raw.environment);
    this.checkRecipe(env);
    check(this.store.config('environment', env.id), 'Missing saved environment for this setup.');
    return this.plan({ ...raw, environmentId: env.id }, env);
  }
  // Reports are untrusted evidence. Only offer a draft if the recorded calls
  // pass the same validation as a new scenario. Never execute these on import.
  archiveDraft(report: LabRun) {
    if (report.origin?.historyHash) return undefined;
    try {
      if ((report.overrides?.length ?? 0) !== report.entries.filter(e => e.step.kind === 'override' && !e.error && !e.skipped).length)
        return undefined;
      const steps = report.entries
        .filter((e) => !e.pending && !e.skipped && !e.error && (!e.rejected || e.step.expectFailure))
        .map((e) => {
          if (e.step.kind === 'simulate') {
            const { registerChild, expectedCode, ...simulation } = e.step;
            return simulation;
          }
          return e.receipt && e.codeIdentity && e.codeIdentity !== e.artifactSha256
            ? { ...e.step, expectedCode: e.codeIdentity }
            : e.step;
        });
      this.validateSteps(steps, report.setup);
      return steps;
    } catch {
      return undefined;
    }
  }
  async startHeight(height: import('./history-worker.js').HistoricalHeight, environmentId: string) {
    await this.recovery;
    await this.artifacts.ready;
    check(!this.closing && this.importArtifact, 'Historical execution needs the local project backend.');
    const environment = this.store.config<Environment>('environment', environmentId);
    check(environment, 'Choose an environment for the historical worker.');
    const {artifact} = await this.importArtifact(height.bytes,'history-' + height.contract.slice(0,10) + '.wasm');
    check(artifact.storedBytesVerified && artifact.sha256 === height.digest && artifact.deployment.ready,
      'The archived WASM is incompatible with the current host.');
    const setup = this.plan({environmentId,artifactId:artifact.id,deployer:environment.actors[0]!.name,
      constructorArgs:[],deployments:[{alias:'archived',file:artifact.fileName,artifactId:artifact.id,
        deployer:environment.actors[0]!.name,constructorArgs:[],testnet:height.contract}]});
    return this.start(randomUUID(),setup,true,undefined,false,{height});
  }

  private async start(
    launchId: string,
    inputSetup: Setup,
    deploy: boolean,
    scenario?: Scenario,
    all = false,
    options: { signerKeys?: SuiteCheckpoint['signerKeys']; suiteCheckpoint?: SuiteCheckpoint; candidateDigest?: string; height?: import('./history-worker.js').HistoricalHeight; offlineFixture?: FixtureManifestV1; capture?: boolean; rebind?: boolean } = {},
  ): Promise<LabResponse> {
    check(
      this.workerCount() < WORKER_LIMIT,
      'Stop a session before starting another. Four private workers are allowed across projects.',
    );
    const setup = this.storedSetup(inputSetup);
    validateDeploymentPlan(setup, (id) => this.artifacts.getArtifact(id));
    const run: LabRun = {
      launchId,
      id: 'lab-' + randomBytes(16).toString('hex'),
      revision: 0,
      state: 'starting',
      started: now(),
      expires: expiry(),
      name: scenario?.name ?? setup.environment.name,
      setup,
      scenario,
      deployments: [],
      uploads: {},
      authorizationMode: authorizationMode(setup.environment),
      ...(options.offlineFixture
        ? {
            stateMode: 'captured-observations' as const,
            origin: {
              mode: 'captured-observations' as const,
              source: 'captured offline fixture',
              network: options.offlineFixture.network.name,
              fixtureId: options.offlineFixture.id,
              fixtureHash: options.offlineFixture.contentHash,
              ledger: options.offlineFixture.capture.sourceLedgerRange.max,
              capturedAt: options.offlineFixture.capture.finishedAt,
              mixedLedger: options.offlineFixture.capture.mixedLedger,
              liveSourceReachable: false,
            },
            transport: {
              mode: 'offline-fixture' as const,
              upstreamAttempts: 0,
              matched: 0,
              misses: 0,
              denied: 0,
            },
          }
        : options.capture
          ? {
              stateMode: 'live-lazy-reads' as const,
              origin: {
                mode: 'live-lazy-reads' as const,
                source: 'live testnet read relay · capture enabled',
                network: 'Stellar testnet',
                liveSourceReachable: true,
              },
            }
          : {}),
      ...(options.offlineFixture?.setup.environment.signed && options.rebind
        ? {
            branch: {
              forkedAt: now(),
              rebound: true,
              note: 'Signed fixture replay rebinds fresh backend-managed temporary test identities. Original ephemeral keys are not exported; the run is not identical for signature enforcement.',
            },
          }
        : {}),
      entries: [],
      logs: [],
    };
    const captureFile =
      options.capture && !options.offlineFixture
        ? resolve(this.store.dataDir, 'runs', run.id, 'worker-private', 'capture.jsonl')
        : undefined;
    const s: Session = {
      run,
      worker: new LabWorker(run, this.artifacts, {
        ...(options.height ? { height: options.height } : {}),
        signerKeys: options.suiteCheckpoint?.signerKeys ?? options.signerKeys,
        ...(options.suiteCheckpoint?.seeded ? { restoring: true } : {}),
        ...(options.candidateDigest ? { candidateDigest: options.candidateDigest } : {}),
        ...(options.offlineFixture ? { offlineFixture: options.offlineFixture } : {}),
        ...(options.capture ? { capture: true } : {}),
        ...(captureFile ? { captureFile } : {}),
      }),
      busy: true,
      cancel: false,
      ...(captureFile ? { captureFile } : {}),
    };
    this.live.set(run.id, s);
    log(
      run,
      options.height ? 'Starting from recorded ledger ' + options.height.header.sequence + ' · upstream reads denied' :
      options.offlineFixture
        ? `Replaying captured fixture offline · ${options.offlineFixture.name} · upstream reads denied${options.rebind && setup.environment.signed ? ' · rebound test signers' : ''}`
        : setup.environment.signed
          ? 'Starting a fresh worker with temporary actor signatures and enforced authorization' +
            (options.capture ? ' · recording upstream capture' : '')
          : 'Starting a fresh Soroban Fork worker · trusted local authorization (signatures not verified)' +
            (options.capture ? ' · recording upstream capture' : ''),
    );
    this.store.write(run);
    try {
      await s.worker.start();
      if (run.clock) run.initialClock = { ...run.clock };
      log(
        run,
        'Worker ready · Protocol ' +
          run.protocol +
          ' · ' +
          setup.environment.actors.length +
          ' funded actors',
      );
      run.state = 'ready';
      this.store.write(run);
      if (deploy && !s.cancel) {
        if (options.suiteCheckpoint) {
          await options.suiteCheckpoint.prepare(run, s.worker, () => this.deploy(s), () => s.cancel);
          if (!s.cancel) {
            log(run, run.origin!.source + ' · uncached reads can reach testnet');
            this.store.write(run);
          }
        } else await this.deploy(s);
      }
      if (all && scenario && !s.cancel) await this.advance(s, true);
    } catch (err) {
      let error: unknown = err;
      if (options.offlineFixture || options.height) {
        const stats = s.worker.transportStats();
        run.transport = stats;
        if (stats.lastMiss)
          error = new PlaygroundError(
            stats.lastMiss.code,
            422,
            `Offline replay failed closed: ${stats.lastMiss.method}${stats.lastMiss.key ? ' key ' + stats.lastMiss.key.slice(0, 24) + '…' : ''} was not captured. ${stats.lastMiss.next}`,
            stats.lastMiss.next,
          );
      }
      const classified = classifyRuntimeError(error, {});
      run.error = classified.message;
      run.entries.push({
        step: {
          id: 'deploy',
          kind: 'apply',
          actor: setup.deployer,
          fn: options.offlineFixture ? 'offlineReplay' : 'deployment',
          args: [],
        },
        at: now(),
        duration: 0,
        error: run.error,
        errorInfo: classified.info,
      });
      log(run, run.error);
      await this.finish(s, 'failed');
    } finally {
      await this.unlock(s);
    }
    return { run };
  }
  private async unlock(s: Session) {
    if (s.run.finished) return;
    if (s.cancel) {
      await this.finish(s, 'stopped');
      return;
    }
    s.run.expires = expiry();
    this.store.write(s.run);
    s.busy = false;
  }
  private async deploy(s: Session) {
    const { run } = s;
    const plans = deploymentPlans(run.setup);
    const deployed = new Map(runtimeDeployments(run).map((dep) => [dep.alias, dep]));
    const firstDeployment = deployed.size === 0;
    for (const id of run.setup.installations ?? []) {
      if (s.cancel) return;
      const artifact = this.artifacts.getArtifact(id);
      if (run.uploads?.[artifact.sha256]) continue;
      await s.worker.install(artifact, run.setup.deployer);
      log(run, 'Installed code only · ' + artifact.sha256);
      this.store.write(run);
    }
    const pending = plans.filter((plan) => !deployed.has(plan.alias));
    if (!pending.length) {
      if (run.state === 'ready') run.state = 'active';
      return;
    }
    run.state = 'deploying';
    this.store.write(run);
    let deployedAny = false;
    for (const plan of pending) {
      if (s.cancel) break;
      const artifact = this.artifacts.getArtifact(plan.artifactId);
      check(
        artifact.storedBytesVerified &&
          artifact.deployment.ready &&
          artifact.requiredProtocol <= PLAYGROUND_BACKEND_PROTOCOL,
        `Deployment ${plan.alias} blocked: ${artifact.deployment.reason ?? 'verify integrity, protocol and constructor.'}`,
      );
      const deployedContracts = deploymentMap(run);
      const args = plan.testnet
        ? []
        : artifact.constructor.inputs.map((input, index) =>
            resolveArgumentWithRefs(
              plan.constructorArgs[index]!,
              input,
              artifact,
              run.setup,
              [],
              deployedContracts,
            ),
          );
      log(
        run,
        (plan.testnet ? 'Attaching private testnet fork · ' : 'Uploading and deploying ') +
          plan.alias +
          ' · ' +
          (artifact.fileName || run.setup.file),
      );
      this.store.write(run);
      const deployment = await s.worker.deploy(plan, artifact, args);
      deployed.set(plan.alias, deployment);
      run.deployments = [...deployed.values()];
      run.deployment = run.deployments[0];
      log(run, 'Private deployment confirmed · ' + plan.alias + ' · ' + deployment.contract);
      this.store.write(run);
      deployedAny = true;
    }
    if (deployedAny) run.revision++;
    if (run.deployments?.length) run.state = 'active';
    if (!run.scenario && firstDeployment && run.setup.initialSteps?.length) {
      log(run, 'Applying initial environment steps.');
      for (const step of run.setup.initialSteps) {
        if (s.cancel) return;
        const entry = await this.execute(s, step);
        check(!entry.error, entry.error ?? 'Initial environment step failed.');
      }
    }
  }
  private targetForStep(
    setup: Setup,
    step: Step,
  ): { alias: string; plan: DeploymentPlan; artifact: PlaygroundArtifact } {
    const plans = deploymentPlans(setup);
    const alias = step.deployment ?? defaultDeploymentAlias(setup);
    const plan = plans.find((item) => item.alias === alias);
    check(plan, `Deployment "${alias}" is not part of this setup.`);
    const artifact = this.artifacts.getArtifact(plan.artifactId);
    return { alias, plan, artifact };
  }
  private priorForEntries(
    setup: Setup,
    entries: Entry[],
    fallbackArtifact: PlaygroundArtifact,
  ): Map<string, PriorInfo> {
    const map = new Map<string, PriorInfo>();
    for (const entry of entries) {
      if (!entry.result || entry.error || entry.rejected || entry.skipped) continue;
      const artifact = entry.artifactSha256
        ? (() => {
            for (const plan of deploymentPlans(setup)) {
              try {
                const candidate = this.artifacts.getArtifact(plan.artifactId);
                if (candidate.sha256 === entry.artifactSha256) return candidate;
              } catch {}
            }
            try {
              return this.artifacts.getArtifact(`art_${entry.artifactSha256}`);
            } catch {
              return fallbackArtifact;
            }
          })()
        : fallbackArtifact;
      const fn = artifact.functions.find((item) => item.name === entry.step.fn);
      const node = fn ? resultValueNode(fn) : ({ kind: 'void' } as const);
      map.set(entry.step.id, { artifact, node });
    }
    return map;
  }
  private expectedErrorMatches(expected: Step['expectError'], classified: ClassifiedError): boolean {
    if (!expected) return true;
    if (expected.domain && expected.domain !== 'any' && classified.info.domain !== expected.domain)
      return false;
    if (expected.code !== undefined && classified.contractCode !== expected.code) return false;
    if (expected.name !== undefined && classified.contractError !== expected.name) return false;
    return true;
  }
  private async applyStateStep(s: Session, step: Step, request: ReturnType<typeof validateOverrideRequest>, restorePointId?: string) {
    const { run } = s;
    check((run.overrides?.length ?? 0) < 100, 'Start a fresh branch before adding more overrides.');
    delete s.preview;
    delete s.overridePreview;
    const start = Date.now();
    const revisionBefore = run.revision;
    const description = describeOverride(request);
    const result = await s.worker.applyOverride(request);
    const op: OverrideOperation = {
      id: randomUUID(),
      kind: request.kind,
      provenance: 'local-only',
      target: description.target,
      oldValue: result.before,
      proposedValue: description.proposed,
      createdAt: now(),
      revisionBefore,
      revisionAfter: run.revision + 1,
      ...(restorePointId ? { restorePointId } : {}),
      status: 'applied',
      note: `Local private override (${request.kind}); never sent to a public network.`,
      ...(request.kind === 'contract-storage'
        ? {
            durability: request.durability,
            keyXdr: request.keyXdr,
            ...(request.liveUntilLedgerSeq !== undefined
              ? { liveUntilLedgerSeq: request.liveUntilLedgerSeq }
              : {}),
          }
        : {}),
      ...(request.kind === 'native-xlm' ? { actor: request.actor } : {}),
      ...(request.kind === 'sep41-token'
        ? {
            address: request.address,
            tokenKind: request.tokenKind,
          }
        : {}),
    };
    run.revision++;
    op.revisionAfter = run.revision;
    run.overrides = validateOverrideHistory([...(run.overrides ?? []), op]);
    const entry: Entry = {
      step, at: now(), duration: Date.now() - start,
      storage: [{ key: description.target, before: result.before, after: result.after }],
      evidence: { target: description.target, notes: [op.note] },
    };
    run.entries.push(entry);
    log(run, 'Applied local override · ' + op.kind + (restorePointId ? ' · restore point ' + restorePointId : ''));
    this.store.write(run);
    return {entry,op};
  }

  private async execute(s: Session, step: Step, priorPreview?: Entry) {
    const { run } = s;
    this.validateSigners(step, run.setup);
    if (run.origin?.historyHash)
      check(!s.worker.transportStats().misses, 'Historical state is incomplete. Add the missing keys and reopen the dataset.');
    if (step.kind === 'override') {
      const request = resolveOverride(step, run.setup, runtimeDeployments(run), run.clock?.sequence);
      await s.worker.previewOverride(request);
      return (await this.applyStateStep(s, step, request)).entry;
    }
    if (step.kind === 'advance') return this.moveClock(s, step);
    // Keep the initial plan immutable so reset always redeploys the original code.
    const live = runtimeDeployments(run);
    const activeSetup: Setup = {
      ...run.setup,
      deployments: live.map((dep) => {
        const original = deploymentPlans(run.setup).find((plan) => plan.alias === dep.alias);
        return {
          alias: dep.alias,
          file: original?.file ?? dep.alias,
          constructorArgs: original?.constructorArgs ?? [],
          deployer: dep.deployer ?? run.setup.deployer,
          artifactId: dep.currentArtifactId ?? dep.artifactId ?? original!.artifactId,
        };
      }),
    };
    const target = this.targetForStep(activeSetup, step);
    const { artifact, alias } = target;
    check(
      artifact.storedBytesVerified &&
        artifact.deployment.ready &&
        artifact.requiredProtocol <= PLAYGROUND_BACKEND_PROTOCOL,
      `Deployment ${alias} is unavailable: verify the uploaded WASM and its interface.`,
    );
    const runtime = runtimeDeployments(run).find((dep) => dep.alias === alias);
    check(runtime, `Deployment ${alias} is not active on this worker.`);
    if (runtime.artifactSha256) {
      conflict(
        runtime.artifactSha256 === artifact.sha256,
        'Active code changed. Upload the verified artifact before continuing.',
      );
      const identity = await s.worker.verifyCodeIdentity(alias);
      conflict(
        identity.matches,
        'Active contract code could not be verified. Refresh code identity before continuing.',
      );
    }
    if (priorPreview)
      conflict(
        priorPreview.artifactSha256 === artifact.sha256 && priorPreview.deployment === alias,
        'Contract changed. Simulate again.',
      );
    const prior = this.priorForEntries(run.setup, run.entries, artifact);
    const resultNode = validateStep(step, activeSetup, (id) => this.artifacts.getArtifact(id), prior);
    this.validateTransition(
      step.kind === 'simulate' ? { ...step, kind: 'apply' } : step,
      structuredClone(activeSetup),
      resultNode,
    );
    const fn = artifact.functions.find((item) => item.name === step.fn)!;
    const started = Date.now();
    const entry: Entry = {
      at: now(),
      duration: 0,
      step: { ...step, deployment: alias },
      deployment: alias,
      artifactSha256: artifact.sha256,
      evidence: {
        backend: run.backend,
        protocol: run.protocol,
        setupVersion: run.scenario?.version ?? run.revision,
        target: alias,
      },
      pending: true,
    };
    run.entries.push(entry);
    run.revision++;
    delete s.preview;
    delete s.overridePreview;
    log(run, step.kind + ' · ' + step.actor + ' · ' + step.fn + ' → ' + alias);
    this.store.write(run);
    let applying = false;
    try {
      const deployments = deploymentMap(run);
      const args = (entry.args = step.args.map((arg, index) =>
        resolveArgumentWithRefs(
          atLedger(arg, run.ledger),
          fn.inputs[index]!,
          artifact,
          activeSetup,
          run.entries.slice(0, -1),
          deployments,
        ),
      ));
      entry.evidence!.resolvedArgs = args;
      if (priorPreview) {
        conflict(
          JSON.stringify(args) === JSON.stringify(priorPreview.args),
          'Resolved inputs changed. Simulate again.',
        );
        entry.simulation = priorPreview.simulation;
        entry.debug = priorPreview.debug;
        entry.evidence = { ...priorPreview.evidence, ...entry.evidence };
      } else {
        try {
          await s.worker.simulate(artifact, entry, args);
          if (run.origin?.historyHash) check(!s.worker.transportStats().misses, 'A required ledger key is missing. Include it and restart the historical worker.');
        } catch (error) {
          if (run.origin?.historyHash && s.worker.transportStats().misses)
            throw Error('Missing historical dependency. Capture this ledger key with the contract and reopen the dataset: ' + (s.worker.transportStats().lastMiss?.key ?? 'unknown'));
          const classified = classifyRuntimeError(error, { artifact, fn, applying: false });
          if (
            step.expectFailure &&
            (['contract', 'authorization'].includes(classified.info.domain) ||
              (classified.info.domain === 'host' && ['host', 'any'].includes(step.expectError?.domain ?? '')))
          ) {
            if (!this.expectedErrorMatches(step.expectError, classified)) {
              throw new PlaygroundError(
                'ASSERTION_FAILED',
                422,
                `Expected rejection ${JSON.stringify(step.expectError)} did not match observed ${classified.message}`,
                'Update the expected error assertion to match the observed contract error.',
              );
            }
            entry.rejected = true;
            entry.errorInfo = classified.info;
            entry.expectedErrorMatched = {
              ...(classified.contractCode !== undefined ? { code: classified.contractCode } : {}),
              ...(classified.contractError ? { name: classified.contractError } : {}),
            };
            log(run, 'Expected simulation rejection observed · ' + classified.message);
            return entry;
          }
          throw error;
        }
      }
      if (step.expectFailure) {
        throw new PlaygroundError(
          'ASSERTION_FAILED',
          422,
          'Expected a rejected simulation, but it succeeded.',
          'Remove or update the expected-rejection assertion.',
        );
      }
      if (step.kind === 'apply') {
        check(!s.cancel, 'Run stopped before write.');
        check(entry.simulation?.result, 'No typed result was returned by simulation. Write blocked.');
        check(entry.simulation, 'A successful simulation is required before applying.');
        applying = true;
        delete entry.result;
        log(run, 'Applying privately · awaiting receipt');
        this.store.write(run);
        await s.worker.apply(artifact, entry, args);
        if (run.origin?.historyHash)
          check(!s.worker.transportStats().misses, 'Historical state is incomplete after apply. Add the missing keys and reopen the dataset.');
        applying = false;
        if (step.expectedCode)
          check(entry.codeIdentity === step.expectedCode, 'Active code does not match the reviewed upgrade.');
        if (step.registerChild) {
          const { artifactId, alias: child } = step.registerChild;
          const contract = (entry as Entry).result?.value;
          const expected = this.artifacts.getArtifact(artifactId);
          check(
            entry.receipt && typeof contract === 'string' && !live.some((d) => d.contract === contract),
            'Child must be a new contract address returned by a confirmed write.',
          );
          const digest = await s.worker.verifyAddressCode(contract);
          check(digest === expected.sha256, 'Child code does not match the reviewed artifact.');
          const upload = run.uploads?.[digest];
          check(upload, 'Missing private upload receipt for child code.');
          run.deployments = [
            ...live,
            {
              id: randomUUID(),
              alias: child,
              parent: alias,
              contract,
              artifactId,
              artifactSha256: digest,
              verifiedCodeSha256: digest,
              deployer: step.actor,
              deploy: entry.receipt.hash,
              ledger: entry.receipt.ledger,
              upload: upload.hash,
              uploadReceipt: upload,
            },
          ];
          log(run, 'Verified child · ' + child + ' · ' + contract);
        }
      } else if (step.kind === 'assert') {
        entry.expected = resolveValueForNode(
          step.expected!,
          resultNode,
          artifact,
          activeSetup,
          run.entries.slice(0, -1),
          deployments,
          'expected',
        );
        if (!entry.result || !resultMatchesExpected(entry.result, entry.expected, step.compare)) {
          throw new PlaygroundError(
            'ASSERTION_FAILED',
            422,
            `Assertion failed for ${step.fn} on ${alias}: expected ${entry.expected.type} ${JSON.stringify(entry.expected.value)}, observed ${entry.result?.type ?? 'unavailable'} ${JSON.stringify(entry.result?.value ?? null)}.`,
            'Compare expected and observed values, then update the scenario or fix the contract.',
          );
        }
      }
      log(
        run,
        entry.receipt
          ? 'Applied · ' + entry.receipt.hash
          : 'Completed · ' + (entry.result?.type ?? 'result unavailable'),
      );
    } catch (error) {
      const classified = classifyRuntimeError(error, {
        artifact,
        fn,
        applying: applying && !entry.receipt,
      });
      entry.error = classified.message;
      entry.errorInfo = classified.info;
      if (applying && !entry.receipt) {
        entry.error += ' Write outcome unconfirmed. Inspect state before another write.';
        entry.errorInfo = { ...classified.info, domain: 'unknown_write', message: entry.error };
      }
      log(run, entry.error);
    } finally {
      if (run.origin?.historyHash) run.transport = s.worker.transportStats();
      delete entry.pending;
      entry.duration = Date.now() - started;
      this.store.write(run);
    }
    return entry;
  }
  private async advance(s: Session, all: boolean) {
    const { run } = s;
    check(run.scenario, 'Select a saved scenario.');
    const steps = run.scenario.steps;
    const teardown = run.scenario.teardown ?? [];
    const doneIds = () => new Set(run.entries.map((entry) => entry.step.id));
    const runTeardown = async () => {
      for (const step of teardown) {
        if (doneIds().has(step.id)) continue;
        try {
          const entry = await this.execute(s, step);
          if (entry.error || entry.errorInfo) log(run, 'Teardown error · ' + (entry.error ?? entry.errorInfo!.message));
        } catch (error) {
          const classified = classifyRuntimeError(error, {});
          run.entries.push({ step, at: now(), duration: 0, error: classified.message, errorInfo: classified.info });
          log(run, 'Teardown error · ' + classified.message);
        }
      }
    };
    do {
      if (s.cancel) return;
      const done = doneIds();
      const step = steps.find((item) => !done.has(item.id));
      if (!step) break;
      try {
        const entry = await this.execute(s, step);
        if (entry.error) run.error = entry.error;
      } catch (error) {
        const classified = classifyRuntimeError(error, {});
        run.error = classified.message;
        log(run, run.error);
        run.entries.push({ step, at: now(), duration: 0, error: run.error, errorInfo: classified.info });
      }
      if (run.error) {
        if (teardown.length) await runTeardown();
        await this.finish(s, 'failed');
        return;
      }
      if (s.cancel) return;
    } while (all);
    const finished = doneIds();
    if (steps.every((item) => finished.has(item.id))) {
      if (teardown.length) {
        await runTeardown();
        const teardownFailed = teardown.some((item) =>
          run.entries.some((entry) => entry.step.id === item.id && (entry.error || entry.errorInfo)),
        );
        if (teardownFailed) run.error = run.error ?? 'Teardown step failed.';
      }
      await this.finish(s, run.error ? 'failed' : 'passed');
    }
  }
  // --- Suite validation and isolated case execution ---
  suiteDiagnostics(suite: SuiteDefinition): SuiteDiagnostic[] {
    return validateSuite(suite, {
      scenario: (id, revision) => {
        const saved = this.store.getScenarioRevision(id, revision);
        return saved
          ? {
              id: saved.id,
              version: saved.version,
              steps: saved.steps,
              setup: saved.setup,
            }
          : undefined;
      },
      artifact: (artifactId) => {
        try {
          return this.artifacts.getArtifact(artifactId);
        } catch {
          return undefined;
        }
      },
    });
  }
  validateSuiteDefinition(raw: unknown): {
    valid: boolean;
    diagnostics: SuiteDiagnostic[];
    suite?: SuiteDefinition;
  } {
    let suite: SuiteDefinition;
    try {
      suite = typeof raw === 'string' ? parseSuiteJson(raw) : parseSuite(raw);
    } catch (error) {
      const diagnostics = ((error as { diagnostics?: SuiteDiagnostic[] }).diagnostics ?? [
        {
          severity: 'error' as const,
          code: 'INVALID_SUITE',
          message: error instanceof Error ? error.message : 'Invalid suite.',
          next: 'Review the suite definition and validate again.',
        },
      ]).slice(0, 100);
      return { valid: false, diagnostics };
    }
    const diagnostics = this.suiteDiagnostics(suite);
    const valid = !diagnostics.some((item) => item.severity === 'error');
    return { valid, diagnostics, suite: valid ? suite : undefined };
  }
  saveSuite(raw: unknown): { suite: SuiteDefinition; hash: string; diagnostics: SuiteDiagnostic[] } {
    const result = this.validateSuiteDefinition(raw);
    if (!result.valid || !result.suite)
      throw new PlaygroundError(
        'INVALID_SUITE',
        422,
        result.diagnostics
          .filter((item) => item.severity === 'error')
          .map((item) => item.message)
          .slice(0, 5)
          .join(' ') || 'Invalid suite.',
        'Review suite pins, bindings, values and expectations before saving.',
        { diagnostics: result.diagnostics.slice(0, 100) },
      );
    const suite = result.suite;
    const hash = createHash('sha256').update(canonicalJson(suite)).digest('hex');
    this.store.saveSuiteRevision(suite, hash);
    return { suite, hash, diagnostics: result.diagnostics };
  }
  private selectSuiteKeys(suite: SuiteDefinition, cases: unknown): Set<string> | undefined {
    if (cases === undefined) return undefined;
    check(Array.isArray(cases) && cases.length > 0, 'Select at least one case to run.');
    const expansions = expandSuite(suite);
    const all = new Set(expansions.map((item) => `${item.entryId}/${item.caseId}`));
    const selected = new Set<string>();
    for (const raw of cases) {
      check(typeof raw === 'string' && raw.length > 0, 'Case selection must use case keys.');
      const key = raw.includes('/') ? raw : undefined;
      const matches = key
        ? [key]
        : expansions.filter((item) => item.caseId === raw).map((item) => `${item.entryId}/${item.caseId}`);
      if (!matches.length || matches.some((item) => !all.has(item)))
        throw new PlaygroundError(
          'INVALID_CASE_SELECTION',
          422,
          `Case selection "${raw}" does not exist in suite revision ${suite.revision}.`,
          'Refresh the suite and select existing cases.',
        );
      for (const item of matches) selected.add(item);
    }
    return selected;
  }
  private checkedSuiteSource(input: unknown): NonNullable<SuiteJob['source']> {
    if (input === undefined || input === 'live') return 'live';
    if (input === 'capture' || input === 'offline') return input;
    throw new PlaygroundError('INVALID_SUITE', 422, 'Unknown suite source.', 'Choose live, capture or offline.');
  }
  private createSuiteJob(input: {
    candidate?: SuiteJob['candidate'];
    source?: unknown;
    fixtures?: SuiteJob['fixtures'];
    backend?: import('./manifest.js').ManifestBackend;
    suite: SuiteDefinition;
    cases?: unknown;
    requestId: string;
    attempt?: number;
    parentJobId?: string;
  }): SuiteJob {
    const { suite } = input;
    const diagnostics = this.suiteDiagnostics(suite);
    const errors = diagnostics.filter((item) => item.severity === 'error');
    if (errors.length)
      throw new PlaygroundError(
        'INVALID_SUITE',
        422,
        errors.map((item) => item.message).slice(0, 5).join(' '),
        'Fix suite validation errors before allocating a worker.',
        { diagnostics: diagnostics.slice(0, 100) },
      );
    const expansions = expandSuite(suite);
    const selected = this.selectSuiteKeys(suite, input.cases);
    const hash = createHash('sha256').update(canonicalJson(suite)).digest('hex');
    const profile = PROTOCOL_PROFILES[0]!;
    const candidate = input.candidate;
    if (candidate !== undefined) {
      check(candidate && typeof candidate.alias === 'string' && typeof candidate.sha256 === 'string' &&
        /^[a-f0-9]{64}$/.test(candidate.sha256), 'Choose an exact candidate digest and deployment alias.');
    }
    const source = this.checkedSuiteSource(input.source);
    const backend = input.backend;
    const requireCapability = (supported: boolean, reason: string) => {
      if (!supported) throw new PlaygroundError('UNSUPPORTED_CAPABILITY', 422, reason, 'Review the suite, backend requirements and captured fixtures before retrying.');
    };
    const checkpoint = suite.policy.isolation === 'checkpoint';
    requireCapability(!checkpoint || source === 'live',
      'Checkpoint isolation uses the live relay for uncached reads. Choose fresh isolation for capture or offline replay.');
    requireCapability(!backend?.offline || source === 'offline', 'This manifest requires offline execution.');
    requireCapability(!backend?.profile || backend.profile === profile.id, 'This worker supports only profile ' + profile.id + '.');
    requireCapability(!backend?.protocol || backend.protocol === profile.effectiveProtocol, 'This worker requires Protocol ' + profile.effectiveProtocol + '.');
    const fixtures: NonNullable<SuiteJob['fixtures']> = {};
    const available = new Map<string, FixtureManifestV1>();
    if (source === 'offline') {
      // Most recent compatible capture wins. Retries stay pinned to the original hash.
      for (const fixture of this.exportFixtures()) {
        if (fixture.capture.protocol !== profile.effectiveProtocol || fixture.network.passphrase !== TESTNET_PASSPHRASE
          || canonicalHash(fixture.setup) !== canonicalHash(fixture.scenario.setup)) continue;
        const fingerprint = scenarioFingerprint(fixture.scenario);
        if (!available.has(fingerprint)) available.set(fingerprint, fixture);
      }
    }
    const resolved = [];
    for (const expansion of expansions) {
      const key = expansion.entryId + '/' + expansion.caseId;
      if (selected && !selected.has(key)) continue;
      const entry = suite.entries.find((item) => item.id === expansion.entryId)!;
      const scenario = this.resolveSuiteCase(suite, entry, expansion, candidate);
      if (checkpoint) {
        requireCapability(!scenario.setup.faults?.length,
          key + ' uses relay faults. Choose fresh isolation to preserve these semantics.');
      }
      const auth = authorizationMode(scenario.setup.environment);
      requireCapability(!backend?.authorizationMode || backend.authorizationMode === auth,
        key + ' uses ' + auth + '. Choose a pinned environment matching the required authorization mode.');
      const fingerprint = scenarioFingerprint(scenario);
      if (source === 'offline') {
        const baseline = candidate ? scenarioFingerprint(this.resolveSuiteCase(suite, entry, expansion)) : fingerprint;
        const prior = input.fixtures?.[key];
        const stored = prior && this.store.getFixture(prior.id);
        const fixture = prior ? (stored && stored.summary.hash === prior.hash ? parseFixture(JSON.parse(stored.body)) : undefined) : available.get(baseline);
        if (!fixture || scenarioFingerprint(fixture.scenario) !== baseline)
          throw new PlaygroundError('MISSING_DEPENDENCY', 422, 'No matching offline capture for ' + key + '.',
            'Run the same case with Capture enabled or import the exact captured fixture. No worker started.');
        this.validateReplayFixture(fixture, false);
        fixtures[key] = { id: fixture.id, hash: fixture.contentHash };
      }
      resolved.push({ key, fingerprint, auth, capture: fixtures[key]?.hash });
    }
    const planDigest = createHash('sha256')
      .update(
        canonicalJson({
          suiteId: suite.id,
          suiteRevision: suite.revision,
          suiteHash: hash,
          selected: selected ? [...selected].sort() : 'all',
          backend: 'soroban-fork-private',
          protocol: profile.effectiveProtocol,
          workerRevision: profile.forkRevision,
          source,
          resolved,
          policy: suite.policy,
        }),
      )
      .digest('hex');
    const job: SuiteJob = {
      id: 'job-' + randomUUID(),
      suiteId: suite.id,
      suiteRevision: suite.revision,
      suiteHash: hash,
      requestId: input.requestId,
      status: 'queued',
      totalCases: expansions.length,
      counts: { passed: 0, failed: 0, invalid: 0, blocked: 0, interrupted: 0, cancelled: 0, skipped: 0 },
      cases: expansions.map((item) => {
        const key = `${item.entryId}/${item.caseId}`;
        return {
          entryId: item.entryId,
          caseId: item.caseId,
          key,
          state: 'skipped' as const,
          skippedReason: selected && !selected.has(key) ? 'Not selected for this run.' : 'Queued.',
        };
      }),
      planDigest,
      ...(candidate ? { candidate: { alias: candidate.alias, sha256: candidate.sha256 } } : {}),
      source,
      isolation: suite.policy.isolation,
      ...(source === 'offline' ? { fixtures } : {}),
      revision: 1,
      startedAt: now(),
      attempt: input.attempt ?? 1,
      ...(input.parentJobId ? { parentJobId: input.parentJobId } : {}),
      ...(selected ? { selectedKeys: [...selected] } : {}),
    };
    this.store.recountSuiteJob(job);
    this.store.saveSuiteJob(job);
    this.suiteControls.set(job.id, { cancel: false });
    void this.executeSuiteJob(job.id).catch((error) => {
      const failed = this.store.getSuiteJob(job.id);
      if (!failed || !['queued', 'running'].includes(failed.status)) return;
      failed.status = 'failed';
      failed.error = error instanceof Error ? error.message : 'Suite runner stopped unexpectedly.';
      failed.finishedAt = now();
      for (const item of failed.cases) {
        if (item.state === 'skipped' && item.skippedReason === 'Queued.') {
          item.state = 'interrupted';
          item.skippedReason = failed.error;
        }
      }
      this.store.recountSuiteJob(failed);
      this.store.saveSuiteJob(failed);
    });
    return job;
  }
  startSuiteJob(input: {
    candidate?: SuiteJob['candidate'];
    source?: unknown;
    backend?: import('./manifest.js').ManifestBackend;
    suiteId: unknown;
    revision?: unknown;
    cases?: unknown;
    requestId: string;
  }): { job: SuiteJob } {
    check(typeof input.suiteId === 'string', 'Choose a suite to run.');
    check(
      input.revision === undefined ||
        (Number.isSafeInteger(input.revision) && (input.revision as number) > 0),
      'Suite revision must be a positive integer.',
    );
    const suite = this.store.getSuite(input.suiteId, input.revision as number | undefined);
    check(suite, 'Suite not found in this project.');
    return { job: this.createSuiteJob({ ...input, suite: suite! }) };
  }
  retrySuiteJob(jobId: string, keys?: unknown, requestId: string = randomUUID()): { job: SuiteJob } {
    const previous = this.store.getSuiteJob(jobId);
    check(previous, 'Suite job not found in this project.');
    check(['passed', 'failed', 'cancelled', 'interrupted', 'blocked', 'invalid'].includes(previous!.status), 'Wait for the active suite job before retrying cases.');
    const suite = this.store.getSuite(previous!.suiteId, previous!.suiteRevision);
    check(suite, 'Pinned suite revision is no longer available.');
    let selected: string[];
    if (keys === undefined) {
      selected = previous!.cases
        .filter((item) => ['failed', 'invalid', 'blocked', 'interrupted', 'cancelled'].includes(item.state))
        .map((item) => item.key);
    } else {
      check(Array.isArray(keys) && keys.length > 0 && keys.every((item) => typeof item === 'string'), 'Select case keys to retry.');
      const valid = new Set(previous!.cases.map((item) => item.key));
      const bad = (keys as string[]).filter((key) => !valid.has(key));
      check(!bad.length, `Unknown case key(s): ${bad.join(', ')}.`);
      selected = keys as string[];
    }
    check(selected.length > 0, 'There are no failed or selected cases to retry.');
    return {
      job: this.createSuiteJob({
        suite: suite!,
        cases: selected,
        requestId,
        attempt: previous!.attempt + 1,
        parentJobId: previous!.id,
        candidate: previous!.candidate,
        source: previous!.source,
        fixtures: previous!.fixtures,
      }),
    };
  }
  cancelSuiteJob(jobId: string): { job: SuiteJob } {
    const job = this.store.getSuiteJob(jobId);
    check(job, 'Suite job not found in this project.');
    if (['queued', 'running'].includes(job!.status)) {
      job!.cancelled = true;
      const control = this.suiteControls.get(jobId) ?? { cancel: false };
      control.cancel = true;
      this.suiteControls.set(jobId, control);
      for (const session of this.live.values())
        if (session.run.scenario?.metadata?.suiteJobId === jobId) session.cancel = true;
      this.store.saveSuiteJob(job!);
    }
    return { job: this.store.getSuiteJob(jobId)! };
  }
  async waitForSuiteJob(jobId: string, timeoutMs = 180_000): Promise<SuiteJob> {
    const started = Date.now();
    for (;;) {
      const job = this.store.getSuiteJob(jobId);
      if (!job) throw new PlaygroundError('NOT_FOUND', 404, 'Suite job not found.', 'List suite jobs and retry.');
      if (!['queued', 'running'].includes(job.status)) return job;
      if (Date.now() - started > timeoutMs)
        throw new PlaygroundError('SUITE_TIMEOUT', 504, 'Timed out waiting for the suite job.', 'Inspect the job status; it may still be running.');
      await new Promise((resolve) => setTimeout(resolve, 40));
    }
  }
  private async executeSuiteJob(jobId: string) {
    const job = this.store.getSuiteJob(jobId);
    check(job, 'Suite job not found.');
    if (job!.status !== 'queued') return;
    const control = this.suiteControls.get(jobId) ?? { cancel: false };
    this.suiteControls.set(jobId, control);
    const suite = this.store.getSuite(job!.suiteId, job!.suiteRevision);
    if (!suite) {
      job!.status = 'invalid';
      job!.error = 'Pinned suite revision is no longer available.';
      job!.finishedAt = now();
      this.store.recountSuiteJob(job!);
      this.store.saveSuiteJob(job!);
      return;
    }
    job!.status = 'running';
    this.store.saveSuiteJob(job!);
    const expansions = expandSuite(suite);
    const excluded = new Set(
      job!.cases.filter((item) => item.skippedReason === 'Not selected for this run.').map((item) => item.key),
    );
    let failFastTriggered = false;
    let checkpoint: { entryId: string; seed: SuiteCheckpoint } | undefined;
    for (const result of job!.cases) {
      if (excluded.has(result.key)) continue;
      if (failFastTriggered) {
        if (result.skippedReason === 'Queued.') {
          result.state = 'skipped';
          result.skippedReason = 'Fail-fast stopped scheduling after an earlier failure.';
        }
        continue;
      }
      if (result.skippedReason !== 'Queued.') continue;
      if (control.cancel || job!.cancelled) {
        result.state = 'cancelled';
        result.skippedReason = 'Cancelled before this case started.';
        continue;
      }
      const entry = suite.entries.find((item) => item.id === result.entryId);
      const expansion = expansions.find((item) => item.entryId === result.entryId && item.caseId === result.caseId);
      if (!entry || !expansion) {
        result.state = 'invalid';
        result.error = 'Suite case expansion disappeared.';
        continue;
      }
      const startedAt = Date.now();
      try {
        if (suite.policy.isolation === 'checkpoint' && checkpoint?.entryId !== result.entryId)
          checkpoint = { entryId: result.entryId, seed: new SuiteCheckpoint() };
        await this.runSuiteCase(job!, suite, entry, expansion, result, control, checkpoint?.seed);
      } catch (error) {
        const play = error instanceof PlaygroundError ? error : undefined;
        result.state = play && ['CONFLICT', 'UNSUPPORTED_CAPABILITY', 'MISSING_DEPENDENCY'].includes(play.code)
          ? 'blocked'
          : 'failed';
        result.error = error instanceof Error ? error.message : 'Case execution failed.';
        result.failureLayer = play?.code === 'CONFLICT' ? 'transport' : 'unknown';
      }
      result.durationMs = Date.now() - startedAt;
      this.store.recountSuiteJob(job!);
      this.store.saveSuiteJob(job!);
      if (result.state === 'failed' && suite.policy.failFast) failFastTriggered = true;
    }
    if ((control.cancel || job!.cancelled) && job!.cases.some((item) => item.state === 'cancelled')) {
      job!.status = 'cancelled';
    } else if (job!.counts.interrupted) {
      job!.status = 'interrupted';
    } else if (job!.counts.failed) {
      job!.status = 'failed';
    } else if (job!.counts.blocked) {
      job!.status = 'blocked';
    } else if (job!.counts.passed > 0) {
      job!.status = 'passed';
    } else if (job!.counts.cancelled) {
      job!.status = 'cancelled';
    } else {
      job!.status = 'failed';
    }
    // The live head and temporary signing identities only become known once
    // the worker starts. Seal the actual inputs without run IDs or outcomes.
    job!.planDigest = canonicalHash({
      planned: job!.planDigest,
      cases: job!.cases.filter((item) => item.runId).map((item) => {
        const run = this.store.read(item.runId!);
        return {
          key: item.key,
          clock: run?.initialClock,
          actors: run?.setup.environment.actors,
          capture: run?.origin?.fixtureHash,
          checkpoint: item.checkpointHash,
        };
      }),
    });
    job!.finishedAt = now();
    this.store.recountSuiteJob(job!);
    this.store.saveSuiteJob(job!);
    this.suiteControls.delete(jobId);
  }
  private matchSuiteExpectation(
    expected: SuiteExpectation,
    run: LabRun,
  ): {
    matched: boolean;
    actual?: {
      execution?: string;
      assertion?: string;
      failureLayer?: string;
      result?: unknown;
      rejected?: boolean;
    };
    reason?: string;
  } {
    const entries = run.entries.filter((entry) => entry.step.id === expected.stepId);
    const entry = entries.find((item) => !item.skipped) ?? entries[0];
    if (!entry)
      return {
        matched: expected.outcome === 'skipped',
        actual: { execution: 'skipped' },
        ...(expected.outcome !== 'skipped' ? { reason: `Step ${expected.stepId} was not observed in the run.` } : {}),
      };
    const evidence = evidenceFromEntry(entry);
    const info = (entry.errorInfo ?? {}) as {
      domain?: string;
      contractCode?: number;
      contractError?: string;
      code?: string;
    };
    let observed: SuiteExpectation['outcome'];
    if (entry.skipped) observed = 'skipped';
    else if (entry.rejected || info.domain === 'contract') observed = 'rejected';
    else if (entry.error || info.domain) observed = 'failed';
    else if (entry.receipt) observed = 'applied';
    else if ('result' in entry) observed = 'returned';
    else observed = 'failed';
    const actual = {
      execution: observed,
      assertion: evidence.assertion,
      failureLayer: evidence.failureLayer,
      ...('result' in entry ? { result: entry.result } : {}),
      ...(entry.rejected ? { rejected: true } : {}),
    };
    if (observed !== expected.outcome)
      return {
        matched: false,
        actual,
        reason: `Expected ${expected.stepId} to be ${expected.outcome}, observed ${observed}${entry.error ? ` (${entry.error})` : ''}.`,
      };
    if (expected.outcome === 'rejected') {
      const code = entry.expectedErrorMatched?.code ?? info.contractCode;
      const name = entry.expectedErrorMatched?.name ?? info.contractError;
      if (expected.domain && expected.domain !== 'any' && info.domain !== expected.domain)
        return {
          matched: false,
          actual,
          reason: `Expected rejection domain ${expected.domain}, observed ${info.domain ?? 'unknown'}.`,
        };
      if (expected.code !== undefined && code !== expected.code)
        return {
          matched: false,
          actual,
          reason: `Expected contract error code ${expected.code}, observed ${code ?? 'none'}.`,
        };
      if (expected.name !== undefined && name !== expected.name)
        return {
          matched: false,
          actual,
          reason: `Expected contract error name ${expected.name}, observed ${name ?? 'none'}.`,
        };
    }
    if (expected.equals !== undefined) {
      const compare = expected.compare ?? 'eq';
      if (!entry.result || !resultMatchesExpected(entry.result, expected.equals as Typed, compare))
        return {
          matched: false,
          actual,
          reason: `Expected ${expected.stepId} result ${expected.equals.type} ${JSON.stringify(expected.equals.value)}, observed ${entry.result ? `${entry.result.type} ${JSON.stringify(entry.result.value)}` : 'no result'}.`,
        };
    }
    return { matched: true, actual };
  }
  private validateReplayFixture(fixture: FixtureManifestV1, rebind: boolean) {
    check(
      fixture.network.passphrase === TESTNET_PASSPHRASE,
      'Fixture network does not match the pinned Stellar testnet backend.',
    );
    const profile = PROTOCOL_PROFILES[0];
    check(
      fixture.capture.protocol === (profile?.effectiveProtocol ?? 30),
      `Fixture was captured on Protocol ${fixture.capture.protocol}; this backend runs Protocol ${profile?.effectiveProtocol ?? 30}. Replay it on a matching backend or recapture.`,
    );
    const signed = !!fixture.setup.environment.signed;
    if (signed && !rebind)
      throw new PlaygroundError(
        'SIGNER_REBIND_REQUIRED',
        409,
        'This fixture came from a signed run. Temporary test signing keys are intentionally not exported.',
        'Replay with explicit signer rebinding to create a separately identified run with fresh test identities (CLI --rebind-signers).',
      );
    const required = [
      ...(fixture.requiredCapabilities ?? []),
      ...(fixture.scenario.requiredCapabilities ?? []),
      'state.captured-offline',
    ];
    const preflight = checkRequirements(replayCapabilityMatrix(fixture.setup.environment), required);
    if (!preflight.supported)
      throw new PlaygroundError(
        'UNSUPPORTED_CAPABILITY',
        422,
        `Fixture requires unavailable capabilities: ${preflight.reasons.join(' ')}`,
        'Select a compatible backend or remove the unsupported requirement before replaying offline.',
      );
    for (const artifact of fixture.artifacts) {
      let stored;
      try {
        stored = this.artifacts.getArtifact('art_' + artifact.sha256);
      } catch {
        stored = undefined;
      }
      check(
        stored && stored.storedBytesVerified,
        `Fixture artifact ${artifact.fileName} (${artifact.sha256.slice(0, 12)}…) is not registered in this project. Import the fixture through the workspace or CLI first.`,
      );
    }
  }
  private resolveSuiteCase(
    suite: SuiteDefinition,
    entry: SuiteEntry,
    expansion: ReturnType<typeof expandSuite>[number],
    candidate?: SuiteJob['candidate'],
  ): Scenario {
    const original = this.store.getScenarioRevision(entry.scenario.id, entry.scenario.revision);
    if (!original)
      throw new PlaygroundError(
        'MISSING_DEPENDENCY',
        422,
        `Pinned scenario revision ${entry.scenario.id}@${entry.scenario.revision} is not saved in this project.`,
        'Save the scenario revision or update the suite pin.',
      );
    let setup = this.storedSetup(structuredClone(original.setup));
    if (candidate) {
      const target = setup.deployments!.find((plan) => plan.alias === candidate.alias);
      check(target && !target.testnet, 'Choose a local deployment alias present in every selected case.');
      const artifact = this.artifacts.getArtifact('art_' + candidate.sha256);
      check(artifact.sha256 === candidate.sha256 && artifact.storedBytesVerified && artifact.deployment.ready,
        'The candidate build is unavailable or not deployable.');
      target.artifactId = artifact.id;
      target.file = artifact.fileName;
      setup = this.storedSetup(setup);
      validateDeploymentPlan(setup, (id) => this.artifacts.getArtifact(id));
    }
    const applied = applySuiteBindings(
      { ...structuredClone(original), setup } as Parameters<typeof applySuiteBindings>[0],
      entry,
      expansion.typed,
    ) as unknown as Scenario;
    for (const expected of expansion.expect) {
      const step = applied.steps.find((item) => item.id === expected.stepId);
      if (!step) continue;
      if (expected.outcome === 'rejected') {
        step.kind = 'simulate';
        step.expectFailure = true;
        step.expectError = {
          ...(expected.domain && expected.domain !== 'any'
            ? { domain: expected.domain as NonNullable<Step['expectError']>['domain'] }
            : {}),
          ...(expected.code !== undefined ? { code: expected.code } : {}),
          ...(expected.name ? { name: expected.name } : {}),
        };
        delete step.registerChild;
        delete step.expectedCode;
      } else if (expected.outcome === 'applied' && step.kind === 'simulate') {
        step.kind = 'apply';
      }
    }
    const setupSteps = entry.setupSteps ?? [];
    const teardown = entry.teardownSteps ?? [];
    const scenario: Scenario = {
      ...applied,
      name: `${original.name} · ${entry.id}/${expansion.caseId}`.slice(0, 120),
      steps: [...setupSteps, ...applied.steps],
      ...(teardown.length ? { teardown } : {}),
      metadata: { ...(original.metadata ?? {}), suiteId: suite.id, suiteRevision: suite.revision },
    };
    this.validateSteps([...scenario.steps, ...teardown], setup);
    return scenario;
  }
  private async runSuiteCase(
    job: SuiteJob,
    suite: SuiteDefinition,
    entry: SuiteEntry,
    expansion: ReturnType<typeof expandSuite>[number],
    result: SuiteCaseResult,
    control: { cancel: boolean },
    suiteCheckpoint?: SuiteCheckpoint,
  ) {
    const scenario = this.resolveSuiteCase(suite, entry, expansion, job.candidate);
    scenario.metadata = { ...scenario.metadata, suiteJobId: job.id };
    const setupSteps = entry.setupSteps ?? [];
    const teardown = entry.teardownSteps ?? [];
    let offlineFixture: FixtureManifestV1 | undefined;
    if (job.source === 'offline') {
      const pin = job.fixtures?.[result.key];
      const stored = pin && this.store.getFixture(pin.id);
      check(stored && stored.summary.hash === pin?.hash, 'Offline capture missing or changed.');
      offlineFixture = parseFixture(JSON.parse(stored.body));
      const baseline = job.candidate ? this.resolveSuiteCase(suite, entry, expansion) : scenario;
      check(scenarioFingerprint(offlineFixture.scenario) === scenarioFingerprint(baseline), 'Offline case inputs changed.');
    }
    const started = await this.start(randomUUID(), scenario.setup, true, scenario, true, {
      offlineFixture, capture: job.source === 'capture', suiteCheckpoint,
      candidateDigest: offlineFixture ? job.candidate?.sha256 : undefined,
    });
    const run = started.run!;
    result.runId = run.id;
    if (suiteCheckpoint && typeof run.scenario?.metadata?.suiteCheckpoint === 'string')
      result.checkpointHash = run.scenario.metadata.suiteCheckpoint;
    result.runState = run.state;
    if (job.source === 'capture' && run.cleanup === 'Complete' && !control.cancel) {
      const { fixture } = this.captureFixture(run.id);
      this.saveFixture(fixture);
      (job.fixtures ??= {})[result.key] = { id: fixture.id, hash: fixture.contentHash };
    }
    if (job.candidate && run.state === 'passed') {
      const deployed = run.deployments?.find((plan) => plan.alias === job.candidate!.alias);
      check(deployed?.artifactSha256 === job.candidate.sha256, 'Executed artifact differs from the selected candidate.');
    }
    if (control.cancel && (run.state === 'stopped' || run.state === 'interrupted')) {
      result.state = 'cancelled';
      result.skippedReason = 'Cancelled during case execution; completed steps were preserved.';
      return;
    }
    if (run.state === 'interrupted') {
      result.state = 'interrupted';
      result.error = run.error ?? 'Run was interrupted.';
      result.failureLayer = 'transport';
      return;
    }
    if (run.cleanup !== 'Complete') {
      result.state = 'blocked';
      result.error = 'Worker cleanup was incomplete; case evidence is not trusted.';
      result.failureLayer = 'transport';
      return;
    }
    const expectations = expansion.expect.map((expected) => {
      const matched = this.matchSuiteExpectation(expected, run);
      return {
        stepId: expected.stepId,
        expected,
        matched: matched.matched,
        ...(matched.actual ? { actual: matched.actual } : {}),
        ...(matched.reason ? { reason: matched.reason } : {}),
      };
    });
    result.expectations = expectations;
    const stepFailure = (steps: Step[]) =>
      steps.find((step) =>
        run.entries.some((item) => item.step.id === step.id && (item.error || item.errorInfo?.domain)),
      );
    const setupFailure = stepFailure(setupSteps);
    const teardownFailure = stepFailure(teardown);
    if (setupFailure || teardownFailure) {
      const failing = setupFailure ?? teardownFailure!;
      const entryMatch = run.entries.find((item) => item.step.id === failing.id);
      result.state = 'failed';
      result.failureLayer = entryMatch ? evidenceFromEntry(entryMatch).failureLayer : 'unknown';
      result.error = `${setupFailure ? 'Setup' : 'Teardown'} step ${failing.id} failed${entryMatch?.error ? `: ${entryMatch.error}` : '.'}`;
      return;
    }
    const unmatched = expectations.find((item) => !item.matched);
    if (unmatched) {
      result.state = 'failed';
      const observedEntry = run.entries.find((item) => item.step.id === unmatched.stepId);
      result.failureLayer = observedEntry ? evidenceFromEntry(observedEntry).failureLayer : 'assertion';
      result.error = unmatched.reason ?? `Expectation for ${unmatched.stepId} failed.`;
      return;
    }
    if (run.state !== 'passed') {
      result.state = 'failed';
      result.error = run.error ?? `Scenario ended ${run.state}.`;
      const failedEntry = [...run.entries].reverse().find((item) => item.error || item.errorInfo?.domain);
      result.failureLayer = failedEntry ? evidenceFromEntry(failedEntry).failureLayer : 'unknown';
      return;
    }
    result.state = 'passed';
    delete result.skippedReason;
  }

  // --- Versioned contracts, controlled A/B replay and upgrade experiments ---
  private versionArtifact(version: ContractVersionRecord): PlaygroundArtifact {
    const artifact = this.artifacts.getArtifact('art_' + version.artifactPin.sha256);
    check(
      artifact.storedBytesVerified && artifact.deployment.ready,
      `Version ${version.label} artifact is not deployable${artifact.deployment.reason ? `: ${artifact.deployment.reason}` : '.'}`,
    );
    return artifact;
  }
  private async compareVersions(input: {
    contractId?: unknown;
    versionA?: unknown;
    versionB?: unknown;
    scenarioId?: unknown;
    alias?: unknown;
  }) {
    const { versionA, versionB } = input;
    check(typeof versionA === 'string' && typeof versionB === 'string', 'Choose two pinned versions (A and B).');
    const aRecord = this.store.getVersion(versionA);
    const bRecord = this.store.getVersion(versionB);
    check(aRecord && bRecord, 'Choose pinned versions from this project.');
    check(aRecord!.id !== bRecord!.id, 'Choose two distinct versions to compare.');
    check(
      aRecord!.contractId === bRecord!.contractId,
      'Compare versions of the same logical contract.',
    );
    if (typeof input.contractId === 'string')
      check(input.contractId === aRecord!.contractId, 'Versions do not belong to the selected contract.');
    const artifactA = this.versionArtifact(aRecord!);
    const artifactB = this.versionArtifact(bRecord!);
    check(typeof input.scenarioId === 'string', 'Choose a saved scenario for the paired replay.');
    const saved = this.store.config<Scenario>('scenario', input.scenarioId as string);
    check(saved, 'Scenario not found in this project.');
    const scenario = saved!;
    const setup = this.storedSetup(structuredClone(scenario.setup));
    const plans = deploymentPlans(setup);
    const alias =
      typeof input.alias === 'string'
        ? input.alias
        : plans.length === 1
          ? plans[0]!.alias
          : plans.filter(
                (plan) =>
                  plan.artifactId === aRecord!.artifactPin.artifactId ||
                  plan.artifactId === bRecord!.artifactPin.artifactId,
              ).length === 1
            ? plans.find(
                (plan) =>
                  plan.artifactId === aRecord!.artifactPin.artifactId ||
                  plan.artifactId === bRecord!.artifactPin.artifactId,
              )!.alias
            : undefined;
    check(alias && plans.some((plan) => plan.alias === alias), 'Choose the deployment alias to swap between versions.');
    const targetAlias = alias!;
    const buildSetup = (artifact: PlaygroundArtifact): Setup => {
      const nextPlans = plans.map((plan) =>
        plan.alias === targetAlias
          ? { ...plan, artifactId: artifact.id, file: artifact.fileName }
          : plan,
      );
      const primary = nextPlans.find((plan) => plan.alias === defaultDeploymentAlias(setup)) ?? nextPlans[0]!;
      return {
        ...structuredClone(setup),
        deployments: nextPlans,
        artifactId: primary.artifactId,
        file: primary.file,
        deployer: primary.deployer,
        constructorArgs: primary.constructorArgs,
      };
    };
    const setupA = buildSetup(artifactA);
    const setupB = buildSetup(artifactB);
    this.validateSteps(scenario.steps, setupA);
    this.validateSteps(scenario.steps, setupB);
    check(!plans.find((plan) => plan.alias === targetAlias)?.testnet,
      'A paired build comparison requires a local deployment alias.');
    const pairedScenario = (plan: Setup, version: string): Scenario => ({
      ...structuredClone(scenario), setup: plan, name: (scenario.name + ' · ' + version).slice(0, 64),
      metadata: {
        ...(scenario.metadata ?? {}),
        versionComparison: { contractId: aRecord!.contractId, versionA: aRecord!.id, versionB: bRecord!.id, alias: targetAlias },
      },
    });
    // Reuse signer identities only inside this private comparison. Never
    // transfer the keys through a fixture, persist them or send them to the UI.
    const signerKeys: SuiteCheckpoint['signerKeys'] = new Map();
    let offlineFixture: FixtureManifestV1 | undefined;
    let captureRunId: string | undefined;
    if (!setup.faults?.length) {
      const warmup = await this.start(randomUUID(), setupA, true,
        pairedScenario(setupA, 'Capture A'), true, { capture: true, signerKeys });
      captureRunId = warmup.run!.id;
      check(warmup.run!.cleanup === 'Complete' && warmup.run!.deployments?.length === plans.length,
        'Baseline capture did not finish deployment and cleanup. Inspect run ' + captureRunId + '.');
      offlineFixture = this.captureFixture(captureRunId).fixture;
      this.validateReplayFixture(offlineFixture, signerKeys.size > 0);
      this.saveFixture(offlineFixture);
    }
    const runA = (await this.start(randomUUID(), setupA, true,
      pairedScenario(setupA, 'A ' + aRecord!.label), true, { offlineFixture, signerKeys })).run!;
    const runB = (await this.start(randomUUID(), setupB, true,
      pairedScenario(setupB, 'B ' + bRecord!.label), true, {
        offlineFixture, signerKeys, candidateDigest: offlineFixture ? artifactB.sha256 : undefined,
      })).run!;
    // Suppress only the intentional alias digest change when locating the
    // first behavioral difference. Keep both original reports untouched.
    const raw = compareReports(runA, {
      ...runB,
      entries: runB.entries.map(entry =>
        entry.deployment === targetAlias && entry.artifactSha256 === artifactB.sha256
          ? { ...entry, artifactSha256: artifactA.sha256 } : entry),
    });
    const expectedIssues = raw.comparability.issues.filter(
      (issue) => issue.field === 'deployment.' + targetAlias && issue.code === 'DEPENDENCY_DIFFERENCE',
    );
    const blockingIssues = raw.comparability.issues.filter((issue) => !expectedIssues.includes(issue));
    const block = (field: string, message: string) => blockingIssues.push({ field, code: 'UNCONTROLLED_INPUT', message });
    if (!offlineFixture)
      block('source', 'Relay faults require independent live runs.');
    else {
      for (const run of [runA, runB]) {
        if (run.cleanup !== 'Complete' || run.transport?.upstreamAttempts !== 0 || run.transport.misses ||
            run.transport.denied || run.origin?.fixtureHash !== offlineFixture.contentHash)
          block('source', run.name + ' has incomplete or conflicting offline evidence.');
      }
      if (!runA.initialClock || !runB.initialClock || canonicalHash(runA.initialClock) !== canonicalHash(runB.initialClock))
        block('clock', 'Starting ledger and timestamp must match.');
      for (const plan of plans) {
        const a = runA.deployments?.find((d) => d.alias === plan.alias);
        const b = runB.deployments?.find((d) => d.alias === plan.alias);
        if (!a || !b || a.contract !== b.contract ||
            a.artifactSha256 !== setupA.deployments!.find((p) => p.alias === plan.alias)?.artifactId.slice(4) ||
            b.artifactSha256 !== setupB.deployments!.find((p) => p.alias === plan.alias)?.artifactId.slice(4))
          block('deployment.' + plan.alias, 'Address or original code evidence differs from plan for ' + plan.alias + '.');
      }
    }
    const addresses = (run: LabRun) =>
      Object.fromEntries(
        (run.deployments ?? []).map((dep) => [
          dep.alias,
          {
            contract: dep.contract,
            artifactSha256: dep.verifiedCodeSha256 ?? dep.artifactSha256 ?? '',
            deployer: dep.deployer ?? null,
          },
        ]),
      );
    const controlledComparison = {
      ...raw,
      comparability: {
        controlled: blockingIssues.length === 0,
        issues: blockingIssues,
        expectedDifferences: expectedIssues,
        notes: [
          ...raw.comparability.notes,
          `Replaced only deployment alias "${targetAlias}" with pinned versions ${aRecord!.label} (${aRecord!.artifactPin.sha256.slice(0, 12)}…) and ${bRecord!.label} (${bRecord!.artifactPin.sha256.slice(0, 12)}…).`,
          offlineFixture
            ? 'Identical pinned reads, salts and test actors. Only the selected local code digest can add a synthetic absent code key. Uncaptured reads stop the run.'
            : 'Independent live runs. Compare manually before release.',
        ],
      },
      verdict: {
        ...raw.verdict,
        controlled: blockingIssues.length === 0,
        summary:
          blockingIssues.length > 0
            ? `Comparison blocked from being called controlled: ${blockingIssues.map((issue) => issue.message).join(' ')}`
            : raw.verdict.matched ? 'The compared outputs match.' : raw.verdict.summary,
      },
    };
    return {
      contractId: aRecord!.contractId,
      alias: targetAlias,
      versions: {
        a: { id: aRecord!.id, label: aRecord!.label, sha256: aRecord!.artifactPin.sha256 },
        b: { id: bRecord!.id, label: bRecord!.label, sha256: bRecord!.artifactPin.sha256 },
      },
      runs: {
        a: { id: runA.id, state: runA.state, cleanup: runA.cleanup, error: runA.error },
        b: { id: runB.id, state: runB.state, cleanup: runB.cleanup, error: runB.error },
      },
      addressMapping: { a: addresses(runA), b: addresses(runB) },
      ...(offlineFixture ? { captureRunId, fixtureHash: offlineFixture.contentHash } : {}),
      recommendation: releaseRecommendation(runA, runB, controlledComparison),
      comparison: controlledComparison,
      runA,
      runB,
    };
  }
  private async upgradeExperiment(input: {
    oldVersionId?: unknown;
    newVersionId?: unknown;
    scenarioId?: unknown;
    alias?: unknown;
    upgradeFn?: unknown;
    authorityActor?: unknown;
    preconditionFn?: unknown;
    postconditionFn?: unknown;
    expectRejection?: unknown;
    reject?: unknown;
    environment?: unknown;
  }) {
    check(typeof input.oldVersionId === 'string' && typeof input.newVersionId === 'string', 'Choose an old and a new pinned version.');
    const oldVersion = this.store.getVersion(input.oldVersionId as string);
    const newVersion = this.store.getVersion(input.newVersionId as string);
    check(oldVersion && newVersion, 'Choose pinned versions from this project.');
    check(oldVersion!.contractId === newVersion!.contractId, 'Upgrade versions must belong to the same logical contract.');
    check(oldVersion!.id !== newVersion!.id, 'The candidate version must differ from the installed version.');
    check(
      oldVersion!.artifactPin.sha256 !== newVersion!.artifactPin.sha256,
      'The candidate version has identical bytes; there is no upgrade to test.',
    );
    const oldArtifact = this.versionArtifact(oldVersion!);
    const newArtifact = this.versionArtifact(newVersion!);
    const rejectMode = input.reject === true;
    let scenario: Scenario | undefined;
    let setup: Setup;
    if (typeof input.scenarioId === 'string') {
      const saved = this.store.config<Scenario>('scenario', input.scenarioId as string);
      check(saved, 'Scenario not found in this project.');
      scenario = saved!;
      setup = this.storedSetup(structuredClone(saved!.setup));
    } else {
      check(input.environment, 'Choose a saved environment or scenario for the upgrade experiment.');
      const draftSetup = input.environment as Setup;
      setup = this.storedSetup(draftSetup);
    }
    const plans = deploymentPlans(setup);
    const alias =
      typeof input.alias === 'string'
        ? input.alias
        : plans.length === 1
          ? plans[0]!.alias
          : plans.find((plan) => plan.artifactId === oldVersion!.artifactPin.artifactId)?.alias;
    check(alias && plans.some((plan) => plan.alias === alias), 'Choose the deployment alias to upgrade in place.');
    const targetAlias = alias!;
    const upgradeFn = typeof input.upgradeFn === 'string' && /^[a-z_][a-z0-9_]{0,63}$/.test(input.upgradeFn) ? input.upgradeFn : 'upgrade';
    const authorityActor =
      typeof input.authorityActor === 'string'
        ? input.authorityActor
        : setup.deployer;
    check(
      setup.environment.actors.some((actor) => actor.name === authorityActor),
      `Authority actor ${authorityActor} is not in the selected environment.`,
    );
    const rejection =
      rejectMode && input.expectRejection && typeof input.expectRejection === 'object'
        ? (input.expectRejection as { actor?: string; domain?: string; code?: number; name?: string })
        : undefined;
    const signer = rejectMode && rejection?.actor ? rejection.actor : authorityActor;
    check(
      setup.environment.actors.some((actor) => actor.name === signer),
      `Signer actor ${signer} is not in the selected environment.`,
    );
    const preconditionFn =
      typeof input.preconditionFn === 'string' && /^[a-z_][a-z0-9_]{0,63}$/.test(input.preconditionFn)
        ? input.preconditionFn
        : undefined;
    const postconditionFn =
      typeof input.postconditionFn === 'string' && /^[a-z_][a-z0-9_]{0,63}$/.test(input.postconditionFn)
        ? input.postconditionFn
        : undefined;
    const nextPlans = plans.map((plan) =>
      plan.alias === targetAlias
        ? { ...plan, artifactId: oldArtifact.id, file: oldArtifact.fileName }
        : plan,
    );
    const primary = nextPlans.find((plan) => plan.alias === defaultDeploymentAlias(setup)) ?? nextPlans[0]!;
    const experimentSetup: Setup = {
      ...structuredClone(setup),
      deployments: nextPlans,
      artifactId: primary.artifactId,
      file: primary.file,
      deployer: primary.deployer,
      constructorArgs: primary.constructorArgs,
      installations: [...new Set([...(setup.installations ?? []), newArtifact.id])],
    };
    const steps: Step[] = [];
    const hashArg = { type: 'BytesN<32>', value: newVersion!.artifactPin.sha256 } as Typed;
    const authorityArg = { actorRef: signer } as Argument;
    if (preconditionFn)
      steps.push({ id: 'pre-upgrade', kind: 'read', actor: authorityActor, fn: preconditionFn, args: [], deployment: targetAlias });
    if (rejectMode) {
      const expectError: Step['expectError'] = {
        ...(rejection?.domain && rejection.domain !== 'any'
          ? { domain: rejection.domain as NonNullable<Step['expectError']>['domain'] }
          : { domain: 'any' }),
        ...(rejection?.code !== undefined ? { code: rejection.code } : {}),
        ...(rejection?.name ? { name: rejection.name } : {}),
      };
      steps.push({
        id: 'upgrade',
        kind: 'simulate',
        actor: signer,
        fn: upgradeFn,
        args: [hashArg, authorityArg],
        deployment: targetAlias,
        expectFailure: true,
        expectError,
      });
    } else {
      steps.push({
        id: 'upgrade',
        kind: 'apply',
        actor: signer,
        fn: upgradeFn,
        args: [hashArg, authorityArg],
        deployment: targetAlias,
        expectedCode: newVersion!.artifactPin.sha256,
      });
      if (postconditionFn)
        steps.push({ id: 'post-upgrade', kind: 'read', actor: authorityActor, fn: postconditionFn, args: [], deployment: targetAlias });
    }
    this.validateSteps(steps, experimentSetup);
    const scenarioForRun: Scenario = {
      id: scenario?.id ?? randomUUID(),
      version: scenario?.version ?? 1,
      name: `Upgrade experiment · ${oldVersion!.label} → ${newVersion!.label}${rejectMode ? ' (rejected)' : ''}`.slice(0, 64),
      setup: experimentSetup,
      steps,
      metadata: {
        upgradeExperiment: {
          contractId: oldVersion!.contractId,
          oldVersionId: oldVersion!.id,
          newVersionId: newVersion!.id,
          alias: targetAlias,
          rejectMode,
        },
      },
    };
    const { run } = await this.start(randomUUID(), experimentSetup, true, scenarioForRun, true);
    const report = run!;
    const upgradeEntry = report.entries.find((entry) => entry.step.id === 'upgrade');
    const pre = report.entries.find((entry) => entry.step.id === 'pre-upgrade')?.result;
    const post = report.entries.find((entry) => entry.step.id === 'post-upgrade')?.result;
    const deployment = (report.deployments ?? []).find((dep) => dep.alias === targetAlias);
    const observedCode = deployment?.verifiedCodeSha256 ?? deployment?.artifactSha256 ?? null;
    const expectedCode = rejectMode ? oldArtifact.sha256 : newArtifact.sha256;
    const identityVerified = observedCode === expectedCode && (!rejectMode || !deployment?.history?.length);
    const statePreserved =
      preconditionFn && postconditionFn && pre && post ? canonicalJson(pre) === canonicalJson(post) : undefined;
    const rejected = Boolean(upgradeEntry?.rejected);
    const accepted = Boolean(!rejectMode && report.state === 'passed' && !rejected && identityVerified && upgradeEntry?.receipt);
    const rejectionObserved = Boolean(rejectMode && rejected && identityVerified);
    const experiment = {
      oldVersionId: oldVersion!.id,
      newVersionId: newVersion!.id,
      newSha256: newVersion!.artifactPin.sha256,
      oldSha256: oldArtifact.sha256,
      alias: targetAlias,
      mode: rejectMode ? ('reject' as const) : ('upgrade' as const),
      authorityActor: signer,
      upgradeFn,
      accepted,
      rejectionObserved,
      identityVerified,
      expectedCode,
      observedCode,
      statePreserved,
      pre: pre ?? null,
      post: post ?? null,
      rejectionEvidence: rejected
        ? {
            domain: upgradeEntry?.errorInfo?.domain ?? null,
            code: upgradeEntry?.errorInfo?.code ?? null,
            matched: upgradeEntry?.expectedErrorMatched ?? null,
          }
        : null,
      parentMutated: false as const,
      report,
    };
    return {
      experiment,
      accepted,
      rejectionObserved,
      identityVerified,
      statePreserved,
      report,
    };
  }

  // --- Portable branches ---
  private branchArtifactsForCheckpoint(body: CheckpointBody) {
    const shas = new Set<string>();
    const collectFromSetup = (setup: Setup) => {
      if (setup.artifactId) shas.add(setup.artifactId.replace(/^art_/, ''));
      for (const plan of setup.deployments ?? []) shas.add(plan.artifactId.replace(/^art_/, ''));
      for (const id of setup.installations ?? []) shas.add(id.replace(/^art_/, ''));
    };
    collectFromSetup(body.run.setup);
    for (const dep of body.run.deployments ?? []) {
      if (dep.artifactSha256) shas.add(dep.artifactSha256);
      if (dep.currentArtifactId) shas.add(dep.currentArtifactId.replace(/^art_/, ''));
    }
    for (const dep of [body.run.deployment, ...(body.run.deployments ?? [])]) {
      if (!dep) continue;
      if (dep.artifactSha256) shas.add(dep.artifactSha256);
      if (dep.currentArtifactId) shas.add(dep.currentArtifactId.replace(/^art_/, ''));
    }
    for (const step of body.run.scenario?.steps ?? []) {
      if (step.registerChild) shas.add(step.registerChild.artifactId.replace(/^art_/, ''));
      if (step.expectedCode && /^[a-f0-9]{64}$/.test(step.expectedCode)) shas.add(step.expectedCode);
    }
    for (const sha of Object.keys(body.run.uploads ?? {})) shas.add(sha);
    return [...shas]
      .filter((sha) => /^[a-f0-9]{64}$/.test(sha))
      .map((sha) => {
        const artifactId = 'art_' + sha;
        const { artifact, bytes } = this.artifacts.getArtifactWithBytes(artifactId);
        if (createHash('sha256').update(bytes).digest('hex') !== sha)
          throw new PlaygroundError(
            'INVALID_ARTIFACT',
            422,
            `Stored bytes for ${artifact.fileName} failed verification.`,
            'Re-import the original wasm before exporting.',
          );
        return {
          fileName: artifact.fileName,
          sha256: sha,
          bytes,
          requiredProtocol: artifact.requiredProtocol,
        };
      });
  }
  exportBranch(checkpointId: unknown, name: unknown) {
    check(typeof checkpointId === 'string', 'Choose a durable checkpoint to export as a branch.');
    const record = this.store.getCheckpoint(checkpointId as string);
    check(record, 'Checkpoint not found in this project.');
    const artifacts = this.branchArtifactsForCheckpoint(record!.body);
    const branch = sealBranch({
      name: typeof name === 'string' ? name : record!.meta.name,
      parentCheckpointId: record!.meta.id,
      body: record!.body,
      checkpointContentHash: canonicalHash(record!.body),
      artifacts,
      mode: 'restorable-checkpoint',
      origin: {
        source: 'durable checkpoint',
        network: 'Stellar testnet',
        ledger: record!.meta.sequence,
        capturedAt: record!.meta.createdAt,
      },
    });
    return {
      branch,
      encoded: encodeBranch(branch),
      preview: previewBranch(branch, {
        artifactSha256s: new Set(
          this.artifacts
            .listArtifacts()
            .filter((item) => item.storedBytesVerified)
            .map((item) => item.sha256),
        ),
      }),
    };
  }
  previewBranch(raw: unknown): { branch: BranchManifestV1; preview: BranchPreview } {
    const branch = parseBranch(raw);
    const preview = previewBranch(branch, {
      artifactSha256s: new Set(
        this.artifacts
          .listArtifacts()
          .filter((item) => item.storedBytesVerified)
          .map((item) => item.sha256),
      ),
    });
    return { branch, preview };
  }
  async importBranch(
    raw: unknown,
    options: { restore?: boolean; rebindSigners?: boolean; name?: string } = {},
  ) {
    const branch = parseBranch(raw);
    const preview = previewBranch(branch, {
      artifactSha256s: new Set(
        this.artifacts
          .listArtifacts()
          .filter((item) => item.storedBytesVerified)
          .map((item) => item.sha256),
      ),
    });
    if (!preview.compatibility.supported)
      throw new PlaygroundError(
        'UNSUPPORTED_CAPABILITY',
        422,
        `Branch cannot be restored on this backend: ${preview.compatibility.reasons.join(' ')}`,
        'Use a compatible backend or export an offline fixture instead.',
        { preview },
      );
    if (!this.importArtifact)
      throw new PlaygroundError(
        'MISSING_DEPENDENCY',
        422,
        'Artifact import is not available in this context.',
        'Import through the private playground server or CLI.',
      );
    for (const artifact of branch.artifacts) {
      try {
        const stored = this.artifacts.getArtifact('art_' + artifact.sha256);
        if (stored.storedBytesVerified) continue;
      } catch {
        /* register below */
      }
      const saved = await this.importArtifact(Buffer.from(artifact.wasmBase64, 'base64'), artifact.fileName);
      if (saved.artifact.sha256 !== artifact.sha256)
        throw new PlaygroundError(
          'INVALID_ARTIFACT',
          422,
          `Branch artifact ${artifact.fileName} digest mismatch after inspection.`,
          'Re-export the branch from the original profile.',
        );
    }
    const existing = this.store.getCheckpoint(branch.parentCheckpointId);
    const checkpointId = existing ? 'cp-' + randomUUID() : branch.parentCheckpointId;
    const saved = this.store.saveCheckpoint({
      id: checkpointId,
      name: (typeof options.name === 'string' && options.name.trim() ? options.name.trim() : branch.name).slice(0, 60),
      parentCheckpointId: existing ? existing.meta.id : undefined,
      body: branch.checkpoint.body,
    });
    const record = this.store.getCheckpoint(saved.id)!;
    let run: LabRun | undefined;
    if (options.restore === true) {
      if (branch.source.signed && options.rebindSigners !== true)
        throw new PlaygroundError(
          'SIGNER_REBIND_REQUIRED',
          409,
          'This branch came from a signed run. Temporary signing identities are not included.',
          'Restore with explicit signer rebinding to derive new private test identities.',
        );
      const restored = this.restoredRunFromCheckpoint(
        randomUUID(),
        record,
        branch.name,
        options.rebindSigners === true,
      );
      restored.branch = {
        ...(restored.branch ?? {}),
        parentRunId: branch.parentRunId,
        parentCheckpointId: saved.id,
        note: `Imported portable branch ${branch.id} as a copy. ${restored.branch?.note ?? ''}`.trim(),
      };
      const session = await this.startRestoredSession(restored, record, options.rebindSigners === true);
      session.busy = false;
      run = session.run;
    }
    return { branch, preview, checkpoint: record.meta, ...(run ? { run } : {}) };
  }

  // --- Redacted debugging bundles ---
  private bundleArtifactsForRun(run: LabRun) {
    const shas = new Set<string>();
    const addId = (id: string | undefined) => {
      if (typeof id === 'string' && /^art_[a-f0-9]{64}$/.test(id)) shas.add(id.slice(4));
    };
    const addSha = (sha: string | undefined) => {
      if (typeof sha === 'string' && /^[a-f0-9]{64}$/.test(sha)) shas.add(sha);
    };
    for (const plan of deploymentPlans(run.setup)) addId(plan.artifactId);
    for (const id of run.setup.installations ?? []) addId(id);
    for (const dep of [run.deployment, ...(run.deployments ?? [])]) {
      if (!dep) continue;
      addId(dep.artifactId);
      addId(dep.currentArtifactId);
      addSha(dep.artifactSha256);
      addSha(dep.verifiedCodeSha256);
    }
    for (const sha of Object.keys(run.uploads ?? {})) addSha(sha);
    for (const step of run.scenario?.steps ?? []) {
      if (step.registerChild) addId(step.registerChild.artifactId);
      if (step.expectedCode) addSha(step.expectedCode);
    }
    return [...shas].map((sha) => {
      const { artifact, bytes } = this.artifacts.getArtifactWithBytes('art_' + sha);
      return {
        fileName: artifact.fileName,
        sha256: sha,
        bytes,
        requiredProtocol: artifact.requiredProtocol,
      };
    });
  }
  private findFixtureForRun(run: LabRun, fixtureId?: string): FixtureManifestV1 | undefined {
    const load = (id: string | undefined) => {
      if (!id) return undefined;
      const stored = this.store.getFixture(id);
      if (!stored) return undefined;
      try {
        return parseFixture(JSON.parse(stored.body));
      } catch {
        return undefined;
      }
    };
    const pin = fixtureId ?? run.origin?.fixtureId;
    if (!pin) return undefined;
    const fixture = load(pin);
    check(fixture && run.origin?.fixtureHash === fixture.contentHash,
      'The exact capture for this run is unavailable. Save its capture first or export evidence only.');
    return fixture;
  }
  exportDebugBundle(input: {
    runId?: unknown;
    fixtureId?: unknown;
    mode?: unknown;
    name?: unknown;
    suiteId?: unknown;
    suiteRevision?: unknown;
    suiteKey?: unknown;
    statePredicates?: unknown;
    includeDependencies?: unknown;
  }) {
    const run = this.report(String(input.runId ?? ''));
    const signed = !!run.setup.environment.signed;
    const scenarioRecord = run.scenario;
    const modeRequested = typeof input.mode === 'string' ? (input.mode as DebugBundleMode) : undefined;
    const fixture = modeRequested === 'evidence-only' ? undefined : this.findFixtureForRun(
      run, typeof input.fixtureId === 'string' ? input.fixtureId : undefined,
    );
    if (modeRequested && !['replayable', 'derived', 'evidence-only'].includes(modeRequested))
      throw new PlaygroundError('INVALID_BUNDLE', 422, 'Unknown debug bundle mode.', 'Use replayable, derived or evidence-only.');
    const mode: DebugBundleMode =
      modeRequested ?? (fixture ? (signed ? 'derived' : 'replayable') : scenarioRecord ? 'derived' : 'evidence-only');
    let artifacts = mode === 'evidence-only' ? [] : this.bundleArtifactsForRun(run);
    if (input.includeDependencies === false && artifacts.length > 1) {
      const primaryShas = new Set(
        deploymentPlans(run.setup).map((plan) => plan.artifactId.slice(4)),
      );
      const only = artifacts.filter((artifact) => primaryShas.has(artifact.sha256));
      if (only.length) artifacts = only;
    }
    const statePredicates = Array.isArray(input.statePredicates)
      ? (input.statePredicates as DebugStatePredicate[]).slice(0, 32)
      : undefined;
    const suite =
      typeof input.suiteId === 'string'
        ? {
            suiteId: input.suiteId,
            suiteRevision: typeof input.suiteRevision === 'number' ? input.suiteRevision : 0,
            ...(typeof input.suiteKey === 'string' ? { caseKey: input.suiteKey } : {}),
          }
        : undefined;
    const bundle = createDebugBundle({
      name: typeof input.name === 'string' ? input.name : `${run.name} · selected failure`,
      mode,
      run,
      ...(scenarioRecord ? { scenario: scenarioRecord } : {}),
      ...(fixture ? { fixture } : {}),
      ...(suite ? { suite } : {}),
      artifacts,
      ...(statePredicates ? { statePredicates } : {}),
      environment: {
        name: run.setup.environment.name,
        actors: run.setup.environment.actors.map((actor) => ({
          name: actor.name,
          ...(actor.role ? { role: actor.role } : {}),
        })),
      },
      signed,
      ...(run.protocol !== undefined ? { protocol: run.protocol } : {}),
      ...(run.authorizationMode ? { authorizationMode: run.authorizationMode } : {}),
      ...(fixture ? { capabilities: ['state.captured-offline'] } : {}),
    });
    return { bundle, bundlePreview: previewDebugBundle(bundle), encoded: JSON.stringify(bundle) };
  }
  previewDebugBundle(raw: unknown) {
    const bundle = parseDebugBundle(raw);
    return { bundlePreview: previewDebugBundle(bundle), manifest: bundle.manifest };
  }
  async importDebugBundle(raw: unknown) {
    const bundle = parseDebugBundle(raw);
    const preview = previewDebugBundle(bundle);
    if (bundle.manifest.mode !== 'evidence-only' && !preview.compatibility.supported)
      throw new PlaygroundError(
        'UNSUPPORTED_CAPABILITY',
        422,
        `Debug bundle requires unavailable capabilities: ${preview.compatibility.reasons.join(' ')}`,
        'Use a compatible backend or ask the sender for an evidence-only export.',
        { preview },
      );
    if (!this.importArtifact)
      throw new PlaygroundError(
        'MISSING_DEPENDENCY',
        422,
        'Artifact import is not available in this context.',
        'Import debug bundles through the private playground server or CLI.',
      );
    const prior = this.store.findDebugBundleByHash(bundle.manifest.contentHash) as
      | { bundle: DebugBundleV1; imported?: Record<string, unknown> }
      | undefined;
    if (prior)
      return {
        bundlePreview: preview,
        bundleRecord: bundleSummary(bundle),
        bundleImport: prior.imported ?? {},
        duplicate: true,
      };
    const fixtureRaw = decodedRecord<FixtureManifestV1>(bundle, 'fixture');
    const scenarioRaw = bundle.manifest.mode === 'evidence-only' ? undefined : decodedRecord<Scenario>(bundle, 'scenario');
    const parsedFixture = fixtureRaw && bundle.manifest.mode !== 'evidence-only' ? parseFixture(fixtureRaw) : undefined;
    const artifactBytes = bundle.manifest.mode === 'evidence-only' ? [] : decodedArtifacts(bundle);
    // Validate artifact bytes before any state changes (decodedArtifacts checks digests).
    for (const artifact of artifactBytes) {
      if (artifact.bytes.length > 1_048_576)
        throw new PlaygroundError('INVALID_ARTIFACT', 422, `Artifact ${artifact.fileName} exceeds 1 MiB.`, 'Request a smaller bundle.');
    }
    if (scenarioRaw) {
      if (
        !scenarioRaw.setup ||
        typeof scenarioRaw.setup !== 'object' ||
        !Array.isArray(scenarioRaw.steps) ||
        scenarioRaw.steps.length < 1 ||
        scenarioRaw.steps.length > 50
      )
        throw new PlaygroundError('INVALID_BUNDLE', 422, 'Bundle scenario record is malformed.', 'Request a fresh debug bundle.');
    }
    const included = new Set(artifactBytes.map((item) => 'art_' + item.sha256));
    const neededArtifacts = new Set<string>();
    if (scenarioRaw) {
      const setup = scenarioRaw.setup;
      if (typeof setup.artifactId === 'string') neededArtifacts.add(setup.artifactId);
      for (const plan of setup.deployments ?? []) if (typeof plan.artifactId === 'string') neededArtifacts.add(plan.artifactId);
      for (const id of setup.installations ?? []) neededArtifacts.add(id);
    }
    const missingArtifactIds = [...neededArtifacts].filter((id) => {
      if (included.has(id)) return false;
      try {
        return !this.artifacts.getArtifact(id).storedBytesVerified;
      } catch {
        return true;
      }
    });
    if (missingArtifactIds.length && bundle.manifest.mode !== 'evidence-only')
      throw new PlaygroundError(
        'MISSING_DEPENDENCY',
        422,
        `Bundle scenario references artifacts that are not included: ${missingArtifactIds.join(', ')}.`,
        'Request a replayable bundle with pinned artifacts or export evidence-only.',
      );
    const added: string[] = [];
    try {
      for (const artifact of artifactBytes) {
        let stored;
        try {
          stored = this.artifacts.getArtifact('art_' + artifact.sha256);
        } catch {
          stored = undefined;
        }
        if (stored?.storedBytesVerified) continue;
        const saved = await this.importArtifact(artifact.bytes, artifact.fileName);
        if (saved.created) added.push(saved.artifact.id);
        check(saved.artifact.sha256 === artifact.sha256, 'Imported artifact digest mismatch.');
      }
      return this.store.importBundleRecords(() => {
        let savedFixtureId: string | undefined;
        if (parsedFixture) savedFixtureId = this.saveFixture(parsedFixture).fixture.id;
        let scenarioId: string | undefined;
        let environmentId: string | undefined;
        if (scenarioRaw && !missingArtifactIds.length) {
          const newEnvId = randomUUID();
          const newScenarioId = randomUUID();
          const envRaw = { ...scenarioRaw.setup.environment, id: newEnvId };
          const savedEnv = environment(newEnvId, envRaw, { ...envRaw, id: newEnvId });
          this.store.save('environment', savedEnv);
          environmentId = savedEnv.id;
          const setupRaw: Setup = { ...scenarioRaw.setup, environment: envRaw };
          try {
            const setup = this.importSetup(setupRaw);
            const copy: Scenario = {
              ...structuredClone(scenarioRaw),
              id: newScenarioId,
              version: 1,
              name: `${scenarioRaw.name} (imported copy)`.slice(0, 62),
              setup,
            };
            this.persistScenario(copy, setup, newScenarioId, 1);
            scenarioId = newScenarioId;
          } catch (error) {
            this.store.remove('environment', savedEnv.id);
            throw error;
          }
        }
        const storedBody = {
          bundle,
          imported: {
            scenarioId,
            environmentId,
            fixtureId: savedFixtureId,
            artifactSha256s: artifactBytes.map((artifact) => artifact.sha256),
          },
        };
        this.store.saveDebugBundle({
          id: bundle.manifest.id,
          contentHash: bundle.manifest.contentHash,
          mode: bundle.manifest.mode,
          body: storedBody,
        });
        return {
          bundlePreview: preview,
          bundleRecord: bundleSummary(bundle),
          bundleImport: storedBody.imported,
          duplicate: false,
        };
      });
    } catch (error) {
      for (const id of added.reverse()) if (!this.store.references(id)) this.artifacts.removeArtifact(id);
      throw error;
    }
  }
  async replayDebugBundle(
    bundleId: string,
    options: { rebindSigners?: boolean } = {},
  ) {
    const stored = this.store.getDebugBundle(bundleId) as
      | { bundle: DebugBundleV1; imported?: { scenarioId?: string; fixtureId?: string } }
      | undefined;
    if (!stored) throw new PlaygroundError('NOT_FOUND', 404, 'Debug bundle was not imported in this project.', 'Import the bundle first.');
    const bundle = parseDebugBundle(stored.bundle);
    const preview = previewDebugBundle(bundle);
    if (bundle.manifest.mode === 'evidence-only')
      throw new PlaygroundError(
        'EVIDENCE_ONLY_BUNDLE',
        422,
        'Evidence-only bundles document the original failure and cannot execute.',
        'Review the recorded evidence, or ask the sender for a replayable capture.',
      );
    if (!preview.compatibility.supported)
      throw new PlaygroundError(
        'UNSUPPORTED_CAPABILITY',
        422,
        `Replay requires unavailable capabilities: ${preview.compatibility.reasons.join(' ')}`,
        'Select a compatible backend profile.',
      );
    const signed = bundle.manifest.backendRequirements.signed;
    if (signed && options.rebindSigners !== true)
      throw new PlaygroundError(
        'SIGNER_REBIND_REQUIRED',
        409,
        'This bundle came from a signed run. Private signing identities are excluded.',
        'Replay with explicit signer rebinding to derive fresh private test identities (labelled derived).',
      );
    const fixtureRecord = decodedRecord<FixtureManifestV1>(bundle, 'fixture');
    if (!fixtureRecord) throw new PlaygroundError(
      'MISSING_DEPENDENCY', 422, 'Offline replay requires the recorded fixture.',
      'Branch the scenario to review it and explicitly run a fresh worker, or import the captured fixture.',
    );
    const fixture = parseFixture(fixtureRecord);
    const replayed = await this.command({
      action: 'replayFixture',
      requestId: randomUUID(),
      id: fixture.id,
      fixture,
      rebind: signed && options.rebindSigners === true,
    });
    const run = replayed.run!;
    const replayMode = 'offline-fixture';
    const expectation = compareReplayExpectation(bundle, run);
    const original = decodedRecord<LabRun>(bundle, 'report');
    let reportComparison: ReturnType<typeof compareReports> | undefined;
    if (original && Array.isArray(original.entries) && Array.isArray(original.setup?.environment?.actors)) {
      try {
        reportComparison = compareReports(original, run);
      } catch {
        /* A partial legacy report may not be comparable; expectation checks remain authoritative. */
      }
    }
    const materialRedaction = bundle.manifest.redactions.some((item) => /^report\.|^scenario\.steps|^expected\./.test(item.field));
    const derived = bundle.manifest.mode === 'derived' || signed || materialRedaction;
    return {
      run,
      replay: {
        bundleId,
        mode: bundle.manifest.mode,
        replayMode,
        derived,
        matchedExpected: expectation.matched,
        checks: expectation.checks,
        ...(expectation.firstDivergence ? { firstDivergence: expectation.firstDivergence } : {}),
        ...(expectation.realizedLocation ? { realizedLocation: expectation.realizedLocation } : {}),
        ...(reportComparison ? { reportComparison } : {}),
        upstreamDeniedOffline: run.transport?.mode === 'offline-fixture',
        upstreamAttempts: run.transport?.upstreamAttempts ?? null,
      },
    };
  }
  branchDebugBundle(
    bundleId: string,
    input: { name?: unknown; stepEdits?: unknown },
  ) {
    const stored = this.store.getDebugBundle(bundleId) as
      | { bundle: DebugBundleV1; imported?: { scenarioId?: string } }
      | undefined;
    if (!stored?.imported?.scenarioId)
      throw new PlaygroundError('NOT_FOUND', 404, 'Imported bundle scenario copy not found.', 'Import the bundle first.');
    const source = this.store.config<Scenario>('scenario', stored.imported.scenarioId);
    check(source, 'Imported scenario copy is missing from this project.');
    const copy = structuredClone(source!);
    copy.id = randomUUID();
    copy.version = 1;
    copy.name = label(typeof input.name === 'string' && input.name.trim() ? input.name : source!.name.slice(0, 48) + ' branch');
    const edits = Array.isArray(input.stepEdits) ? input.stepEdits : [];
    check(edits.length <= 32, 'Too many step edits for a branch.');
    for (const edit of edits) {
      if (!edit || typeof edit !== 'object') throw new PlaygroundError('INVALID_INPUT', 422, 'Invalid step edit.', 'Review the branch edit.');
      const change = edit as { stepId?: unknown; argIndex?: unknown; value?: unknown; expected?: unknown; kind?: unknown };
      const step = copy.steps.find((item) => item.id === change.stepId);
      check(step, `Step ${String(change.stepId)} is not in the imported scenario.`);
      if (change.kind !== undefined) {
        check(['read', 'simulate', 'apply', 'assert', 'advance'].includes(String(change.kind)), 'Unsupported step kind.');
        step!.kind = change.kind as Step['kind'];
      }
      if (change.argIndex !== undefined) {
        check(Number.isSafeInteger(change.argIndex) && (change.argIndex as number) >= 0, 'Invalid argument index.');
        check(change.value && typeof change.value === 'object' && 'type' in (change.value as object), 'Provide a typed argument value.');
        step!.args = [...(step!.args ?? [])];
        step!.args[change.argIndex as number] = change.value as Argument;
      }
      if (change.expected !== undefined) {
        check(change.expected && typeof change.expected === 'object' && 'type' in (change.expected as object), 'Provide a typed expected value.');
        step!.expected = change.expected as Argument;
      }
    }
    const setup = this.importSetup(copy.setup);
    this.persistScenario({ ...copy, setup }, setup, copy.id, 1);
    return { scenario: { ...copy, setup }, sourceScenarioId: source!.id };
  }

  async command(raw: unknown): Promise<LabResponse> {
    await this.recovery;
    await this.artifacts.ready;
    const data = structuredClone(raw) as Command;
    check(
      !this.closing &&
        data &&
        typeof data.action === 'string' &&
        typeof data.requestId === 'string' &&
        /^[\da-f-]{36}$/.test(data.requestId),
      'Invalid request.',
    );
    check(data.id === undefined || typeof data.id === 'string', 'Invalid record ID.');
    conflict(!this.seen.has(data.requestId));
    this.seen.add(data.requestId);
    if (this.seen.size > 5000) this.seen.delete(this.seen.values().next().value!);
    if (data.action === 'remove') {
      const { resource, id } = data;
      check(
        typeof id === 'string' &&
          id.length > 0 &&
          ['artifact', 'environment', 'scenario', 'run', 'checkpoint'].includes(resource),
        'Invalid resource.',
      );
      if (resource === 'checkpoint') {
        check(this.store.deleteCheckpoint(id), 'This checkpoint no longer exists.');
      } else if (resource === 'run') {
        check(
          !this.live.has(id) && this.store.remove('run', id),
          'Only completed runs with successful cleanup can be deleted.',
        );
      } else {
        if (resource === 'scenario') {
          const saved = this.store.config<Scenario>('scenario', id);
          conflict(saved && data.version === saved.version, 'Scenario changed. Refresh before deleting.');
          check(!this.store.listSuites().some(({ suite }) => suite.entries.some((entry) => entry.scenario.id === id)),
            'A test suite pins this scenario. Update its entries before deleting.');
          check(![...this.live.values()].some((s) => s.run.scenario?.id === id), 'Stop the replay first.');
        } else
          check(
            !this.store.references(id),
            'This resource is used by a saved scenario or run. Remove dependent records first.',
          );
        if (resource === 'artifact') this.artifacts.removeArtifact(id);
        else check(this.store.remove(resource, id), 'This record no longer exists.');
      }
      return {};
    }
    if (data.action === 'cleanup') {
      const cleaned = await recoverOrphans(new Set([...this.store.tracked(), ...this.live.keys()]));
      return { cleaned };
    }
    if (data.action === 'environment') {
      const old = data.id ? this.store.config<Environment>('environment', data.id) : undefined;
      check(!data.id || old, 'Environment missing.');
      const saved = environment(old?.id ?? randomUUID(), data.environment, old);
      this.checkRecipe(saved);
      this.store.save('environment', saved);
      return { environment: saved };
    }
    if (data.action === 'scenario') return this.saveScenario(data);
    if (data.action === 'start') return this.start(data.requestId, this.plan(data), false);
    if (data.action === 'replay') {
      const scenario = this.store.config<Scenario>('scenario', data.id);
      check(scenario && scenario.version === data.version, 'Scenario changed. Refresh the plan.');
      const setup = this.storedSetup(scenario.setup);
      return this.start(data.requestId, setup, true, { ...scenario, setup }, data.all === true, {
        capture: data.capture === true,
      });
    }
    if (data.action === 'saveFixture') {
      check(typeof data.id === 'string' && data.id.length > 0, 'Choose a completed scenario run to capture.');
      let parent: FixtureManifestV1['parent'] | undefined;
      if (data.parentFixtureId !== undefined) {
        const storedParent = this.store.getFixture(String(data.parentFixtureId));
        check(storedParent, 'Parent fixture was not found.');
        const parsedParent = parseFixture(JSON.parse(storedParent.body));
        parent = { id: parsedParent.id, contentHash: parsedParent.contentHash, kind: 'recapture' };
      }
      const { fixture, run } = this.captureFixture(data.id, parent);
      const { summary } = this.saveFixture(fixture);
      if (run.origin) {
        run.origin.fixtureId = fixture.id;
        run.origin.fixtureHash = fixture.contentHash;
      }
      log(run, `Captured portable fixture · ${fixture.id} · ${summary.observations} observations`);
      return {
        run,
        fixture,
        inspection: inspectFixture(fixture),
        fixtureSummary: summary,
      };
    }
    if (data.action === 'inspectFixture') {
      let parsed: FixtureManifestV1;
      if (data.fixture !== undefined) parsed = parseFixture(data.fixture);
      else {
        const stored = this.store.getFixture(String(data.fixtureId ?? data.id ?? ''));
        check(stored, 'Fixture not found.');
        parsed = parseFixture(JSON.parse(stored.body));
      }
      return { inspection: inspectFixture(parsed) };
    }
    if (data.action === 'replayFixture') {
      let fixture: FixtureManifestV1;
      if (data.fixture !== undefined) fixture = parseFixture(data.fixture);
      else {
        const stored = this.store.getFixture(String(data.fixtureId ?? data.id ?? ''));
        check(stored, 'Fixture not found.');
        fixture = parseFixture(JSON.parse(stored.body));
      }
      this.validateReplayFixture(fixture, data.rebind === true);
      const setup = structuredClone(fixture.setup);
      const scenario: Scenario = { ...structuredClone(fixture.scenario), setup };
      validateDeploymentPlan(setup, (id) => this.artifacts.getArtifact(id));
      this.validateSteps(scenario.steps, setup);
      return this.start(data.requestId, setup, true, scenario, data.all !== false, {
        offlineFixture: fixture,
        rebind: data.rebind === true,
      });
    }
    if (data.action === 'branchCheckpoint' || data.action === 'restoreCheckpoint') {
      const checkpointId = String(data.checkpointId ?? '');
      const record = this.store.getCheckpoint(checkpointId);
      check(record, 'Checkpoint not found in this project.');
      const run = this.restoredRunFromCheckpoint(
        data.requestId,
        record,
        String(data.name ?? record.meta.name + (data.action === 'restoreCheckpoint' ? ' restored' : ' branch')),
        data.rebind === true,
      );
      const session = await this.startRestoredSession(run, record, data.rebind === true);
      session.busy = false;
      return { run: session.run, checkpoint: record.meta, checkpoints: this.store.listCheckpoints() };
    }
    if (data.action === 'deleteCheckpoint') {
      const checkpointId = String(data.checkpointId ?? '');
      check(this.store.deleteCheckpoint(checkpointId), 'Checkpoint no longer exists.');
      return { checkpoints: this.store.listCheckpoints() };
    }
    if (data.action === 'renameCheckpoint') {
      const checkpointId = String(data.checkpointId ?? '');
      check(this.store.renameCheckpoint(checkpointId, String(data.name ?? '')), 'Checkpoint no longer exists.');
      return { checkpoints: this.store.listCheckpoints() };
    }
    if (data.action === 'getFixture') {
      const stored = this.store.getFixture(String(data.fixtureId ?? data.id ?? ''));
      check(stored, 'Fixture not found.');
      return { fixture: JSON.parse(stored.body) };
    }
    if (data.action === 'proveFix' || data.action === 'verifyRegression') {
      check(!this.transientWorkerBusy && this.workerCount() < WORKER_LIMIT, 'Wait for a free worker slot.');
      this.transientWorkerBusy = true;
      try {
        const { reproduceFailedTx, verifyRegression } = await import('./regression.js');
        if (data.action === 'verifyRegression') {
          await verifyRegression(data.fixture);
          return { regression: data.fixture };
        }
        const { artifact, bytes } = this.artifacts.getArtifactWithBytes(data.artifactId);
        check(artifact.deployment.ready, 'Use a deployable candidate WASM.');
        return { regression: await reproduceFailedTx(data.id, bytes) };
      } catch (error) {
        const hint = error instanceof Error ? error.message : '';
        const known = /^(Paste |Transaction |Only failed|Choose a single|Select two|This transaction|Regression |Offline comparison|Captured executable|Use a deployable|Replay differs|Missing or incompatible|Conflicting or incomplete)/;
        check(false, known.test(hint) ? hint.slice(0, 200) :
          data.action === 'verifyRegression'
            ? 'Offline replay failed. Check the exported regression and private worker setup.'
            : 'Private reproduction failed. Check testnet access, worker setup and compatibility.');
      } finally {
        this.transientWorkerBusy = false;
      }
    }
    if (data.action === 'standaloneCheck') {
      check(process.platform === 'linux' && process.arch === 'x64', 'Quickstart requires Linux x64 with Docker.');
      check(!this.transientWorkerBusy && this.workerCount() < WORKER_LIMIT, 'Wait for a free worker slot.');
      const input = data.standalone;
      check(input && typeof input.fn === 'string' && Array.isArray(input.values) &&
        input.values.every(v => typeof v === 'string') && typeof input.apply === 'boolean', 'Invalid standalone check.');
      const { artifact, bytes } = this.artifacts.getArtifactWithBytes(data.artifactId);
      const method = artifact.functions.find(fn => fn.name === input.fn);
      check(artifact.deployment.ready && !artifact.constructor.inputs.length && method &&
        method.inputs.length === input.values.length, 'Use a deployable contract with no constructor arguments and match its function signature.');
      this.transientWorkerBusy = true;
      try {
        const {checkStandalone} = await import('../backends/standalone/check.js');
        return {standalone: await checkStandalone(bytes, input.fn, input.values, input.apply)};
      } finally { this.transientWorkerBusy = false; }
    }
    if (data.action === 'inspectEscrow') {
      const { escrowInterface } = await import('./trustless-work.js');
      return { escrowInterface: await escrowInterface(data.contract) };
    }
    if (data.action === 'captureReflectorQuote') return this.captureReflectorLive();
    if (data.action === 'useSavedReflectorCapture') return this.useSavedReflectorCapture();
    if (data.action === 'getObservation') {
      const record = this.store.getObservation(String(data.id));
      check(record, 'Choose a quote saved in this project.');
      return { observation: record.body };
    }
    if (data.action === 'listObservations') return { observations: this.observations() };
    if (data.action === 'listCollections') return { collections: this.collectionsState() };
    if (data.action === 'installCollection') {
      return this.installCollection(data.collection, { replace: data.replace === true });
    }
    if (data.action === 'editCollection') {
      check(typeof data.collectionId === 'string', 'Choose an installed collection to edit.');
      return this.editCollection(data.collectionId, data.collection);
    }
    if (data.action === 'copyCollection') {
      check(typeof data.collectionId === 'string', 'Choose an installed collection to copy.');
      return this.copyCollection(data.collectionId);
    }
    if (data.action === 'removeCollection') {
      check(typeof data.collectionId === 'string', 'Choose an installed collection to remove.');
      return this.removeCollection(data.collectionId);
    }
    if (data.action === 'rollbackCollection') {
      check(typeof data.collectionId === 'string', 'Choose an installed collection to roll back.');
      return this.rollbackCollection(data.collectionId) as unknown as LabResponse;
    }
    if (data.action === 'collectionHistory') {
      check(typeof data.collectionId === 'string', 'Choose an installed collection.');
      return this.collectionHistory(data.collectionId) as unknown as LabResponse;
    }
    if (data.action === 'listVersions') return { contracts: this.versions.list() };
    if (data.action === 'migrateLegacyVersions') {
      const migrated = this.versions.migrateLegacy();
      return { ...migrated, contracts: this.versions.list() };
    }
    if (data.action === 'createContract') {
      return { contract: this.versions.create(data.contractName ?? data.name), contracts: this.versions.list() };
    }
    if (data.action === 'registerVersion') {
      const result = this.versions.registerVersion({
        contractId: data.contractId,
        contractName: data.contractName,
        label: data.label,
        artifactId: data.artifactId,
        provenance: data.provenance,
        expectedRevision: data.expectedRevision,
      });
      return { ...result, contracts: this.versions.list() };
    }
    if (data.action === 'setVersionPointer') {
      const result = this.versions.setPointer({
        contractId: data.contractId,
        pointer: data.pointer,
        versionId: data.versionId ?? null,
        expectedRevision: data.expectedRevision,
      });
      return { ...result, contracts: this.versions.list() };
    }
    if (data.action === 'archiveContract') {
      const result = this.versions.archive(data.contractId, data.archived);
      return { ...result, contracts: this.versions.list() };
    }
    if (data.action === 'removeVersion') {
      const result = this.versions.removeVersion(data.versionId);
      return { ...result, contracts: this.versions.list() };
    }
    if (data.action === 'compareAbi') {
      let comparison: ReturnType<Versions['compare']>;
      try {
        comparison = this.versions.compare({
          versionA: data.versionA,
          versionB: data.versionB,
          scenarioId: data.scenarioId,
        });
      } catch (error) {
        if (error instanceof PlaygroundError) throw error;
        throw new PlaygroundError('INVALID_COMPARISON', 422, error instanceof Error ? error.message : 'Comparison failed.', 'Choose two pinned versions.');
      }
      return { comparison };
    }
    if (data.action === 'compareVersions') {
      return { comparison: await this.compareVersions({
        contractId: data.contractId,
        versionA: data.versionA,
        versionB: data.versionB,
        scenarioId: data.scenarioId,
        alias: data.alias,
      }) };
    }
    if (data.action === 'upgradeExperiment') {
      const result = await this.upgradeExperiment({
        oldVersionId: data.oldVersionId,
        newVersionId: data.newVersionId,
        scenarioId: data.scenarioId,
        alias: data.alias,
        upgradeFn: data.upgradeFn,
        authorityActor: data.authorityActor,
        preconditionFn: data.preconditionFn,
        postconditionFn: data.postconditionFn,
        expectRejection: data.expectRejection,
        reject: data.reject === true,
        environment: data.environment,
      });
      return {
        experiment: result.experiment,
        upgrade: result.experiment,
        accepted: result.accepted,
        rejectionObserved: result.rejectionObserved,
        identityVerified: result.identityVerified,
        statePreserved: result.statePreserved,
        run: result.report,
      } as LabResponse;
    }
    if (data.action === 'validateSuite') {
      const result = this.validateSuiteDefinition(data.suite ?? data.raw);
      return { valid: result.valid, diagnostics: result.diagnostics, ...(result.suite ? { suite: result.suite } : {}) };
    }
    if (data.action === 'saveSuite') {
      const saved = this.saveSuite(data.suite ?? data.raw);
      return {
        suite: saved.suite,
        hash: saved.hash,
        diagnostics: saved.diagnostics,
        suites: this.store.listSuites(),
      };
    }
    if (data.action === 'getSuite') {
      check(typeof data.suiteId === 'string', 'Choose a suite.');
      const suite = this.store.getSuite(data.suiteId, data.revision);
      check(suite, 'Suite not found in this project.');
      return { suite, revisions: this.store.listSuiteRevisions(data.suiteId) } as LabResponse;
    }
    if (data.action === 'suiteTargets') {
      check(typeof data.suiteId === 'string', 'Choose a saved suite.');
      const suite = this.store.getSuite(data.suiteId, data.revision);
      check(suite, 'Choose a saved suite.');
      const deployments = suite.entries.map((entry) => {
        const scenario = this.store.getScenarioRevision(entry.scenario.id, entry.scenario.revision);
        check(scenario, 'Restore the missing scenario revision before choosing a build.');
        return deploymentPlans(scenario.setup).filter((plan) => !plan.testnet);
      });
      const aliases = deployments[0]?.map((plan) => plan.alias)
        .filter((alias) => deployments.every((plans) => plans.some((plan) => plan.alias === alias))) ?? [];
      const builds = this.artifacts.listArtifacts().filter((item) => item.storedBytesVerified && item.deployment.ready)
        .map(({ sha256, fileName }) => ({ sha256, fileName }));
      return { aliases, builds } as LabResponse;
    }
    if (data.action === 'listSuites') {
      return {
        suites: this.store.listSuites(),
        jobs: this.store.listSuiteJobs(typeof data.suiteId === 'string' ? data.suiteId : undefined).slice(0, 100),
      };
    }
    if (data.action === 'startSuite') {
      return this.startSuiteJob({
        suiteId: data.suiteId,
        source: data.source,
        candidate: data.candidate,
        revision: data.revision,
        cases: data.cases,
        requestId: data.requestId,
      }) as LabResponse;
    }
    if (data.action === 'jobStatus') {
      check(typeof data.jobId === 'string', 'Choose a suite job.');
      const job = this.store.getSuiteJob(String(data.jobId));
      check(job, 'Suite job not found in this project.');
      return { job, jobs: this.store.listSuiteJobs().slice(0, 100) };
    }
    if (data.action === 'cancelJob') {
      check(typeof data.jobId === 'string', 'Choose a suite job.');
      return this.cancelSuiteJob(String(data.jobId)) as LabResponse;
    }
    if (data.action === 'retryCases') {
      check(typeof data.jobId === 'string', 'Choose a suite job.');
      const result = this.retrySuiteJob(String(data.jobId), data.keys ?? data.cases, data.requestId);
      return { job: result.job, jobs: this.store.listSuiteJobs().slice(0, 100) };
    }
    if (data.action === 'suiteReport') {
      check(typeof data.jobId === 'string', 'Choose a suite job.');
      const job = this.store.getSuiteJob(String(data.jobId));
      check(job, 'Suite job not found in this project.');
      const suite = this.store.getSuite(job!.suiteId, job!.suiteRevision);
      check(suite, 'Pinned suite revision is no longer available.');
      const runs = new Map<string, LabRun>();
      for (const item of job!.cases)
        if (item.runId) {
          try {
            runs.set(item.runId, this.report(item.runId));
          } catch {
            /* missing run evidence stays visible */
          }
        }
      const report = reportFromJob({ job: job!, suite: suite!, runs, suiteHash: job.suiteHash });
      return {
        report,
        junit: serializeJUnit(report),
        text: renderTextReport(report),
      } as unknown as LabResponse;
    }
    if (data.action === 'inspectRun') {
      const run = this.report(String(data.id ?? data.runId ?? ''));
      return { inspector: buildInspector(run, typeof data.selectedStepId === 'string' ? data.selectedStepId : undefined) };
    }
    if (data.action === 'compareReports' || data.action === 'compareInspector') {
      const baseline = this.report(String(data.baselineId ?? data.id ?? ''));
      const branch = this.report(String(data.branchId ?? ''));
      return { comparison: compareReports(baseline, branch) };
    }
    if (data.action === 'exportBranch') {
      return this.exportBranch(data.checkpointId, data.name) as unknown as LabResponse;
    }
    if (data.action === 'previewBranch') {
      return this.previewBranch(data.branch) as unknown as LabResponse;
    }
    if (data.action === 'importBranch') {
      return (await this.importBranch(data.branch, {
        restore: data.restore === true,
        rebindSigners: data.rebindSigners === true,
        name: typeof data.name === 'string' ? data.name : undefined,
      })) as unknown as LabResponse;
    }
    if (data.action === 'exportDebugBundle') {
      return this.exportDebugBundle({
        runId: data.runId ?? data.id,
        fixtureId: data.fixtureId,
        mode: data.mode ?? data.bundleMode,
        name: data.name,
        suiteId: data.suiteId,
        suiteRevision: data.revision,
        suiteKey: data.suiteKey,
        statePredicates: data.statePredicates,
        includeDependencies: data.includeDependencies,
      }) as unknown as LabResponse;
    }
    if (data.action === 'previewBundle' || data.action === 'previewDebugBundle') {
      return this.previewDebugBundle(data.bundle) as unknown as LabResponse;
    }
    if (data.action === 'importBundle' || data.action === 'importDebugBundle') {
      return (await this.importDebugBundle(data.bundle)) as unknown as LabResponse;
    }
    if (data.action === 'replayBundle' || data.action === 'replayDebugBundle') {
      check(typeof data.bundleId === 'string', 'Choose an imported bundle.');
      return (await this.replayDebugBundle(String(data.bundleId), {
        rebindSigners: data.rebindSigners === true,
      })) as unknown as LabResponse;
    }
    if (data.action === 'branchBundle') {
      check(typeof data.bundleId === 'string', 'Choose an imported bundle.');
      return this.branchDebugBundle(String(data.bundleId), {
        name: data.name,
        stepEdits: data.stepEdits,
      }) as unknown as LabResponse;
    }
    if (data.action === 'listBundles' || data.action === 'listDebugBundles') {
      return {
        bundles: this.store.listDebugBundles().map((item) => ({
          ...item,
          summary: item.body && typeof item.body === 'object' && 'bundle' in item.body
            ? bundleSummary((item.body as { bundle: DebugBundleV1 }).bundle)
            : undefined,
        })),
      };
    }
    if (data.action === 'compare') {
      const baseline = this.report(String(data.baselineId ?? data.id ?? ''));
      const branch = this.report(String(data.branchId ?? ''));
      return { comparison: compareRuns(baseline, branch) };
    }
    const s = this.live.get(data.id);
    check(s, 'This session ended. Open the saved report or start a fresh worker.', 'CONFLICT');
    if (data.deployment) {
      conflict(
        runtimeDeployments(s.run).some((dep) => dep.id === data.deployment),
        'This deployment handle does not belong to the active private worker. Refresh the session.',
      );
    }
    if (s.run.scenario) {
      check(
        ['next', 'all', 'stop', 'verifyAddressCode', 'verifyCode', 'saveCheckpoint'].includes(data.action),
        'A replay can only run the saved plan. Edit a revision to change the setup.',
      );
    }
    if (data.action === 'stop') {
      if (s.busy) {
        s.cancel = true;
        return { run: s.run };
      }
      await this.finish(s, 'stopped');
      return { run: s.run };
    }
    const { run } = s;
    conflict(!s.busy && data.revision === run.revision && Date.parse(run.expires) > Date.now());
    s.busy = true;
    try {
      if (
        data.action === 'saveSnapshot' ||
        data.action === 'restoreSnapshot' ||
        data.action === 'deleteSnapshot'
      ) {
        check(run.state === 'active', 'Deploy a contract before using snapshots.');
        const snapshots = (s.snapshots ??= new Map());
        const restoring = data.action === 'restoreSnapshot';
        if (data.action === 'saveSnapshot') {
          check(snapshots.size < 4, 'Delete a snapshot first. The limit is four per worker.');
          const name = label(data.name);
          const id = randomUUID();
          const { sequence, timestamp } = await s.worker.checkpoint('save', id);
          snapshots.set(id, structuredClone(run));
          (run.snapshots ??= []).push({ id, name, sequence, timestamp, steps: run.entries.length });
          log(run, 'Saved snapshot · ' + name);
        } else {
          const point = run.snapshots?.find((x) => x.id === data.snapshotId);
          const saved = snapshots.get(data.snapshotId);
          check(point && saved, 'Choose a snapshot from this worker.');
          try {
            await s.worker.checkpoint(restoring ? 'restore' : 'delete', point.id);
          } catch (error) {
            if (restoring) await this.finish(s, 'failed');
            throw error;
          }
          if (restoring) {
            const preserved = { revision: run.revision, snapshots: run.snapshots, logs: run.logs };
            delete run.lastAdvance;
            delete run.overrides;
            delete run.error;
            Object.assign(run, structuredClone(saved), preserved);
            s.worker.restoreUploads();
            log(run, 'Restored snapshot · ' + point.name);
          } else {
            snapshots.delete(point.id);
            run.snapshots = run.snapshots!.filter((x) => x.id !== point.id);
          }
        }
        delete s.preview;
        run.revision++;
        return { run };
      }
      if (data.action === 'saveCheckpoint') {
        check(
          !['starting', 'stopping', 'failed', 'stopped', 'expired'].includes(run.state),
          'Start an active session before saving a durable checkpoint.',
        );
        const meta = await this.durableCheckpointForSession(
          s,
          String(data.name ?? `Checkpoint ${this.store.listCheckpoints().length + 1}`),
          typeof data.parentCheckpointId === 'string' ? data.parentCheckpointId : undefined,
        );
        return { run, checkpoint: meta, checkpoints: this.store.listCheckpoints() };
      }
      if (data.action === 'advance') {
        check(run.entries.length < 150, 'Start a fresh interactive session.');
        check(run.state === 'active', 'Deploy a contract before advancing the ledger.');
        const step: Step = {
          kind: 'advance',
          id: randomUUID(),
          fn: 'advance',
          actor: run.setup.deployer,
          args: [],
          ...(data.ledgers !== undefined ? { ledgers: data.ledgers } : {}),
          ...(data.seconds !== undefined ? { seconds: data.seconds } : {}),
          ...(data.targetSequence !== undefined ? { targetSequence: data.targetSequence } : {}),
          ...(data.targetTimestamp !== undefined ? { targetTimestamp: data.targetTimestamp } : {}),
        };
        this.validateClock(step);
        try {
          await this.moveClock(s, step);
        } catch (error) {
          log(run, 'Could not confirm ledger advance.');
          await this.finish(s, 'failed');
          throw error;
        }
        return { run };
      }
      if (data.action === 'reset') {
        check(!run.origin?.historyHash, 'Reopen the original dataset to restart from the recorded height.');
        check(!run.scenario, 'Replay the saved scenario on a fresh worker.');
        const hadDeployments = runtimeDeployments(run).length > 0;
        await this.finish(s, 'stopped');
        check(run.cleanup === 'Complete', 'Cleanup incomplete. Reset blocked.');
        return this.start(data.requestId, run.setup, hadDeployments);
      }
      if (data.action === 'deploy') {
        conflict(['ready', 'active'].includes(run.state));
        try {
          await this.deploy(s);
        } catch (err) {
          const classified = classifyRuntimeError(err, {});
          run.error = classified.message;
          run.entries.push({
            step: { id: 'deploy', kind: 'apply', actor: run.setup.deployer, fn: 'deployment', args: [] },
            at: now(),
            duration: 0,
            error: run.error,
            errorInfo: classified.info,
          });
          log(run, run.error);
          await this.finish(s, 'failed');
        }
        return { run };
      }
      if (data.action === 'addDeployment') {
        conflict(['ready', 'active'].includes(run.state));
        const plan = this.normalizePlans([data.deploymentPlan])[0]!;
        check(
          !runtimeDeployments(run).some((d) => d.alias === plan.alias),
          'Choose a unique deployment alias.',
        );
        const plans = [...deploymentPlans(run.setup), plan];
        const first = plans[0]!;
        const updatedSetup: Setup = {
          ...run.setup,
          deployments: plans,
          artifactId: first.artifactId,
          file: first.file,
          deployer: first.deployer,
          constructorArgs: first.constructorArgs,
        };
        validateDeploymentPlan(updatedSetup, (id) => this.artifacts.getArtifact(id));
        run.setup = updatedSetup;
        run.revision++;
        try {
          await this.deploy(s);
        } catch (err) {
          const classified = classifyRuntimeError(err, {});
          run.error = classified.message;
          log(run, run.error);
          await this.finish(s, 'failed');
        }
        return { run };
      }
      if (data.action === 'verifyAddressCode') {
        check(run.state === 'active', 'Deploy a contract before verifying code identity.');
        const contract = data.contract;
        check(
          typeof contract === 'string' && /^C[A-Z0-9]{55}$/.test(contract),
          'Enter a valid contract address.',
        );
        const observed = await s.worker.verifyAddressCode(contract);
        log(run, `Address code identity · ${contract} · ${observed ?? 'unavailable'}`);
        this.store.write(run);
        return { run, verification: { contract, observed } };
      }
      if (data.action === 'verifyCode') {
        check(run.state === 'active', 'Deploy a contract before verifying its code identity.');
        const alias =
          data.alias ??
          runtimeDeployments(run).find((dep) => dep.id === data.deployment)?.alias ??
          defaultDeploymentAlias(run.setup);
        const verification = await s.worker.verifyCodeIdentity(alias);
        log(
          run,
          `Code identity ${verification.matches ? 'verified' : 'changed'} · ${alias} · ${verification.observed ?? 'unavailable'}`,
        );
        this.store.write(run);
        return { run, verification };
      }
      if (data.action === 'next' || data.action === 'all') {
        conflict(run.scenario && run.state === 'active' && run.deployment?.id);
        await this.advance(s, data.action === 'all');
        return { run };
      }
      if (data.action === 'assetBalances') {
        check(run.state === 'active', 'Deploy contracts before inspecting assets.');
        const asset = data.contract ?? validateOverrideRequest(data.override, {
          actors: run.setup.environment.actors, contracts: [], signed: !!run.setup.environment.signed,
        });
        if (typeof asset !== 'string' && asset.kind !== 'classic-credit') throw Error('Select a token or credit line.');
        return {assetBalances: await s.worker.assetBalances(asset)};
      }
      if (data.action === 'storageView') {
        check(run.state==='active','Deploy contracts before inspecting storage.');
        return await s.worker.inspectStorage(runtimeDeployments(run).map(d=>d.contract));
      }
      if (data.action==='encodeStorage') return {storageValueXdr:encodeStorageInput(data.override)};
      if (data.action === 'lifetimes') {
        check(run.state === 'active', 'Deploy a contract before inspecting entry lifetimes.');
        return {lifetimes: await s.worker.lifetimes()};
      }
      if (data.action === 'readBalances') {
        check(run.state === 'active' || run.state === 'ready', 'Start a worker before reading balances.');
        return { balances: await s.worker.actorBalances() };
      }
      if (data.action === 'previewOverride') {
        check(!run.scenario, 'Overrides are available in interactive private sessions.');
        check(run.entries.length < 150, 'Start a fresh interactive session.');
        check((run.overrides?.length ?? 0) < 100, 'Start a fresh branch before adding more overrides.');
        const request = validateOverrideRequest(data.override, {
          actors: run.setup.environment.actors,
          contracts: runtimeDeployments(run).map((dep) => dep.contract),
          signed: !!run.setup.environment.signed,
        });
        const preview = await s.worker.previewOverride(request, true);
        const token = randomUUID();
        const proposed = describeOverride(request);
        s.overridePreview = {
          token,
          request,
          oldValue: preview.oldValue,
          ttl: preview.ttl,
          detail: preview.detail,
          revision: run.revision,
        };
        delete s.preview;
        return {
          run,
          overridePreview: {
            token,
            revision: run.revision,
            oldValue: preview.oldValue,
            ttl: preview.ttl,
            detail: preview.detail,
            proposed,
          },
        };
      }
      if (data.action === 'applyOverride') {
        check(!run.scenario, 'Overrides are available in interactive private sessions.');
        const pending = s.overridePreview;
        conflict(
          pending && pending.token === data.token && pending.revision === run.revision,
          'Preview the override against the current revision before applying it.',
        );
        delete s.overridePreview;
        delete s.preview;
        const restorePoint = await this.durableCheckpointForSession(
          s,
          'Before override · ' + describeOverride(pending!.request).target.slice(0, 48),
        );
        try {
          const request = pending!.request;
          let lifetimeKey: string | undefined;
          if (request.kind === 'lifetime') {
            const listing = await s.worker.lifetimes();
            const row = listing.entries.find(item => item.id === request.entryId);
            if (row?.truncated) {
              const source = this.store.getCheckpoint(restorePoint.id)?.body.worker as { entries?: {key:string}[] };
              lifetimeKey = source?.entries?.find(e => sha256Hex(Buffer.from(e.key, 'base64')) === request.entryId)?.key;
            } else lifetimeKey = row?.key;
          }
          const step = recordOverride(request, run, runtimeDeployments(run), lifetimeKey);
          resolveOverride(step, run.setup, runtimeDeployments(run), run.clock?.sequence);
          const {op} = await this.applyStateStep(s, step, request, restorePoint.id);
          return { run, override: op, restorePoint };
        } catch (error) {
          const classified = classifyRuntimeError(error, {});
          run.revision++;
          log(run, 'Override failed · ' + classified.message);
          throw new PlaygroundError(
            classified.info.code ?? 'OVERRIDE_FAILED',
            422,
            classified.message,
            `The pre-override restore point ${restorePoint.id} is saved. Inspect state before retrying.`,
          );
        }
      }
      check(!run.scenario && run.entries.length < 150, 'Start a fresh interactive session.');
      const preview = s.preview;
      delete s.preview;
      if (data.action === 'apply') {
        check(!data.step, 'This action accepts only the one-use preview. Simulate changed inputs first.');
        check(
          preview && preview.token === data.token && preview.revision === run.revision,
          'Simulate again before confirming this write.',
          'CONFLICT',
        );
        const target = runtimeDeployments(run).find((dep) => dep.alias === preview.entry.deployment);
        conflict(
          target && target.id === data.deployment,
          'Preview belongs to a different deployment. Simulate again.',
        );
        await this.execute(s, { ...preview.step, id: randomUUID(), kind: 'apply' }, preview.entry);
        return { run };
      }
      check(data.action === 'simulate' || data.action === 'read', 'Unsupported action.');
      const step: Step = {
        kind: data.action,
        actor: data.step?.actor,
        fn: data.step?.fn,
        args: data.step?.args,
        registerChild: data.step?.registerChild,
        expectedCode: data.step?.expectedCode,
        id: randomUUID(),
        ...(data.step?.deployment ? { deployment: data.step.deployment } : {}),
        ...(data.step?.signers !== undefined ? { signers: data.step.signers } : {}),
        ...(data.step?.walletAuth !== undefined ? { walletAuth: data.step.walletAuth } : {}),
        ...(data.step?.authActors !== undefined ? { authActors: data.step.authActors } : {}),
        ...(data.step?.omitSignature !== undefined ? { omitSignature: data.step.omitSignature } : {}),
        ...(data.step?.expectFailure !== undefined ? { expectFailure: data.step.expectFailure } : {}),
        ...(data.step?.expectError !== undefined ? { expectError: data.step.expectError } : {}),
      };
      if (data.deployment) {
        const alias = step.deployment ?? defaultDeploymentAlias(run.setup);
        conflict(
          runtimeDeployments(run).some((dep) => dep.alias === alias && dep.id === data.deployment),
          'The deployment handle does not match the selected contract.',
        );
      }
      const entry = await this.execute(s, step);
      if (data.action === 'simulate' && !entry.error && !entry.rejected && entry.result) {
        s.preview = structuredClone({ step: entry.step, token: randomUUID(), revision: run.revision, entry });
      }
      return { run, preview: (s.preview as Session['preview'])?.token };
    } finally {
      await this.unlock(s);
    }
  }
}
