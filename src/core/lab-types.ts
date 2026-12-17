// JSON only. Never serialize worker objects or keypairs into a report.
export type Typed = { type: string; value: string | boolean };
export type Argument = Typed | { ref: string };
export type Actor = { name: string; address: string; xlm: string };
export type Environment = { id: string; name: string; actors: Actor[] };
export type Setup = {
  environment: Environment;
  artifactId: string;
  file: string;
  deployer: string;
  constructorArgs: Typed[];
};
export type Call = { fn: string; actor: string; args: Argument[] };
export type Step = Call & {
  id: string;
  kind: 'read' | 'simulate' | 'apply' | 'assert';
  expected?: Argument;
  compare?: 'eq' | 'gte' | 'lte' | 'gt' | 'lt';
  expectFailure?: boolean;
};
export type Scenario = { id: string; version: number; name: string; setup: Setup; steps: Step[] };
export type Entry = {
  step: Step;
  pending?: boolean;
  at: string;
  duration: number;
  args?: Typed[];
  result?: Typed;
  error?: string;
  skipped?: boolean;
  simulation?: {
    fee: string | null;
    ledger: number | null;
    auth: number;
    diagnostics: number | null;
    result?: Typed;
  };
  receipt?: { hash: string; ledger: number | null; status: string };
  expected?: Typed;
  rejected?: boolean;
};
export type Deployment = {
  id: string;
  contract: string;
  upload: string;
  deploy: string;
  ledger: number | null;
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
  protocol?: number;
  worker?: string;
  backend?: string;
  ledger?: number;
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
  live: LabRun[];
  warning?: string;
};
export type LabResponse = { run?: LabRun; preview?: string; environment?: Environment; scenario?: Scenario };
