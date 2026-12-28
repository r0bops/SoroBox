export const sections = {
  overview: ['Overview', 'layout-dashboard'],
  contracts: ['Contracts', 'boxes'],
  files: ['Files', 'file-text'],
  playground: ['Playground', 'terminal'],
  environments: ['Environments', 'layers'],
  actors: ['Actors & variables', 'users'],
  integrations: ['Integrations', 'blocks'],
  scenarios: ['Scenarios', 'flask-conical'],
  suites: ['Test suites', 'check'],
  runs: ['Run history', 'rotate-ccw-clock'],
  inspector: ['Inspector', 'activity'],
  snapshots: ['Snapshots', 'database'],
  comparisons: ['Comparisons', 'sliders-horizontal'],
  stage1: ['Stage 1 tests', 'activity'],
  settings: ['Settings', 'settings-2'],
} as const;
export type Section = keyof typeof sections;

const sandbox = '/sandbox';
const demos = '/demo/playground';
const details = ['setup', 'environment', 'edit', 'run', 'draft', 'archive'];

export function isDemoWorkspace(path = location.pathname) {
  return path === demos || path.startsWith(demos + '/');
}

function parse(path: string) {
  const [section, view, id, ...extra] = path.split('/');
  if (!Object.hasOwn(sections, section)) return;
  if (view !== undefined) {
    const validView = (section === 'playground' && details.includes(view)) ||
      (section === 'environments' && ['run', 'recipe'].includes(view)) ||
      (['inspector', 'comparisons'].includes(section) && (view === 'run' ||
        (view === 'archive' && /^\d+$/.test(id)) ||
        (view === 'proof' && /^[a-f0-9]{64}$/.test(id)))) ||
      (section === 'contracts' && view === 'versions' && id === 'all');
    if (!validView || !id || !/^[\w-]+$/.test(id) || extra.length) return;
  }
  return { section: section as Section, view, id };
}

export function workspaceRoute(url = new URL(location.href)) {
  if (url.hash) return;
  const demo = isDemoWorkspace(url.pathname);
  const root = demo ? demos : sandbox;
  if (url.pathname === root) return parse(demo ? 'playground' : currentSandbox().path);
  if (!url.pathname.startsWith(root + '/')) return;
  const path = url.pathname.slice(root.length + 1);
  if (demo && details.includes(path.split('/')[0])) return parse('playground/' + path);
  return parse(path);
}

function demoPath(section: Section, detail = '') {
  return demos + (section === 'playground' ? '' : '/' + section) + (detail ? '/' + detail : '');
}

// The personal workspace uses one URL. History entries belong to their own
// tab and survive reloads without leaking a project into a fresh tab.
type SandboxState = { path: string; project: string; offlineStarter?: boolean; failedTx?: boolean; reattach?: string };
export function currentSandbox(): SandboxState {
  return history.state?.sandbox ?? { path: 'overview', project: '' };
}

export function openProject(id: string, path = 'overview', offlineStarter = false) {
  history.pushState({ sandbox: { path, project: id, offlineStarter } }, '', sandbox);
  // Reload to rebind storage and API clients before opening the next project.
  location.reload();
}

// Translate old bookmarks before any module binds its project or demo storage.
export function normalizeLocation() {
  const url = new URL(location.href);
  url.pathname = url.pathname.replace(/\/$/, '') || '/';
  let state = history.state;
  if (url.pathname === '/' && ['#demo', '#workflow'].includes(url.hash)) {
    url.pathname = '/demo';
    if (url.hash === '#demo') url.hash = '';
  } else if (url.pathname === '/' && (url.hash.startsWith('#/') || url.searchParams.has('reattach'))) {
    url.pathname = sandbox;
  }
  if (url.pathname === sandbox || url.pathname === demos) {
    const legacy = /^#\/(new|desktop|workbench)\/(.+?)\/?$/.exec(url.hash);
    if (legacy && parse(legacy[2])) {
      const [, layout, sectionPath] = legacy;
      if (layout !== 'new') state = { layout };
      url.pathname += '/' + sectionPath;
      url.hash = '';
    }
  }
  const route = workspaceRoute(url);
  if (route) {
    const { section, view, id } = route;
    const demo =
      isDemoWorkspace(url.pathname) || section === 'stage1' || url.searchParams.get('project') === 'demo';
    if (demo && !isDemoWorkspace(url.pathname)) {
      url.searchParams.delete('project');
      url.searchParams.delete('reattach');
    }
    const detail = view ? view + '/' + id : '';
    if (demo) url.pathname = demoPath(section, detail);
    else if (url.pathname !== sandbox || url.search) {
      const entry: SandboxState = {
        path: section + (detail ? '/' + detail : ''),
        project: url.searchParams.get('project') ?? '',
        failedTx: section === 'overview' && url.searchParams.get('flow') === 'failed-tx',
        reattach: url.searchParams.get('reattach') ?? undefined,
      };
      state = { ...state, sandbox: entry };
      url.pathname = sandbox;
      url.search = '';
    }
  }
  if (url.href !== location.href) history.replaceState(state, '', url);
  return url;
}

export function navigateWorkspace(section: Section, detail = '', replace = false) {
  if (isDemoWorkspace()) {
    const path = demoPath(section, detail) + location.search;
    if (replace) history.replaceState(history.state, '', path);
    else if (path !== location.pathname + location.search + location.hash) history.pushState(null, '', path);
  } else {
    const current = currentSandbox();
    const path = section + (detail ? '/' + detail : '');
    const state = { sandbox: { path, project: current.project, offlineStarter: current.offlineStarter } };
    if (replace) history.replaceState({ ...history.state, ...state }, '', sandbox);
    else if (path !== current.path) history.pushState(state, '', sandbox);
  }
  window.dispatchEvent(new Event('workspace-navigation'));
}
