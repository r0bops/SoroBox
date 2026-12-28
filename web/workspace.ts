import {
  currentSandbox,
  sections,
  type Section,
  navigateWorkspace,
  workspaceRoute,
  normalizeLocation,
  isDemoWorkspace,
} from './routes';
import './workspace.css';
import { recordedPreview } from './recorded-preview';
import { openRegression } from './regression';
import icons from './icons.json';
import { appearance, themeKey, themePreference, setTheme } from './theme';
import { app, panel, create, form, option, openPanel, showReport, notify, type Action } from './ui';
import { details, library, readFile as readLegacyFile } from './artifacts';
import { editScenario, newScenario, scenarios } from './scenarios';
import {
  handlePlaygroundFile,
  initPlayground,
  playgroundState,
  refreshPlayground,
  reopenArtifact,
  reattachLegacyWasm,
} from './playground';
import { previews, showResult } from './results';
import { playground, labRecords } from './lab';
import { data, editEnvironment, syncLab, navigate, send } from './lab-controls';
import { stage1 } from './stage1';
import { localApiOrigin } from './local-api';
import { notFound } from './not-found';
import { currentProjectChange, demoMode, projectId, storageKey } from './storage';
import { workspaceName, newProject, openProjects, importProject, exportProject } from './projects';
import { initFiles, fileRows, filesView, fileStats, formatSize, addFiles } from './files';
import { pickWasmFile } from './wasm-file';
import { desktopBridge, desktopSettingsCard, desktopRustProjectCard, maybeShowDesktopFirstRun } from './desktop';
import { integrationsView } from './integrations';
import { versionsView } from './versions';
import { suitesView } from './suites';
import { comparisonsView, inspectorView } from './inspector';
import { environmentsView, snapshotsView } from './environments';

type Icon = keyof typeof icons;
const pages = Object.keys(sections) as Section[];
interface Entry {
  kind: 'Actor' | 'Variable' | 'Environment' | 'Reference';
  name: string;
  value: string;
}
interface Row {
  remove?: { resource: string; id?: string; version?: number; index?: number; started?: string };
  createdAt?: string;
  localCalculation?: boolean;
  name: string;
  detail: string;
  open: Action;
}
const entriesKey = storageKey('entries');
function entries(): Entry[] {
  return JSON.parse(localStorage.getItem(entriesKey) ?? '[]');
}
let desktop = localStorage.getItem(storageKey('layout')) === 'desktop';
let page: Section = 'overview';

function go(destination: Section) {
  panel.close();
  navigateWorkspace(destination);
}

// The calculation editor returns the original Workbench destination IDs.
const afterEdit = (id: number) => go(id === 11 ? 'runs' : 'scenarios');
const startScenario = () => newScenario(afterEdit);

function privateScenarioButton(id: Icon, style = '') {
  const trigger = button('New private scenario', () => void privateScenario(trigger), id, style);
  return trigger;
}

async function privateScenario(trigger: HTMLButtonElement) {
  const region = trigger.closest('section')!;
  const hint = block('scenario-prompt');
  hint.setAttribute('role', 'region');
  hint.setAttribute('aria-label', 'Private scenario setup');
  hint.tabIndex = -1;
  hint.textContent = 'Checking your private workers…';
  region.querySelector('.scenario-prompt')?.remove();
  const anchor = trigger.closest('.list-heading') ?? trigger.parentElement!;
  anchor.after(hint);
  try {
    await syncLab();
  } catch {
    hint.replaceChildren(
      create('p', 'Playground unavailable. Check the server and try again.'),
      button('Try again', () => void privateScenario(trigger)),
    );
    hint.focus();
    return;
  }
  if (!hint.isConnected) return;
  const active = data.live.filter((run) => !run.busy && ['active', 'ready'].includes(run.state));
  if (active.length) {
    hint.remove();
    openPanel(
      'New private scenario',
      'Choose a worker to reuse its contracts and actors. Each replay starts on a fresh worker.',
    );
    for (const run of active)
      option(run.setup.environment.name, () => navigate('draft/' + run.id), run.name + ' · ' + run.state);
    option('Set up another environment', () => navigate('setup/new'));
    return;
  }
  const ready = playgroundState().artifacts.some((a) => a.storedBytesVerified && a.deployment.ready);
  const intro = data.live.length ? 'Your workers are busy.' : 'No private worker is running.';
  const next = !ready
    ? 'Upload a contract and create an environment.'
    : !data.environments.length
      ? 'Create an environment with test actors and balances.'
      : 'Choose an environment to review its actors and contracts.';
  const actions = block('actions');
  if (!ready) {
    actions.append(button('Upload WASM', upload, 'upload', 'primary'));
  } else if (!data.environments.length) {
    actions.append(
      button(
        'Create environment',
        () => editEnvironment(undefined, (e) => navigate('environment/' + e.id)),
        'plus',
        'primary',
      ),
    );
  } else {
    for (const env of data.environments)
      actions.append(button(env.name, () => navigate('environment/' + env.id), 'layers'));
  }
  actions.append(button('Plan a scenario', () => navigate('setup/new'), 'terminal'));
  hint.replaceChildren(
    create('h3', 'Draft a scenario without a worker'),
    create(
      'p',
      intro +
        ' ' +
        next +
        ' Choose Build scenario in Playground to add steps. A worker starts only when you run the scenario.',
    ),
    actions,
  );
  hint.focus();
}

function handleFile(file: File) {
  void (async () => {
    if (!playgroundState().loaded) await refreshPlayground();
    if (playgroundState().available) handlePlaygroundFile(file);
    else void readLegacyFile(file, () => go('contracts'));
  })();
}
const upload = () => pickWasmFile(handleFile);

function icon(id: Icon) {
  const el = create('i');
  el.setAttribute('aria-hidden', 'true');
  el.innerHTML = icons[id];
  return el;
}
function block(className: string) {
  const el = create('div');
  el.className = className;
  return el;
}
function button(label: string, action: Action, id?: Icon, className = '') {
  const el = create('button');
  el.className = className;
  el.title = label;
  el.setAttribute('aria-label', label);
  if (id) el.append(icon(id));
  el.append(create('span', label));
  el.onclick = action;
  return el;
}

function add(kind: Entry['kind']) {
  const field = {
    Actor: 'Public account ID',
    Variable: 'Value',
    Environment: 'Description',
    Reference: 'Contract ID',
  }[kind];
  const destination = {
    Actor: 'actors',
    Variable: 'actors',
    Environment: 'environments',
    Reference: 'contracts',
  } as const;
  form(
    'Add ' + kind.toLowerCase(),
    { Name: '', [field]: '' },
    ([name, value]) => {
      if (kind === 'Actor' && !/^G[A-Z2-7]{55}$/.test(value)) return 'Enter a public Stellar account ID.';
      if (kind === 'Reference' && !/^C[A-Z2-7]{55}$/.test(value)) return 'Enter a public contract ID.';
      const items = entries();
      if (items.some((e) => e.name === name && e.kind === kind)) return 'This name is already in use.';
      localStorage.setItem(entriesKey, JSON.stringify([...items, { kind, name, value }]));
      go(destination[kind]);
    },
    kind === 'Environment'
      ? 'Save browser notes here. To fund actors and start a private worker, create an environment in Playground.'
      : 'Stored in this browser. Never enter private keys or credentials.',
  );
}

function rows(section: Section): Row[] {
  const saved = localRows(section);
  return playgroundState().available ? [...labRecords(section), ...saved] : saved;
}
function localRows(section: Section): Row[] {
  const byKind = (...kinds: Entry['kind'][]): Row[] =>
    entries()
      .filter((e) => kinds.includes(e.kind))
      .map((e) => ({
        name: e.name,
        detail: 'Browser only · ' + e.kind,
        open: () => {
          openPanel(e.name, e.kind);
          panel.append(create('code', e.value));
        },
      }));
  switch (section) {
    case 'files':
      return fileRows(handleFile);
    case 'contracts':
      return [
        ...playgroundState().artifacts.map((artifact) => ({
          remove: { resource: 'artifact', id: artifact.id },
          name: artifact.fileName,
          detail: `${artifact.statusLabel} · Protocol ${artifact.requiredProtocol} · ${artifact.sha256.slice(0, 8)}…`,
          open: () => void reopenArtifact(artifact.id),
        })),
        ...library().map((item) => ({
          name: item.name,
          detail: 'Legacy metadata · Protocol ' + item.protocol + ' · Reattach WASM',
          open: () => details(item),
        })),
        ...byKind('Reference'),
      ];
    case 'actors':
      return byKind('Actor', 'Variable');
    case 'environments':
      return byKind('Environment');
    case 'scenarios':
      return scenarios().map((s) => ({
        name: s.name,
        localCalculation: true,
        detail: 'Browser calculation · ' + s.steps.length + ' steps',
        open: () => editScenario(s, afterEdit),
      }));
    case 'runs':
      return previews().map((r) => ({
        name: r.name,
        localCalculation: true,
        createdAt: r.createdAt,
        detail: 'Browser calculation · ' + r.time,
        open: () => showResult(r, afterEdit),
      }));
    default:
      return [];
  }
}

function layout(fromMenu: boolean) {
  desktop = !desktop;
  history.replaceState({ ...history.state, layout: undefined }, '', location.href);
  localStorage.setItem(storageKey('layout'), desktop ? 'desktop' : 'workbench');
  // The dialog close handler already refreshes ordinary views. Replacing
  // the header twice can drop focus between a key press and activation.
  if (!fromMenu || page === 'stage1' || page === 'playground') render();
}
function rename() {
  form('Rename workspace', { Name: workspaceName() }, ([name]) => {
    if (name.length > 30) return 'Use 30 characters or fewer.';
    localStorage.setItem(storageKey('name'), name);
    render();
  });
}
async function copyView() {
  const { path, project } = currentSandbox();
  const link = new URL('/sandbox' + (path === 'overview' ? '' : '/' + path), location.origin);
  if (project) link.searchParams.set('project', project);
  try {
    await navigator.clipboard.writeText(link.href);
    notify('Local view link copied. Export the project to share its data.');
  } catch {
    openPanel(
      'Link to this view',
      'This link opens local records on this server. Export a project to transfer data.',
    );
    const input = create('input');
    input.readOnly = true;
    input.value = link.href;
    input.setAttribute('aria-label', 'View link');
    panel.append(input);
    input.select();
  }
}
function workspaceMenu() {
  if (demoMode) {
    openPanel(
      'Demo workspace',
      'Demo contracts, environments and runs are saved separately from your projects.',
    );
    option('Back to demos', () => location.assign('/demo'));
    option('Open sandbox', () => location.assign('/sandbox'));
    option('Export project', exportProject, 'Save a portable copy');
    option(desktop ? 'Workbench' : 'Desktop', () => layout(true));
    return;
  }
  openPanel(workspaceName(), 'Changes are saved locally. Export a file to share or back up this project.');
  option('Copy link to this view', copyView, 'Bookmark this local view');
  option('New project', newProject);
  option('Open project', openProjects);
  option('Export project', exportProject, 'Save a portable file');
  option('Import project', importProject, 'Restore a separate copy');
  panel.append(create('hr'));
  option('Rename workspace', rename);
  option(
    desktop ? 'Workbench' : 'Desktop',
    () => layout(true),
    desktop ? 'Editor layout' : 'Dashboard layout',
  );
  option('Settings', () => go('settings'));
}
function help() {
  openPanel(
    'Help & shortcuts',
    'Upload a contract for a private scenario or use Local tools for a browser calculation.',
  );
  option('Search workspace', search, 'Ctrl / ⌘ K');
  option('Documentation', () => window.open('/docs', '_blank', 'noopener'), 'Guides and troubleshooting');
  option('Workspace menu', workspaceMenu);
  option('Playground demos', () => location.assign('/demo'), 'Try presets in a separate workspace');
  if (demoMode) option('Checkpoint 1 report', showReport, 'Read-only');
}
function search() {
  openPanel('Search workspace');
  const input = create('input');
  input.placeholder = 'Search tools and saved items';
  panel.append(input);
  const choices = pages
    .filter((key) => demoMode || key !== 'stage1')
    .flatMap((key) => [
      option(sections[key][0], () => go(key)),
      ...rows(key).map((row) => option(row.name, row.open, row.detail)),
    ]);
  choices.push(option('Failed TX → Proven Fix', openRegression, 'Compare and export a regression test'));
  const none = create('p', 'No results');
  none.hidden = true;
  panel.append(none);
  input.oninput = () => {
    for (const item of choices)
      item.hidden = !item.textContent.toLowerCase().includes(input.value.trim().toLowerCase());
    none.hidden = choices.some((item) => !item.hidden);
  };
  input.onkeydown = (e) => {
    if (e.key === 'Enter') choices.find((item) => !item.hidden)?.click();
  };
  input.focus();
}

function importFromTestnet() {
  openPanel(
    'Import from testnet',
    'Read the current instance and verify its WASM against the testnet code hash. This registers a local copy. Choose Testnet fork in Playground to use existing state.',
  );
  const input = create('input');
  input.placeholder = 'C…';
  input.setAttribute('aria-label', 'Testnet contract address');
  const error = create('p');
  error.setAttribute('role', 'alert');
  const submit = button(
    'Import contract',
    async () => {
      submit.disabled = true;
      try {
        const keyPrefix = storageKey('testnet:');
        const { imported } = await send('importTestnet', { contract: input.value.trim() });
        if (!imported) throw Error('No contract returned.');
        localStorage.setItem(keyPrefix + imported.artifactId, imported.contract);
        await refreshPlayground();
        if (!input.isConnected || !panel.open) return;
        openPanel(
          'Testnet contract imported',
          'Verified at ledger ' +
            imported.ledger +
            '. In the deployment plan, choose Testnet fork to read existing state or deploy a fresh copy.',
        );
        panel.append(create('code', imported.contract), create('code', 'SHA-256 ' + imported.digest));
        option('Open in Playground', () => navigate('setup/' + imported.artifactId));
      } catch (e) {
        error.textContent = e instanceof Error ? e.message : 'Import failed.';
      } finally {
        submit.disabled = false;
      }
    },
    'link',
    'primary',
  );
  panel.append(input, error, submit);
  input.focus();
}

function itemRow(row: Row, id: Icon) {
  const item = button(row.name, row.open, id, 'record');
  item.append(create('small', row.detail), icon('chevron-right'));
  const target = row.remove;
  if (target) {
    const line = block('resource-line');
    const label =
      target.resource === 'artifact'
        ? 'contract'
        : target.resource === 'archive'
          ? 'imported report'
          : target.resource;
    const remove = button(
      'Delete ' + label + ' ' + row.name,
      () => {
        openPanel(
          'Delete ' + label + '?',
          row.name + ' · This removes the saved ' + label + ' from this project. This cannot be undone.',
        );
        const error = create('p');
        error.setAttribute('role', 'alert');
        const confirm = button(
          'Delete ' + label,
          async () => {
            confirm.disabled = true;
            try {
              await send('remove', target);
              if (target.resource === 'artifact') {
                localStorage.removeItem(storageKey('testnet:' + target.id));
                await refreshPlayground();
              }
              if (confirm.isConnected) panel.close();
              render();
              notify('Deleted ' + row.name);
            } catch (e) {
              error.textContent = e instanceof Error ? e.message : 'Could not delete record.';
            } finally {
              confirm.disabled = false;
            }
          },
          'x',
        );
        panel.append(
          error,
          confirm,
          button('Cancel', () => panel.close()),
        );
      },
      'x',
      'icon-only',
    );
    remove.title = 'Delete ' + label + ' ' + row.name;
    line.append(item, remove);
    return line;
  }
  return item;
}

const sidebarPreference = storageKey('sidebar');
const narrowScreen = matchMedia('(max-width: 820px)');
let drawerOpen = false;
const expandedGroups = new Set<Section>();

function sidebarExpanded() {
  return narrowScreen.matches ? drawerOpen : localStorage.getItem(sidebarPreference) !== 'collapsed';
}

function syncSidebar() {
  const toggle = app.querySelector<HTMLButtonElement>('#sidebar-toggle');
  if (!toggle) return;
  const expanded = sidebarExpanded();
  app.classList.toggle('collapsed', !expanded);
  syncChoices('sidebar-choice', expanded ? 'Expanded' : 'Icons only');
  const label = expanded ? 'Collapse sidebar' : 'Expand sidebar';
  toggle.title = label;
  toggle.setAttribute('aria-label', label);
  toggle.setAttribute('aria-expanded', String(expanded));
  app.querySelector<HTMLElement>('.center')!.inert = narrowScreen.matches && expanded;
}

function toggleSidebar() {
  if (narrowScreen.matches) drawerOpen = !drawerOpen;
  else localStorage.setItem(sidebarPreference, sidebarExpanded() ? 'collapsed' : 'expanded');
  syncSidebar();
}

function closeDrawer() {
  if (!drawerOpen) return;
  drawerOpen = false;
  syncSidebar();
  app.querySelector<HTMLButtonElement>('#sidebar-toggle')?.focus();
}

narrowScreen.addEventListener('change', () => {
  drawerOpen = false;
  syncSidebar();
});

const groups = ['contracts', 'files', 'environments', 'scenarios', 'actors', 'integrations', 'runs'] as const;
type Group = (typeof groups)[number];

function populateSavedItems(key: Group, list: HTMLElement) {
  const items = document.createDocumentFragment();
  const entries = rows(key);
  if (key === 'runs') entries.sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? ''));
  const visible = key === 'runs' ? entries.slice(0, 5) : entries;
  if (!visible.length) items.append(create('p', key === 'runs' ? 'No runs yet' : 'No saved items'));
  for (const entry of visible) {
    const local = entry.localCalculation;
    const leaf = button(
      entry.name,
      entry.open,
      local ? 'workflow' : key === 'runs' ? 'clock-3' : 'file-text',
      'leaf',
    );
    leaf.title = entry.name + ' · ' + entry.detail;
    if (key === 'runs' || key === 'scenarios') {
      const source = local ? 'Local' : 'Private';
      leaf.append(create('small', source));
      leaf.setAttribute('aria-label', entry.name + ' · ' + source);
    }
    items.append(leaf);
  }
  list.replaceChildren(items);
}

function sidebar() {
  const nav = create('nav');
  nav.id = 'sidebar';
  nav.className = 'sidebar';
  nav.setAttribute('aria-label', 'Workspace');
  const main = block('sidebar-main');
  const tree = block('sidebar-tree');
  const bottom = block('sidebar-bottom');

  function destination(key: Section, name: string = sections[key][0]) {
    const item = button(name, () => go(key), sections[key][1], 'destination');
    if (page === key) item.setAttribute('aria-current', 'page');
    return item;
  }
  main.append(destination('overview'), destination('playground'),
    button('Failed TX → Proven Fix', () => { closeDrawer(); void openRegression(); }, 'workflow', 'destination'));
  if (demoMode) {
    const stage = destination('stage1', 'Test private sandbox');
    stage.title = 'Test private sandbox (Stage 1)';
    stage.setAttribute('aria-label', stage.title);
    stage.append(create('small', 'Stage 1'));
    main.append(stage);
  }
  function savedGroup(key: Group) {
    const name = key === 'runs' ? 'Recent runs' : sections[key][0];
    const row = block('sidebar-row');
    const list = block('saved-items');
    list.id = 'saved-' + key;
    const disclosure = button(
      '',
      () => {
        if (expandedGroups.has(key)) expandedGroups.delete(key);
        else expandedGroups.add(key);
        update();
      },
      'chevron-right',
      'disclosure',
    );
    disclosure.setAttribute('aria-controls', list.id);
    function update() {
      const open = expandedGroups.has(key);
      list.hidden = !open;
      if (open) populateSavedItems(key, list);
      disclosure.setAttribute('aria-expanded', String(open));
      disclosure.title = (open ? 'Collapse ' : 'Expand ') + name.toLowerCase();
      disclosure.setAttribute('aria-label', disclosure.title);
    }
    update();
    row.append(destination(key, name), disclosure);
    return [row, list] as const;
  }
  function plain(key: Section) {
    const row = block('sidebar-row');
    row.append(destination(key));
    return row;
  }
  const savedRows = new Map<Group, readonly [HTMLElement, HTMLElement]>();
  for (const key of groups) savedRows.set(key, savedGroup(key));
  tree.append(create('strong', 'Project'));
  for (const key of ['contracts', 'files', 'environments', 'actors', 'integrations'] as const) {
    const [row, list] = savedRows.get(key)!;
    tree.append(row, list);
  }
  tree.append(create('strong', 'Testing'));
  const [scenarioRow, scenarioList] = savedRows.get('scenarios')!;
  tree.append(scenarioRow, scenarioList, plain('suites'));
  const [runRow, runList] = savedRows.get('runs')!;
  tree.append(runRow, runList);
  tree.append(create('strong', 'Debugging'));
  for (const key of ['inspector', 'snapshots', 'comparisons'] as const) tree.append(plain(key));
  main.append(tree);
  bottom.append(
    button('Documentation', () => window.open('/docs', '_blank', 'noopener'), 'file-text', 'destination'),
    button('Help', help, 'circle-question-mark', 'destination'),
    destination('settings'),
  );
  nav.append(main, bottom);
  nav.addEventListener('click', (event) => {
    if ((event.target as Element).closest('.destination, .leaf')) closeDrawer();
  });
  return nav;
}

function refreshSavedItems() {
  for (const key of groups) {
    const list = app.querySelector<HTMLElement>('#saved-' + key);
    if (list && !list.hidden && !list.contains(document.activeElement)) populateSavedItems(key, list);
  }
}

function overview() {
  const container = block('overview');
  const steps = block('steps');
  const guide: [Section, string, string, Action, string, Icon][] = [
    [
      'contracts',
      'Add a contract',
      'Inspect a compiled WASM or save an address as a browser note. Notes do not import code.',
      upload,
      'Upload WASM',
      'upload',
    ],
    [
      'environments',
      'Configure an environment',
      playgroundState().available
        ? 'Name a private sandbox and set actor balances.'
        : 'Give your private sandbox configuration a name and a description.',
      () => add('Environment'),
      'Add environment',
      'plus',
    ],
    [
      'scenarios',
      playgroundState().available ? 'Build your first scenario' : 'Calculate locally in your browser',
      playgroundState().available
        ? 'Simulate calls, apply private changes and save assertions.'
        : 'Check values and assertions in this tab. Browser calculations do not run a contract.',
      startScenario,
      'New calculation',
      'workflow',
    ],
  ];
  for (const [key, name, description, action, label, id] of guide) {
    const section = create('section');
    const count =
      key === 'scenarios' && playgroundState().available ? labRecords(key).length : rows(key).length;
    const num = create('strong', '0' + (steps.childElementCount + 1));
    if (count) num.append(icon('circle-check'));
    const body = block('step-body');
    body.append(
      create('h2', count ? sections[key][0] : name),
      create('p', count ? count + ' saved in this workspace.' : description),
    );
    const actions = block('actions');
    if (playgroundState().available && key === 'environments')
      actions.append(button('New private environment', () => editEnvironment(), 'plus'));
    else if (playgroundState().available && key === 'scenarios')
      actions.append(privateScenarioButton('terminal'));
    else actions.append(button(label, action, id, key === 'contracts' ? 'primary' : ''));
    if (count)
      actions.append(button('View ' + sections[key][0].toLowerCase(), () => go(key), 'arrow-up-right'));
    else if (key === 'contracts')
      actions.append(button('Save address note in browser', () => add('Reference'), 'link'));
    body.append(actions);
    section.append(num, body);
    steps.append(section);
  }
  const proof = button('Failed TX → Proven Fix', openRegression, 'arrow-up-right', 'proof-link');
  proof.append(create('small', 'Replay a failure · Compare builds · Export a test'));
  const map = block('workspace-map');
  map.setAttribute('role', 'group');
  map.setAttribute('aria-label', 'Workspace tools');
  for (const [key, title, caption] of [
    ['playground', 'Playground', 'Simulate a call'],
    ['contracts', 'Contracts & versions', 'Inspect code and pin builds'],
    ['environments', 'Environments', 'Set actors and balances'],
    ['scenarios', 'Scenarios', 'Compose calls and assertions'],
    ['suites', 'Test suites', 'Test a range of inputs'],
    ['inspector', 'Inspector', 'Trace a failure'],
    ['comparisons', 'Comparisons', 'Compare two reports'],
    ['snapshots', 'Snapshots', 'Review starting state'],
    ['integrations', 'Integrations', 'Explore contract collections'],
  ] as const) {
    const tile = button(title, () => go(key), sections[key][1]);
    tile.setAttribute('aria-label', 'Open ' + title);
    tile.append(create('small', caption));
    map.append(tile);
  }
  steps.prepend(proof, map);
  const summary = create('aside');
  summary.className = 'summary';
  summary.append(create('h2', 'Workspace'));
  for (const key of ['contracts', 'environments', 'actors', 'integrations', 'scenarios', 'runs'] as const) {
    const row = block('summary-count');
    row.append(create('span', sections[key][0]), create('small', String(rows(key).length)));
    summary.append(row);
  }
  const files = block('summary-count');
  const count = create('small', String(fileStats().count));
  count.className = 'file-count';
  files.append(create('span', 'Files'), count);
  summary.append(files);
  if (!demoMode) {
    const projects = block('actions project-shortcuts');
    projects.append(button('New project', newProject, 'plus'), button('Open project', openProjects, 'folder'));
    summary.append(projects);
  }
  const note = block('note');
  note.append(
    icon('database'),
    create(
      'p',
      playgroundState().available
        ? 'Private environments and run reports are stored on this machine.'
        : 'This workspace is stored in your browser. Local calculations do not submit transactions.',
    ),
  );
  summary.append(note);
  container.append(steps, summary);
  return container;
}

function scenarioListing(section: 'scenarios' | 'runs') {
  const area = block('listing scenario-listing');
  const history = section === 'runs';
  const privateRows = playgroundState().available ? labRecords(section) : [];
  const local = localRows(section);
  if (!privateRows.length && !local.length) area.classList.add('empty');
  function group(title: string, description: string, action: HTMLElement, records: Row[], id: Icon) {
    const region = create('section');
    region.setAttribute('aria-label', title);
    const header = block('list-heading');
    const copy = block('list-copy');
    copy.append(create('h2', title), create('p', description));
    const actions = block('actions');
    actions.append(action);
    header.append(copy, actions);
    region.append(header, ...records.map((row) => itemRow(row, id)));
    area.append(region);
  }
  if (playgroundState().available)
    group(
      history ? 'Private runs' : 'Private scenarios',
      history
        ? 'Reports from contract tests on private workers.'
        : 'Deploy contracts, test calls and replay assertions on a private worker.',
      history
        ? button('Open scenarios', () => go('scenarios'), 'flask-conical')
        : privateScenarioButton('plus', 'primary'),
      privateRows,
      history ? 'rotate-ccw-clock' : 'flask-conical',
    );
  else if (!history)
    group(
      'Private scenarios',
      'Start the local playground to deploy contracts and run private tests with Docker.',
      button('View setup instructions', () => navigate(), 'terminal'),
      [],
      'flask-conical',
    );
  group(
    history ? 'Local results' : 'Local tools',
    history
      ? 'Browser calculations saved on this device.'
      : 'Browser calculations use local values. They run without Docker and never call a contract.',
    button('New calculation', startScenario, 'workflow', playgroundState().available ? '' : 'primary'),
    local,
    'workflow',
  );
  return area;
}

function settingsView() {
  const area = block('settings-view');
  const column = block('settings-column');
  const tools = block('settings-column');
  area.append(column, tools);
  function card(parent: HTMLElement, title: string, glyph: Icon) {
    const el = create('section');
    const heading = create('h2');
    heading.append(icon(glyph), title);
    el.append(heading);
    parent.append(el);
    return el;
  }
  function row(card: HTMLElement, title: string, hint: string, control: HTMLElement) {
    const line = block('pref-row');
    const label = block('pref-label');
    label.append(create('b', title), create('p', hint));
    line.append(label, control);
    card.append(line);
    return line;
  }
  function choices(name: string, options: string[], value: string, change: (choice: string) => void) {
    const group = block('choices');
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', name);
    for (const choice of options) {
      const el = button(choice, () => change(choice));
      el.setAttribute('aria-pressed', String(value === choice));
      group.append(el);
    }
    return group;
  }
  const look = card(column, 'Appearance', 'sliders-horizontal');
  const theme = choices('Theme', ['Light', 'Dark', 'System'], themePreference(), setTheme);
  theme.id = 'theme-choice';
  row(look, 'Theme', 'System follows your device.', theme);
  row(
    look,
    'Layout',
    'Choose a compact workbench or a roomier desktop.',
    choices('Layout', ['Workbench', 'Desktop'], desktop ? 'Desktop' : 'Workbench', (choice) => {
      if (desktop !== (choice === 'Desktop')) layout(false);
    }),
  );
  const sidebar = choices(
    'Sidebar',
    ['Expanded', 'Icons only'],
    sidebarExpanded() ? 'Expanded' : 'Icons only',
    (choice) => {
      if (sidebarExpanded() !== (choice === 'Expanded')) toggleSidebar();
    },
  );
  sidebar.id = 'sidebar-choice';
  row(look, 'Sidebar', 'Set the default width on larger screens.', sidebar).classList.add('pref-sidebar');

  const project = card(column, 'Project', 'folder');
  if (demoMode)
    row(
      project,
      'Demo workspace',
      'Demo data stays separate from your personal projects.',
      button('Exit demo', () => location.assign('/sandbox'), 'arrow-right'),
    );
  else {
    row(project, workspaceName(), 'Project name on this device.', button('Rename', rename));
    const controls = block('pref-actions');
    controls.append(
      button('New project', newProject, 'plus'),
      button('Open project', openProjects, 'folder'),
    );
    project.append(controls);
  }
  const storage = card(tools, 'Local storage', 'database');
  const details = block('storage-stat');
  details.id = 'file-storage-stat';
  storage.append(details);
  storage.append(
    create('p', 'Files are saved in this browser for this site. Clearing site data removes your copies.'),
  );
  const manage = block('pref-actions');
  manage.append(button('Manage files', () => go('files'), 'file-text'));
  storage.append(manage);
  if (playgroundState().available) {
    const cleanup = card(column, 'Worker cleanup', 'server');
    const result = create(
      'p',
      'Check this checkout for abandoned Stage 1 and Playground workers. Active and unverified resources stay untouched.',
    );
    result.setAttribute('role', 'status');
    const clean = button(
      'Clean up abandoned workers',
      async () => {
        clean.disabled = true;
        result.textContent = 'Checking Docker resources…';
        try {
          const { cleaned } = await send('cleanup', {});
          result.textContent = cleaned
            ? 'Removed ' + cleaned + ' abandoned worker group' + (cleaned === 1 ? '' : 's') + '.'
            : 'No verifiable abandoned workers found.';
        } catch {
          result.textContent = 'Cleanup incomplete. Check the Docker daemon and retry.';
        } finally {
          clean.disabled = false;
        }
      },
      'rotate-ccw-clock',
    );
    const container = block('pref-actions');
    container.append(clean);
    cleanup.append(result, container);
  }
  const backup = card(tools, 'Backup & restore', 'file-up');
  backup.append(
    create(
      'p',
      'Save a portable project file. Choose whether to include local files and run reports when you export.',
    ),
  );
  const transfers = block('pref-actions');
  transfers.append(button('Export project', exportProject, 'upload', 'pref-primary'));
  if (!demoMode) transfers.append(button('Import project', importProject, 'file-up'));
  backup.append(transfers);
  const keys = card(tools, 'Keyboard shortcuts', 'terminal');
  for (const [label, key] of [
    ['Search workspace', 'Ctrl / ⌘ K'],
    ['Open settings', 'Ctrl / ⌘ ,'],
    ['Help', '?'],
    ['Close window', 'Esc'],
  ]) {
    const line = block('shortcut');
    line.append(create('span', label), create('kbd', key));
    keys.append(line);
  }
  if (demoMode) tools.append(button('Checkpoint 1 report', showReport, 'activity'));
  return area;
}

function syncFileInfo() {
  const info = app.querySelector('#file-storage-stat');
  const stats = fileStats();
  if (info)
    info.replaceChildren(
      create('strong', stats.loaded ? formatSize(stats.bytes) : '…'),
      create('span', stats.error || (stats.count === 1 ? '1 file' : stats.count + ' files')),
    );
  const count = app.querySelector('.summary .file-count');
  if (count) count.textContent = String(stats.count);
}

function syncChoices(id: string, current: string) {
  app
    .querySelectorAll<HTMLButtonElement>('#' + id + ' button')
    .forEach((el) => el.setAttribute('aria-pressed', String(el.getAttribute('aria-label') === current)));
}

let reviewBuild: string | undefined;
function sectionContent(section: Exclude<Section, 'overview'>, heading: HTMLElement) {
  if (section === 'stage1') return stage1();
  if (section === 'playground') return playground(upload, heading);
  if (section === 'scenarios' || section === 'runs') return scenarioListing(section);
  if (section === 'integrations') return integrationsView(heading);
  const route = workspaceRoute();
  const target = route?.view === 'archive' ? 'archive:' + route.id : route?.view === 'run' ? route.id : undefined;
  if (section === 'suites' || section === 'inspector' || section === 'comparisons' || section === 'snapshots') {
    if (route?.view === 'proof') return recordedPreview(section, route.id);
    if (!playgroundState().loaded) return create('p', 'Loading workspace…');
    if (!playgroundState().available) {
      const preview = recordedPreview(section);
      if (target) preview.prepend(create('p', 'This run is only available on its local server. The preview below is a separate example.'));
      return preview;
    }
    if (section === 'inspector') return inspectorView(target);
    if (section === 'comparisons') return comparisonsView(target);
    if (section === 'snapshots') return snapshotsView();
    const candidate = reviewBuild;
    reviewBuild = undefined;
    return suitesView(candidate);
  }
  if (section === 'contracts' && route?.view === 'versions') {
    if (!playgroundState().loaded) return create('p', 'Loading versions…');
    return playgroundState().available ? versionsView() : recordedPreview('versions');
  }
  if (section === 'environments' && playgroundState().available) return environmentsView();
  if (section === 'contracts' && playgroundState().available) {
    const host = block('lab-stack');
    const actionsBar = block('actions lab-actions');
    actionsBar.append(
      button('Upload WASM', upload, 'upload', 'primary'),
      button('Import from testnet', importFromTestnet, 'link'),
      button('Versions', () => navigateWorkspace('contracts', 'versions/all'), 'boxes'),
      button('Save address note in browser', () => add('Reference'), 'link'),
    );
    host.append(actionsBar);
    const artifactRecords = rows('contracts');
    if (artifactRecords.length) {
      const artifacts = create('section');
      artifacts.setAttribute('aria-label', 'Verified local artifacts');
      artifacts.append(create('h2', 'Verified local artifacts'));
      for (const row of artifactRecords) artifacts.append(itemRow(row, 'boxes'));
      host.append(artifacts);
    }
    host.append(versionsView());
    if (desktopBridge()) {
      host.append(
        desktopRustProjectCard({
          onReviewBuild: (sha256) => {
            reviewBuild = sha256;
            go('suites');
          },
        }),
      );
    }
    return host;
  }
  if (section === 'settings') {
    const view = settingsView();
    const host = create('div');
    host.className = 'desktop-settings-host';
    if (desktopBridge()) host.append(desktopSettingsCard());
    view.append(host);
    return view;
  }
  if (section === 'files') return filesView(handleFile);
  const area = block('listing');
  const [label, id] = sections[section];
  const actions = block('actions');
  const message = {
    contracts: 'Upload a compiled WASM or save an address as a browser note. Notes do not import code.',
    environments: 'Save an environment and configure private actors in the playground.',
    actors: 'Add public identities and reusable values to the workspace.',
    integrations: 'No integration packages are installed. You can add a contract directly from the library.',
  }[section];
  switch (section) {
    case 'contracts':
      actions.append(
        button('Upload WASM', upload, 'upload', 'primary'),
        button('Preview versions', () => navigateWorkspace('contracts', 'versions/all'), 'boxes'),
        button('Save address note in browser', () => add('Reference'), 'link'),
      );
      break;
    case 'environments':
      actions.append(button('Add environment', () => add('Environment'), 'plus', 'primary'));
      break;
    case 'actors':
      actions.append(
        button('Add actor', () => add('Actor'), 'users', 'primary'),
        button('Add variable', () => add('Variable'), 'braces'),
      );
      break;
  }
  if (playgroundState().available) {
    if (section === 'environments' || section === 'actors') {
      actions.replaceChildren(
        button(
          section === 'actors' ? 'Configure private actors' : 'New private environment',
          () => editEnvironment(),
          'plus',
          'primary',
        ),
      );
      if (section === 'actors') actions.append(button('Add variable', () => add('Variable'), 'braces'));
    }
    actions.append(button('Open playground', () => navigate(), 'terminal'));
  }
  const records = rows(section);
  if (records.length) {
    area.append(actions);
    for (const row of records) area.append(itemRow(row, id));
  } else {
    area.classList.add('empty');
    area.append(icon(id), create('h2', 'No ' + label.toLowerCase() + ' yet'), create('p', message), actions);
  }
  return area;
}

function render() {
  panel.close();
  const route = workspaceRoute();
  if (!route) return notFound();
  const layout = history.state?.layout;
  if (layout === 'desktop' || layout === 'workbench') desktop = layout === 'desktop';
  page = route.section;
  const [name, id] = sections[page];
  const fresh = !pages.some((key) => rows(key).length);
  const title = page === 'overview' && fresh ? 'Welcome' : name;
  const workspace = workspaceName();
  document.title = title + (demoMode ? ' · Demo' : '') + ' · SoroBox';
  app.className = 'workspace ' + (desktop ? 'desktop' : 'workbench');
  const header = create('header');
  const brand = create('a');
  brand.className = 'brand';
  brand.href = '/';
  brand.setAttribute('aria-label', 'SoroBox home');
  brand.append(create('span', 'SoroBox'));
  const { logo, toggle } = appearance(desktop);
  brand.prepend(logo);
  const menu = button(workspace, workspaceMenu, 'folder', 'menu');
  if (demoMode) menu.classList.add('demo-menu');
  menu.append(icon('chevron-down'));
  const finder = button('Search workspace', search, 'search', 'finder');
  finder.append(create('kbd', 'Ctrl K'));
  const sidebarToggle = button('Toggle sidebar', toggleSidebar, 'panel-left', 'icon-only');
  sidebarToggle.id = 'sidebar-toggle';
  sidebarToggle.setAttribute('aria-controls', 'sidebar');
  header.append(
    brand,
    menu,
    finder,
    demoMode
      ? button('Exit demo', () => location.assign('/sandbox'), 'arrow-right', 'location')
      : button('Copy view link', copyView, 'link', 'location'),
    toggle,
    sidebarToggle,
  );
  const body = block('body');
  const center = block('center');
  const tabs = block('tabs');
  tabs.append(button(title, () => go(page), id));
  const heading = block('heading');
  heading.append(create('h1', page === 'overview' ? workspace : name));
  if (page === 'settings')
    heading.append(create('p', 'Manage this project and your preferences on this device.'));
  if (page === 'files') heading.append(create('p', 'Local copies for ' + workspace + '.'));
  if (page === 'playground')
    heading.append(
      create(
        'p',
        demoMode
          ? 'The demo workspace keeps its data separate from your projects.'
          : localApiOrigin ? 'Private Soroban Fork · Protocol 30 · No public writes' : 'Browser workspace',
      ),
    );
  if (page === 'stage1')
    heading.append(
      create('p', 'Statebox · Protocol 25 · Two private workers · Read-only public testnet access'),
    );
  if (page === 'overview')
    heading.append(
      create('h2', 'Can I ship this version of my Soroban contract, and what changed?'),
    );
  if (page === 'playground') heading.classList.add('bench-heading');
  else center.append(tabs);
  center.append(heading, page === 'overview' ? overview() : sectionContent(page, heading));
  const shade = block('sidebar-shade');
  shade.onclick = closeDrawer;
  body.append(sidebar(), shade, center);
  const footer = create('footer');
  footer.append(
    icon('server'),
    create('span', localApiOrigin ? 'Self-hosted' : 'Browser only'),
    icon('database'),
    create('span', 'Local data'),
    create(
      'span',
      page === 'stage1'
        ? 'Checkpoint 1'
        : playgroundState().available
          ? 'Private playground · Protocol 30'
          : 'No active runtime',
    ),
  );
  const scroll = app.querySelector('.sidebar-main')?.scrollTop ?? 0;
  app.replaceChildren(header, body, footer);
  syncFileInfo();
  syncSidebar();
  app.querySelector('.sidebar-main')!.scrollTop = scroll;
}
window.addEventListener('lab-refresh', () => {
  refreshSavedItems();
  if (page === 'environments') app.querySelector('.environments-view')?.dispatchEvent(new Event('studio-refresh'));
  if (page !== 'playground') return;
  const mode = app.querySelector('footer span:last-child');
  if (mode) mode.textContent = 'Private playground · Protocol 30';
});
window.addEventListener('theme-change', () => syncChoices('theme-choice', themePreference()));
initFiles(() => {
  refreshSavedItems();
  syncFileInfo();
  if (!panel.open && page === 'files') render();
});
app.ondragover = (event) => {
  event.preventDefault();
  if (event.dataTransfer?.types.includes('Files'))
    app.querySelector('.files-drop')?.classList.add('dragging');
};
app.ondragleave = (event) => {
  if (!(event.relatedTarget instanceof Node) || !app.contains(event.relatedTarget))
    app.querySelector('.files-drop')?.classList.remove('dragging');
};
app.ondrop = (event) => {
  event.preventDefault();
  app.querySelector('.files-drop')?.classList.remove('dragging');
  const files = Array.from(event.dataTransfer?.files ?? []);
  if (!files.length) return;
  if (page === 'files') void addFiles(files);
  else if (files.length === 1 && /\.wasm$/i.test(files[0].name)) handleFile(files[0]);
  else {
    openPanel(
      'Save local files?',
      files.length === 1
        ? 'Save a copy of “' + files[0].name + '” in this project on this device.'
        : 'Keep copies of ' + files.length + ' files in this project on this device.',
    );
    option('Save to Files', () => void addFiles(files));
  }
};
initPlayground(() => {
  if (!panel.open && page !== 'stage1' && page !== 'playground') render();
  if (playgroundState().available)
    void syncLab()
      .then(() => {
        if (!panel.open && page !== 'stage1' && page !== 'playground') render();
      })
      .catch(() => {});
  const hash = demoMode ? new URLSearchParams(location.search).get('reattach') : currentSandbox().reattach;
  if (playgroundState().available && hash && /^[a-f0-9]{64}$/.test(hash)) {
    const url = new URL(location.href);
    url.searchParams.delete('reattach');
    const state = demoMode
      ? history.state
      : { ...history.state, sandbox: { ...currentSandbox(), reattach: undefined } };
    history.replaceState(state, '', url);
    openPanel(
      'Reattach WASM',
      'Select the original file. Its SHA-256 must match the browser record before you can save it.',
    );
    panel.append(create('code', hash));
    option('Choose original WASM', () => reattachLegacyWasm({ name: '', hash, protocol: 25 }, () => {}));
  }
});
function routeChanged() {
  normalizeLocation();
  // Project and demo data are bound when the workspace module loads.
  if (isDemoWorkspace() !== demoMode || (!demoMode && currentSandbox().project !== projectId))
    return location.reload();
  drawerOpen = false;
  render();
}
window.addEventListener('workspace-navigation', routeChanged);
window.addEventListener('popstate', routeChanged);
window.addEventListener('storage', (event) => {
  if (event.key === sidebarPreference) syncSidebar();
  else if (event.key !== themeKey && currentProjectChange(event.key)) render();
});
panel.addEventListener('close', () => {
  // These views refresh their own data. Keep in-flight
  // replay results and selected execution source when a dialog closes.
  if (!panel.open && !['stage1', 'playground', 'inspector', 'suites', 'environments', 'integrations'].includes(page)) render();
});
window.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !panel.open) closeDrawer();
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
    event.preventDefault();
    search();
  }
  if (!panel.open && (event.ctrlKey || event.metaKey) && event.key === ',') {
    event.preventDefault();
    go('settings');
  }
  if (
    !panel.open &&
    event.key === '?' &&
    !(event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement)
  )
    help();
});
render();
if (!demoMode && currentSandbox().failedTx) {
  history.replaceState({ ...history.state, sandbox: { ...currentSandbox(), failedTx: false } }, '');
  openRegression();
} else maybeShowDesktopFirstRun();
