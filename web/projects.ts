import { openProject } from './routes';
import { localApiOrigin } from './local-api';
import { fileStore, packFiles, unpackFiles } from './file-store';
import {
  PROJECT_LIMIT,
  localCollections,
  parseProject,
  projectIdPattern,
  type ProjectFile,
  type LocalProject,
  type PlaygroundProject,
} from '../src/core/project-file';
import { create, openPanel, option, panel } from './ui';
import { demoMode, projectFetch, projectId, storageKey } from './storage';
import { playgroundState } from './playground';
import { data, syncLab } from './lab-controls';

const endpoint = '/api/playground/projects';
const nameOf = (id: string) => localStorage.getItem(storageKey('name', id));
export const workspaceName = () => (demoMode ? 'Demo workspace' : nameOf(projectId) || 'Local workspace');

async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await projectFetch(endpoint + path, options);
  const result = await response.json();
  if (!response.ok) throw Error(result.error?.message || 'Project request failed.');
  return result;
}

function message(error: unknown) {
  return error instanceof Error && !(error instanceof SyntaxError)
    ? error.message
    : 'Choose a valid SoroBox project file.';
}

function action(title: string, task: () => Promise<void>) {
  const error = create('p');
  error.setAttribute('role', 'alert');
  const save = create('button', title);
  save.className = 'primary';
  save.onclick = async () => {
    save.disabled = true;
    save.textContent = 'Working…';
    error.textContent = '';
    try {
      await task();
    } catch (e) {
      error.textContent = message(e);
    } finally {
      save.disabled = false;
      save.textContent = title;
    }
  };
  panel.append(error, save);
}

function projectName(value: string) {
  const input = create('input');
  input.value = value;
  input.maxLength = 30;
  input.autocomplete = 'off';
  const label = create('label', 'Project name');
  label.append(input);
  panel.append(label);
  return () => {
    const name = input.value.trim();
    if (!name || name.length > 30 || /[\x00-\x1f]/.test(name))
      throw Error('Enter a project name of up to 30 characters.');
    return name;
  };
}

function snapshot(name: string, empty = false): ProjectFile {
  const local = Object.fromEntries(
    localCollections.map((key) => [
      key,
      empty ? [] : JSON.parse(localStorage.getItem(storageKey(key)) || '[]'),
    ]),
  ) as LocalProject;
  return { format: 'sorobox', version: 1, name, savedAt: new Date().toISOString(), local };
}

function inventory(file: ProjectFile) {
  const pg = file.playground;
  const list = create('dl');
  const add = (name: string, value: number) => list.append(create('dt', name), create('dd', String(value)));
  add('Local files', file.files?.length ?? 0);
  add('Compiled WASM', pg?.contracts.length ?? 0);
  add('Environments', pg?.environments.length ?? 0);
  add('Private scenarios', pg?.scenarios.length ?? 0);
  add('Run reports', pg?.reports.length ?? 0);
  add('Local records', file.local.entries.length + file.local.metadata.length);
  add('Calculations', file.local.scenarios.length);
  add('Local results', file.local.previews.length);
  panel.append(list);
}

async function serverAvailable() {
  if (!localApiOrigin) return false;
  const response = await projectFetch('/api/playground/artifacts');
  if (!response.ok) throw Error('Project unavailable. Reopen the original server or switch projects.');
  return (await response.json()).enabled === true;
}

export async function openOfflineStarter() {
  const response = await fetch('/offline-deposits.sorobox.json');
  if (!response.ok) throw Error('Offline example unavailable. Check the local installation.');
  await restore(parseProject(await response.text()), true);
}

async function restore(file: ProjectFile, offlineStarter = false) {
  const body = JSON.stringify(file);
  parseProject(body);
  const attachments = await unpackFiles(file.files ?? []);
  const server = await serverAvailable();
  if (!server && file.playground)
    throw Error('Open this file in the private playground with npm run dev:playground.');
  let id: string;
  if (server) {
    if (attachments.length)
      await fileStore.checkCapacity(attachments.reduce((n, file) => n + file.content.size, 0));
    // Check storage headroom before committing the server copy. Browser-only
    // variables and calculation records never need to go to the server.
    const probe = 'sorobox.import.' + crypto.randomUUID();
    try {
      localStorage.setItem(probe, JSON.stringify(file.local) + ' '.repeat(512));
    } catch {
      throw Error('Free up browser storage before importing this project.');
    } finally {
      localStorage.removeItem(probe);
    }
    await syncLab();
    const project = await request<{ id: string }>('', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-SoroBox-Session': data.csrf! },
      body: JSON.stringify({ ...snapshot(file.name, true), playground: file.playground }),
    });
    id = project.id;
  } else id = crypto.randomUUID();
  const keys: string[] = [];
  try {
    for (const key of localCollections) {
      const target = storageKey(key, id);
      localStorage.setItem(target, JSON.stringify(file.local[key]));
      keys.push(target);
    }
    localStorage.setItem(storageKey('name', id), file.name);
    keys.push(storageKey('name', id));
    if (attachments.length) await fileStore.add(id, attachments);
  } catch (error) {
    for (const key of keys) localStorage.removeItem(key);
    const detail = server
      ? 'The private project was created, but its browser data could not be restored. '
      : 'The project could not be saved in this browser. ';
    throw Error(detail + message(error));
  }
  openProject(id, offlineStarter ? 'suites' : 'overview', offlineStarter);
}

export function newProject() {
  void import('./onboarding').then((module) =>
    module.openOnboardingPanel({
      createEmpty: (name) => {
        void restore({ ...snapshot(name, true), name }).catch((error) => {
          openPanel('New project', message(error));
        });
      },
      openRestore: () => importProject(),
    }),
  );
}

export async function openProjects() {
  openPanel(
    'Open project',
    'Saved projects on this device. Export a project file to take it to another machine.',
  );
  const pending = panel.firstChild;
  const projects = new Map<string, string>([['', nameOf('') || 'Local workspace']]);
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i)!;
    const id = key.split('.').at(-2);
    if (id && projectIdPattern.test(id) && storageKey('name', id) === key) projects.set(id, nameOf(id)!);
  }
  if (localApiOrigin) {
    try {
      const response = await fetch(endpoint, { cache: 'no-store' });
      if (response.ok) {
        const { projects: privateList } = (await response.json()) as {
          projects: { id: string; name: string }[];
        };
        for (const { id, name } of privateList) if (!projects.has(id)) projects.set(id, name);
      }
    } catch {
      /* The browser's project list is still available offline. */
    }
  }
  if (!panel.open || panel.firstChild !== pending) return;
  for (const [id, name] of projects) {
    const item = option(
      name,
      () => {
        if (id && !nameOf(id)) localStorage.setItem(storageKey('name', id), name);
        openProject(id);
      },
      id === projectId ? 'Current' : id ? id.slice(0, 8) : 'Original workspace',
    );
    item.disabled = id === projectId;
  }
  panel.append(create('hr'));
  option('New project', newProject);
  option('Export project', exportProject);
  option('Import project', importProject);
}

export function exportProject() {
  openPanel(
    'Export project',
    'Save a portable .sorobox.json file. Share it only with people you trust. Review variables, inputs and logs for sensitive data.',
  );
  const pending = panel.firstChild;
  const name = projectName(workspaceName());
  const reports = create('input');
  reports.type = 'checkbox';
  reports.checked = true;
  if (playgroundState().available) {
    const label = create('label');
    label.className = 'project-option';
    label.append(reports, 'Include private run reports and simulation results');
    panel.append(
      label,
      create(
        'p',
        'Includes verified WASM, saved environments, actors and scenario steps. Live workers and ledger state cannot be transferred.',
      ),
    );
  } else
    panel.append(
      create(
        'p',
        'This browser workspace stores contract metadata only. To include WASM, use the private playground.',
      ),
    );
  panel.append(
    create(
      'p',
      'Save open scenario edits before exporting. Local calculations and workspace records are included.',
    ),
  );
  const include = create('input');
  include.type = 'checkbox';
  const fileChoice = create('label');
  fileChoice.className = 'project-option';
  fileChoice.append(include, 'Include local files from this project');
  panel.append(
    fileChoice,
    create(
      'p',
      'Local files may contain secrets. Review them before sharing. The complete backup must fit in 32 MiB.',
    ),
  );
  action('Download project', async () => {
    const file = snapshot(name());
    if (include.checked) file.files = await packFiles(projectId);
    if (await serverAvailable()) {
      file.playground = await request<PlaygroundProject>(
        reports.checked ? '/export-with-reports' : '/export',
      );
    }
    download(file);
    if (!panel.open || panel.firstChild !== pending) return;
    openPanel('Project exported', 'Your download contains a copy of these saved records.');
    inventory(file);
  });
}

export function importProject() {
  openPanel(
    'Import project',
    'Choose a .sorobox.json file to restore as a separate project. Your current workspace stays intact.',
  );
  const input = create('input');
  input.type = 'file';
  input.accept = '.json,application/json';
  input.setAttribute('aria-label', 'Project file');
  const error = create('p');
  error.setAttribute('role', 'alert');
  panel.append(input, error);
  input.onchange = async () => {
    const source = input.files?.[0];
    if (!source) return;
    try {
      if (source.size > PROJECT_LIMIT) throw Error('Choose a project smaller than 32 MiB.');
      const file = parseProject(await source.text());
      if (!panel.contains(input)) return;
      openPanel(
        'Review project',
        'Saved ' + new Date(file.savedAt).toLocaleString() + '. Only import files from a trusted source.',
      );
      const name = projectName(file.name);
      inventory(file);
      panel.append(
        create(
          'p',
          'Contracts are rechecked before saving. Imported reports are read-only. Nothing runs until you start a worker or replay a scenario.',
        ),
      );
      action('Restore as new project', () => restore({ ...file, name: name() }));
    } catch (e) {
      error.textContent = message(e);
    }
  };
}

function download(file: ProjectFile, indent?: number) {
  const json = JSON.stringify(file, null, indent);
  parseProject(json);
  const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
  const link = create('a');
  link.href = url;
  link.download = (file.name.replace(/[^a-z0-9_-]+/gi, '-') || 'project') + '.sorobox.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

// Keep a scenario diff small. Include only its own pinned dependencies and
// actors, with no workspace attachments, unrelated records or run history.
export async function exportScenario(s: import('../src/core/lab-types').Scenario) {
  const { contracts } = await request<PlaygroundProject>('/export');
  const ids = new Set([
    s.setup.artifactId,
    ...(s.setup.deployments ?? []).map((d) => d.artifactId),
    ...(s.setup.installations ?? []),
  ]);
  const dependencies = contracts.filter((c) => ids.has('art_' + c.sha256));
  if (dependencies.length !== ids.size) throw Error('Reattach the original WASM files before exporting.');
  const file = snapshot(s.name.slice(0, 30).trim() || 'Scenario', true);
  file.playground = {
    contracts: dependencies,
    environments: [s.setup.environment],
    scenarios: [s],
    reports: [],
  };
  download(file, 2);
}
