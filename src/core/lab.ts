import { randomBytes, randomUUID } from 'node:crypto';
import { RpcError } from './errors.js';
import { PlaygroundError } from './playground-errors.js';
import { LabStore } from './lab-store.js';
import { LabWorker, reconcile } from './lab-worker.js';
import { check, environment, label, matches, resolveValue, validateStep, verifySetup } from './lab-values.js';
import type { PlaygroundStore } from './playground-store.js';
import type {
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
  run: LabRun;
  worker: LabWorker;
  busy: boolean;
  cancel: boolean;
  preview?: { token: string; step: Step; revision: number; entry: Entry };
}
interface Command {
  action: string;
  requestId: string;
  id: string;
  revision: number;
  deployment: string;
  token: string;
  environment: Environment;
  environmentId: string;
  artifactId: string;
  deployer: string;
  constructorArgs: Typed[];
  scenario: Scenario;
  version: number;
  step: Step;
  all: boolean;
}

const now = () => new Date().toISOString();
const expiry = () => new Date(Date.now() + 900000).toISOString();
const conflict = (ok: unknown) => check(ok, 'This session changed. Refresh before trying again.', 'CONFLICT');
function log(run: LabRun, text: string) {
  run.logs.push(now() + ' · ' + text);
  if (run.logs.length > 150) run.logs.shift();
}
function failure(err: unknown, fallback: string) {
  if (err instanceof PlaygroundError) return err.message;
  if (err instanceof RpcError) {
    const code = err.message.match(/Error\([A-Za-z]+,\s*#?\w+\)/)?.[0];
    return (
      'Private call failed' + (code ? ' · ' + code : '') + '. Check the arguments and contract conditions.'
    );
  }
  return fallback;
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
  constructor(private artifacts: PlaygroundStore) {
    this.store = new LabStore(artifacts.dataDir);
    this.recovery = this.recover();
    this.timer = setInterval(() => void this.expire(), 5000);
    this.timer.unref();
  }
  private async recover() {
    for (const run of this.store.abandoned()) {
      if (!run.finished) {
        const last = run.entries.at(-1);
        if (last?.pending) {
          delete last.pending;
          last.error = 'Service interrupted. Outcome unconfirmed. Check the last receipt before retrying.';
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
  private plan(data: Command): Setup {
    check(typeof data.environmentId === 'string', 'Select a saved environment.');
    const env = this.store.config<Environment>('environment', data.environmentId);
    check(env, 'Save an environment first.');
    const artifact = this.artifacts.getArtifact(data.artifactId);
    const setup = {
      environment: env,
      artifactId: artifact.id,
      file: artifact.fileName,
      deployer: data.deployer,
      constructorArgs: data.constructorArgs ?? [],
    };
    verifySetup(artifact, setup);
    return setup;
  }
  private saveScenario(data: Command) {
    const draft = data.scenario;
    check(
      draft && Array.isArray(draft.steps) && draft.steps.length > 0 && draft.steps.length <= 50,
      'Use 1–50 steps.',
    );
    const setup = this.plan(data);
    const prior = new Map<string, string>();
    const artifact = this.artifacts.getArtifact(setup.artifactId);
    for (const step of draft.steps) validateStep(step, setup, artifact, prior);
    const old = draft.id ? this.store.config<Scenario>('scenario', draft.id) : undefined;
    if (draft.id) conflict(old?.version === draft.version && old);
    const scenario: Scenario = {
      name: label(draft.name),
      id: old?.id ?? randomUUID(),
      version: (old?.version ?? 0) + 1,
      steps: draft.steps,
      setup,
    };
    this.store.save('scenario', scenario);
    return { scenario };
  }
  private async start(
    launchId: string,
    setup: Setup,
    deploy: boolean,
    scenario?: Scenario,
    all = false,
  ): Promise<LabResponse> {
    check(this.live.size < 4, 'Stop a session before starting another. Four private workers are allowed.');
    verifySetup(this.artifacts.getArtifact(setup.artifactId), setup);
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
      entries: [],
      logs: [],
    };
    const s: Session = { run, worker: new LabWorker(run, this.artifacts), busy: true, cancel: false };
    this.live.set(run.id, s);
    log(run, 'Starting a fresh Soroban Fork worker · trusted local authorization');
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
      if (deploy && !s.cancel) await this.deploy(s);
      if (all && scenario && !s.cancel) await this.advance(s, true);
    } catch (err) {
      run.error = failure(
        err,
        'Startup or deployment failed. Check Docker, npm run setup, testnet read access and WASM compatibility.',
      );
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
    s.run.state = 'deploying';
    log(s.run, 'Uploading and deploying ' + s.run.setup.file);
    this.store.write(s.run);
    await s.worker.deploy();
    s.run.state = 'active';
    s.run.revision++;
    log(s.run, 'Private deployment confirmed · ' + s.run.deployment!.contract);
    this.store.write(s.run);
  }
  private async execute(s: Session, step: Step, priorPreview?: Entry) {
    const { run } = s;
    const artifact = this.artifacts.getArtifact(run.setup.artifactId);
    verifySetup(artifact, run.setup);
    const prior = new Map(
      run.entries.filter((e) => e.result && !e.error).map((e) => [e.step.id, e.result!.type]),
    );
    validateStep(step, run.setup, artifact, prior);
    const started = Date.now();
    const entry: Entry = { at: now(), duration: 0, step, pending: true };
    run.entries.push(entry);
    run.revision++;
    log(run, step.kind + ' · ' + step.actor + ' · ' + step.fn);
    this.store.write(run);
    let applying = false;
    try {
      const args = (entry.args = step.args.map((a) => resolveValue(a, run.entries)));
      if (priorPreview) entry.simulation = priorPreview.simulation;
      else {
        try {
          await s.worker.simulate(artifact, entry, args);
        } catch (error) {
          if (
            step.expectFailure &&
            error instanceof RpcError &&
            error.message.startsWith('simulation failed:')
          ) {
            entry.rejected = true;
            log(run, 'Expected simulation rejection observed');
            return entry;
          }
          throw error;
        }
      }
      check(!step.expectFailure, 'Expected a rejected simulation, but it succeeded.');
      if (step.kind === 'apply') {
        check(!s.cancel, 'Run stopped before write.');
        check(entry.simulation?.result, 'No typed result was returned by simulation. Write blocked.');
        applying = true;
        delete entry.result;
        log(run, 'Applying privately · awaiting receipt');
        this.store.write(run);
        await s.worker.apply(artifact, entry, args);
      } else if (step.kind === 'assert') {
        entry.expected = resolveValue(step.expected!, run.entries.slice(0, -1));
        check(
          entry.result && matches(entry.result, entry.expected, step.compare),
          'Assertion failed. Compare expected and observed values.',
        );
      }
      log(
        run,
        entry.receipt
          ? 'Applied · ' + entry.receipt.hash
          : 'Completed · ' + (entry.result?.type ?? 'result unavailable'),
      );
    } catch (error) {
      entry.error = failure(error, 'Worker call failed. Check the runtime and inputs.');
      if (applying && !entry.receipt)
        entry.error += ' Write outcome unconfirmed. Inspect state before another write.';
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
        run.error = failure(
          error,
          'Could not validate the next step. Check the artifact and earlier outputs.',
        );
        log(run, run.error);
        run.entries.push({ step, at: now(), duration: 0, error: run.error });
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
    const data = raw as Command;
    check(
      !this.closing &&
        data &&
        typeof data.action === 'string' &&
        typeof data.requestId === 'string' &&
        /^[\da-f-]{36}$/.test(data.requestId),
      'Invalid request.',
    );
    conflict(!this.seen.has(data.requestId));
    this.seen.add(data.requestId);
    if (this.seen.size > 5000) this.seen.delete(this.seen.values().next().value!);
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
      return this.start(data.requestId, scenario.setup, true, scenario, data.all === true);
    }
    const s = this.live.get(data.id);
    check(s, 'This session ended. Open the saved report or start a fresh worker.', 'CONFLICT');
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
      if (data.action === 'reset') {
        check(!run.scenario, 'Replay the saved scenario on a fresh worker.');
        await this.finish(s, 'stopped');
        check(run.cleanup === 'Complete', 'Cleanup incomplete. Reset blocked.');
        return this.start(data.requestId, run.setup, !!run.deployment);
      }
      if (data.action === 'deploy') {
        conflict(run.state === 'ready');
        try {
          await this.deploy(s);
        } catch (err) {
          run.error = failure(err, 'Deployment failed. Check the compiled contract and its dependencies.');
          log(run, run.error);
          await this.finish(s, 'failed');
        }
        return { run };
      }
      conflict(run.state === 'active' && run.deployment?.id === data.deployment);
      if (data.action === 'next' || data.action === 'all') {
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
        await this.execute(s, { ...preview.step, id: randomUUID(), kind: 'apply' }, preview.entry);
        return { run };
      }
      check(data.action === 'simulate' || data.action === 'read', 'Unsupported action.');
      const step: Step = {
        kind: data.action,
        actor: data.step?.actor,
        fn: data.step?.fn,
        args: data.step?.args,
        id: randomUUID(),
      };
      const entry = await this.execute(s, step);
      if (data.action === 'simulate' && !entry.error && entry.result) {
        s.preview = { step, token: randomUUID(), revision: run.revision, entry };
      }
      return { run, preview: (s.preview as Session['preview'])?.token };
    } finally {
      await this.unlock(s);
    }
  }
}
