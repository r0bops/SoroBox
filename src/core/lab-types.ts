// JSON only. Never serialize worker objects or keypairs into a report.
export type Typed = { type: string; value: unknown };
export type Reference = { ref: string } | { deploymentRef: string } | { actorRef: string };
export type Argument = Typed | Reference;
export type Actor = { name: string; address: string; xlm: string; role?: string };
export type Environment = { signed?: boolean; id: string; name: string; actors: Actor[] };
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
  environment: Environment;
  artifactId: string;
  file: string;
  deployer: string;
  constructorArgs: Argument[];
  deployments?: DeploymentPlan[];
  installations?: string[];
};
export type Call = { fn: string; actor: string; args: Argument[]; deployment?: string };
export type ExpectedError = {
  domain?: 'contract' | 'host' | 'authorization' | 'any';
  code?: number;
  name?: string;
};
export type Step = Call & {
  id: string;
  kind: 'read' | 'simulate' | 'apply' | 'assert' | 'advance';
  ledgers?: number;
  seconds?: number;
  expected?: Argument;
  compare?: 'eq' | 'gte' | 'lte' | 'gt' | 'lt';
  expectFailure?: boolean;
  omitSignature?: boolean;
  expectError?: ExpectedError;
  registerChild?: { alias: string; artifactId: string };
  expectedCode?: string;
};
export type Scenario = {
  id: string;
  version: number;
  name: string;
  setup: Setup;
  steps: Step[];
  metadata?: Record<string, unknown>;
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
  };
  expectedErrorMatched?: { code?: number; name?: string };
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
  entries: Entry[];
  logs: string[];
  error?: string;
  cleanup?: string;
};
export type Summary = Pick<LabRun, 'id' | 'name' | 'state' | 'started'>;
export type LabState = {
  environments: Environment[];
  scenarios: Scenario[];
  history: Summary[];
  archives?: { index: number; name: string; started: string; state: string }[];
  live: LabRun[];
  warning?: string;
  profiles?: Array<{ id: string; protocol: number; status: string; reason?: string }>;
};
export type LabResponse = {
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
};
