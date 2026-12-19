import { randomBytes, randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { StrKey } from '@stellar/stellar-sdk';
import { projectIdPattern, type PlaygroundProject } from './project-file.js';
import { PlaygroundError } from './playground-errors.js';
import { LabStore } from './lab-store.js';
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
import { PROTOCOL_PROFILES } from './protocol-profiles.js';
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
} from './lab-types.js';

interface Session {
  snapshots?: Map<string, LabRun>;
  run: LabRun;
  worker: LabWorker;
  busy: boolean;
  cancel: boolean;
  preview?: { token: string; step: Step; revision: number; entry: Entry };
}
interface Command {
  resource: 'artifact' | 'environment' | 'scenario' | 'run';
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
  scenario: Scenario;
  version: number;
  step: Step;
  all: boolean;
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

export class Lab {
  readonly csrf = randomUUID();
  private store: LabStore;
  private live = new Map<string, Session>();
  private seen = new Set<string>();
  private timer: NodeJS.Timeout;
  private warning?: string;
  private recovery: Promise<void>;
  private closing = false;
  constructor(
    private artifacts: PlaygroundStore,
    private workerCount = () => this.live.size,
    // Standalone test stores stay isolated. Projects enables discovery once
    // for the service root, including a custom SOROBOX_PLAYGROUND_DATA.
    discoverOrphans = resolve(artifacts.dataDir) === resolve('artifacts/playground'),
  ) {
    this.store = new LabStore(artifacts.dataDir);
    this.recovery = this.recover(discoverOrphans);
    this.timer = setInterval(() => void this.expire(), 5000);
    this.timer.unref();
  }
  get liveCount() {
    return this.live.size;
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
    for (const s of this.live.values()) s.cancel = true;
    while ([...this.live.values()].some((s) => s.busy))
      await new Promise((resolve) => setTimeout(resolve, 100));
    for (const s of this.live.values()) await this.finish(s, 'interrupted');
    this.store.close();
  }
  snapshot(): LabState {
    return {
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
    };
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
      for (const step of run.scenario.steps.slice(run.entries.length))
        run.entries.push({ step, at: now(), duration: 0, skipped: true });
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
    const setup: Setup = {
      environment: env,
      installations: data.installations,
      artifactId: first.artifactId,
      file: first.file,
      deployer: first.deployer,
      constructorArgs: first.constructorArgs,
      deployments,
    };
    validateDeploymentPlan(setup, (id) => this.artifacts.getArtifact(id));
    return setup;
  }
  private storedSetup(setup: Setup): Setup {
    const env = setup.environment;
    const plans = deploymentPlans(setup).map((plan) => ({
      ...plan,
      file: plan.file || setup.file || 'contract.wasm',
    }));
    const first = plans[0]!;
    return {
      installations: setup.installations,
      environment: env,
      artifactId: first.artifactId,
      file: first.file,
      deployer: first.deployer,
      constructorArgs: first.constructorArgs,
      deployments: plans,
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
      data,
      snapshot?.id === data.environmentId && !data.refreshEnvironment ? snapshot : undefined,
    );
    if (data.reviewedEnvironment)
      conflict(
        JSON.stringify(data.reviewedEnvironment) === JSON.stringify(setup.environment),
        'Environment changed during review. Reload before saving.',
      );
    return this.persistScenario(draft, setup, old?.id ?? randomUUID(), (old?.version ?? 0) + 1);
  }
  private validateClock(step: Step) {
    check(
      Number.isSafeInteger(step.ledgers) && step.ledgers! >= 1 && step.ledgers! <= 1000000,
      'Choose 1 to 1,000,000 ledgers.',
    );
    check(
      Number.isSafeInteger(step.seconds) && step.seconds! >= 1 && step.seconds! <= 31536000,
      'Choose 1 to 31,536,000 seconds.',
    );
    check(
      step.fn === 'advance' &&
        Array.isArray(step.args) &&
        !step.args.length &&
        Object.keys(step).every((k) =>
          ['actor', 'kind', 'fn', 'id', 'args', 'ledgers', 'seconds'].includes(k),
        ),
      'Invalid ledger step.',
    );
  }
  private async moveClock(s: Session, step: Step) {
    this.validateClock(step);
    const { run } = s;
    delete s.preview;
    run.revision++;
    const start = Date.now();
    const clock = await s.worker.advance(step.ledgers!, step.seconds!);
    const entry: Entry = { step, at: now(), duration: Date.now() - start };
    run.entries.push(entry);
    run.lastAdvance = { ...clock, afterEntries: run.entries.length };
    log(
      run,
      'Advanced ' +
        step.ledgers +
        ' ledgers and ' +
        step.seconds +
        ' seconds · Ledger ' +
        clock.sequence +
        ' · Unix time ' +
        clock.timestamp,
    );
    return entry;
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
  private persistScenario(draft: Scenario, setup: Setup, id: string, version: number) {
    this.validateSteps(draft.steps, setup);
    const scenario: Scenario = {
      name: label(draft.name),
      id,
      version,
      steps: draft.steps,
      setup,
      ...(draft.metadata ? { metadata: draft.metadata } : {}),
    };
    this.store.save('scenario', scenario);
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
      this.store.save('environment', this.importEnvironment(env));
    }
    for (const draft of project.scenarios.slice().reverse()) {
      unique(draft.id);
      check(Number.isSafeInteger(draft.version) && draft.version > 0, 'Invalid scenario revision.');
      check(Buffer.byteLength(JSON.stringify(draft)) <= 256 * 1024, 'The saved scenario is too large.');
      this.persistScenario(draft, this.importSetup(draft.setup), draft.id, draft.version);
    }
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
    check(this.store.config('environment', env.id), 'Missing saved environment for this setup.');
    return this.plan({ ...raw, environmentId: env.id }, env);
  }
  // Reports are untrusted evidence. Only offer a draft if the recorded calls
  // pass the same validation as a new scenario. Never execute these on import.
  archiveDraft(report: LabRun) {
    try {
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
  private async start(
    launchId: string,
    inputSetup: Setup,
    deploy: boolean,
    scenario?: Scenario,
    all = false,
  ): Promise<LabResponse> {
    check(
      this.workerCount() < 4,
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
      authorizationMode: setup.environment.signed ? 'verified-signatures' : 'trusted-local',
      entries: [],
      logs: [],
    };
    const s: Session = { run, worker: new LabWorker(run, this.artifacts), busy: true, cancel: false };
    this.live.set(run.id, s);
    log(
      run,
      setup.environment.signed
        ? 'Starting a fresh worker with temporary actor signatures and enforced authorization'
        : 'Starting a fresh Soroban Fork worker · trusted local authorization (signatures not verified)',
    );
    this.store.write(run);
    try {
      await s.worker.start();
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
      if (deploy && !s.cancel) await this.deploy(s);
      if (all && scenario && !s.cancel) await this.advance(s, true);
    } catch (err) {
      const classified = classifyRuntimeError(err, {});
      run.error = classified.message;
      run.entries.push({
        step: { id: 'deploy', kind: 'apply', actor: setup.deployer, fn: 'deployment', args: [] },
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
  private async execute(s: Session, step: Step, priorPreview?: Entry) {
    const { run } = s;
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
      } else {
        try {
          await s.worker.simulate(artifact, entry, args);
        } catch (error) {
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
    do {
      if (s.cancel) return;
      const step = steps[run.entries.length]!;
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
        await this.finish(s, 'failed');
        return;
      }
      if (s.cancel) return;
      if (run.entries.length === steps.length) {
        await this.finish(s, 'passed');
        return;
      }
    } while (all);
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
          ['artifact', 'environment', 'scenario', 'run'].includes(resource),
        'Invalid resource.',
      );
      if (resource === 'run') {
        check(
          !this.live.has(id) && this.store.remove('run', id),
          'Only completed runs with successful cleanup can be deleted.',
        );
      } else {
        if (resource === 'scenario') {
          const saved = this.store.config<Scenario>('scenario', id);
          conflict(saved && data.version === saved.version, 'Scenario changed. Refresh before deleting.');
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
      this.store.save('environment', saved);
      return { environment: saved };
    }
    if (data.action === 'scenario') return this.saveScenario(data);
    if (data.action === 'start') return this.start(data.requestId, this.plan(data), false);
    if (data.action === 'replay') {
      const scenario = this.store.config<Scenario>('scenario', data.id);
      check(scenario && scenario.version === data.version, 'Scenario changed. Refresh the plan.');
      const setup = this.storedSetup(scenario.setup);
      return this.start(data.requestId, setup, true, { ...scenario, setup }, data.all === true);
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
        ['next', 'all', 'stop', 'verifyAddressCode', 'verifyCode'].includes(data.action),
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
      if (data.action === 'advance') {
        check(run.entries.length < 150, 'Start a fresh interactive session.');
        check(run.state === 'active', 'Deploy a contract before advancing the ledger.');
        const step: Step = {
          kind: 'advance',
          id: randomUUID(),
          fn: 'advance',
          actor: run.setup.deployer,
          args: [],
          ledgers: data.ledgers,
          seconds: data.seconds,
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
