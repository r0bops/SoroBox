// JSON only. Never serialize worker objects or keypairs into a report.
export type Typed = { type: string; value: unknown };
export type Reference = { ref: string } | { deploymentRef: string } | { actorRef: string };
export type Argument = Typed | Reference;
export type Actor = { name: string; address: string; xlm: string; role?: string };
export type EnvironmentRecipe = {
  version: 1;
  deployments: DeploymentPlan[];
  installations?: string[];
  faults?: import('./faults.js').FaultRule[];
  initialSteps: Step[];
  oracle?: { price: string; ledger: number; timestamp: string; contract: string };
};
export type Environment = {
  recipe?: EnvironmentRecipe;
  signerPolicy?: { sourceWeight: number; threshold: number; cosigners: { name: string; weight: number }[] };
  cosigned?: boolean;
  signed?: boolean;
  id: string;
  name: string;
  actors: Actor[];
};
export type DeploymentPlan = {
  testnet?: string;
  alias: string;
  artifactId: string;
  file: string;
  deployer: string;
  constructorArgs: Argument[];
  dependsOn?: string[];
};
export type Setup = {
  initialSteps?: Step[];
  environment: Environment;
  artifactId: string;
  file: string;
  deployer: string;
  constructorArgs: Argument[];
  deployments?: DeploymentPlan[];
  installations?: string[];
  faults?: import('./faults.js').FaultRule[];
};
export type Call = { fn: string; actor: string; args: Argument[]; deployment?: string };
export type ExpectedError = {
  domain?: 'contract' | 'host' | 'authorization' | 'any';
  code?: number;
  name?: string;
};
export type Step = Call & {
  id: string;
  kind: 'read' | 'simulate' | 'apply' | 'assert' | 'advance' | 'override';
  signers?: string[];
  authActors?: string[];
  walletAuth?: { alias: string; delegates?: string[]; wrongChallenge?: true };
  override?: {
    request: import('./override-types.js').OverrideRequest;
    bindings?: Record<string, { actorRef: string } | { deploymentRef: string }>;
    lifetimeKey?: string;
    liveFor?: number;
  };
  ledgers?: number;
  seconds?: number;
  expected?: Argument;
  compare?: 'eq' | 'gte' | 'lte' | 'gt' | 'lt';
  expectFailure?: boolean;
  omitSignature?: boolean;
  expectError?: ExpectedError;
  registerChild?: { alias: string; artifactId: string };
  expectedCode?: string;
  targetSequence?: number;
  targetTimestamp?: string;
};
export type Scenario = {
  id: string;
  version: number;
  name: string;
  setup: Setup;
  steps: Step[];
  metadata?: Record<string, unknown>;
  requiredCapabilities?: string[];
  /** Derived suite-case teardown steps; never persisted on saved scenarios. */
  teardown?: Step[];
};
export type RunMode =
  | 'live-lazy-reads'
  | 'captured-observations'
  | 'verified-historical-state'
  | 'private-overlay'
  | 'restorable-checkpoint'
  | 'saved-run-report';
export type RunOrigin = {
  historyHash?: string;
  headerHash?: string;
  mode: RunMode;
  source: string;
  network?: string;
  fixtureId?: string;
  fixtureHash?: string;
  ledger?: number | null;
  capturedAt?: string;
  mixedLedger?: boolean;
  liveSourceReachable: boolean;
};
export type CheckpointMeta = {
  id: string;
  name: string;
  createdAt: string;
  sizeBytes: number;
  schemaVersion: number;
  sequence: number;
  timestamp: string;
  steps: number;
  parentCheckpointId?: string;
  contentHash: string;
  signed: boolean;
  protocol: number;
  networkPassphrase: string;
  runId: string;
  mode: 'durable-checkpoint';
  uncachedReadsReachable: boolean;
};
export type BranchMeta = {
  parentRunId?: string;
  parentCheckpointId?: string;
  forkedAt?: string;
  rebound?: boolean;
  note?: string;
};
export type OverrideRecord = {
  id: string;
  kind: string;
  provenance: 'local-only';
  target: string;
  durability?: string;
  keyXdr?: string;
  actor?: string;
  address?: string;
  tokenKind?: 'sep41' | 'sac';
  oldValue: string;
  proposedValue: string;
  liveUntilLedgerSeq?: number | null;
  createdAt: string;
  revisionBefore: number;
  revisionAfter: number;
  restorePointId?: string;
  status: 'applied';
  note: string;
};
export type ErrorInfo = {
  domain:
    | 'input'
    | 'unsupported_signature'
    | 'missing_dependency'
    | 'protocol_mismatch'
    | 'transport'
    | 'worker'
    | 'contract'
    | 'host'
    | 'authorization'
    | 'assertion'
    | 'unknown_write'
    | 'conflict';
  code?: string;
  message: string;
  contractCode?: number;
  contractError?: string;
  next?: string;
};
export type SimulationEvidence = {
  fee: string | null;
  ledger: number | null;
  auth: number;
  diagnostics: number | null;
  result?: Typed;
  events?: number | null;
  authEntries?: string[];
  resources?: {
    instructions?: string;
    readBytes?: string;
    writeBytes?: string;
    cpuInsns?: string;
    memBytes?: string;
  };
};
export type ReceiptEvidence = {
  hash: string;
  ledger: number | null;
  status: string;
  createdAt?: string | null;
  appliedChanges?: number | null;
  resultXdrPresent?: boolean;
  resultMetaXdrPresent?: boolean;
};
export type DebugRecord = { label: string; decoded: string; raw?: string };
export type StorageChange = { key: string; before: string; after: string };
export type Entry = {
  storage?: StorageChange[];
  debug?: DebugRecord[];
  step: Step;
  pending?: boolean;
  at: string;
  duration: number;
  args?: Typed[];
  result?: Typed;
  error?: string;
  errorInfo?: ErrorInfo;
  skipped?: boolean;
  simulation?: SimulationEvidence;
  receipt?: ReceiptEvidence;
  expected?: Typed;
  rejected?: boolean;
  deployment?: string;
  artifactSha256?: string;
  codeIdentity?: string;
  evidence?: {
    backend?: string;
    protocol?: number;
    setupVersion?: number;
    target?: string;
    resolvedArgs?: Typed[];
    cleanup?: string;
    trace?: 'provided' | 'unavailable';
    traceReason?: string;
    eventStreamSha256?: string;
    frames?: HostFrame[];
    signerWeight?: { selected: string[]; total: number; threshold: number };
    notes?: string[];
  };
  expectedErrorMatched?: { code?: number; name?: string };
  clock?: {
    requested: {
      ledgers: number;
      seconds: number;
      targetSequence?: number;
      targetTimestamp?: string;
    };
    before: { sequence: number; timestamp: string };
    after: { sequence: number; timestamp: string };
  };
};
export type Deployment = {
  testnet?: string;
  id: string;
  alias: string;
  contract: string;
  upload: string;
  deploy: string;
  ledger: number | null;
  artifactId?: string;
  artifactSha256?: string;
  verifiedCodeSha256?: string;
  deployer?: string;
  salt?: string;
  dependsOn?: string[];
  uploadReceipt?: { hash: string; ledger: number | null; status: string } | null;
  history?: Array<{
    artifactSha256: string;
    contract: string;
    replacedAt: string;
    receipt?: string;
    refreshedArtifactId?: string;
  }>;
  currentArtifactId?: string;
  parent?: string;
};
export type LabRun = {
  id: string;
  launchId: string;
  revision: number;
  name: string;
  state:
    | 'starting'
    | 'ready'
    | 'deploying'
    | 'active'
    | 'stopping'
    | 'stopped'
    | 'expired'
    | 'failed'
    | 'passed'
    | 'interrupted';
  busy?: boolean;
  started: string;
  expires: string;
  finished?: string;
  setup: Setup;
  scenario?: Scenario;
  deployment?: Deployment;
  deployments?: Deployment[];
  uploads?: Record<string, { hash: string; ledger: number | null; status: string }>;
  protocol?: number;
  worker?: string;
  backend?: string;
  ledger?: number;
  snapshots?: { id: string; name: string; sequence: number; timestamp: string; steps: number }[];
  lastAdvance?: { sequence: number; timestamp: string; afterEntries: number };
  authorizationMode?: string;
  stateMode?: RunMode;
  origin?: RunOrigin;
  branch?: BranchMeta;
  overrides?: OverrideRecord[];
  transport?: {
    mode: 'live-relay' | 'offline-fixture';
    upstreamAttempts: number;
    matched?: number;
    misses?: number;
    denied?: number;
    lastMiss?: { code: string; method: string; key?: string; message: string; next: string };
  };
  initialClock?: { sequence: number; timestamp: string };
  clock?: { sequence: number; timestamp: string };
  faults?: unknown;
  capabilities?: import('./capabilities.js').CapabilityMatrix;
  entries: Entry[];
  logs: string[];
  error?: string;
  cleanup?: string;
};
export type Summary = Pick<LabRun, 'id' | 'name' | 'state' | 'started'>;
export type LabState = {
  workers?: { used: number; limit: number };
  environments: Environment[];
  scenarios: Scenario[];
  history: Summary[];
  archives?: { index: number; name: string; started: string; state: string }[];
  live: LabRun[];
  warning?: string;
  profiles?: Array<{ id: string; protocol: number; status: string; reason?: string }>;
  checkpoints?: CheckpointMeta[];
  fixtures?: Array<{ id: string; hash: string; name: string; created: string; observations: number }>;
  capabilities?: import('./capabilities.js').CapabilityMatrix;
  collections?: {
    bundled: import('./collection-types.js').CollectionDefinition[];
    installed: import('./collection-types.js').InstalledCollection[];
  };
  observations?: Array<{ id: string; kind: string; hash: string; observedAt: string }>;
  contracts?: unknown[];
  versions?: unknown[];
  suites?: Array<{ suite: unknown; hash: string; updated: string }>;
  suiteJobs?: unknown[];
  admissionProfiles?: import('./admission.js').AdmissionProfile[];
  backends?: Array<{ id: string; label: string; qualified: boolean; reason: string; next?: string }>;
  connectedArchive?: unknown;
};
export type StorageValue = { type: string; display: string; xdr: string };
export type StorageRow = {
  contract: string;
  key: StorageValue;
  value: StorageValue;
  durability: 'instance' | 'temporary' | 'persistent';
  liveUntil: number;
};
export type LedgerLifetimes = {
  sequence: number;
  maxLiveUntil: number;
  entries: Array<{
    id: string;
    kind: 'code' | 'instance' | 'persistent' | 'temporary';
    key: string;
    truncated: boolean;
    liveUntil: number;
    archived: boolean;
  }>;
};
export type LabResponse = {
  regression?: unknown;
  standalone?: {
    backend: string; imageDigest: string; hostProtocol: number; ledger: number; sha256: string; fn: string;
    deployed: {contractId:string; receipt:string}; simulation: {resultXdr:string; fee:string};
    submission?: {receipt:string; status:string};
  };
  escrowInterface?: {
    contract: string; digest: string; ledger: number; writesEnabled: false; missing: string[];
    functions: Array<{ name: string; inputs: string[]; signatureHash: string }>;
  };
  lifetimes?: LedgerLifetimes;
  assetBalances?: Array<{
    actor: string;
    balance: string | null;
    symbol: string;
    decimals: number;
    limit?: string;
    authorized?: boolean;
  }>;
  storageRows?: StorageRow[];
  storageValueXdr?: string;
  omittedKeys?: number;
  balances?: Array<{ address: string; stroops: string | null }>;
  imported?: { contract: string; artifactId: string; ledger: number; digest: string };
  cleaned?: number;
  run?: LabRun;
  preview?: string;
  environment?: Environment;
  scenario?: Scenario;
  deployments?: Deployment[];
  verification?: {
    contract: string;
    expected?: string;
    observed: string | null;
    matches?: boolean;
  };
  fixture?: unknown;
  inspection?: unknown;
  fixtureSummary?: { id: string; hash: string; name: string; created: string; observations: number };
  checkpoint?: CheckpointMeta;
  checkpoints?: CheckpointMeta[];
  overridePreview?: {
    token: string;
    revision: number;
    oldValue: string;
    ttl: number | null;
    detail: string;
    proposed: { target: string; proposed: string; units: string; durability: string };
  };
  override?: OverrideRecord;
  restorePoint?: CheckpointMeta;
  comparison?: unknown;
  collection?: import('./collection-types.js').InstalledCollection;
  status?: string;
  diff?: unknown;
  collections?: {
    bundled: import('./collection-types.js').CollectionDefinition[];
    installed: import('./collection-types.js').InstalledCollection[];
  };
  observations?: Array<{ id: string; kind: string; hash: string; observedAt: string }>;
  saved?: unknown;
  recorded?: unknown;
  observation?: unknown;
  contracts?: unknown;
  contract?: unknown;
  version?: unknown;
  suite?: unknown;
  suites?: unknown;
  revisions?: unknown;
  hash?: string;
  diagnostics?: unknown;
  valid?: boolean;
  job?: unknown;
  jobs?: unknown;
  inspector?: unknown;
  branch?: unknown;
  branchPreview?: unknown;
  branchPreviewResult?: unknown;
  experiment?: unknown;
  bundle?: unknown;
  bundles?: unknown;
  bundlePreview?: unknown;
  encoded?: string;
  bundleRecord?: unknown;
  bundleImport?: unknown;
  replay?: unknown;
  report?: unknown;
  junit?: string;
  text?: string;
  history?: unknown;
  derived?: boolean;
  upgrade?: unknown;
};

export interface HostFrame {
  id: string;
  parentId?: string;
  label: string;
  depth: number;
}
