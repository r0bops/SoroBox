import '@fontsource-variable/geist';
import '@fontsource-variable/geist-mono';
import './common.css';
import './workspace.css';
import icons from './icons.json';
import { appearance, themeKey } from './theme';
import { app, panel, create, form, option, openPanel, showReport, type Action } from './ui';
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
import { editEnvironment, syncLab, navigate } from './lab-controls';
import { stage1 } from './stage1';
import { storageKey } from './storage';
import { enableWasmDrop, pickWasmFile } from './wasm-file';

type Icon = keyof typeof icons;
const sections = {
  overview: ['Overview', 'layout-dashboard'],
  contracts: ['Contracts', 'boxes'],
  playground: ['Playground', 'terminal'],
  environments: ['Environments', 'layers'],
  actors: ['Actors & variables', 'users'],
  integrations: ['Integrations', 'blocks'],
  scenarios: ['Scenarios', 'flask-conical'],
  runs: ['Run history', 'rotate-ccw-clock'],
  stage1: ['Stage 1 tests', 'activity'],
  settings: ['Settings', 'settings-2'],
} as const;
type Section = keyof typeof sections;
const pages = Object.keys(sections) as Section[];
interface Entry {
  kind: 'Actor' | 'Variable' | 'Environment' | 'Reference';
  name: string;
  value: string;
}
interface Row {
  name: string;
  detail: string;
  open: Action;
}
const entriesKey = storageKey('entries');
function entries(): Entry[] {
  return JSON.parse(localStorage.getItem(entriesKey) ?? '[]');
}
const workspaceName = () => localStorage.getItem(storageKey('name')) || 'Untitled workspace';
let desktop = localStorage.getItem(storageKey('layout')) === 'desktop';
let page: Section = 'overview';

function go(destination: Section) {
  panel.close();
  const hash = '#/new/' + destination;
  if (location.hash === hash) render();
  else location.hash = hash;
}

// The calculation editor returns the original Workbench destination IDs.
const afterEdit = (id: number) => go(id === 11 ? 'runs' : 'scenarios');
const startScenario = () => newScenario(afterEdit);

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
      ? 'Save a local configuration. Starting a worker requires the CLI.'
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
        detail: e.kind,
        open: () => {
          openPanel(e.name, e.kind);
          panel.append(create('code', e.value));
        },
      }));
  switch (section) {
    case 'contracts':
      return [
        ...playgroundState().artifacts.map((artifact) => ({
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
        detail: 'Browser calculation · ' + s.steps.length + ' steps',
        open: () => editScenario(s, afterEdit),
      }));
    case 'runs':
      return previews().map((r) => ({
        name: r.name,
        detail: 'Browser calculation · ' + r.time,
        open: () => showResult(r, afterEdit),
      }));
    default:
      return [];
  }
}

function layout() {
  desktop = !desktop;
  localStorage.setItem(storageKey('layout'), desktop ? 'desktop' : 'workbench');
  render();
}
function rename() {
  form('Rename workspace', { Name: workspaceName() }, ([name]) => {
    if (name.length > 30) return 'Use 30 characters or fewer.';
    localStorage.setItem(storageKey('name'), name);
    render();
  });
}
function workspaceMenu() {
  openPanel(workspaceName(), 'Local workspace · This browser');
  option('Rename workspace', rename);
  option(desktop ? 'Workbench' : 'Desktop', layout, desktop ? 'Editor layout' : 'Dashboard layout');
  option('Checkpoint 1 report', showReport, 'Local CLI');
  option('Settings', () => go('settings'));
}
function help() {
  openPanel(
    'Help & shortcuts',
    'Start with an uploaded contract or create a scenario to run a calculation in your browser.',
  );
  option('Search workspace', search, 'Ctrl / ⌘ K');
  option('Workspace menu', workspaceMenu);
  option('Checkpoint 1 report', showReport, 'Read-only');
}
function search() {
  openPanel('Search workspace');
  const input = create('input');
  input.placeholder = 'Search tools and saved items';
  panel.append(input);
  const choices = pages.flatMap((key) => [
    option(sections[key][0], () => go(key)),
    ...rows(key).map((row) => option(row.name, row.open, row.detail)),
  ]);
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

function navigation() {
  const rail = create('nav');
  rail.setAttribute('aria-label', 'Workspace');
  for (const key of pages) {
    const [name, id] = sections[key];
    const item = button(name, () => go(key), id);
    if (page === key) item.setAttribute('aria-current', 'page');
    if (key === 'settings') rail.append(button('Help & shortcuts', help, 'circle-question-mark', 'help'));
    rail.append(item);
  }
  return rail;
}

function itemRow(row: Row, id: Icon) {
  const item = button(row.name, row.open, id, 'record');
  item.append(create('small', row.detail), icon('chevron-right'));
  return item;
}

function explorer() {
  const tree = create('aside');
  tree.className = 'explorer';
  const title = block('tree-title');
  title.append(
    create('strong', 'Explorer'),
    button(
      'New scenario',
      () => (playgroundState().available ? navigate() : startScenario()),
      'plus',
      'icon-only',
    ),
  );
  tree.append(title);
  for (const key of ['scenarios', 'contracts', 'environments', 'actors', 'integrations'] as const) {
    const [label, id] = sections[key];
    const group = button(label, () => go(key), id, 'group');
    const items = rows(key);
    group.prepend(icon(items.length ? 'chevron-down' : 'chevron-right'));
    if (page === key) group.setAttribute('aria-current', 'page');
    tree.append(group);
    for (const item of items) tree.append(button(item.name, item.open, 'file-text', 'leaf'));
  }
  const recent = block('recent');
  recent.append(button('Recent runs', () => go('runs'), 'rotate-ccw-clock', 'group'));
  const runs = rows('runs').slice(0, 4);
  if (!runs.length) recent.append(create('p', 'No runs yet.'));
  for (const run of runs) recent.append(button(run.name, run.open, 'clock-3', 'leaf'));
  tree.append(recent);
  return tree;
}

function overview() {
  const container = block('overview');
  const steps = block('steps');
  const guide: [Section, string, string, Action, string, Icon][] = [
    [
      'contracts',
      'Add a contract',
      'Inspect a compiled Soroban artifact or save a public contract reference.',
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
      'Build your first scenario',
      playgroundState().available
        ? 'Simulate calls, apply private changes and save assertions.'
        : 'Arrange operations and assertions, then run the calculation locally.',
      startScenario,
      'New scenario',
      'workflow',
    ],
  ];
  for (const [key, name, description, action, label, id] of guide) {
    const section = create('section');
    const count = rows(key).length;
    const num = create('strong', '0' + (steps.childElementCount + 1));
    if (count) num.replaceChildren(icon('circle-check'));
    const body = block('step-body');
    body.append(
      create('h2', count ? sections[key][0] : name),
      create('p', count ? count + ' saved in this workspace.' : description),
    );
    const actions = block('actions');
    if (playgroundState().available && key === 'environments')
      actions.append(button('New private environment', () => editEnvironment(), 'plus'));
    else if (playgroundState().available && key === 'scenarios')
      actions.append(button('Build in playground', () => navigate(), 'terminal'));
    else actions.append(button(label, action, id, key === 'contracts' ? 'primary' : ''));
    if (count)
      actions.append(button('View ' + sections[key][0].toLowerCase(), () => go(key), 'arrow-up-right'));
    else if (key === 'contracts')
      actions.append(button('Add deployed address', () => add('Reference'), 'link'));
    body.append(actions);
    section.append(num, body);
    steps.append(section);
  }
  const summary = create('aside');
  summary.className = 'summary';
  summary.append(create('h2', 'Workspace'));
  for (const key of ['contracts', 'environments', 'actors', 'integrations', 'scenarios', 'runs'] as const) {
    const [name, id] = sections[key];
    const row = button(name, () => go(key), id);
    row.append(create('small', String(rows(key).length)));
    summary.append(row);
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
  const testing = button('Test private sandbox', () => go('stage1'), 'activity', 'testing');
  testing.append(icon('chevron-right'));
  if (playgroundState().available)
    summary.append(button('Open playground', () => navigate(), 'terminal', 'testing'));
  summary.append(testing);
  container.append(steps, summary);
  return container;
}

function sectionContent(section: Exclude<Section, 'overview'>) {
  if (section === 'stage1') return stage1();
  if (section === 'playground') return playground(upload);
  const area = block('listing');
  if (section === 'settings') {
    for (const item of [
      { name: 'Workspace name', detail: workspaceName(), open: rename },
      { name: 'Switch layout', detail: desktop ? 'Desktop' : 'Workbench', open: layout },
      { name: 'Checkpoint 1 report', detail: 'Local CLI', open: showReport },
    ])
      area.append(itemRow(item, 'settings-2'));
    return area;
  }
  const [label, id] = sections[section];
  const actions = block('actions');
  const message = {
    contracts: 'Upload a compiled WASM or add a public contract address to begin.',
    environments: 'Save an environment and configure private actors in the playground.',
    actors: 'Add public identities and reusable values to the workspace.',
    integrations: 'No integration packages are installed. You can add a contract directly from the library.',
    scenarios: 'Create an ordered list of operations and assertions.',
    runs: 'Your results will appear here after you run a scenario.',
  }[section];
  switch (section) {
    case 'contracts':
      actions.append(
        button('Upload WASM', upload, 'upload', 'primary'),
        button('Add deployed address', () => add('Reference'), 'link'),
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
    case 'integrations':
      actions.append(button('Open contracts', () => go('contracts'), 'boxes'));
      break;
    case 'scenarios':
      actions.append(button('New scenario', startScenario, 'plus', 'primary'));
      break;
    case 'runs':
      actions.append(button('Open scenarios', () => go('scenarios'), 'workflow'));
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
    if (section === 'scenarios')
      actions.replaceChildren(
        button('New private scenario', () => navigate(), 'plus', 'primary'),
        button('Browser calculation', startScenario, 'workflow'),
      );
    if (section !== 'integrations' && section !== 'scenarios')
      actions.append(button('Open playground', () => navigate(), 'terminal'));
  }
  const records = rows(section);
  if (records.length) {
    area.append(actions);
    for (const row of records) area.append(itemRow(row, id));
  } else {
    area.classList.add('empty');
    area.append(
      icon(id),
      create('h2', section === 'runs' ? 'No runs yet' : 'No ' + label.toLowerCase() + ' yet'),
      create('p', message),
      actions,
    );
  }
  return area;
}

function render() {
  panel.close();
  const [, layout, route] = location.hash.split('/');
  if (layout === 'desktop' || layout === 'workbench') desktop = layout === 'desktop';
  page = pages.find((key) => key === route) ?? 'overview';
  const [name, id] = sections[page];
  const fresh = !pages.some((key) => rows(key).length);
  const title = page === 'overview' && fresh ? 'Welcome' : name;
  const workspace = workspaceName();
  document.title = title + ' · SoroBox';
  app.className = 'workspace ' + (desktop ? 'desktop' : 'workbench');
  const header = create('header');
  const brand = button('SoroBox', () => go('overview'), undefined, 'brand');
  const { logo, toggle } = appearance(desktop);
  brand.prepend(logo);
  const menu = button(workspace, workspaceMenu, 'folder', 'menu');
  menu.append(icon('chevron-down'));
  const finder = button('Search workspace', search, 'search', 'finder');
  finder.append(create('kbd', 'Ctrl K'));
  header.append(
    brand,
    menu,
    finder,
    button('Local workspace', workspaceMenu, 'database', 'location'),
    toggle,
    button('Toggle explorer', () => app.classList.toggle('toggle-tree'), 'panel-left', 'icon-only'),
  );
  const body = block('body');
  const center = block('center');
  const tabs = block('tabs');
  tabs.append(button(title, () => go(page), id));
  const heading = block('heading');
  heading.append(create('h1', page === 'overview' ? workspace : name));
  if (page === 'playground')
    heading.append(
      create('p', 'Stage 2 · Private Soroban Fork · Trusted local execution · No public writes'),
    );
  if (page === 'stage1')
    heading.append(
      create('p', 'Statebox · Protocol 25 · Two private workers · Read-only public testnet access'),
    );
  if (page === 'overview')
    heading.append(
      create('p', fresh ? 'Set up your first contract test.' : 'Manage your local contract tests.'),
    );
  center.append(tabs, heading, page === 'overview' ? overview() : sectionContent(page));
  body.append(navigation(), explorer(), center);
  const footer = create('footer');
  footer.append(
    icon('server'),
    create('span', 'Self-hosted'),
    icon('database'),
    create('span', 'Local data'),
    create(
      'span',
      page === 'stage1'
        ? 'Checkpoint 1'
        : playgroundState().available
          ? 'Private playground · Trusted local execution'
          : 'No active runtime',
    ),
  );
  app.replaceChildren(header, body, footer);
}
window.addEventListener('lab-refresh', () => {
  if (page !== 'playground') return;
  app.querySelector('.explorer')?.replaceWith(explorer());
  const mode = app.querySelector('footer span:last-child');
  if (mode) mode.textContent = 'Private playground · Trusted local execution';
});
enableWasmDrop(handleFile);
initPlayground(() => {
  if (!panel.open && page !== 'stage1' && page !== 'playground') render();
  if (playgroundState().available)
    void syncLab()
      .then(() => {
        if (!panel.open && page !== 'stage1' && page !== 'playground') render();
      })
      .catch(() => {});
  const hash = new URLSearchParams(location.search).get('reattach');
  if (playgroundState().available && hash && /^[a-f0-9]{64}$/.test(hash)) {
    history.replaceState(null, '', location.pathname + location.hash);
    openPanel(
      'Reattach WASM',
      'Select the original file. Its SHA-256 must match the browser record before you can save it.',
    );
    panel.append(create('code', hash));
    option('Choose original WASM', () => reattachLegacyWasm({ name: '', hash, protocol: 25 }, () => {}));
  }
});
window.addEventListener('hashchange', render);
window.addEventListener('storage', (event) => {
  if (event.key !== themeKey) render();
});
panel.addEventListener('close', () => {
  if (!panel.open && page !== 'stage1' && page !== 'playground') render();
});
window.addEventListener('keydown', (event) => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
    event.preventDefault();
    search();
  }
  if (!panel.open && event.key === '?') help();
});
render();
