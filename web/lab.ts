import type { Environment, Entry, LabRun, Scenario, Step, Setup } from '../src/core/lab-types';
import type { PlaygroundArtifact } from '../src/core/playground-types';
import { create, panel } from './ui';
import { playgroundState, refreshPlayground } from './playground';
import {
  data,
  syncLab,
  getReport,
  send,
  navigate,
  box,
  btn,
  details,
  field,
  actions,
  select,
  editEnvironment,
  argumentsFor,
  actorOptions,
  display,
  expr,
  confirmPrivate,
  alertBox,
  warn,
} from './lab-controls';
import { scenarioEditor, reviewScenario, stepSummary } from './lab-editor';

export function labRecords(section: string) {
  if (section === 'environments')
    return data.environments.map((env) => ({
      name: env.name,
      detail: 'Private · ' + env.actors.length + ' actors',
      open: () => editEnvironment(env),
    }));
  if (section === 'actors')
    return data.environments.flatMap((env) =>
      env.actors.map((a) => ({
        name: a.name,
        detail: env.name + ' · ' + a.xlm + ' XLM',
        open: () => editEnvironment(env),
      })),
    );
  if (section === 'scenarios')
    return data.scenarios.map((s) => ({
      name: s.name,
      detail: 'Private · v' + s.version + ' · ' + s.steps.length + ' steps',
      open: () => navigate('edit/' + s.id),
    }));
  if (section === 'runs')
    return data.history.map((h) => ({
      name: h.name,
      detail: 'Private · ' + h.state + ' · ' + new Date(h.started).toLocaleString(),
      open: () => navigate('run/' + h.id),
    }));
  return [];
}
const artifactById = (id: string) => playgroundState().artifacts.find((a) => a.id === id);
type Perform = (action: string, body: object) => void;
const ref = (run: LabRun) => ({ id: run.id, revision: run.revision, deployment: run.deployment?.id });
const short = (s: string) => s.slice(0, 8) + '…' + s.slice(-5);
const time = (s: string) => new Date(s).toLocaleTimeString();

function setupPanel(
  preferred: string,
  perform: Perform,
  edit: (setup: Setup) => void,
  upload: () => void,
  preferredEnv?: string,
) {
  const available = playgroundState().artifacts.filter((a) => a.deployment.ready && a.storedBytesVerified);
  const setup = box(
    'lab-card',
    create('strong', '01 · PRIVATE SETUP'),
    create('h2', 'Choose a contract'),
    create('p', 'Use your compiled WASM on a fresh Docker worker. Public testnet access is read-only.'),
  );
  if (!available.length) {
    setup.append(
      create(
        'p',
        'Upload a Protocol 25 compatible contract to begin. The interface is checked before you start.',
      ),
      actions(btn('Upload WASM', upload, 'primary')),
    );
    return setup;
  }
  const artifact = select(
    available.map((a) => [a.id, a.fileName + ' · ' + a.sha256.slice(0, 8)]),
    preferred,
  );
  const env = select(
    data.environments.map((e) => [e.id, e.name]),
    preferredEnv,
  );
  const config = box('lab-stack');
  const refresh = (saved: Environment) =>
    setup.replaceWith(setupPanel(artifact.value, perform, edit, upload, saved.id));
  function draw() {
    const a = artifactById(artifact.value)!;
    const e = data.environments.find((item) => item.id === env.value);
    config.replaceChildren(
      details(
        'Interface · ' + a.functions.length + ' functions',
        create('code', a.sha256),
        ...a.signatures.map((s) => create('code', s)),
      ),
    );
    if (!e) {
      config.append(
        create('p', 'Give your environment a name and choose starting balances.'),
        actions(btn('New environment', () => editEnvironment(undefined, refresh), 'primary')),
      );
      return;
    }
    const actor = actorOptions(e.actors);
    const fields = argumentsFor(a.constructor.inputs, e.actors);
    const controls = box('lab-inline', field('Environment', env), field('Deploy as', actor));
    const setupData = (): Setup => ({
      environment: e,
      artifactId: a.id,
      file: a.fileName,
      deployer: actor.value,
      constructorArgs: fields.literal(),
    });
    config.append(
      controls,
      details(
        'Actors · ' + e.actors.length,
        ...e.actors.map((item) => create('code', item.name + ' · ' + item.xlm + ' XLM · ' + item.address)),
        actions(
          btn('Edit actors', () => editEnvironment(e, refresh)),
          btn('Add environment', () => editEnvironment(undefined, refresh)),
        ),
      ),
    );
    if (a.constructor.present) config.append(create('strong', 'CONSTRUCTOR'), fields.el);
    config.append(
      create(
        'p',
        'Start funds the actors. You’ll review the contract before deploying. Sessions expire after 15 idle minutes.',
      ),
      actions(
        btn(
          'Start worker',
          () => perform('start', { ...setupData(), environment: undefined, environmentId: e.id }),
          'primary',
        ),
        btn('Build scenario', () => edit(setupData())),
      ),
    );
  }
  artifact.onchange = env.onchange = draw;
  draw();
  setup.append(field('Saved contract', artifact), config);
  return setup;
}

function sessions() {
  const card = box(
    'lab-card',
    create('strong', 'LIVE SESSIONS'),
    create('h2', data.live.length + ' of 4 workers'),
  );
  for (const run of data.live) {
    card.append(
      btn(run.name + ' · ' + run.state + ' →', () => navigate('run/' + run.id), 'lab-link'),
      create('p', run.setup.file + ' · Expires ' + time(run.expires)),
    );
  }
  if (!data.live.length)
    card.append(
      create(
        'p',
        'Start a worker to simulate a function. Refreshing this page keeps active sessions available.',
      ),
    );
  if (data.environments.length || !playgroundState().artifacts.some((a) => a.deployment.ready))
    card.append(
      actions(
        btn('New environment', () => editEnvironment(undefined, (e) => navigate('environment/' + e.id))),
      ),
    );
  if (data.scenarios.length) {
    card.append(create('h3', 'Saved scenarios'));
    for (const s of data.scenarios)
      card.append(btn(s.name + ' · v' + s.version, () => navigate('edit/' + s.id), 'lab-link'));
  }
  if (data.history.length) {
    card.append(create('h3', 'Latest runs'));
    for (const h of data.history.slice(0, 5))
      card.append(
        btn(h.name + ' · ' + h.state + ' · ' + time(h.started), () => navigate('run/' + h.id), 'lab-link'),
      );
  }
  return card;
}

function evidence(entry: Entry, n: number) {
  const label = n + 1 + ' · ' + stepSummary(entry.step);
  const d = details(label);
  d.className = entry.error ? 'bad' : entry.skipped || entry.pending ? 'skipped' : 'good';
  d.append(
    create(
      'p',
      time(entry.at) +
        ' · ' +
        entry.duration +
        ' ms · ' +
        (entry.error
          ? 'Failed'
          : entry.skipped
            ? 'Skipped'
            : entry.pending
              ? 'In progress'
              : entry.rejected
                ? 'Expected rejection'
                : 'Completed'),
    ),
  );
  if (entry.args?.length)
    d.append(create('code', 'Inputs · ' + entry.args.map((a) => a.type + ' ' + display(a)).join(', ')));
  if (entry.expected) d.append(create('code', 'Expected · ' + display(entry.expected)));
  if (entry.error) d.append(box('lab-error', entry.error));
  if (entry.skipped) return d;
  if (entry.result) d.append(create('code', 'Result · ' + entry.result.type + ' ' + display(entry.result)));
  const sim = entry.simulation;
  if (sim)
    d.append(
      create(
        'p',
        'Simulation · ' +
          display(sim.result) +
          ' · Ledger ' +
          (sim.ledger ?? 'unavailable') +
          ' · Estimated minimum fee ' +
          (sim.fee ?? 'unavailable') +
          ' stroops · ' +
          sim.auth +
          ' auth entries · ' +
          (sim.diagnostics ?? 'unavailable') +
          ' diagnostics',
      ),
    );
  if (entry.receipt)
    d.append(
      create(
        'code',
        'Private receipt · ' + entry.receipt.status + ' · Ledger ' + (entry.receipt.ledger ?? 'unavailable'),
      ),
      create('code', entry.receipt.hash),
    );
  return d;
}
function results(run: LabRun) {
  const entries = run.entries;
  const last = [...entries].reverse().find((e) => !e.skipped);
  const card = box(
    'lab-card',
    create('strong', 'OBSERVED RESULTS'),
    create('h2', last ? last.step.fn : 'Awaiting a call'),
  );
  if (last) {
    const value = last.pending
      ? 'In progress'
      : (last.error ?? (last.rejected ? 'Rejected as expected' : display(last.result)));
    card.append(
      box(
        'lab-value' + (last.error ? ' bad' : ''),
        create('span', value),
        create('small', last.result?.type ?? last.step.kind),
      ),
    );
    if (last.receipt) card.append(create('p', 'Applied privately · ' + short(last.receipt.hash)));
    else if (last.simulation && last.step.kind !== 'apply')
      card.append(create('p', 'Simulation · No saved changes'));
    if (last.step.kind === 'read' || last.step.kind === 'assert') {
      const before = entries
        .slice(0, entries.indexOf(last))
        .reverse()
        .find(
          (e) =>
            !e.error &&
            e.result &&
            e.step.actor === last.step.actor &&
            e.step.fn === last.step.fn &&
            ['read', 'assert'].includes(e.step.kind) &&
            JSON.stringify(e.args) === JSON.stringify(last.args),
        );
      if (before && last.result)
        card.append(
          create(
            'code',
            'Previous read → current · ' + display(before.result) + ' → ' + display(last.result),
          ),
        );
    }
  } else
    card.append(
      create('p', 'Run a function to inspect its return value, fee estimate and any private receipt.'),
    );
  const history = entries.map(evidence);
  if (last) history[entries.indexOf(last)].open = true;
  card.append(...history.reverse());
  return card;
}

type Draft = { fn: string; actor: string; args: Step['args'] };
function consoleView(a: PlaygroundArtifact, run: LabRun, perform: Perform, preview?: string, draft?: Draft) {
  const actors = run.setup.environment.actors;
  const actor = actorOptions(actors, draft?.actor ?? run.setup.deployer);
  const fn = select(
    a.functions.map((f) => [f.name, f.signature]),
    draft?.fn,
  );
  for (const [i, item] of a.functions.entries()) fn.options[i].disabled = !item.callable;
  if (!a.functions[fn.selectedIndex]?.callable) fn.selectedIndex = a.functions.findIndex((f) => f.callable);
  const form = box('lab-card', create('strong', '03 · FUNCTION CALL'), create('h2', 'Test a function'));
  const fields = box('lab-stack');
  if (!fn.value) {
    form.append(create('p', 'No functions have supported signatures.'));
    return form;
  }
  function draw() {
    const method = a.functions.find((f) => f.name === fn.value)!;
    const args = argumentsFor(method.inputs, actors, fn.value === draft?.fn ? draft.args : []);
    const apply = btn(
      'Apply privately',
      () => {
        if (!preview) return;
        const token = preview;
        confirmPrivate(
          'Apply this call?',
          'This saves a change on the selected private worker. Trusted local execution does not verify signatures.',
          [
            run.setup.environment.name + ' · ' + actor.value,
            run.deployment!.contract,
            expr(run.entries.at(-1)!.step),
            'Preview · ' + display(run.entries.at(-1)!.result),
          ],
          'Confirm private write',
          () => perform('apply', { ...ref(run), token }),
        );
      },
      'primary',
    );
    apply.disabled = !preview;
    const invalidate = () => {
      preview = undefined;
      apply.disabled = true;
    };
    args.el.oninput = invalidate;
    args.el.onchange = invalidate;
    actor.onchange = invalidate;
    const invoke = (action: 'read' | 'simulate') =>
      perform(action, { ...ref(run), step: { actor: actor.value, fn: fn.value, args: args.read() } });
    fields.replaceChildren(
      create('code', method.signature),
      create('p', method.doc || 'Inputs follow the compiled contract interface.'),
      args.el,
      box(
        'lab-note',
        create('b', 'What to expect'),
        create(
          'p',
          'Simulate previews the return without saving. Apply privately requires a successful preview. Use Read twice with the same arguments to compare state across writes.',
        ),
      ),
      actions(
        btn('Read', () => invoke('read')),
        btn('Simulate', () => invoke('simulate'), preview ? '' : 'primary'),
        apply,
      ),
    );
  }
  fn.onchange = () => {
    preview = undefined;
    draw();
  };
  form.append(field('Actor', actor), field('Function', fn), fields);
  draw();
  return form;
}
function about(run: LabRun) {
  const s = run.setup;
  const card = box(
    'lab-card',
    box(
      'lab-row',
      box(
        '',
        create(
          'strong',
          run.state.toUpperCase() + ' · ' + (run.protocol ? 'PROTOCOL ' + run.protocol : 'PRIVATE'),
        ),
        create('h2', run.name),
        create('p', s.file + ' · ' + s.environment.name + ' · ' + new Date(run.started).toLocaleString()),
      ),
      create('small', run.finished ? 'Cleanup · ' + run.cleanup : 'Auto-stop · ' + time(run.expires)),
    ),
  );
  if (run.error) card.append(box('lab-error', run.error));
  if (run.deployment) card.append(create('code', run.deployment.contract));
  const meta = details(
    'Runtime and receipts',
    create('code', 'Runtime · ' + run.id),
    create('code', 'Worker · ' + (run.worker ?? 'Starting')),
    create(
      'code',
      'Soroban Fork · ' +
        (run.backend ?? 'Unavailable') +
        ' · Starting ledger ' +
        (run.ledger ?? 'Unavailable'),
    ),
    create('code', 'WASM · ' + s.artifactId.slice(4)),
    create(
      'code',
      'Deployer · ' + s.deployer + ' · Constructor (' + s.constructorArgs.map(display).join(', ') + ')',
    ),
    ...s.environment.actors.map((a) => create('code', a.name + ' · ' + a.xlm + ' XLM · ' + a.address)),
  );
  if (run.deployment)
    meta.append(
      create('code', 'Upload · ' + run.deployment.upload),
      create('code', 'Deploy · ' + run.deployment.deploy),
    );
  card.append(meta);
  return card;
}

export function playground(upload: () => void) {
  const root = box('lab'),
    body = box('lab-stack'),
    error = alertBox();
  const [, , , view, id] = location.hash.split('/');
  let draft: Draft | undefined;
  const home = btn('← Playground', () => navigate());
  root.append(
    actions(
      home,
      btn('Contracts', () => {
        location.hash = '#/new/contracts';
      }),
      btn('Refresh', () => void load()),
    ),
    error,
    body,
  );

  async function perform(action: string, params: object) {
    if (body.inert) return;
    const current = location.hash;
    const requestId = crypto.randomUUID();

    body.inert = true;
    error.textContent = '';
    const status = box(
      'lab-note',
      create(
        'b',
        (
          {
            start: 'Starting private worker…',
            reset: 'Rebuilding on a fresh worker…',
            deploy: 'Uploading and deploying…',
            apply: 'Awaiting private receipt…',
            stop: 'Cleaning up…',
            replay: 'Starting a fresh replay…',
          } as Record<string, string>
        )[action] ?? 'Running privately…',
      ),
    );
    status.setAttribute('role', 'status');
    root.insertBefore(status, body);
    let pending = false;
    const poll = setInterval(async () => {
      if (pending || !root.isConnected) return;
      pending = true;
      try {
        await syncLab();
        const active = data.live.find((s) => s.launchId === requestId) ?? data.live.find((s) => s.id === id);
        if (active) {
          const cancel = btn('Stop & clean up', async () => {
            cancel.disabled = true;
            try {
              await send('stop', { id: active.id });
              status.replaceChildren('Stopping after the current operation…');
            } catch (e) {
              warn(error, e);
            }
          });
          status.replaceChildren(
            create('b', active.name + ' · ' + active.state),
            ...active.logs.slice(-3).map((l) => create('code', l)),
          );
          if (active.state !== 'stopping' && action !== 'reset') status.append(actions(cancel));
        }
      } catch {
      } finally {
        pending = false;
      }
    }, 1200);
    try {
      const result = await send(action, params, requestId);
      const run = result.run!;
      if (!root.isConnected || location.hash !== current) return;
      if (run.id !== id || view !== 'run') navigate('run/' + run.id);
      else {
        if (action === 'simulate' || action === 'read') draft = (params as { step: Step }).step;
        drawRun(run, result.preview);
      }
    } catch (e) {
      warn(error, e);
    } finally {
      clearInterval(poll);
      body.inert = false;
      status.remove();
    }
  }
  const launch = (s: Scenario, all: boolean) =>
    reviewScenario(s, all, () => perform('replay', { id: s.id, version: s.version, all }));
  function editor(setup: Setup, source?: Scenario, recorded?: Step[]) {
    const artifact = artifactById(setup.artifactId);
    if (!artifact || !artifact.deployment.ready)
      return warn(error, Error('Re-upload the original verified contract to edit this scenario.'));
    body.replaceChildren();
    scenarioEditor(body, artifact, setup, launch, source, recorded);
  }
  function drawRun(run: LabRun, preview?: string) {
    const info = about(run);
    const controls = actions();
    const left = box('lab-stack');
    const a = artifactById(run.setup.artifactId);
    const live = !run.finished;
    const logs = details('Test logs · ' + run.logs.length, ...run.logs.map((l) => create('code', l)));
    if (live) {
      controls.append(btn('Stop & clean up', () => perform('stop', ref(run))));
      if (!run.busy && !run.scenario && ['ready', 'active'].includes(run.state))
        controls.append(
          btn('Reset', () =>
            confirmPrivate(
              'Reset private state?',
              'This removes the current worker and its saved changes. A new worker will replay your setup.',
              [run.name, run.setup.file],
              'Reset worker',
              () => perform('reset', ref(run)),
            ),
          ),
        );
    }
    if (!run.busy && run.state === 'ready') {
      left.append(
        box(
          'lab-card',
          create('strong', '02 · DEPLOY'),
          create('h2', 'Review deployment'),
          create(
            'p',
            'Upload and deploy to this worker only. Expect a new contract ID and two private receipts.',
          ),
          create('code', run.setup.file + ' · ' + run.setup.artifactId.slice(4)),
          create(
            'code',
            'Deploy as ' +
              run.setup.deployer +
              ' · Constructor (' +
              run.setup.constructorArgs.map(display).join(', ') +
              ')',
          ),
          actions(btn('Deploy privately', () => perform('deploy', ref(run)), 'primary')),
        ),
      );
    }
    if (run.scenario) {
      const s = run.scenario;
      const plan = box('lab-card', create('strong', 'SCENARIO · V' + s.version), create('h2', s.name));
      s.steps.forEach((step, i) => {
        const result = run.entries[i];
        plan.append(
          create(
            'code',
            (result
              ? result.pending
                ? '…'
                : result.skipped
                  ? '–'
                  : result.error
                    ? '×'
                    : '✓'
              : i + 1 + '.') +
              ' ' +
              stepSummary(step),
          ),
        );
      });
      if (live && !run.busy && run.state === 'active') {
        const next = s.steps[run.entries.length];
        if (next)
          plan.append(
            create(
              'p',
              next.kind === 'apply'
                ? 'This step simulates and applies a private write.'
                : 'This step leaves stored state unchanged.',
            ),
            actions(
              btn(
                'Run step ' + (run.entries.length + 1) + ' · ' + next.kind,
                () => perform('next', ref(run)),
                'primary',
              ),
              btn('Run remaining', () =>
                confirmPrivate(
                  'Finish scenario?',
                  'All remaining private writes will be applied.',
                  s.steps.slice(run.entries.length).map(stepSummary),
                  'Run remaining privately',
                  () => perform('all', ref(run)),
                ),
              ),
            ),
          );
      }
      plan.append(actions(btn('Open saved scenario', () => navigate('edit/' + s.id))));
      left.append(plan);
    } else if (run.busy) left.append(create('p', 'Waiting for the current operation to finish…'));
    else if (run.state === 'active' && a?.deployment.ready)
      left.append(consoleView(a, run, perform, preview, draft));
    else if (run.state === 'active')
      left.append(box('lab-error', 'Reattach the original verified WASM before calling.'));
    if (!run.scenario && run.entries.length && a?.deployment.ready) {
      controls.append(
        btn('Save as scenario', () =>
          editor(
            run.setup,
            undefined,
            run.entries.filter((e) => !e.error).map((e) => e.step),
          ),
        ),
      );
    }
    left.append(box('lab-card', logs));
    info.append(controls);
    body.replaceChildren(info, box('lab-grid', left, results(run)));
    if (live) {
      const delay =
        run.busy || ['starting', 'deploying', 'stopping'].includes(run.state)
          ? 1500
          : Math.max(1000, Date.parse(run.expires) - Date.now() + 5500);
      setTimeout(() => {
        if (info.isConnected && !body.inert && !panel.open) void load();
      }, delay);
    }
  }
  async function load() {
    error.textContent = '';
    try {
      if (!playgroundState().loaded) await refreshPlayground();
      if (!playgroundState().available) {
        body.replaceChildren(
          box(
            'lab-card',
            create('h2', 'Start the local playground'),
            create('p', 'Use the playground server for private execution. Keep it running while testing.'),
            create('code', 'npm run dev:playground'),
            actions(
              btn('Open local playground', () => (location.href = 'http://127.0.0.1:5191/#/new/playground')),
            ),
          ),
        );
        return;
      }
      await syncLab();
      if (data.warning) error.textContent = data.warning;
      if (view === 'run' && id) {
        drawRun(await getReport(id));
        return;
      }
      if (view === 'edit' && id) {
        const s = data.scenarios.find((s) => s.id === id);
        if (!s) throw Error('Scenario not found.');
        editor(s.setup, s);
        return;
      }
      home.hidden = true;
      body.replaceChildren(
        box(
          'lab-grid',
          setupPanel(
            view === 'setup' ? id : '',
            perform,
            editor,
            upload,
            view === 'environment' ? id : undefined,
          ),
          sessions(),
        ),
      );
    } catch (e) {
      warn(error, e);
    }
  }
  void load();
  return root;
}
