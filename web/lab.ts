import { navigateWorkspace, workspaceRoute } from './routes';
import { tokenInfo, appliedCalls, tokenPanel } from './token-tools';
import type {
  DeploymentPlan,
  Entry,
  Environment,
  LabRun,
  Scenario,
  Setup,
  Step,
} from '../src/core/lab-types';
import type { PlaygroundArtifact } from '../src/core/playground-types';
import { create, panel } from './ui';
import { demoMode, projectFetch, storageKey } from './storage';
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
  input,
  editEnvironment,
  argumentsFor,
  actorOptions,
  display,
  confirmPrivate,
  alertBox,
  warn,
} from './lab-controls';
import { codeCheck, scenarioEditor, reviewScenario, stepSummary } from './lab-editor';
import { PRESETS, resolvePreset, type PresetDefinition } from './presets';

export function labRecords(section: string) {
  if (section === 'environments')
    return data.environments.map((env) => ({
      remove: { resource: 'environment', id: env.id },
      name: env.name,
      detail: 'Private · ' + env.actors.length + ' actors',
      open: () => editEnvironment(env),
    }));
  if (section === 'actors')
    return data.environments.flatMap((env) =>
      env.actors.map((a) => ({
        name: a.name,
        detail: env.name + ' · ' + a.xlm + ' XLM' + (a.role ? ' · ' + a.role : ''),
        open: () => editEnvironment(env),
      })),
    );
  if (section === 'scenarios')
    return data.scenarios.map((s) => ({
      remove: { resource: 'scenario', id: s.id, version: s.version },
      name: s.name,
      detail: 'Private · v' + s.version + ' · ' + s.steps.length + ' steps',
      open: () => navigate('edit/' + s.id),
    }));
  if (section === 'runs')
    return [
      ...data.history.map((h) => ({
        remove: { resource: 'run', id: h.id },
        name: h.name,
        createdAt: h.started,
        detail: 'Private · ' + h.state + ' · ' + new Date(h.started).toLocaleString(),
        open: () => navigate('run/' + h.id),
      })),
      ...(data.archives ?? []).map((h) => ({
        name: h.name,
        createdAt: h.started,
        remove: { resource: 'archive', index: h.index, started: h.started },
        detail: 'Imported · ' + h.state + ' · ' + new Date(h.started).toLocaleString(),
        open: () => navigate('archive/' + h.index),
      })),
    ];
  return [];
}
const artifactById = (id: string) => playgroundState().artifacts.find((a) => a.id === id);
type Perform = (action: string, body: object) => void;
const ref = (run: LabRun) => ({ id: run.id, revision: run.revision, deployment: run.deployment?.id });
const short = (s: string) => s.slice(0, 8) + '…' + s.slice(-5);
const time = (s: string) => new Date(s).toLocaleTimeString();
const plansOf = (setup: Setup): DeploymentPlan[] =>
  setup.deployments?.length
    ? setup.deployments
    : [
        {
          alias: 'contract',
          artifactId: setup.artifactId,
          file: setup.file,
          deployer: setup.deployer,
          constructorArgs: setup.constructorArgs,
        },
      ];

function setupPanel(
  preferred: string,
  perform: Perform,
  edit: (setup: Setup, preset?: PresetDefinition, presetSteps?: Step[]) => void,
  upload: () => void,
  preferredEnv?: string,
) {
  const available = playgroundState().artifacts.filter((a) => a.deployment.ready && a.storedBytesVerified);
  const setup = box(
    'lab-card',
    create('strong', '01 · PRIVATE SETUP'),
    create('h2', 'Choose contracts and deploy one worker'),
    create(
      'p',
      'Upload compiled WASM files, plan one or more deployments, then start a single private Docker worker. Public testnet access is read-only.',
    ),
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
  const env = select(
    data.environments.map((e) => [e.id, e.name]),
    preferredEnv,
  );
  const artifactToAdd = select(
    available.map((a) => [a.id, a.fileName + ' · ' + a.sha256.slice(0, 8)]),
    preferred || available[0]!.id,
  );
  const config = box('lab-stack');
  let plans: DeploymentPlan[] = [];
  const installations = new Set<string>();
  const setupError = alertBox();
  let planEditors: Array<{ args: ReturnType<typeof argumentsFor> } | null> = [];

  function captureEditors(skip = -1) {
    try {
      setupError.textContent = '';
      plans.forEach((plan, i) => {
        const editor = planEditors[i];
        if (i !== skip && editor) plan.constructorArgs = editor.args.read();
      });
      return true;
    } catch (error) {
      warn(setupError, error);
      return false;
    }
  }
  function currentEnvironment(): Environment | undefined {
    return data.environments.find((item) => item.id === env.value);
  }
  function ensurePlans(e: Environment) {
    if (!plans.length) {
      const chosen = artifactById(preferred) ?? available[0]!;
      plans = [
        {
          alias: 'contract',
          artifactId: chosen.id,
          file: chosen.fileName,
          deployer: e.actors[0]?.name ?? '',
          constructorArgs: [],
        },
      ];
    }
    const names = new Set(e.actors.map((actor) => actor.name));
    for (const plan of plans) if (!names.has(plan.deployer)) plan.deployer = e.actors[0]?.name ?? '';
  }
  function setupData(): Setup {
    const e = currentEnvironment()!;
    const first = plans[0]!;
    return {
      environment: e,
      artifactId: first.artifactId,
      file: first.file,
      deployer: first.deployer,
      constructorArgs: first.constructorArgs,
      deployments: structuredClone(plans),
      installations: [...installations],
    };
  }
  function withSetup(action: (setup: Setup) => void) {
    if (!captureEditors()) return;
    try {
      action(setupData());
    } catch (e) {
      warn(setupError, e);
    }
  }
  function refreshWith(e: Environment) {
    setup.replaceWith(setupPanel(preferred, perform, edit, upload, e.id));
  }
  function draw() {
    config.replaceChildren();
    planEditors = [];
    const e = currentEnvironment();
    if (!e) {
      config.append(
        create('p', 'Give your environment a name and choose starting balances.'),
        actions(btn('New environment', () => editEnvironment(undefined, refreshWith), 'primary')),
      );
      return;
    }
    ensurePlans(e);
    const controls = box('lab-inline', field('Environment', env));
    config.append(
      controls,
      actions(
        btn('Edit actors', () => editEnvironment(e, refreshWith)),
        btn('Add environment', () => editEnvironment(undefined, refreshWith)),
      ),
    );
    config.append(create('strong', 'DEPLOYMENT PLAN'));
    plans.forEach((plan, index) => {
      const artifact = artifactById(plan.artifactId) ?? available[0]!;
      const aliasInput = input(plan.alias, 'Alias · Add');
      aliasInput.setAttribute('aria-label', 'Deployment alias ' + (index + 1));
      aliasInput.oninput = () => {
        plan.alias = aliasInput.value.trim();
      };
      const artifactSelect = select(
        available.map((a) => [a.id, a.fileName + ' · ' + a.sha256.slice(0, 8)]),
        plan.artifactId,
      );
      artifactSelect.setAttribute('aria-label', 'Deployment contract ' + (index + 1));
      artifactSelect.onchange = () => {
        if (!captureEditors(index)) {
          artifactSelect.value = plan.artifactId;
          return;
        }
        const next = artifactById(artifactSelect.value)!;
        if (next.id !== plan.artifactId) {
          plan.artifactId = next.id;
          plan.file = next.fileName;
          plan.constructorArgs = [];
        }
        draw();
      };
      const deployer = select(
        e.actors.map((a) => [a.name, a.name]),
        plan.deployer,
      );
      deployer.setAttribute('aria-label', 'Deployment deployer ' + (index + 1));
      deployer.onchange = () => {
        plan.deployer = deployer.value;
      };
      const depends = input((plan.dependsOn ?? []).join(', '), 'Earlier aliases (optional)');
      depends.setAttribute('aria-label', 'Deployment dependencies ' + (index + 1));
      depends.oninput = () => {
        const list = depends.value
          .split(',')
          .map((item) => item.trim())
          .filter(Boolean);
        if (list.length) plan.dependsOn = list;
        else delete plan.dependsOn;
      };
      const up = btn('↑', () => {
        if (!captureEditors()) return;
        const [item] = plans.splice(index, 1);
        plans.splice(index - 1, 0, item!);
        draw();
      });
      up.disabled = index === 0;
      up.setAttribute('aria-label', 'Move deployment ' + (index + 1) + ' up');
      const down = btn('↓', () => {
        if (!captureEditors()) return;
        const [item] = plans.splice(index, 1);
        plans.splice(index + 1, 0, item!);
        draw();
      });
      down.disabled = index === plans.length - 1;
      down.setAttribute('aria-label', 'Move deployment ' + (index + 1) + ' down');
      const remove = btn('Remove', () => {
        if (!captureEditors(index)) return;
        plans.splice(index, 1);
        if (!plans.length) ensurePlans(e);
        draw();
      });
      remove.disabled = plans.length <= 1;
      const header = box(
        'lab-row',
        box(
          '',
          create('strong', 'DEPLOYMENT ' + (index + 1)),
          create(
            'code',
            artifact.fileName +
              ' · ' +
              artifact.sha256.slice(0, 12) +
              '… · Protocol ' +
              artifact.requiredProtocol,
          ),
        ),
        actions(up, down, remove),
      );
      const row = box(
        'lab-stack',
        header,
        box(
          'lab-inline',
          field('Alias', aliasInput),
          field('Contract', artifactSelect),
          field('Deployer', deployer),
        ),
        field('Depends on (optional)', depends),
      );
      if (artifact.constructor.present) {
        const editor = argumentsFor(
          artifact.constructor.inputs,
          e.actors,
          plan.constructorArgs ?? [],
          [],
          artifact,
          plans.slice(0, index).map((p) => ({ alias: p.alias })),
        );
        planEditors[index] = { args: editor };
        row.append(create('strong', 'CONSTRUCTOR · ' + artifact.constructor.signature), editor.el);
      }
      config.append(row);
    });
    config.append(
      actions(
        field('Contract to add', artifactToAdd),
        btn('+ Add deployment', () => {
          if (!captureEditors()) return;
          const artifact = artifactById(artifactToAdd.value)!;
          plans.push({
            alias: plans.length === 0 ? 'contract' : 'contract_' + (plans.length + 1),
            artifactId: artifact.id,
            file: artifact.fileName,
            deployer: e.actors[0]?.name ?? '',
            constructorArgs: [],
          });
          draw();
        }),
      ),
    );
    config.append(
      actions(
        btn('Install code only', () => {
          if (!captureEditors()) return;
          installations.add(artifactToAdd.value);
          draw();
        }),
      ),
      create('p', 'Install WASM for factories or upgrades without creating a contract instance.'),
    );
    for (const id of installations)
      config.append(
        box(
          'lab-row',
          create('code', (artifactById(id)?.fileName ?? '') + ' · ' + id.slice(4)),
          btn('Remove installation', () => {
            if (!captureEditors()) return;
            installations.delete(id);
            draw();
          }),
        ),
      );
    const presetSelect = select([
      ['', 'Choose a preset…'] as [string, string],
      ...PRESETS.map((p) => [p.id, p.name] as [string, string]),
    ]);
    const presetError = alertBox();
    const presetInfo = create('p', '');
    presetSelect.onchange = () => {
      presetError.textContent = '';
      const preset = PRESETS.find((item) => item.id === presetSelect.value);
      presetInfo.textContent = preset
        ? preset.description + ' Requires ' + preset.requirements.map((r) => r.label).join(', ') + '.'
        : '';
    };
    const loadPreset = btn('Load preset', async () => {
      presetError.textContent = '';
      const resolved = presetSelect.value
        ? resolvePreset(presetSelect.value, playgroundState().artifacts)
        : null;
      if (!resolved) return;
      if (resolved.missing.length) {
        presetError.textContent =
          'Missing required artifacts: ' +
          resolved.missing.map((m) => `${m.label} (${m.digest.slice(0, 8)}…)`).join(', ');
        return;
      }
      try {
        const { environment: saved } = await send('environment', {
          environment: { name: resolved.definition.name, actors: resolved.definition.actors },
        });
        const setupObj: Setup = {
          environment: saved!,
          artifactId: resolved.deployments[0]!.artifactId,
          file: resolved.deployments[0]!.file,
          deployer: resolved.deployments[0]!.deployer,
          constructorArgs: resolved.deployments[0]!.constructorArgs,
          deployments: resolved.deployments,
          installations: resolved.definition.installations,
        };
        edit(setupObj, resolved.definition, resolved.definition.steps);
      } catch (err) {
        warn(presetError, err);
      }
    });
    config.append(
      box(
        'lab-note',
        create('strong', 'PRESETS'),
        create(
          'p',
          'Load an editable plan and scenario for the common stacks. The default workspace stays empty.',
        ),
        box('lab-inline', field('Preset', presetSelect), loadPreset),
        presetInfo,
        presetError,
      ),
    );
    config.append(
      create(
        'p',
        'Start funds the actors and keeps one private worker for all deployments. Sessions expire after 15 idle minutes.',
      ),
      actions(
        btn(
          'Start worker',
          () =>
            withSetup((setup) => perform('start', { ...setup, environment: undefined, environmentId: e.id })),
          'primary',
        ),
        btn('Build scenario', () => withSetup(edit)),
      ),
      setupError,
    );
  }
  let previousEnvironment = env.value;
  env.onchange = () => {
    if (!captureEditors()) {
      env.value = previousEnvironment;
      return;
    }
    previousEnvironment = env.value;
    plans = [];
    draw();
  };
  draw();
  setup.append(config);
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
      create('p', (run.deployments?.length ?? 0) + ' deployments · Expires ' + time(run.expires)),
    );
  }
  if (!data.live.length)
    card.append(
      create(
        'p',
        'Start a worker to simulate functions on a private Fork. Refreshing this page keeps active sessions available.',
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
  if (entry.deployment)
    d.append(
      create(
        'code',
        'Target · ' + entry.deployment + (entry.artifactSha256 ? ' · digest ' + entry.artifactSha256 : ''),
      ),
    );
  if (entry.args?.length)
    d.append(
      create('code', 'Resolved inputs · ' + entry.args.map((a) => a.type + ' ' + display(a)).join(', ')),
    );
  if (entry.expected)
    d.append(create('code', 'Expected · ' + entry.expected.type + ' ' + display(entry.expected)));
  if (entry.expectedErrorMatched)
    d.append(create('code', 'Matched error · ' + JSON.stringify(entry.expectedErrorMatched)));
  if (entry.error) d.append(box('lab-error', entry.error));
  if (entry.errorInfo) {
    d.append(
      create(
        'code',
        'Error domain · ' +
          entry.errorInfo.domain +
          (entry.errorInfo.code ? ' · ' + entry.errorInfo.code : '') +
          (entry.errorInfo.contractError ? ' · ' + entry.errorInfo.contractError : ''),
      ),
    );
    if (entry.errorInfo.next) d.append(create('p', 'Next · ' + entry.errorInfo.next));
  }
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
          (sim.events ?? 'unavailable') +
          ' events · diagnostics ' +
          (sim.diagnostics ?? 'unavailable') +
          (sim.resources?.cpuInsns ? ' · CPU ' + sim.resources.cpuInsns : '') +
          (sim.resources?.memBytes ? ' · Memory ' + sim.resources.memBytes : ''),
      ),
    );
  if (entry.receipt)
    d.append(
      create(
        'code',
        'Private receipt · ' +
          entry.receipt.status +
          ' · Ledger ' +
          (entry.receipt.ledger ?? 'unavailable') +
          ' · changes ' +
          (entry.receipt.appliedChanges ?? 'unavailable'),
      ),
      create('code', entry.receipt.hash),
    );
  if (entry.codeIdentity) d.append(create('code', 'Active code identity · ' + entry.codeIdentity));
  if (entry.evidence)
    d.append(
      create(
        'code',
        'Runtime evidence · ' +
          [
            entry.evidence.backend ?? 'backend unavailable',
            entry.evidence.protocol ? 'Protocol ' + entry.evidence.protocol : 'protocol unavailable',
            entry.evidence.setupVersion !== undefined ? 'setup v' + entry.evidence.setupVersion : '',
          ]
            .filter(Boolean)
            .join(' · '),
      ),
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
            (e.deployment ?? '') === (last.deployment ?? '') &&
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
      create(
        'p',
        'Run a function to inspect its typed return value, fee estimate, resource evidence and any private receipt.',
      ),
    );
  const history = entries.map(evidence);
  if (last) history[entries.indexOf(last)].open = true;
  card.append(...history.reverse());
  return card;
}

type Draft = Pick<Step, 'fn' | 'actor' | 'args' | 'registerChild' | 'expectedCode'> & { deployment: string };
function consoleView(
  initialArtifact: PlaygroundArtifact,
  run: LabRun,
  perform: Perform,
  preview?: string,
  draft?: Draft,
) {
  const actors = run.setup.environment.actors;
  const deployments = run.deployments?.length ? run.deployments : run.deployment ? [run.deployment] : [];
  const plans = plansOf(run.setup);
  const artifactForAlias = (alias: string): PlaygroundArtifact => {
    const runtime = deployments.find((dep) => dep.alias === alias);
    if (runtime?.currentArtifactId) {
      const refreshed = artifactById(runtime.currentArtifactId);
      if (refreshed?.deployment.ready) return refreshed;
    }
    if (runtime?.artifactId && !runtime.currentArtifactId)
      return artifactById(runtime.artifactId) ?? initialArtifact;
    const plan = plans.find((item) => item.alias === alias);
    return (plan && artifactById(plan.artifactId)) || initialArtifact;
  };
  const chosenDeployment = draft?.deployment ?? deployments[0]?.alias ?? plans[0]?.alias ?? 'contract';
  const target = select(
    deployments.map((dep) => [dep.alias, dep.alias + ' · ' + short(dep.contract)]),
    chosenDeployment,
  );
  target.setAttribute('aria-label', 'Contract');
  const actor = actorOptions(actors, draft?.actor ?? run.setup.deployer);
  let a = artifactForAlias(chosenDeployment);
  const fn = select([]);
  function buildFns(preferred?: string) {
    const callable = a.functions.map((f) => [f.name, f.signature] as [string, string]);
    fn.replaceChildren(...callable.map(([value, title]) => new Option(title, value)));
    for (const [i, item] of a.functions.entries()) fn.options[i].disabled = !item.callable;
    if (preferred && a.functions.some((f) => f.name === preferred && f.callable)) fn.value = preferred;
    else if (!a.functions[fn.selectedIndex]?.callable)
      fn.selectedIndex = a.functions.findIndex((f) => f.callable);
  }
  buildFns(draft?.fn);
  const form = box('lab-card', create('strong', '03 · FUNCTION CALL'), create('h2', 'Test a function'));
  const fields = box('lab-stack');
  if (fn.selectedIndex < 0) {
    form.append(create('p', 'No functions have supported signatures.'));
    return form;
  }
  function draw() {
    fields.replaceChildren();
    const selected = deployments.find((d) => d.alias === target.value);
    if (!selected || (selected.artifactSha256 && selected.artifactSha256 !== a.sha256)) {
      fields.append(create('p', 'Active code has changed. Upload its verified WASM to enable calls.'));
      return;
    }
    const method = a.functions.find((f) => f.name === fn.value);
    if (!method) return;
    const same =
      draft && draft.fn === fn.value && draft.deployment === target.value && draft.actor === actor.value;
    const token = tokenInfo(a, target.value, appliedCalls(run));
    const args = argumentsFor(
      method.inputs,
      actors,
      same ? draft.args : [],
      [],
      a,
      deployments.map((dep) => ({ alias: dep.alias })),
      token,
    );
    const check = codeCheck(a, fn.value, run.setup, same ? draft : undefined);
    if (check.el.childElementCount) args.el.append(check.el);
    const last = run.entries.at(-1);
    const reviewed =
      preview &&
      last?.step.kind === 'simulate' &&
      last.deployment === selected.alias &&
      last.step.fn === method.name &&
      last.step.actor === actor.value &&
      last.artifactSha256 === a.sha256
        ? { token: preview, entry: structuredClone(last), deployment: { ...selected } }
        : undefined;
    const apply = btn(
      'Apply privately',
      () => {
        if (!reviewed || preview !== reviewed.token) return;
        const { token, entry, deployment } = reviewed;
        confirmPrivate(
          'Apply this call?',
          'This saves a change on the selected private worker. Trusted local execution does not verify signatures.',
          [
            run.setup.environment.name + ' · ' + entry.step.actor,
            'Deployment · ' + deployment.alias + ' · ' + deployment.contract,
            'Active WASM · ' + entry.artifactSha256,
            'Step · ' + stepSummary(entry.step),
            'Resolved inputs · ' + JSON.stringify(entry.args),
            'Preview · ' + display(entry.result),
          ],
          'Confirm private write',
          () => {
            if (preview !== token) return;
            invalidate();
            perform('apply', { ...ref(run), deployment: deployment.id, token });
          },
        );
      },
      'primary',
    );
    apply.disabled = !reviewed;
    const invalidate = () => {
      preview = undefined;
      apply.disabled = true;
    };
    args.el.oninput = invalidate;
    args.el.onchange = invalidate;
    // Nested editors can replace a whole row without firing input or change.
    args.el.addEventListener(
      'click',
      (event) => {
        if (event.target instanceof Element && event.target.closest('button')) invalidate();
      },
      true,
    );
    actor.onchange = () => {
      invalidate();
      draw();
    };
    const inputError = alertBox();
    const invoke = (action: 'read' | 'simulate') => {
      invalidate();
      try {
        perform(action, {
          ...ref(run),
          deployment: selected.id,
          step: {
            actor: actor.value,
            fn: fn.value,
            deployment: target.value,
            args: args.read(),
            ...(action === 'simulate' ? check.read() : {}),
          },
        });
      } catch (e) {
        warn(inputError, e);
      }
    };
    fields.replaceChildren(
      create('code', method.signature),
      create('p', method.doc || 'Inputs follow the compiled contract interface.'),
      args.el,
      inputError,
      box(
        'lab-note',
        create('b', 'What to expect'),
        create(
          'p',
          'Simulate previews the return without saving. Apply privately requires a one-use preview bound to this target, actor and resolved inputs. Read twice with the same arguments to compare state across writes.',
        ),
      ),
      actions(
        btn('Read', () => invoke('read')),
        btn('Simulate', () => invoke('simulate'), preview ? '' : 'primary'),
        apply,
      ),
    );
    if (token)
      fields.prepend(
        tokenPanel(
          run,
          a,
          target.value,
          token,
          (name) => {
            invalidate();
            fn.value = name;
            draw();
          },
          (name) => {
            invalidate();
            perform('read', {
              ...ref(run),
              deployment: selected.id,
              step: {
                actor: actor.value,
                deployment: selected.alias,
                fn: 'balance',
                args: [{ actorRef: name }],
              },
            });
          },
        ),
      );
  }
  fn.onchange = () => {
    preview = undefined;
    draw();
  };
  target.onchange = () => {
    preview = undefined;
    a = artifactForAlias(target.value);
    buildFns();
    draw();
  };
  form.append(field('Actor', actor), field('Deployment', target), field('Function', fn), fields);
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
        create('p', s.environment.name + ' · ' + new Date(run.started).toLocaleString()),
      ),
      create('small', run.finished ? 'Cleanup · ' + run.cleanup : 'Auto-stop · ' + time(run.expires)),
    ),
  );
  if (run.error) card.append(box('lab-error', run.error));
  const meta = details(
    'Runtime, authorization and receipts',
    create('code', 'Runtime · ' + run.id),
    create('code', 'Worker · ' + (run.worker ?? 'Starting')),
    create(
      'code',
      'Authorization · ' + (run.authorizationMode ?? 'trusted-local') + ' (signatures not verified)',
    ),
    create(
      'code',
      'Soroban Fork · ' +
        (run.backend ?? 'Unavailable') +
        ' · Starting ledger ' +
        (run.ledger ?? 'Unavailable'),
    ),
    create(
      'code',
      'Environment · ' + s.environment.name + ' · ' + s.environment.actors.length + ' funded actors',
    ),
    ...s.environment.actors.map((a) =>
      create('code', a.name + (a.role ? ' (' + a.role + ')' : '') + ' · ' + a.xlm + ' XLM · ' + a.address),
    ),
    ...(s.installations ?? []).map((id) =>
      create(
        'code',
        'Code only · ' +
          id.slice(4) +
          ' · Upload receipt · ' +
          (run.uploads?.[id.slice(4)]?.hash ?? 'Pending'),
      ),
    ),
    ...plansOf(s).map((plan) =>
      create(
        'code',
        'Planned ' +
          plan.alias +
          ' · ' +
          plan.file +
          ' · ' +
          plan.artifactId.slice(4, 12) +
          ' · deployer ' +
          plan.deployer,
      ),
    ),
  );
  card.append(meta);
  if (run.deployments?.length || run.deployment) {
    const list = box('lab-stack');
    for (const dep of run.deployments?.length ? run.deployments : [run.deployment!]) {
      list.append(
        box(
          'lab-deployment',
          create('strong', dep.alias + ' · ' + dep.contract),
          create(
            'code',
            (dep.parent ? 'Created by ' + dep.parent + ' · ' : '') +
              'Deployer · ' +
              (dep.deployer ?? 'unavailable'),
          ),
          create('code', 'WASM digest · ' + (dep.artifactSha256 ?? 'unavailable')),
          create('code', 'Verified code · ' + (dep.verifiedCodeSha256 ?? 'unavailable')),
          create('code', 'Upload receipt · ' + dep.upload),
          create('code', 'Deploy receipt · ' + dep.deploy + ' · Ledger ' + (dep.ledger ?? 'unavailable')),
          ...(dep.history?.length
            ? dep.history.map((h) =>
                create(
                  'code',
                  'Code changed · ' +
                    h.artifactSha256.slice(0, 12) +
                    '… → verified · receipt ' +
                    (h.receipt ?? 'unavailable') +
                    (h.refreshedArtifactId
                      ? ' · interface refreshed ' + h.refreshedArtifactId.slice(4, 12)
                      : ' · refresh interface by uploading the new WASM'),
                ),
              )
            : []),
        ),
      );
    }
    card.append(create('h3', 'Private deployments'), list);
  }
  return card;
}

function addDeploymentDialog(run: LabRun, perform: Perform) {
  const available = playgroundState().artifacts.filter((a) => a.deployment.ready && a.storedBytesVerified);
  const form = create('form');
  form.className = 'lab lab-dialog';
  panel.append(form);
  const alias = input('contract_' + ((run.deployments?.length ?? 0) + 1), 'Alias');
  const artifact = select(available.map((a) => [a.id, a.fileName + ' · ' + a.sha256.slice(0, 8)]));
  const deployer = select(
    run.setup.environment.actors.map((a) => [a.name, a.name]),
    run.setup.deployer,
  );
  const argsHost = box('lab-stack');
  const error = alertBox();
  let argsEditor: ReturnType<typeof argumentsFor> | null = null;
  function drawArgs() {
    const chosen = artifactById(artifact.value)!;
    if (chosen.constructor.present) {
      argsEditor = argumentsFor(
        chosen.constructor.inputs,
        run.setup.environment.actors,
        [],
        [],
        chosen,
        run.deployments?.map((d) => ({ alias: d.alias })) ?? [],
      );
      argsHost.replaceChildren(
        create('strong', 'CONSTRUCTOR · ' + chosen.constructor.signature),
        argsEditor.el,
      );
    } else {
      argsEditor = null;
      argsHost.replaceChildren(create('p', 'No constructor declared.'));
    }
  }
  artifact.onchange = drawArgs;
  drawArgs();
  const submit = btn(
    'Add and deploy privately',
    () => {
      const chosen = artifactById(artifact.value)!;
      let constructorArgs: DeploymentPlan['constructorArgs'];
      try {
        constructorArgs = argsEditor ? argsEditor.read() : [];
      } catch (e) {
        warn(error, e);
        return;
      }
      const deploymentPlan: DeploymentPlan = {
        alias: alias.value.trim(),
        artifactId: chosen.id,
        file: chosen.fileName,
        deployer: deployer.value,
        constructorArgs,
      };
      panel.close();
      perform('addDeployment', { id: run.id, revision: run.revision, deploymentPlan });
    },
    'primary',
  );
  form.append(
    create('h2', 'Add deployment to this worker'),
    create(
      'p',
      'Uploads and deploys another contract on the same private worker. Earlier deployments and receipts stay visible.',
    ),
    field('Alias', alias),
    field('Contract', artifact),
    field('Deployer', deployer),
    argsHost,
    error,
    actions(
      btn('Cancel', () => panel.close()),
      submit,
    ),
  );
  form.onsubmit = (e) => e.preventDefault();
}

export function playground(upload: () => void, heading: HTMLElement) {
  const root = box('lab'),
    body = box('lab-stack'),
    error = alertBox();
  const { view, id } = workspaceRoute()!;
  let draft: Draft | undefined;
  const home = btn(!demoMode && view === 'run' ? 'New worker' : '← Playground', () =>
    navigate(!demoMode && view === 'run' ? 'setup/new' : ''),
  );
  const refresh = btn('Refresh', () => void load());
  const tools = actions(home, refresh);
  tools.classList.add('bench-tools');
  heading.append(tools);
  root.append(error, body);

  async function perform(action: string, params: object) {
    if (body.inert) return;
    const requestId = crypto.randomUUID();
    body.inert = true;
    tools.inert = true;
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
            addDeployment: 'Uploading and deploying another contract…',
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
      if (!root.isConnected) return;
      if (run.id !== id || view !== 'run') navigate('run/' + run.id);
      else {
        if (action === 'simulate' || action === 'read') {
          const step = (params as { step: Step }).step;
          draft = { ...step, deployment: step.deployment ?? run.deployment?.alias ?? 'contract' };
        }
        if (action === 'apply' && draft) {
          const { deployment, actor, fn, args } = draft;
          draft = { deployment, actor, fn, args };
        }
        if (action === 'verifyCode') error.textContent = '';
        drawRun(result.run!, result.preview);
      }
    } catch (e) {
      warn(error, e);
    } finally {
      clearInterval(poll);
      body.inert = false;
      tools.inert = false;
      status.remove();
    }
  }
  const launch = (s: Scenario, all: boolean) =>
    reviewScenario(s, all, () => perform('replay', { id: s.id, version: s.version, all }));

  function artifactPairsForSetup(setup: Setup) {
    return plansOf(setup).map((plan) => ({ plan, artifact: artifactById(plan.artifactId) }));
  }
  function editor(setup: Setup, source?: Scenario, recorded?: Step[], presetName?: string) {
    const pairs = artifactPairsForSetup(setup);
    const missing = pairs.find((pair) => !pair.artifact || !pair.artifact.deployment.ready);
    if (missing || !pairs.length)
      return warn(error, Error('Re-upload the original verified contract to edit this scenario.'));
    body.replaceChildren();
    scenarioEditor(
      body,
      pairs.map((pair) => ({ artifact: pair.artifact! })),
      setup,
      launch,
      source,
      recorded,
      presetName ?? '',
      playgroundState().artifacts,
    );
  }
  function drawRun(run: LabRun, preview?: string) {
    const info = about(run);
    const controls = actions();
    const left = box('lab-stack');
    const plans = plansOf(run.setup);
    const deployedAliases = new Set((run.deployments ?? []).map((dep) => dep.alias));
    const pendingPlans = plans.filter((plan) => !deployedAliases.has(plan.alias));
    const live = !run.finished;
    const logs = details('Test logs · ' + run.logs.length, ...run.logs.map((l) => create('code', l)));
    if (live) {
      controls.append(btn('Stop & clean up', () => perform('stop', ref(run))));
      if (!run.busy && !run.scenario && ['ready', 'active'].includes(run.state))
        controls.append(
          btn('Reset', () =>
            confirmPrivate(
              'Reset private state?',
              'This removes the current worker and its saved changes. A new worker will replay your setup deployments.',
              [run.name, ...plans.map((p) => p.alias + ' · ' + p.file)],
              'Reset worker',
              () => perform('reset', ref(run)),
            ),
          ),
        );
      if (!run.busy && !run.scenario && run.state === 'active')
        controls.append(btn('Add deployment', () => addDeploymentDialog(run, perform)));
      if (!run.busy && run.state === 'active' && run.deployments?.length)
        controls.append(
          btn('Verify code identity', () => {
            const first = run.deployments?.[0];
            if (first) perform('verifyCode', { ...ref(run), alias: first.alias });
          }),
        );
    }
    if (!run.busy && ['ready', 'active'].includes(run.state) && pendingPlans.length) {
      const deployCard = box('lab-card', create('strong', '02 · DEPLOY'), create('h2', 'Review deployment'));
      for (const id of run.setup.installations ?? [])
        deployCard.append(create('code', 'Install code only · ' + id.slice(4)));
      for (const plan of pendingPlans) {
        const artifact = artifactById(plan.artifactId);
        deployCard.append(
          create(
            'p',
            'Upload and deploy only to this private worker; each deployment gets a distinct contract ID, salt and receipt.',
          ),
          create('code', plan.alias + ' · ' + plan.file + ' · ' + plan.artifactId.slice(4, 12)),
          create(
            'code',
            'Deploy as ' +
              plan.deployer +
              ' · Constructor (' +
              (plan.constructorArgs ?? []).map(display).join(', ') +
              ')' +
              (artifact ? ' · Protocol ' + artifact.requiredProtocol : ''),
          ),
        );
      }
      deployCard.append(actions(btn('Deploy privately', () => perform('deploy', ref(run)), 'primary')));
      left.append(deployCard);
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
                    : result.rejected
                      ? '⊘'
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
    else if (run.state === 'active') {
      const targetPlan = plansOf(run.setup).find(
        (p) => p.alias === (draft?.deployment ?? run.deployments?.[0]?.alias ?? plans[0]?.alias),
      );
      const artifact = targetPlan ? artifactById(targetPlan.artifactId) : artifactById(run.setup.artifactId);
      if (artifact?.deployment.ready) left.append(consoleView(artifact, run, perform, preview, draft));
      else left.append(box('lab-error', 'Reattach the original verified WASM before calling.'));
    }
    if (
      !run.scenario &&
      run.entries.length &&
      plans.every((plan) => artifactById(plan.artifactId)?.deployment.ready)
    ) {
      controls.append(
        btn('Save as scenario', () =>
          editor(
            run.setup,
            undefined,
            run.entries
              .filter((e) => !e.error && !e.rejected)
              .map((e) => {
                if (e.step.kind === 'simulate') {
                  const { registerChild, expectedCode, ...simulation } = e.step;
                  return simulation;
                }
                if (e.receipt && e.codeIdentity && e.codeIdentity !== e.artifactSha256)
                  return { ...e.step, expectedCode: e.codeIdentity };
                return e.step;
              }),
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
              btn(
                'Open local playground',
                () =>
                  (location.href =
                    'http://127.0.0.1:5191' +
                    (demoMode ? '/demo/playground' + location.search : '/sandbox/playground')),
              ),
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
      if (view === 'archive' && id && /^\d+$/.test(id)) {
        const response = await projectFetch('/api/playground/projects/reports/' + id);
        if (!response.ok) throw Error('Imported report unavailable.');
        const { report, steps } = (await response.json()) as { report: LabRun; steps?: Step[] };
        const raw = create('pre', JSON.stringify(report, null, 2));
        raw.className = 'project-report';
        body.replaceChildren(
          box(
            'lab-card',
            create('strong', 'IMPORTED REPORT · READ ONLY'),
            create('h2', report.name),
            create(
              'p',
              new Date(report.started).toLocaleString() +
                ' · ' +
                report.state +
                ' · ' +
                report.entries.length +
                ' recorded steps',
            ),
            create(
              'p',
              'This file records a previous session. Run a saved scenario on a fresh worker to verify its results.',
            ),
            ...(steps
              ? [
                  create(
                    'p',
                    'Review the completed calls below before saving a new scenario. Failed, pending and skipped steps are excluded.',
                  ),
                  ...steps.map((step) => create('code', stepSummary(step))),
                  actions(
                    btn(
                      'Review recorded calls',
                      () => editor(report.setup, undefined, steps, report.name),
                      'primary',
                    ),
                  ),
                ]
              : []),
            actions(btn('Build from setup', () => editor(report.setup))),
            details('Recorded inputs, results and logs', raw),
          ),
        );
        return;
      }
      if (view === 'draft' && id) {
        const worker = data.live.find((run) => run.id === id);
        if (!worker) throw Error('This worker has stopped. Return to Playground to choose a new setup.');
        editor(worker.setup);
        return;
      }
      if (view === 'edit' && id) {
        const s = data.scenarios.find((scenario) => scenario.id === id);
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
            (setup, preset, presetSteps) => editor(setup, undefined, presetSteps ?? undefined, preset?.name),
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
