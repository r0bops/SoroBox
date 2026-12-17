import '@fontsource-variable/geist';
import '@fontsource-variable/geist-mono';
import './design/layers.css';
import './common.css';
import './styles.css';
import { appearance } from './theme';
import screenUrl from './design/screens.json?url';
import vectors from './design/vectors.json';
import { app, all, bind, labels, layer, notify, openPanel, option, panel, showReport, create } from './ui';
import { wirePage } from './pages';
import { scenarios, editScenario } from './scenarios';
import { library, details } from './artifacts';
import { demo, saveDemo } from './demo';
import { activity, deploy, oracle, selectEnvironment, showEvent } from './workflows';
import { designMap } from './design-map';

export type View = 'workbench' | 'desktop';
type Screen = { title: string; html: string };
async function loadDesign() {
  const response = await fetch(screenUrl);
  if (!response.ok) throw Error('Workspace assets unavailable');
  return response.json();
}

const data = await loadDesign().catch((error) => {
  app.append(create('p', 'Could not load the workspace. Reload the page to try again.'));
  throw error;
});
const screens: Record<View, Record<number, Screen>> = data.screens;
const parts: Record<string, string> = data.parts;
const icons: Record<string, string> = vectors;

function expand(html: string): string {
  return html.replace(/<template data-part="(p\d+)"><\/template>/g, (_, id) => expand(parts[id]));
}

// Workbench frame numbers are the common destinations. Preserve the layout
// when a corresponding Desktop screen exists.
const desktopRoutes = [
  0, 26, 36, 16, 19, 20, 18, 21, 22, 23, 24, 27, 28, 15, 30, 6, 7, 8, 14, 13, 33, 12, 11, 9, 25, 35, 34, 29,
  32, 10, 31,
];
let view: View = 'workbench';
let page = 1;
let route = 1;

function navigate(layout: View, id: number) {
  panel.close();
  const hash = '#/' + layout + '/' + id;
  if (hash === location.hash) render();
  else location.hash = hash;
}

function go(destination: number) {
  const corresponding = desktopRoutes.indexOf(destination);
  if (view === 'desktop' && corresponding > 0) navigate(view, corresponding);
  else navigate('workbench', destination);
}

function mapScreens() {
  designMap(go, (id) => screens.workbench[id].title, desktopRoutes, navigate);
}

function workspace() {
  openPanel(
    localStorage.getItem('sorobox.workspace') || 'Protocol Lab',
    'Interactive sample workspace. Local CLI evidence is available separately.',
  );
  option('Overview', () => go(26));
  option(
    'Open empty workspace',
    () => {
      location.hash = '#/new/overview';
    },
    'Separate local data',
  );
  option('Workbench', () => navigate('workbench', 1), 'Editor layout');
  option('Desktop', () => navigate('desktop', 1), 'Dashboard layout');
  option('Design map', mapScreens, '70 screens · Shift D');
  option('Mock activity', () => activity(go), String(demo.events.length));
  option('Find a screen', search, 'Ctrl K');
  option('Checkpoint 1 report', showReport, 'Local CLI');
  option('Settings', () => go(25));
  option('Help & shortcuts', help);
}

function help() {
  openPanel(
    'Help & shortcuts',
    'This preview uses sample data. No wallet, worker or network transactions are started.',
  );
  option('Find a screen', search, 'Ctrl / ⌘ K');
  option('Workspace & layout', workspace, 'Protocol Lab');
  option('Oracle price shock', () => go(1), 'Ctrl / ⌘ Enter to run');
  option('Getting started', () => go(36));
  option('Product roadmap', () => go(35));
  option('Checkpoint 1 report', showReport);
}

function search() {
  openPanel('Quick open');
  const input = create('input');
  input.placeholder = 'Find a contract, scenario or run';
  input.setAttribute('aria-label', 'Search workspace');
  panel.append(input);
  option('Design map', mapScreens, 'All screens');
  option('Checkpoint 1 report', showReport, 'Local CLI');
  for (const item of scenarios()) option(item.name, () => editScenario(item, go), 'Local scenario');
  for (const item of library())
    option(
      item.name,
      () => details(item, undefined, () => deploy(go, item.name, item.protocol)),
      'Local metadata',
    );
  for (const layout of [view, view === 'desktop' ? 'workbench' : 'desktop'] as View[]) {
    for (const [id, screen] of Object.entries(screens[layout])) {
      const title = layout === 'workbench' && id === '20' ? 'Upload WASM · Rejected' : screen.title;
      option(title, () => navigate(layout, +id), layout + ' ' + id.padStart(2, '0'));
    }
  }
  const matches = all(':scope > button', panel);
  const empty = create('p', 'No matching screens.');
  panel.append(empty);
  input.oninput = () => {
    const terms = input.value.toLowerCase().trim().split(/\s+/);
    for (const result of matches)
      result.hidden = !terms.every((q) => result.textContent.toLowerCase().includes(q));
    empty.hidden = matches.some((b) => !b.hidden);
  };
  input.onkeydown = (e) => {
    const first = matches.find((b) => !b.hidden);
    if (e.key === 'Enter') first?.click();
    if (e.key === 'ArrowDown') first?.focus();
  };
  empty.hidden = true;
  input.focus();
}

const environments = () => selectEnvironment(go);
const runs: Record<string, number> = { 27: 1, 26: 13, 25: 9, 24: 7, 23: 12, 22: 31, 21: 14, 20: 10 };
const sections: Record<string, number> = {
  'Contract library': 16,
  Contracts: 16,
  Scenarios: 30,
  'Run history': 11,
  Runs: 11,
  Environments: 21,
  Actors: 24,
  'Actors & variables': 24,
  Integrations: 27,
  Settings: 25,
  Overview: 26,
  'Oracle price shock': 1,
  'Price conditions': 6,
  'State sanity': 31,
  'Trustless Work': 15,
  'Private sandbox A': 22,
  'Private sandbox B': 21,
  'Stellar testnet': 15,
  'oracle.wasm': 16,
  'consumer.wasm': 17,
  'statebox.wasm': 18,
  Reflector: 28,
};

function wireShell() {
  const icon = (id: string, action: () => void, title: string) =>
    all('[data-icon="' + id + '"]').forEach((node) => bind(node, action, title));
  const toggle = (name: string) => () => app.classList.toggle(name);
  const close = () =>
    go(({ 19: 16, 20: 16, 23: 22, 29: 27, 32: 6, 33: 1, 34: 16 } as Record<number, number>)[route] ?? 26);
  bind(layer('Workspace menu'), workspace, localStorage.getItem('sorobox.workspace') || 'Protocol Lab');
  bind(layer('Workspace menu')?.nextElementSibling as HTMLElement, workspace, 'Switch workspace layout');
  bind(layer('Destination'), environments, 'Select environment');
  bind(layer('Quick open'), search, 'Quick open');
  bind(layer('Search'), search, 'Search');
  bind(layer('Help'), help, 'Help');
  bind(layer('Explorer'), route === 37 ? () => go(1) : toggle('toggle-files'), 'Explorer');
  bind(layer('Recent runs'), () => go(11));
  icon('panel-left', toggle('toggle-files'), 'Toggle explorer');
  icon('panel-right', toggle('hide-right'), 'Toggle inspector');
  icon('columns-2', toggle('hide-right'), 'Toggle inspector');
  icon('panel-right-close', toggle('hide-right'), 'Close inspector');
  icon('panel-bottom', layer('Scenario sequence') ? toggle('toggle-trace') : () => go(40), 'Toggle console');
  icon('panel-bottom-close', toggle('toggle-trace'), 'Close console');
  icon('arrow-left', () => history.back(), 'Back');
  icon('arrow-right', () => history.forward(), 'Forward');
  icon('ellipsis', workspace, 'Workspace menu');
  icon(
    'bell',
    () => {
      const pending = demo.events.find((event) => event.id === demo.pending);
      if (pending) showEvent(pending, go);
      else go(13);
    },
    'Pending submissions',
  );
  icon('x', close, 'Close document');
  for (const node of all('[data-icon="copy"]')) {
    bind(
      node,
      async () => {
        const text = node.previousElementSibling?.textContent || node.parentElement!.textContent;
        try {
          await navigator.clipboard.writeText(text);
          notify('Copied ' + text);
        } catch {
          openPanel('Copy value', text);
        }
      },
      'Copy value',
    );
  }
  for (const node of all('[data-layer]')) {
    const name = node.dataset.layer!;
    const target = sections[name.replace(/^Open | group$/g, '')] || runs[name.replace(/^History /, '')];
    if (target) bind(node, () => go(target), name);
  }
  for (const [name, count] of Object.entries({ Scenarios: 5, Reflector: 2, Contracts: 3, Environments: 3 })) {
    const group = layer(name + ' group');
    if (!group) continue;
    const arrow = group.querySelector('i');
    bind(
      arrow,
      () => {
        const collapsed = group.classList.toggle('collapsed');
        let next = group.nextElementSibling as HTMLElement;
        for (let i = 0; next && i < count; i++) {
          next.hidden = collapsed;
          if (!collapsed) next.classList.remove('collapsed');
          next = next.nextElementSibling as HTMLElement;
        }
      },
      'Toggle ' + name,
    );
  }
  bind(layer('Open oracle.wasm'), () => oracle(go), 'Open oracle.wasm');
  for (const id of ['A', 'B'] as const)
    bind(
      layer('Open Private sandbox ' + id),
      () => {
        demo.selected = id;
        saveDemo();
        go(22);
      },
      'Open Private sandbox ' + id,
    );
  bind(layer('Second document'), () => go(17));
  bind(layer('Third document'), () => go(11));
  bind(
    app.querySelector<HTMLElement>('[data-layer="Project files"] [data-icon="plus"]'),
    search,
    'Open document',
  );
  const { logo, toggle: themeSwitch } = appearance(view === 'desktop');
  const wordmark = labels('SoroBox')[0];
  wordmark.previousElementSibling!.replaceWith(logo);
  bind(wordmark, () => go(26), 'SoroBox');
  logo.onclick = () => go(26);
  if (view === 'workbench') layer('Title bar')!.lastElementChild!.append(themeSwitch);
  for (const n of labels('RL')) bind(n, workspace);
  for (const n of labels('Sample data')) bind(n, mapScreens, 'Design map · Sample data');
  if (view === 'desktop') {
    const rail = app.firstElementChild!.firstElementChild!;
    for (const n of all('span', rail)) {
      const target = sections[n.textContent];
      if (target) bind(n.parentElement, () => go(target), n.textContent);
      if (n.textContent === 'Help & shortcuts') bind(n.parentElement, help);
      if (n.textContent === 'Protocol Lab') bind(n.parentElement!.parentElement, workspace, 'Protocol Lab');
    }
    const header = app.firstElementChild!.children[1].firstElementChild!;
    header.classList.add('desktop-header');
    header.lastElementChild!.append(themeSwitch);
    bind(labels('Search workspace…', header)[0]?.parentElement, search, 'Quick open');
    for (const el of all('span', header)) {
      if (/sandbox|testnet/i.test(el.textContent)) bind(el.parentElement, environments);
    }
    icon('circle-question-mark', help, 'Help');
    for (const n of all('[data-icon="chevron-down"]', header)) bind(n, environments, 'Select environment');
    if (page === 4 || page === 5) {
      (rail as HTMLElement).inert = true;
      (rail.nextElementSibling as HTMLElement).inert = true;
    }
  }
}

function render() {
  panel.close();
  const [, layout, id] = location.hash.split('/');
  view = layout === 'desktop' ? 'desktop' : 'workbench';
  page = screens[view][Number(id)] ? Number(id) : 1;
  route = view === 'desktop' ? desktopRoutes[page] : page;
  const screen = screens[view][page];
  document.title = screen.title + ' • SoroBox';
  app.className = view;
  app.dataset.page = String(page);
  app.innerHTML = expand(screen.html);
  for (const icon of all('[data-vector]')) {
    icon.innerHTML = icons[icon.dataset.vector!];
    icon.firstElementChild!.setAttribute('aria-hidden', 'true');
  }
  const root = app.firstElementChild!;
  if (route === 36) {
    root.children[1].children[1].setAttribute('data-layer', 'Project files');
    for (const n of all('span', root.children[1].children[1])) {
      const target = sections[n.textContent];
      if (target) bind(n.parentElement, () => go(target));
    }
    bind(labels('Select environment')[0]?.parentElement, environments);
  }
  const content =
    view === 'desktop'
      ? (root.children[2] ?? root.children[1].children[1])
      : root.children[1].lastElementChild!;
  content.classList.add('content');
  if (layer('Scenario sequence')) {
    content.lastElementChild!.classList.add('trace');
    content.classList.add('experiment');
  }
  wireShell();
  wirePage(route, content as HTMLElement, go, runs);
  window.scrollTo(0, 0);
  if (layout === 'design') mapScreens();
}
window.addEventListener('hashchange', render);
window.addEventListener('keydown', (event) => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
    event.preventDefault();
    search();
  } else if (!panel.open) {
    if (event.key === 'Escape' && [19, 20, 23, 29, 32, 33, 34].includes(route))
      labels('Cancel').at(-1)?.click();
    if (event.shiftKey && event.key.toLowerCase() === 'd' && !(event.target instanceof HTMLInputElement))
      mapScreens();
    if (event.key === '?') help();
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') labels('Run scenario').at(-1)?.click();
  }
});
render();
