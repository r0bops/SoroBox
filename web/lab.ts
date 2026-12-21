import { editRecipe } from './environment-recipe';
import { callSigners } from './lab-controls';
import { stateOverrideDialog } from './state-override';
import { navigateWorkspace, workspaceRoute } from './routes';
import { functionList, actorsView, inspector, outputDock, glyph, writeEvidence } from './workbench';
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
import { copyButton, create, notify, panel } from './ui';
import { localApiOrigin } from './local-api';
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
  dialog,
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

export function labRecords(section: string) {
  if (section === 'environments')
    return data.environments.map((env) => ({
      remove: { resource: 'environment', id: env.id },
      name: env.name,
      detail: 'Private · ' + env.actors.length + ' actors',
      open: () => navigateWorkspace('environments', 'recipe/' + env.id),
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
  edit: (setup: Setup) => void,
  upload: () => void,
  example: () => Promise<void>,
  preferredEnv?: string,
) {
  const available = playgroundState().artifacts.filter((a) => a.deployment.ready && a.storedBytesVerified);
  const setup = box('lab-card bench-setup');
  const browser = box('bench-browser');
  const sidebar = box('bench-sidebar');
  const frame = box('bench-grid bench-config', browser, setup, sidebar);
  const contract = select(
    available.map((a) => [a.id, a.fileName]),
    preferred,
  );
  const bar = box('bench-context');
  const shell = box('bench-shell', bar, frame);
  function previewSetup(artifact?: PlaygroundArtifact, environment?: Environment) {
    browser.replaceChildren(functionList(artifact));
    sidebar.replaceChildren(actorsView(environment), sessions());
    const state = box('bench-status', glyph('server'), create('b', 'Setup'));
    bar.replaceChildren(state);
    if (artifact) {
      contract.value = artifact.id;
      bar.append(
        environment ? field('Environment', env) : field('Contract interface', contract),
        create('small', 'Protocol ' + artifact.requiredProtocol),
        actions(btn('Upload WASM', upload)),
      );
    } else bar.append(create('small', 'Private Soroban Fork · No worker selected'));
  }
  if (!available.length) {
    previewSetup(undefined, data.environments.find((e) => e.id === preferredEnv) ?? data.environments[0]);
    const problem = alertBox();
    const bundled = btn('Load bundled example', async () => {
      bundled.disabled = true;
      try {
        await example();
      } catch (err) {
        warn(problem, err);
      } finally {
        bundled.disabled = false;
      }
    });
    setup.append(
      box(
        'bench-upload',
        glyph('file-up'),
        create('strong', 'PRIVATE SETUP'),
        create('h2', 'Add your first contract'),
        create(
          'p',
          'Drop a compiled Soroban WASM here or select a file to inspect its interface and prepare a private deployment.',
        ),
        actions(
          btn('Upload WASM', upload, 'primary'),
          btn('Open Files', () => navigateWorkspace('files')),
        ),
      ),
      ...(!demoMode
        ? [
            actions(bundled),
            create(
              'p',
              'Adds a local oracle, consumer and test environment to this project. Review the scenario before running.',
            ),
            problem,
          ]
        : []),
      box(
        'bench-hint',
        'Compatible with Protocol 30. Starting a worker requires Docker and read access to Stellar testnet.',
      ),
    );
    return shell;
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
  let faultRules: Setup['faults'];
  let faultDraft = '';
  let faultError = '';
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
      const chosen = artifactById(contract.value) ?? available[0]!;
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
      ...(faultRules?.length ? { faults: faultRules } : {}),
    };
  }
  function withSetup(action: (setup: Setup) => void) {
    if (faultError) return warn(setupError, Error(faultError));
    if (!captureEditors()) return;
    try {
      action(setupData());
    } catch (e) {
      warn(setupError, e);
    }
  }
  function refreshWith(e: Environment) {
    shell.replaceWith(setupPanel(contract.value, perform, edit, upload, example, e.id));
  }
  function draw() {
    config.replaceChildren();
    planEditors = [];
    const e = currentEnvironment();
    if (!e) {
      previewSetup(artifactById(contract.value));
      config.append(
        create('p', 'Give your environment a name and choose starting balances.'),
        actions(btn('New environment', () => editEnvironment(undefined, refreshWith), 'primary')),
      );
      return;
    }
    ensurePlans(e);
    previewSetup(artifactById(plans[0].artifactId), e);
    config.append(
      actions(
        btn('Edit actors', () => editEnvironment(e, refreshWith)),
        btn('New environment', () => editEnvironment(undefined, refreshWith)),
      ),
    );

    if (e.recipe) {
      config.append(box('lab-row',
        create('p', 'Manual setup. Your saved startup plan has ' + e.recipe.deployments.length +
          ' deployments and ' + e.recipe.initialSteps.length + ' startup steps.'),
        btn('Open saved plan', () => navigateWorkspace('environments', 'recipe/' + e.id))));
    }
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
          delete plan.testnet;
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
        ...(plans.length > 1 ? [actions(up, down, remove)] : []),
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
        ...(plans.length > 1 ? [field('Depends on (optional)', depends)] : []),
      );
      const mode = select(
        [
          ['fresh', 'Fresh deployment'],
          ['testnet', 'Testnet fork'],
        ],
        plan.testnet !== undefined ? 'testnet' : 'fresh',
      );
      row.append(field('Deployment source ' + (index + 1), mode));
      mode.onchange = () => {
        if (!captureEditors(index)) return;
        if (mode.value === 'testnet') {
          plan.testnet = localStorage.getItem(storageKey('testnet:' + artifact.id)) ?? '';
          plan.constructorArgs = [];
        } else delete plan.testnet;
        draw();
      };
      if (plan.testnet !== undefined) {
        const source = input(plan.testnet, 'C…');
        source.oninput = () => {
          plan.testnet = source.value.trim();
        };
        row.append(
          field(
            'Testnet address ' + (index + 1),
            source,
            'Fetch state as needed on a fresh worker. The WASM must match. Writes remain private. Replays can see newer public data.',
          ),
        );
      } else if (artifact.constructor.present) {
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
    const extra = box(
      'bench-extra',
      field('Contract to add', artifactToAdd),
      actions(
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
        btn('Install code only', () => {
          if (!captureEditors()) return;
          installations.add(artifactToAdd.value);
          draw();
        }),
      ),
      create('p', 'Install WASM for factories or upgrades without creating a contract instance.'),
    );
    for (const id of installations)
      extra.append(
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
    const faultsArea = create('textarea');
    faultsArea.rows = 2;
    faultsArea.value = faultDraft;
    faultsArea.placeholder =
      '[{"id":"slow-read","method":"getLedgerEntries","ordinal":2,"action":"latency","delayMs":250}]';
    faultsArea.setAttribute('aria-label', 'Relay fault rules JSON');
    faultsArea.oninput = () => {
      faultDraft = faultsArea.value;
      faultError = '';
      const text = faultDraft.trim();
      if (!text) {
        faultRules = undefined;
        setupError.textContent = '';
        return;
      }
      try {
        const parsed = JSON.parse(text) as unknown;
        if (!Array.isArray(parsed)) throw Error('Fault rules must be a JSON array.');
        faultRules = parsed as Setup['faults'];
        setupError.textContent = '';
      } catch (err) {
        faultRules = undefined;
        faultError = 'Fault rules · ' + (err as Error).message;
        setupError.textContent = faultError;
      }
    };
    const faultField = field(
      'Private relay faults (optional, bounded JSON)',
      faultsArea,
      'Allowlisted read methods only (getNetwork, getLatestLedger, getLedgers, getLedgerEntries) with ordinal, action (latency, timeout, dropped-read, unavailable), delayMs, repetitions or durationMs. Confined to this worker; no destinations or host changes.',
    );
    config.append(
      create(
        'p',
        'Start funds the actors and keeps one private worker for all deployments. Sessions expire after 15 idle minutes.',
      ),
      faultField,
      actions(
        btn(
          'Start worker',
          () =>
            withSetup((setup) => perform('start', { ...setup, environment: undefined, environmentId: e.id })),
          'primary',
        ),
        btn('Build scenario', () => withSetup(edit)),
        btn('Save setup as environment', () => withSetup((setup) => {
          editRecipe({ ...e, id:'', name:(e.name+' copy').slice(0,64) }, {
            version:1, deployments:setup.deployments!, installations:setup.installations,
            faults:setup.faults, initialSteps:[],
          });
        })),
      ),
      setupError,
      extra,
    );
  }
  contract.onchange = draw;
  let previousEnvironment = env.value;
  env.onchange = () => {
    if (!captureEditors()) {
      env.value = previousEnvironment;
      return;
    }
    previousEnvironment = env.value;
    installations.clear();
    faultDraft = faultError = '';
    faultRules = undefined;
    plans = [];
    draw();
  };
  draw();
  setup.append(create('strong', 'PRIVATE SETUP'), create('h2', 'Configure worker'), config);
  return shell;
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
  if (!playgroundState().artifacts.some((a) => a.deployment.ready && a.storedBytesVerified))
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
  if (entry.storage?.length) d.append(writeEvidence(entry));
  if (entry.evidence?.trace === 'unavailable')
    d.append(
      create(
        'code',
        'Trace availability · unavailable — ' +
          (entry.evidence.traceReason ?? 'backend did not supply nested call trace identifiers'),
      ),
    );
  for (const item of entry.debug ?? []) {
    const pretty = create('code', item.decoded);
    pretty.className = 'decoded-xdr';
    const evidence = details(item.label, pretty);
    if (item.raw) evidence.append(details('Raw XDR', create('code', item.raw)));
    d.append(evidence);
  }
  for (const raw of entry.simulation?.authEntries ?? [])
    d.append(details('Requested authorization · Raw XDR', create('code', raw)));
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

function results(run: LabRun, compact = false) {
  const entries = run.entries;
  const last = [...entries].reverse().find((e) => !e.skipped);
  const card = compact
    ? box('bench-results')
    : box(
        'lab-card',
        create('strong', 'OBSERVED RESULTS'),
        create('h2', last ? last.step.fn : 'Awaiting a call'),
      );
  if (last) {
    const value = last.pending
      ? 'In progress'
      : (last.error ??
        (last.rejected
          ? 'Rejected as expected'
          : last.step.kind === 'advance' || last.step.kind === 'override'
            ? stepSummary(last.step)
            : display(last.result)));
    if (compact)
      card.append(
        create(
          'b',
          [last.deployment, last.step.fn].filter(Boolean).join('.') +
            ' · ' +
            last.step.actor +
            ' · ' +
            last.duration +
            ' ms',
        ),
      );
    card.append(
      box(
        'lab-value' + (last.error ? ' bad' : ''),
        create('span', value),
        create('small', last.result?.type ?? last.step.kind),
      ),
    );
    if (last.receipt) card.append(create('p', 'Applied privately · ' + short(last.receipt.hash)));
    else if (last.simulation && last.step.kind !== 'apply')
      card.append(
        create('p', (last.step.kind === 'simulate' ? 'Simulation' : 'Read') + ' · No saved changes'),
      );
    if (last.step.kind === 'read' || last.step.kind === 'assert') {
      const before = entries
        .slice(0, entries.indexOf(last))
        .reverse()
        .find(
          (e) =>
            !e.error &&
            (e.step.kind === 'read' || e.step.kind === 'assert') &&
            e.artifactSha256 === last.artifactSha256 &&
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
  if (last && !compact) history[entries.indexOf(last)].open = true;
  card.append(...history.reverse());
  return card;
}

type Draft = Pick<Step, 'fn' | 'actor' | 'args' | 'registerChild' | 'expectedCode'> & { deployment: string };
function consoleView(
  initialArtifact: PlaygroundArtifact,
  run: LabRun,
  perform: Perform,
  controls: HTMLElement,
  runtime: HTMLElement,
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
  // Remember navigation only. Preview tokens and argument values stay in memory.
  const key = storageKey('playground.selection');
  const [savedRun, savedAlias, savedActor, savedFn] = (sessionStorage.getItem(key) ?? '').split('/');
  const restore = savedRun === run.id && !draft;
  const alias = draft?.deployment ?? (restore ? savedAlias : '');
  const chosenDeployment =
    deployments.find((d) => d.alias === alias)?.alias ??
    deployments[0]?.alias ??
    plans[0]?.alias ??
    'contract';
  const target = select(
    deployments.map((dep) => [dep.alias, dep.alias + ' · ' + short(dep.contract)]),
    chosenDeployment,
  );
  target.setAttribute('aria-label', 'Contract');
  const actor = actorOptions(actors, draft?.actor ?? (restore ? savedActor : run.setup.deployer));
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
  buildFns(draft?.fn ?? (restore ? savedFn : undefined));
  const form = box('lab-card bench-editor');
  const fields = box('lab-stack');
  const browser = box('bench-browser');
  const sidebar = box('bench-sidebar');
  const environment = select(
    data.live
      .filter((item) => !item.scenario)
      .map((item) => [item.id, item.setup.environment.name + ' · ' + time(item.started)]),
    run.id,
  );
  environment.add(new Option('Configure another worker…', ''));
  environment.onchange = () =>
    navigate(environment.value ? 'run/' + environment.value : 'environment/' + run.setup.environment.id);
  const status = box(
    'bench-status running',
    create('b', run.origin?.historyHash ? 'Offline · ' + run.origin.ledger : run.setup.environment.cosigned ? 'Running · Two of two' : run.setup.environment.signed ? 'Running · Signed' : 'Running · Trusted'),
    create('small', 'Until ' + time(run.expires)),
  );
  const context = box(
    'bench-context',
    status,
    field('Environment', environment),
    field('Contract', target),
    field('Actor', actor),
  );
  if (run.lastAdvance) status.append(create('small', 'Advanced to ledger ' + run.lastAdvance.sequence));
  const grid = box('bench-grid', browser, form, sidebar);
  const dock = outputDock(run, () => results(run, true), runtime);
  const shell = box('bench-shell', context, grid, controls, dock);
  controls.prepend(
    btn('Snapshots' + (run.snapshots?.length ? ' · ' + run.snapshots.length : ''), () => {
      const form = dialog(
        'Worker snapshots',
        'Save a branch before trying another change. Restore returns this worker to the selected ledger, storage and call history. Snapshots expire when this worker stops or resets.',
      );
      const name = input('Branch ' + ((run.snapshots?.length ?? 0) + 1));
      name.maxLength = 30;
      const save = btn(
        'Save snapshot',
        () => {
          panel.close();
          perform('saveSnapshot', { ...ref(run), name: name.value });
        },
        'primary',
      );
      save.disabled = (run.snapshots?.length ?? 0) >= 4;
      form.append(field('Snapshot name', name, 'Up to four snapshots per worker.'), actions(save));
      for (const point of run.snapshots ?? []) {
        form.append(
          box(
            'lab-card',
            create('b', point.name),
            create('p', 'Ledger ' + point.sequence + ' · ' + point.steps + ' steps'),
            actions(
              btn('Restore', () =>
                confirmPrivate(
                  'Restore ' + point.name + '?',
                  'Changes after this point will be replaced. Save another snapshot first to keep the current branch.',
                  [run.name, 'Ledger ' + point.sequence],
                  'Restore snapshot',
                  () => perform('restoreSnapshot', { ...ref(run), snapshotId: point.id }),
                ),
              ),
              btn('Delete', () =>
                confirmPrivate(
                  'Delete snapshot?',
                  'The current worker state will stay unchanged.',
                  [point.name],
                  'Delete snapshot',
                  () => perform('deleteSnapshot', { ...ref(run), snapshotId: point.id }),
                ),
              ),
            ),
          ),
        );
      }
    }),
    btn('Advance ledger', () => {
      const form = dialog(
        'Advance private ledger',
        'Move this worker forward only. This clears the current simulation. Save as scenario includes this advance as a replayable step.',
      );
      const ledgers = input('1'),
        seconds = input('5'),
        targetSequence = input('', 'optional guarded target'),
        targetTimestamp = input('', 'optional Unix seconds');
      for (const [control, max] of [
        [ledgers, 1000000],
        [seconds, 31536000],
      ] as const) {
        control.type = 'number';
        control.min = '1';
        control.max = String(max);
        control.required = true;
      }
      targetSequence.type = 'number';
      targetSequence.min = '1';
      targetTimestamp.inputMode = 'numeric';
      form.append(
        field('Ledgers to close', ledgers),
        field('Total seconds to advance', seconds),
        field('Guarded forward target ledger (optional, requires target timestamp)', targetSequence),
        field('Guarded forward target Unix time (optional)', targetTimestamp),
        actions(
          btn('Cancel', () => panel.close()),
          btn(
            'Advance worker clock',
            () => {
              const useTarget = Boolean(targetSequence.value || targetTimestamp.value);
              if (useTarget) {
                if (!targetSequence.value || !targetTimestamp.value) {
                  warn(form, Error('Provide both a target ledger and target timestamp for a guarded forward target.'));
                  return;
                }
              } else if (!ledgers.reportValidity() || !seconds.reportValidity()) return;
              panel.close();
              perform('advance', {
                ...ref(run),
                ...(useTarget
                  ? {
                      targetSequence: Number(targetSequence.value),
                      targetTimestamp: targetTimestamp.value.trim(),
                    }
                  : {
                      ledgers: ledgers.valueAsNumber,
                      seconds: seconds.valueAsNumber,
                    }),
              });
            },
            'primary',
          ),
        ),
      );
    }),
    btn('Verify code identity', () => perform('verifyCode', { ...ref(run), alias: target.value })),
  );
  const editors = new Map<
    string,
    { args: ReturnType<typeof argumentsFor>; check: ReturnType<typeof codeCheck> }
  >();
  let listeners: AbortController | undefined;
  function choose(name: string) {
    if (name === fn.value) return;
    preview = undefined;
    fn.value = name;
    draw();
  }
  function draw() {
    listeners?.abort();
    listeners = new AbortController();
    fields.replaceChildren();
    sessionStorage.setItem(key, [run.id, target.value, actor.value, fn.value].join('/'));
    browser.replaceChildren(functionList(a, fn.value, choose));
    sidebar.replaceChildren(inspector(run, target.value));
    const selected = deployments.find((d) => d.alias === target.value);
    if (!selected || (selected.artifactSha256 && selected.artifactSha256 !== a.sha256)) {
      fields.append(create('p', 'Active code has changed. Upload its verified WASM to enable calls.'));
      return;
    }
    const method = a.functions.find((f) => f.name === fn.value);
    if (!method) {
      fields.append(create('p', 'This contract has no supported function signatures.'));
      return;
    }
    const same =
      draft && draft.fn === fn.value && draft.deployment === target.value && draft.actor === actor.value;
    const token = tokenInfo(a, target.value, appliedCalls(run));
    // Retain even partially edited vectors and JSON when switching functions.
    // Cached editors are discarded on the next worker response.
    const editorKey = JSON.stringify([selected.id, actor.value, method.name]);
    let editor = editors.get(editorKey);
    if (!editor) {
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
      editor = { args, check };
      editors.set(editorKey, editor);
    }
    const { args, check } = editor;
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
          run.setup.environment.signed
            ? 'The selected test actor signs this private write.'
            : 'This saves a change on the selected private worker. Trusted local execution does not verify signatures.',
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
    const reject = create('input');
    reject.type = 'checkbox';
    reject.checked = !!(same && last?.step.expectFailure && last.step.kind === 'simulate');
    const rejection = field('Expect a contract rejection', reject);
    rejection.className = 'expect-rejection';
    const unsigned = create('input');
    unsigned.type = 'checkbox';
    unsigned.checked = !!(same && last?.step.omitSignature);
    const unsignedOption = field(run.setup.environment.cosigned ? 'Omit the second signature' : 'Test a missing signature', unsigned);
    unsignedOption.className = 'expect-rejection';
    unsignedOption.hidden = !reject.checked;
    const credentials = callSigners(run.setup.environment,actor,same ? last?.step : undefined);
    credentials.el.onchange=invalidate;
    unsigned.onchange = invalidate;
    reject.onchange = () => {
      unsignedOption.hidden = !reject.checked;
      invalidate();
    };
    args.el.oninput = invalidate;
    args.el.onchange = invalidate;
    // Nested editors can replace a whole row without firing input or change.
    args.el.addEventListener(
      'click',
      (event) => {
        if (event.target instanceof Element && event.target.closest('button')) invalidate();
      },
      { capture: true, signal: listeners.signal },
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
            ...(action === 'simulate' && reject.checked && unsigned.checked ? {} : credentials.read()),
            ...(action === 'simulate'
              ? reject.checked
                ? {
                    expectFailure: true,
                    ...(unsigned.checked
                      ? { omitSignature: true, expectError: { domain: 'authorization' } }
                      : {}),
                  }
                : check.read()
              : {}),
          },
        });
      } catch (e) {
        warn(inputError, e);
      }
    };
    fields.replaceChildren(
      ...(method.signature.length > 48 ? [create('code', method.signature)] : []),
      ...(method.doc ? [create('p', method.doc)] : []),
      ...(method.inputs.length ? [] : [create('p', 'No arguments required.')]),
      args.el,
      rejection,
      credentials.el,
      ...(run.setup.environment.signed ? [unsignedOption] : []),
      inputError,
      actions(
        btn('Read', () => invoke('read')),
        btn('Simulate', () => invoke('simulate'), preview ? '' : 'primary'),
        apply,
      ),
      create(
        'small',
        'Read and Simulate leave state unchanged. Simulate first to review and apply a private write.',
      ),
    );
    if (token)
      sidebar.replaceChildren(
        inspector(
          run,
          target.value,
          tokenPanel(run, a, target.value, token, choose, (name) => {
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
          }),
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
  const methodLabel = field('Function', fn);
  methodLabel.className = 'bench-method';
  form.append(methodLabel, fields);
  draw();
  return shell;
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
  if (run.stateMode === 'captured-observations')
    card.append(create('p', run.origin?.historyHash ? 'Recorded ledger ' + run.origin.ledger + ' · upstream disabled' : 'Captured offline fixture · upstream disabled' +
      (run.branch?.rebound ? ' · fresh test signers' : '')));
  if (run.error) card.append(box('lab-error', run.error));
  const meta = details(
    'Runtime, authorization and receipts',
    create('code', 'Runtime · ' + run.id),
    create('code', 'Worker · ' + (run.worker ?? 'Starting')),
    create(
      'code',
      run.setup.environment.cosigned ? 'Authorization · Source and worker cosigner' : run.setup.environment.signed
        ? 'Authorization · Verified source signatures and Soroban enforcement'
        : 'Authorization · trusted-local (signatures not verified)',
    ),
    create(
      'code',
      'Soroban Fork · ' +
        (run.backend ?? 'Unavailable') +
        ' · Starting ledger ' +
        (run.ledger ?? 'Unavailable'),
    ),
    ...(run.lastAdvance
      ? [
          create(
            'code',
            'Last manual advance · Ledger ' +
              run.lastAdvance.sequence +
              ' · Unix time ' +
              run.lastAdvance.timestamp,
          ),
        ]
      : []),
    ...(run.stateMode || run.origin
      ? [
          create(
            'code',
            'State mode · ' +
              (run.stateMode ?? 'live-lazy-reads') +
              ' · Origin · ' +
              (run.origin?.source ?? 'unknown') +
              (run.origin?.mixedLedger ? ' · mixed-ledger capture (range exposed)' : '') +
              (run.origin?.liveSourceReachable === false ? ' · upstream disabled' : ''),
          ),
        ]
      : []),
    ...(run.transport
      ? [
          create(
            'code',
            'Transport · ' +
              run.transport.mode +
              ' · upstream attempts ' +
              run.transport.upstreamAttempts +
              (run.transport.matched !== undefined ? ' · matched ' + run.transport.matched : '') +
              (run.transport.misses ? ' · misses ' + run.transport.misses : ''),
          ),
        ]
      : []),
    ...(run.branch
      ? [
          create(
            'code',
            'Branch · parent checkpoint ' +
              (run.branch.parentCheckpointId ?? 'none') +
              ' · parent run ' +
              (run.branch.parentRunId ?? 'none') +
              (run.branch.rebound ? ' · signer rebinding (separately identified)' : ''),
          ),
        ]
      : []),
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
          ...(dep.testnet
            ? [create('code', 'Attached from testnet · ' + dep.testnet)]
            : [
                create('code', 'Upload receipt · ' + dep.upload),
                create(
                  'code',
                  'Deploy receipt · ' + dep.deploy + ' · Ledger ' + (dep.ledger ?? 'unavailable'),
                ),
              ]),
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
  if (localApiOrigin) heading.append(tools);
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
      // Docker network setup can interrupt the HTTP response after the
      // server has accepted a launch. Reconcile by ID without repeating a POST.
      if (e instanceof TypeError && ['start', 'reset', 'replay'].includes(action)) {
        for (let attempt = 0; attempt < 3 && root.isConnected; attempt++) {
          await new Promise((resolve) => setTimeout(resolve, 350 * (attempt + 1)));
          try {
            await syncLab();
            const session = data.live.find((item) => item.launchId === requestId);
            if (session && root.isConnected) {
              navigate('run/' + session.id);
              return;
            }
          } catch {
            /* Try the next read. */
          }
        }
      }
      warn(error, e);
    } finally {
      clearInterval(poll);
      body.inert = false;
      tools.inert = false;
      status.remove();
    }
  }
  const launch = (s: Scenario, all: boolean) =>
    reviewScenario(s, all, () =>
      perform('replay', { id: s.id, version: s.version, all, capture: true }),
    );

  function artifactPairsForSetup(setup: Setup) {
    return plansOf(setup).map((plan) => ({ plan, artifact: artifactById(plan.artifactId) }));
  }
  function editor(setup: Setup, source?: Scenario, recorded?: Step[], presetName?: string) {
    // A recorded run already includes all applied environment steps in order.
    recorded ??= setup.initialSteps;
    setup = { ...setup, initialSteps: undefined };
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
    const interactive = live && !run.scenario && !run.busy && run.state === 'active';
    let bench: HTMLElement | undefined;
    const logs = details('Test logs · ' + run.logs.length, ...run.logs.map((l) => create('code', l)));
    if (live) {
      controls.append(
        btn('Environment controls', () => navigateWorkspace('environments', 'run/' + run.id)),
        btn('Stop & clean up', () => perform('stop', ref(run))),
      );
      if (!run.busy && !run.scenario && !run.origin?.historyHash && ['ready', 'active'].includes(run.state))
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
      if (!run.busy && !run.scenario && !run.origin?.historyHash && run.state === 'active') {
        controls.append(btn('Add deployment', () => addDeploymentDialog(run, perform)));
        controls.append(
          btn('State overrides', () => stateOverrideDialog(run, () => navigate('run/' + run.id))),
        );
      }
      if (run.scenario && !run.busy && run.state === 'active' && run.deployments?.length) {
        const target = select(run.deployments.map((dep) => [dep.alias, dep.alias]));
        target.setAttribute('aria-label', 'Deployment to verify');
        controls.append(
          target,
          btn('Verify code identity', () => perform('verifyCode', { ...ref(run), alias: target.value })),
        );
      }
    }
    if (!run.origin?.historyHash) controls.append(
      btn('Durable checkpoints', () => {
        const form = dialog(
          'Durable checkpoints and branches',
          'Checkpoints persist complete worker state in SQLite, survive backend restarts, and restore into a fresh worker before switching. Saved reports stay immutable.',
        );
        const error = alertBox();
        const checkpoints = data.checkpoints ?? [];
        if (run.scenario && !live && run.stateMode === 'live-lazy-reads') {
          const saveFixture = btn('Save offline fixture', async () => {
            saveFixture.disabled = true;
            try {
              const result = await send('saveFixture', { id: run.id });
              const fixture = result.fixture as { id: string; contentHash: string; name: string };
              const download = btn('Download fixture JSON', () => {
                const blob = new Blob([JSON.stringify(result.fixture, null, 2)], { type: 'application/json' });
                const url = URL.createObjectURL(blob);
                const anchor = document.createElement('a');
                anchor.href = url;
                anchor.download = (fixture.name || 'fixture').replace(/[^a-zA-Z0-9._-]+/g, '-') + '.sorobox.json';
                document.body.append(anchor);
                anchor.click();
                anchor.remove();
                setTimeout(() => URL.revokeObjectURL(url), 2000);
              });
              form.append(
                box(
                  'lab-card',
                  create('b', 'Offline fixture saved'),
                  create('code', fixture.id + ' · ' + fixture.contentHash.slice(0, 16) + '…'),
                  create('pre', JSON.stringify(result.inspection, null, 2)),
                  actions(download),
                ),
              );
            } catch (failure) {
              warn(error, failure);
            } finally {
              saveFixture.disabled = false;
            }
          });
          form.append(
            box(
              'lab-card',
              create('p', 'This run recorded upstream reads. Export a portable fixture to replay it with upstream access disabled.'),
              actions(saveFixture),
            ),
          );
        }
        if (live && !run.busy && !['starting', 'stopping', 'failed', 'stopped', 'expired'].includes(run.state)) {
          const name = input('Checkpoint ' + (checkpoints.length + 1));
          name.maxLength = 60;
          const saveCheckpoint = btn('Save durable checkpoint', async () => {
            saveCheckpoint.disabled = true;
            try {
              await send('saveCheckpoint', { ...ref(run), name: name.value });
              panel.close();
              notify('Saved durable checkpoint.');
            } catch (failure) {
              warn(error, failure);
            } finally {
              saveCheckpoint.disabled = false;
            }
          });
          form.append(field('Checkpoint name', name), actions(saveCheckpoint));
        }
        if (!checkpoints.length) form.append(create('p', 'No durable checkpoints in this project yet.'));
        for (const point of checkpoints) {
          const branch = async () => {
            const signed = point.signed;
            if (signed && !confirm('This checkpoint came from a signed run. Temporary keys are not stored. Restore creates a separately identified rebound branch with fresh test identities. Continue?'))
              return;
            try {
              const result = await send('branchCheckpoint', {
                checkpointId: point.id,
                name: point.name + (signed ? ' rebound branch' : ' branch'),
                rebind: signed,
              });
              panel.close();
              navigate('run/' + result.run!.id);
            } catch (failure) {
              warn(error, failure);
            }
          };
          form.append(
            box(
              'lab-card',
              create('b', point.name),
              create(
                'p',
                'Created ' +
                  new Date(point.createdAt).toLocaleString() +
                  ' · fork point ledger ' +
                  point.sequence +
                  ' @ ' +
                  point.timestamp +
                  ' · ' +
                  point.steps +
                  ' steps · ' +
                  point.sizeBytes +
                  ' bytes · schema v' +
                  point.schemaVersion +
                  ' · Protocol ' +
                  point.protocol +
                  (point.parentCheckpointId ? ' · parent ' + point.parentCheckpointId.slice(0, 11) + '…' : '') +
                  ' · uncached reads can ' +
                  (point.uncachedReadsReachable ? 'reach the live source' : 'only use frozen captured observations'),
              ),
              actions(
                btn('Branch / restore into fresh worker', branch),
                btn('Delete', async () => {
                  try {
                    await send('deleteCheckpoint', { checkpointId: point.id });
                    panel.close();
                    notify('Deleted checkpoint.');
                  } catch (failure) {
                    warn(error, failure);
                  }
                }),
              ),
            ),
          );
        }
        form.append(error);
      }),
    );
    if (!live && !run.busy && data.history.length > 1) {
      controls.append(
        btn('Compare with report', () => {
          const form = dialog(
            'Compare run with a baseline',
            'Comparison matches stable step bindings and reports inputs, actor, clock, output, assertions, state and resource deltas. Fees and CPU/memory are simulation estimates.',
          );
          const error = alertBox();
          const choices: [string, string][] = data.history.filter((h) => h.id !== run.id).map((h) => [h.id, h.name + ' · ' + h.state]);
          if (!choices.length) {
            form.append(create('p', 'No other saved report to compare.'));
            return;
          }
          const baseline = select(choices);
          const compare = btn('Compare', async () => {
            error.textContent = '';
            try {
              const result = await send('compare', { baselineId: baseline.value, branchId: run.id });
              form.append(create('pre', JSON.stringify(result.comparison, null, 2)));
            } catch (failure) {
              warn(error, failure);
            }
          });
          form.append(field('Baseline report', baseline), actions(compare), error);
        }),
      );
    }
    if (!run.busy && ['ready', 'active'].includes(run.state) && pendingPlans.length) {
      const deployCard = box('lab-card', create('h2', 'Review deployment'));
      for (const id of run.setup.installations ?? [])
        deployCard.append(create('code', 'Install code only · ' + id.slice(4)));
      for (const plan of pendingPlans) {
        const artifact = artifactById(plan.artifactId);
        deployCard.append(
          create(
            'p',
            plan.testnet
              ? 'Attach a verified testnet instance to this worker · ' + plan.testnet
              : 'Upload and deploy only to this private worker. Each deployment gets a distinct contract ID, salt and receipt.',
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
        if (run.state === 'passed' && result) {
          const detail = create('details');
          detail.className = 'step-result';
          const row = create('summary');
          const code = result.expectedErrorMatched?.code;
          const outcome = result.rejected
            ? 'Rejected as expected' + (code !== undefined ? ' #' + code : '')
            : step.kind === 'assert'
              ? '✓ ' + display(result.result)
              : '✓ ' +
                (step.kind === 'advance' ? 'Advanced' : step.kind === 'override' ? 'State updated' : step.kind === 'apply' ? 'Applied' : step.kind === 'read' ? 'Read' : 'Simulated');
          const status = create('span', outcome);
          if (result.rejected) status.className = 'caught';
          row.append(
            create('span', step.actor),
            create('b', (step.deployment ? step.deployment + '.' : '') + step.fn),
            status,
          );
          detail.append(row, create('code', stepSummary(step)));
          plan.append(detail);
          return;
        }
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
              next.kind === 'advance'
                ? 'This step advances the private ledger and time.'
                : next.kind === 'override'
                  ? 'This step changes the private worker state. ' + stepSummary(next)
                  : next.kind === 'apply'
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
      if (artifact?.deployment.ready && interactive) {
        bench = consoleView(artifact, run, perform, controls, info, preview, draft);
        if (pendingPlans.length) bench.prepend(left);
      } else left.append(box('lab-error', 'Reattach the original verified WASM before calling.'));
    }
    if (
      !run.scenario &&
      !run.origin?.historyHash &&
      run.entries.length &&
      plans.every((plan) => artifactById(plan.artifactId)?.deployment.ready)
    ) {
      controls.append(
        btn('Save as scenario', () => {
          if ((run.overrides?.length ?? 0) !== run.entries.filter(e =>
            e.step.kind === 'override' && !e.error && !e.skipped).length) {
            warn(error, Error('This older run has state changes without replay inputs. Restore its checkpoint or record the changes again.'));
            return;
          }
          editor(
            run.setup,
            undefined,
            run.entries
              .filter((e) => !e.error && !e.pending && !e.skipped && (!e.rejected || e.step.expectFailure))
              .map((e) => {
                if (e.step.kind === 'simulate') {
                  const { registerChild, expectedCode, ...simulation } = e.step;
                  if (e.rejected && e.expectedErrorMatched?.code !== undefined)
                    return { ...simulation, expectError: { code: e.expectedErrorMatched.code } };
                  return simulation;
                }
                if (e.receipt && e.codeIdentity && e.codeIdentity !== e.artifactSha256)
                  return { ...e.step, expectedCode: e.codeIdentity };
                return e.step;
              }),
          );
        }),
      );
    }
    if (bench) {
      if (run.error) bench.prepend(box('lab-error', run.error));
      body.replaceChildren(bench);
    } else if (live && run.state === 'ready' && !run.scenario && pendingPlans.length) {
      const pane = box(
        'bench-grid bench-config',
        box('bench-browser', functionList(artifactById(pendingPlans[0].artifactId))),
        left,
        box('bench-sidebar', actorsView(run.setup.environment)),
      );
      const context = box(
        'bench-context',
        box(
          'bench-status running',
          create('b', run.setup.environment.signed ? 'Ready · Signed' : 'Ready · Trusted'),
        ),
        create('b', run.setup.environment.name),
        create('small', 'Auto-stop · ' + time(run.expires)),
      );
      body.replaceChildren(
        box(
          'bench-shell',
          context,
          pane,
          outputDock(
            run,
            () =>
              box(
                '',
                create(
                  'p',
                  run.error || 'Worker started. Review the contract and constructor before deploying.',
                ),
              ),
            info,
          ),
          controls,
        ),
      );
    } else {
      left.append(box('lab-card', logs));
      info.append(controls);
      body.replaceChildren(info, box('lab-grid', left, results(run)));
    }
    const currentBody = body.firstElementChild;
    if (live) {
      const delay =
        run.busy || ['starting', 'deploying', 'stopping'].includes(run.state)
          ? 1500
          : Math.max(1000, Date.parse(run.expires) - Date.now() + 5500);
      setTimeout(() => {
        if (body.isConnected && currentBody === body.firstElementChild && !body.inert && !panel.open)
          void load();
      }, delay);
    }
  }
  async function load() {
    error.textContent = '';
    try {
      if (!playgroundState().loaded) await refreshPlayground();
      if (!playgroundState().available) {
        home.hidden = true;
        const command = create('code', 'npm run dev:playground');
        const guide = create('a', 'First-time setup');
        guide.href = '/docs/installation#worker';
        const local = box(
          'lab-card',
          create('h2', 'Run locally'),
          create('p', 'For private contract execution, start Docker and run this command in your prepared SoroBox checkout.'),
          command,
          actions(copyButton(command, 'Copy command'), guide),
        );
        if (demoMode) {
          const { previewPresets } = await import('./demo-presets');
          body.replaceChildren(previewPresets(), local);
        } else {
          const demos = create('a', 'Explore demo presets');
          demos.href = '/demo/playground';
          local.append(create('p', 'To preview contracts in your browser, try a demo.'), demos);
          body.replaceChildren(local);
        }
        return;
      }
      await syncLab();
      if (data.warning) error.textContent = data.warning;
      if (!root.isConnected) return;
      if (!view && !demoMode) {
        const selected = sessionStorage.getItem(storageKey('playground.selection'))?.split('/')[0];
        const sessions = data.live.filter(
          (item) => !item.scenario && ['ready', 'active'].includes(item.state),
        );
        const active = sessions.find((item) => item.id === selected) ?? sessions[0];
        if (active) {
          navigateWorkspace('playground', 'run/' + active.id, true);
          return;
        }
      }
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
      home.hidden = !view || (!demoMode && !data.live.length);
      const presets =
        demoMode && !view
          ? (await import('./demo-presets')).demoPresets(upload, (setup, preset) =>
              editor(setup, undefined, preset.steps, preset.name),
            )
          : null;
      body.replaceChildren(
        ...(presets ? [presets] : []),
        setupPanel(
          view === 'setup' ? id : '',
          perform,
          (setup) => editor(setup),
          upload,
          async () => {
            const { loadExample } = await import('./demo-presets');
            await loadExample('reflector-oracle', (setup, preset) =>
              editor(setup, undefined, preset.steps, preset.name),
            );
          },
          view === 'environment' ? id : undefined,
        ),
      );
    } catch (e) {
      warn(error, e);
    }
  }
  void load();
  return root;
}
