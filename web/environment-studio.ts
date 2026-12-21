import { standaloneCheck } from './standalone-check';
import { assetBalances } from './asset-balances';
import { storageExplorer } from './storage-explorer';
import { editRecipe, setupForRecipe, startupSummary } from './environment-recipe';
import type { Environment, LabRun, LabResponse, Setup } from '../src/core/lab-types';
import {
  actions,
  alertBox,
  box,
  btn,
  confirmPrivate,
  data,
  details,
  editEnvironment,
  field,
  input,
  select,
  send,
  syncLab,
  warn,
} from './lab-controls';
import { playgroundState } from './playground';
import { navigateWorkspace, workspaceRoute } from './routes';
import { formatXlm, stateOverrideDialog } from './state-override';
import { create, notify } from './ui';
import { openHistory } from './history-start';
import { glyph } from './workbench';
import './environment-studio.css';

function heading(icon: Parameters<typeof glyph>[0], title: string) {
  return box('studio-heading', glyph(icon), create('h2', title));
}

function profile(env: Environment, run?: LabRun) {
  const mode =
    run?.authorizationMode ??
    (env.signerPolicy
      ? 'weighted-signatures'
      : env.cosigned
        ? 'two-of-two'
        : env.signed
          ? 'verified-signatures'
          : 'trusted-local');
  const description = env.signerPolicy
    ? 'Source weight ' +
      env.signerPolicy.sourceWeight +
      ' · threshold ' +
      env.signerPolicy.threshold +
      ' · ' +
      env.signerPolicy.cosigners.map((c) => c.name + ' (' + c.weight + ')').join(', ')
    : env.cosigned
      ? 'The source and a second worker key sign every envelope. This profile requires both signatures.'
      : env.signed
        ? 'Temporary actor keys sign the envelope. Choose additional address credentials on individual calls.'
        : 'The worker trusts local actors without verifying signatures.';
  const source = run?.origin?.source ?? 'live lazy reads';
  const info = details(
    'Runtime details',
    create(
      'p',
      'State source: ' +
        source +
        (run?.origin?.liveSourceReachable === false
          ? ' · Offline'
          : ' · Testnet reads may span multiple ledgers. Writes stay on this worker.'),
    ),
    create('p', 'Authorization profile: ' + mode + ' · ' + description),
    create(
      'p',
      'Use State overrides for private credit trustlines or SEP-41 balances. Token contracts manage balances separately from native XLM.',
    ),
  );
  if (data.admissionProfiles?.length) {
    info.append(create('h3', 'Authorization profiles'));
    for (const item of data.admissionProfiles) {
      info.append(
        create(
          'p',
          item.label +
            ' · ' +
            item.enforced.join(', ') +
            '. Unsupported checks include ' +
            item.unsupported.join(', ') +
            '.',
        ),
      );
    }
  }
  info.append(create('h3', 'Backend qualification'));
  for (const backend of data.backends ?? [])
    info.append(
      create(
        'p',
        backend.label + ' · ' + (backend.qualified ? 'Available' : 'Unavailable') + ' · ' + backend.reason,
      ),
    );
  return info;
}

function planSummary(setup: Setup) {
  const plans: Setup['deployments'] = setup.deployments ?? [
    {
      alias: 'contract',
      artifactId: setup.artifactId,
      file: setup.file,
      deployer: setup.deployer,
      constructorArgs: setup.constructorArgs,
    },
  ];
  const rows = box('studio-list');
  for (const plan of plans) {
    const row = box(
      'studio-line',
      box('', create('b', plan.alias), create('p', plan.file)),
      create('span', 'Deployer · ' + plan.deployer),
    );
    rows.append(row);
    if (plan.testnet) rows.append(create('code', 'Testnet fork · ' + plan.testnet));
    if (plan.constructorArgs.length)
      rows.append(
        details('Constructor inputs · ' + plan.alias, create('code', JSON.stringify(plan.constructorArgs))),
      );
  }
  if (setup.installations?.length)
    rows.append(details('Code installations', create('code', setup.installations.join(', '))));
  if (setup.faults?.length)
    rows.append(
      details(setup.faults.length + ' relay fault rules', create('code', JSON.stringify(setup.faults))),
    );
  return rows;
}

function clockTime(timestamp: string) {
  const date = new Date(Number(timestamp) * 1000);
  return isNaN(date.getTime()) ? timestamp : date.toISOString().replace('T', ' ').replace('.000Z', ' UTC');
}

function workerClock(run: LabRun, advance: (request: object) => void) {
  const clock = run.clock;
  const card = box('lab-card', heading('clock-3', 'Worker clock'));
  if (!clock) {
    card.append(create('p', 'Waiting for the private ledger.'));
    return card;
  }
  card.append(
    box(
      'studio-metrics',
      box('', create('span', 'Ledger'), create('b', String(clock.sequence))),
      box('', create('span', 'Unix time'), create('b', clock.timestamp)),
    ),
    create('p', clock.timestamp === '0' ? 'Starting time unavailable' : clockTime(clock.timestamp)),
  );
  if (run.scenario || run.busy || run.state !== 'active') return card;
  const ledgers = input('1');
  const seconds = input('5');
  for (const [control, max] of [
    [ledgers, 1000000],
    [seconds, 31536000],
  ] as const) {
    control.type = 'number';
    control.min = '1';
    control.max = String(max);
    control.required = true;
  }
  const preview = create('p');
  preview.setAttribute('aria-live', 'polite');
  const { sequence, timestamp } = clock;
  const mode = select([
    ['delta', 'Advance by'],
    ['target', 'Advance to'],
  ]);
  const target = () => mode.value === 'target';
  const pair = box('studio-pair');
  const apply = btn(
    'Advance ledger',
    () =>
      advance(
        target()
          ? { targetSequence: ledgers.valueAsNumber, targetTimestamp: seconds.valueAsNumber.toString() }
          : { ledgers: ledgers.valueAsNumber, seconds: seconds.valueAsNumber },
      ),
    'primary',
  );
  function project() {
    apply.disabled = !ledgers.validity.valid || !seconds.validity.valid;
    preview.textContent = apply.disabled
      ? 'Move forward by 1–1,000,000 ledgers and 1–31,536,000 seconds.'
      : 'Next · Ledger ' +
        ((target() ? 0 : sequence) + ledgers.valueAsNumber) +
        (timestamp === '0'
          ? ''
          : ' · ' + clockTime(String((target() ? 0n : BigInt(timestamp)) + BigInt(seconds.valueAsNumber))));
  }
  function renderMode() {
    const base = target() ? sequence : 0;
    const start = target() ? Number(timestamp) : 0;
    for (const [el, offset, delta, max] of [
      [ledgers, base, 1, 1000000],
      [seconds, start, 5, 31536000],
    ] as const) {
      el.removeAttribute('aria-label');
      el.min = String(offset + 1);
      el.max = String(offset + max);
      el.value = String(offset + delta);
    }
    pair.replaceChildren(
      field(target() ? 'Target ledger' : 'Ledgers to close', ledgers),
      field(target() ? 'Target Unix time' : 'Seconds to advance', seconds),
    );
    project();
  }
  mode.onchange = renderMode;
  renderMode();
  ledgers.oninput = seconds.oninput = project;
  project();
  card.append(
    field('Advance mode', mode),
    pair,
    preview,
    actions(apply),
    create('p', 'Moves forward only. This records a replayable step and clears the pending simulation.'),
  );
  return card;
}

export function environmentsView() {
  const root = box('lab environments-view');
  const content = box('lab-stack');
  const error = alertBox();
  const status = create('div');
  status.setAttribute('role', 'status');
  root.append(error, status, content);
  const route = workspaceRoute();
  let selected = route?.id ?? '';
  let loaded = false;
  function choose(view: 'recipe' | 'run', id: string) {
    if (root.isConnected) navigateWorkspace('environments', view + '/' + id, true);
  }
  let planId = '';
  let reading: { id: string; revision: number; balances: LabResponse['balances'] } | undefined;

  async function perform(message: string, work: () => Promise<void>) {
    if (content.inert) return;
    content.inert = true;
    error.textContent = '';
    status.textContent = message;
    try {
      await work();
    } catch (err) {
      // A worker can expire or change revision in another tab.
      await syncLab().catch(() => {});
      warn(error, err);
    } finally {
      status.textContent = '';
      content.inert = false;
      render();
    }
  }

  function command(action: string, message: string, params: object) {
    void perform(message, async () => {
      const { run, checkpoint } = await send(action, params);
      if (run?.state === 'failed') throw Error(run.error || 'Worker failed. See Run history for details.');
      if (action === 'start' && run) choose('run', run.id);
      if (action === 'stop' && run && root.isConnected) {
        if (data.environments.some((item) => item.id === run.setup.environment.id))
          choose('recipe', run.setup.environment.id);
        else navigateWorkspace('environments', '', true);
      }
      if (checkpoint) notify('Saved “' + checkpoint.name + '” in Snapshots.');
    });
  }

  function readBalances({ id, revision }: LabRun) {
    void perform('Reading accounts…', async () => {
      const { balances } = await send('readBalances', { id, revision });
      reading = { id, revision, balances };
    });
  }

  function saved(env: Environment) {
    choose('recipe', env.id);
  }
  function accounts(env: Environment, run?: LabRun) {
    const card = box('lab-card', heading('users', 'Actors & balances'));
    const interactive = run && !run.busy && !run.scenario;
    const balances =
      run && reading?.id === run.id && reading.revision === run.revision ? reading.balances : undefined;
    const list = box('studio-list');
    for (const actor of env.actors) {
      const current = balances?.find((balance) => balance.address === actor.address);
      const amount = box('studio-amount', create('b', actor.xlm + ' XLM'), create('span', 'Starting'));
      if (current)
        amount.prepend(
          create('b', current.stroops === null ? 'Unavailable' : formatXlm(current.stroops)),
          create('span', 'Worker'),
        );
      const row = box(
        'studio-line',
        box('', create('b', actor.name), create('p', actor.role ?? 'Actor')),
        amount,
      );
      list.append(row, create('code', actor.address));
    }
    card.append(list);
    const controls = actions();
    if (!run) controls.append(btn('Edit actors & XLM', () => editEnvironment(env, saved)));
    if (interactive && ['active', 'ready'].includes(run.state)) {
      controls.append(btn('Read worker balances', () => readBalances(run)));
      if (run.state === 'active') controls.append(btn('Asset balances', () => assetBalances(run)));
      if (run.state === 'active' && run.capabilities?.ttl.expiryEnforcement)
        controls.append(
          btn(
            'Storage explorer',
            () =>
              void storageExplorer(run, () => {
                reading = undefined;
                render();
              }),
          ),
        );
      if (run.state === 'active' && run.stateMode !== 'captured-observations') {
        const applied = () => {
          if (!root.isConnected) return;
          reading = undefined;
          render();
          notify('Override applied. Find the restore point in Snapshots.');
        };
        controls.append(btn('State overrides', () => stateOverrideDialog(run, applied)));
        if (run.capabilities?.ttl.expiryEnforcement)
          controls.append(btn('Entry lifetimes', () => stateOverrideDialog(run, applied, true)));
        else
          card.append(
            create(
              'p',
              'This worker exposes TTL metadata only. Run bash ops/setup-playground.sh and start a new worker to enforce expiration.',
            ),
          );
      }
    }
    if (controls.childElementCount) card.append(controls);
    if (run?.overrides?.length)
      card.append(
        details(
          'Applied overrides · ' + run.overrides.length,
          ...run.overrides.map((op) =>
            create('p', op.target + ' · ' + op.oldValue + ' → ' + op.proposedValue),
          ),
        ),
      );
    card.append(profile(env, run));
    return card;
  }

  function recipe(env: Environment) {
    const scenarios = data.scenarios.filter((s) => s.setup.environment.id === env.id);
    const plans = new Map<string, Setup>();
    const options: [string, string][] = [];
    const startup = setupForRecipe(env);
    if (startup) {
      plans.set('startup', startup);
      options.push(['startup', 'Saved startup plan · ' + startup.deployments!.length + ' deployments']);
    }
    for (const scenario of scenarios) {
      plans.set(scenario.id, scenario.setup);
      options.push([scenario.id, scenario.name + ' · v' + scenario.version]);
    }
    for (const artifact of playgroundState().artifacts) {
      if (!artifact.deployment.ready || !artifact.storedBytesVerified || artifact.constructor.inputs.length)
        continue;
      plans.set(artifact.id, {
        environment: env,
        artifactId: artifact.id,
        file: artifact.fileName,
        deployer: env.actors[0].name,
        constructorArgs: [],
      });
      options.push([artifact.id, artifact.fileName + ' · ' + artifact.sha256.slice(0, 8)]);
    }
    const card = box('lab-card', heading('boxes', 'Deployment plan'));
    card.append(actions(btn('Configure startup', () => editRecipe(env))));
    const configure = btn('Use in Playground', () =>
      navigateWorkspace('playground', 'environment/' + env.id),
    );
    if (!scenarios.length) card.append(create('p', 'Initial deployments in saved scenarios: none yet.'));
    if (plans.size) {
      const picker = select(options, planId);
      picker.onchange = () => {
        planId = picker.value;
        render();
      };
      const setup = plans.get(picker.value)!;
      const start = btn(
        'Start worker',
        () =>
          command('start', 'Starting private worker and funding actors…', {
            ...setup,
            environment: undefined,
            environmentId: env.id,
          }),
        'primary',
      );
      start.disabled = !!data.workers && data.workers.used >= data.workers.limit;
      card.append(
        field('Scenario setup or contract', picker),
        planSummary(setup),
        ...(setup === startup && env.recipe ? [startupSummary(env.recipe)] : []),
        create(
          'p',
          setup === startup
            ? 'Deploy contracts to run constructors and the saved startup steps on this worker.'
            : 'Starts with the selected actors and testnet reads. Deploy next to run constructors. Scenario steps stay idle.',
        ),
        actions(
          start,
          ...(setup === startup && setup.initialSteps?.length
            ? [
                btn('Draft from startup', () => {
                  void perform('Creating scenario…', async () => {
                    const { initialSteps, environment, ...plan } = setup;
                    const { scenario } = await send('scenario', {
                      ...plan,
                      environmentId: env.id,
                      reviewedEnvironment: environment,
                      scenario: {
                        name: (env.name + ' startup').slice(0, 64),
                        steps: initialSteps,
                        ...(env.recipe?.oracle ? { metadata: { oracleSource: env.recipe.oracle } } : {}),
                      },
                    });
                    navigateWorkspace('playground', 'edit/' + scenario!.id);
                  });
                }),
              ]
            : [configure]),
        ),
      );
      if (start.disabled) card.append(create('p', 'Stop a worker to free a slot, then refresh.'));
    } else {
      card.append(
        create(
          'p',
          'Choose a WASM and set up constructor inputs in Playground. Saved scenario plans and contracts without required arguments will appear here.',
        ),
        actions(configure),
      );
    }
    card.append(
      details(
        'Historical state',
        create(
          'p',
          'Capture the latest state, rewind up to 32 ledgers, or open a saved dataset. Calls run offline.',
        ),
        actions(btn('Open recorded ledger', () => openHistory(env))),
      ),
    );
    return box('studio-grid', card, accounts(env));
  }

  function runtime(run: LabRun) {
    const ref = { id: run.id, revision: run.revision };
    const card = box('lab-card', heading('server', 'Private worker'));
    const controls = actions();
    const ready = run.state === 'ready' && !run.scenario && !run.busy;
    if (ready)
      controls.append(
        btn('Deploy contracts', () => command('deploy', 'Deploying contracts…', ref), 'primary'),
      );
    controls.append(
      btn('Open run', () => navigateWorkspace('playground', 'run/' + run.id), ready ? '' : 'primary'),
      btn('Stop worker', () =>
        confirmPrivate(
          'Stop private worker?',
          'Save a checkpoint first to keep the current state. The run report will remain in Run history.',
          [run.name + ' · ' + run.id.slice(0, 8)],
          'Stop & clean up',
          () => command('stop', 'Cleaning up worker…', ref),
        ),
      ),
    );
    card.append(
      create(
        'p',
        (run.stateMode ?? 'live-lazy-reads').replaceAll('-', ' ') +
          ' · Protocol ' +
          (run.protocol ?? 'pending') +
          ' · Expires ' +
          new Date(run.expires).toLocaleTimeString(),
      ),
      controls,
    );
    if (run.origin?.historyHash)
      card.append(
        create(
          'p',
          'Offline · Source ledger ' +
            run.origin.ledger +
            ' · ' +
            (run.transport?.misses ?? 0) +
            ' missing reads',
        ),
        details(
          'Source evidence',
          create('code', 'Dataset · ' + run.origin.historyHash),
          create('code', 'Header · ' + run.origin.headerHash),
        ),
      );
    if (run.branch?.parentRunId)
      card.append(
        create(
          'p',
          'Branched from ' +
            run.branch.parentRunId.slice(0, 12) +
            (run.branch.rebound ? ' · Fresh actor identities' : ''),
        ),
      );
    if (run.busy) card.append(create('p', 'Operation in progress. Refresh for the latest state.'));
    if (run.scenario)
      card.append(
        create(
          'p',
          'Replay follows the saved steps. Open the run to continue or start an interactive worker from the recipe.',
        ),
      );
    if (run.state === 'ready') card.append(planSummary(run.setup));
    for (const dep of run.deployments ?? [])
      card.append(box('studio-deployment', create('b', dep.alias), create('code', dep.contract)));
    if (run.setup.faults?.length && run.state !== 'ready')
      card.append(details('Relay fault rules', create('code', JSON.stringify(run.setup.faults))));
    const snapshots = box('lab-card', heading('database', 'Checkpoints'));
    const savedPoints = data.checkpoints?.filter((cp) => cp.runId === run.id) ?? [];
    snapshots.append(
      create(
        'p',
        'Restore or branch in a new worker from Snapshots. ' + savedPoints.length + ' saved for this run.',
      ),
    );
    const tools = actions();
    if (run.stateMode === 'captured-observations') {
      snapshots.append(
        heading(
          'database',
          run.origin?.historyHash ? 'Recorded ledger ' + run.origin.ledger : 'Captured fixture',
        ),
        create(
          'p',
          run.origin?.historyHash
            ? 'Offline · Reopen the history JSON to reset. Missing keys stop execution. The test actors are local.'
            : 'Checkpoints include the recorded source. Missing reads stop execution without contacting testnet.',
        ),
      );
    }
    if (!run.busy && run.state === 'active') {
      const name = input(
        ('Ledger ' + (run.clock?.sequence ?? run.ledger ?? '') + ' · ' + run.name).slice(0, 60),
      );
      name.maxLength = 60;
      snapshots.append(field('Checkpoint name', name));
      const save = btn('Save checkpoint', () =>
        command('saveCheckpoint', 'Saving worker state…', { ...ref, name: name.value.trim() }),
      );
      name.oninput = () => {
        save.disabled = !name.value.trim();
      };
      tools.append(save);
    }
    tools.append(btn('Open Snapshots', () => navigateWorkspace('snapshots')));
    snapshots.append(tools);
    const clock = workerClock(run, (request) =>
      command('advance', 'Advancing worker clock…', { ...ref, ...request }),
    );
    return box(
      'studio-grid',
      box('lab-stack', card, accounts(run.setup.environment, run)),
      box('lab-stack', clock, snapshots),
    );
  }

  function render() {
    const { environments, live, workers } = data;
    const chosen = selected ? live.find((r) => r.id === selected && route?.view !== 'recipe') : live[0];
    const env =
      chosen?.setup.environment ??
      (selected ? environments.find((e) => e.id === selected && route?.view !== 'run') : environments[0]);
    if (env) selected = chosen?.id ?? env.id;
    const toolbar = box(
      'studio-toolbar',
      box(
        '',
        create('strong', 'Environment studio'),
        create(
          'p',
          'Worker capacity: ' +
            (workers?.used ?? live.length) +
            ' / ' +
            (workers?.limit ?? 4) +
            ' across projects',
        ),
      ),
      actions(
        btn('Refresh', () => void perform('Refreshing…', syncLab)),
        btn('Standalone check', standaloneCheck),
        btn('New private environment', () => editEnvironment(undefined, saved), env ? '' : 'primary'),
      ),
    );
    content.replaceChildren(toolbar);
    if (!env && selected) {
      content.append(
        loaded
          ? box(
              'lab-card',
              heading('layers', 'Environment unavailable'),
              create('p', 'This worker has ended or the recipe is no longer available in this project.'),
              actions(
                btn('Show environments', () => navigateWorkspace('environments', '', true)),
                btn('Run history', () => navigateWorkspace('runs')),
              ),
            )
          : create('p', 'Checking the selected environment…'),
      );
      return;
    }
    if (!env) {
      content.append(
        box(
          'lab-card',
          heading('layers', 'No saved environments'),
          create(
            'p',
            'Create a recipe with up to ten actors, their roles and starting XLM. You can edit it before starting Docker.',
          ),
          create(
            'p',
            'Add at least two actors to create a private credit trustline between an issuer and a holder.',
          ),
        ),
      );
      return;
    }
    const picker = select(
      [
        ...environments.map((item): [string, string] => [item.id, 'Recipe · ' + item.name]),
        ...live.map((item): [string, string] => [
          item.id,
          'Worker · ' + item.name + ' · ' + item.id.slice(0, 12),
        ]),
      ],
      selected,
    );
    picker.onchange = () => choose(live.some((r) => r.id === picker.value) ? 'run' : 'recipe', picker.value);
    const title = chosen ? chosen.name + ' · ' + chosen.state : 'Recipe preview · ' + env.name;
    const summary = box(
      'studio-context',
      field('Recipe or running worker', picker),
      box(
        '',
        create('b', title),
        create(
          'p',
          (env.signerPolicy
            ? 'Weighted signatures · threshold ' + env.signerPolicy.threshold
            : env.cosigned
              ? 'Two of two signatures'
              : env.signed
                ? 'Verified signatures'
                : 'Trusted local') +
            ' · ' +
            (chosen ? 'Revision ' + chosen.revision : 'Edits apply to new workers only'),
        ),
      ),
    );
    content.append(summary, chosen ? runtime(chosen) : recipe(env));
  }
  root.addEventListener('studio-refresh', () => {
    loaded = true;
    if (!content.inert) render();
  });
  render();
  void syncLab().catch((err) => warn(error, err));
  return root;
}
