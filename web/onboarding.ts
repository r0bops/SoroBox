import { ONBOARDING_PATHS, summarizeReadiness, type OnboardingPathId, type ReadinessCheck } from '../src/core/onboarding';
import { create, openPanel, option, panel } from './ui';
import { openProject } from './routes';
import { storageKey } from './storage';
import { localApiOrigin } from './local-api';
import { PRESETS } from './presets';
import type { PlaygroundArtifact } from '../src/core/playground-types';

interface OnboardingCallbacks {
  createEmpty(name: string): void;
  openRestore(): void;
}

interface ProjectContext {
  csrf: string;
  call(body: Record<string, unknown>): Promise<Record<string, unknown>>;
  lab: Record<string, unknown>;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, text = '') {
  return create(tag, text);
}

function block(className = '') {
  const node = el('div');
  if (className) node.className = className;
  return node;
}

function validName(raw: string): string {
  const name = raw.trim();
  if (!name || name.length > 30 || /[\x00-\x1f]/.test(name))
    throw Error('Enter a project name of 1–30 characters without control characters.');
  return name;
}

function emptyProjectFile(name: string) {
  return {
    format: 'sorobox',
    version: 1,
    name,
    savedAt: new Date().toISOString(),
    local: { entries: [], metadata: [], scenarios: [], previews: [] },
  };
}

async function getJson(path: string, init?: RequestInit): Promise<Record<string, unknown>> {
  const response = await fetch(path, { cache: 'no-store', ...init });
  const text = await response.text();
  let body: Record<string, unknown>;
  try {
    body = JSON.parse(text) as Record<string, unknown>;
  } catch {
    throw Error('The private playground API is not available on this origin.');
  }
  if (!response.ok) {
    const error = (body.error ?? {}) as { message?: string; recovery?: string };
    throw Error(
      (error.message ?? 'Request failed.') + (error.recovery ? ' ' + error.recovery : ''),
    );
  }
  return body;
}

async function defaultSession(): Promise<string> {
  const lab = await getJson('/api/playground/lab');
  if (typeof lab.csrf !== 'string') throw Error('Playground session unavailable.');
  return lab.csrf;
}

async function createProject(name: string): Promise<string> {
  const csrf = await defaultSession();
  try {
    const existing = await getJson('/api/playground/projects');
    const list = (existing.projects ?? []) as Array<{ id: string; name: string }>;
    if (list.some((item) => item.name.trim().toLowerCase() === name.trim().toLowerCase()))
      throw Error(
        `A project named "${name}" already exists. Choose another name or open the existing project from Open project.`,
      );
  } catch (error) {
    if (error instanceof Error && /already exists/i.test(error.message)) throw error;
    // If the project list cannot be read, fall through and let creation validate the request.
  }
  const response = await fetch('/api/playground/projects', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-SoroBox-Session': csrf },
    body: JSON.stringify(emptyProjectFile(name)),
  });
  const body = (await response.json()) as { id?: string; error?: { message?: string; recovery?: string } };
  if (!response.ok || !body.id)
    throw Error(
      (body.error?.message ?? 'Project could not be created.') +
        (body.error?.recovery ? ' ' + body.error.recovery : ''),
    );
  localStorage.setItem(storageKey('name', body.id), name);
  return body.id;
}

async function projectContext(projectId: string): Promise<ProjectContext> {
  const lab = await getJson('/api/playground/lab', { headers: { 'X-SoroBox-Project': projectId } });
  if (typeof lab.csrf !== 'string') throw Error('New project session unavailable.');
  const csrf = lab.csrf;
  return {
    csrf,
    lab,
    async call(body) {
      const response = await fetch('/api/playground/lab', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-SoroBox-Session': csrf,
          'X-SoroBox-Project': projectId,
        },
        body: JSON.stringify({ ...body, requestId: crypto.randomUUID() }),
      });
      const text = await response.text();
      let result: Record<string, unknown>;
      try {
        result = JSON.parse(text) as Record<string, unknown>;
      } catch {
        throw Error('Private playground returned an unreadable response.');
      }
      if (!response.ok) {
        const error = (result.error ?? {}) as { message?: string; recovery?: string };
        throw Error(
          (error.message ?? 'Request failed.') + (error.recovery ? ' ' + error.recovery : ''),
        );
      }
      return result;
    },
  };
}

async function discardEmptyProject(projectId: string | undefined) {
  if (!projectId) return;
  try {
    const lab = await getJson('/api/playground/lab', { headers: { 'X-SoroBox-Project': projectId } });
    await fetch('/api/playground/projects/' + encodeURIComponent(projectId), {
      method: 'DELETE',
      headers: { 'X-SoroBox-Project': projectId, 'X-SoroBox-Session': String(lab.csrf) },
    });
  } catch {
    /* best-effort cleanup of a newly created empty project */
  }
}

async function sha256Hex(bytes: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

function errorLine() {
  const error = el('p');
  error.className = 'lab-error';
  error.setAttribute('role', 'alert');
  return error;
}

function field(labelText: string, control: HTMLElement, hint = '') {
  const label = el('label');
  label.append(el('span', labelText), control);
  if (hint) label.append(el('small', hint));
  return label;
}

function primaryButton(label: string, action: () => void | Promise<void>) {
  const button = el('button', label);
  button.className = 'primary';
  button.type = 'button';
  button.onclick = () => {
    if (button.disabled) return;
    void action();
  };
  return button;
}

/** Six guided entry paths with readiness, previews and explicit outcomes. */
export function openOnboardingPanel(callbacks: OnboardingCallbacks) {
  openPanel(
    'New project',
    localApiOrigin
      ? 'Choose a starting point. You can review the project before starting a worker.'
      : 'Start empty or restore a browser project here. Contract setup requires the local playground.',
  );
  const root = block('onboarding');
  const pathBar = block('onboarding-paths');
  pathBar.setAttribute('role', 'group');
  pathBar.setAttribute('aria-label', 'Project entry paths');
  const body = block('onboarding-body');
  root.append(pathBar, body);
  panel.append(root);
  let current: OnboardingPathId = 'empty';

  const buttons = new Map<OnboardingPathId, HTMLButtonElement>();
  for (const path of ONBOARDING_PATHS) {
    const button = el('button', path.title);
    button.type = 'button';
    if (localApiOrigin || path.id === 'failed-tx') button.append(el('small', path.outcome));
    else if (path.id !== 'empty' && path.id !== 'restore') button.append(el('small', 'Requires local playground'));
    button.onclick = () => {
      if (path.id === 'failed-tx') {
        void import('./regression').then(({ openRegression }) => openRegression());
        return;
      }
      current = path.id;
      for (const [id, item] of buttons) item.setAttribute('aria-pressed', String(id === current));
      if (path.id === 'restore') {
        callbacks.openRestore();
        return;
      }
      renderPath();
    };
    buttons.set(path.id, button);
    pathBar.append(button);
  }

  function setPressed() {
    for (const [id, item] of buttons) item.setAttribute('aria-pressed', String(id === current));
  }

  async function apiAvailable(): Promise<boolean> {
    if (!localApiOrigin) return false;
    try {
      const response = await fetch('/api/playground/artifacts', { cache: 'no-store' });
      if (!response.ok) return false;
      const body = (await response.json()) as { enabled?: boolean };
      return body.enabled === true;
    } catch {
      return false;
    }
  }

  function serverRequired(container: HTMLElement) {
    const note = block('lab-card');
    note.append(
      el('strong', 'Private playground server required'),
      el(
        'p',
        'Run npm run dev:playground from a prepared checkout to inspect or import a contract. Choose Start empty to work in this browser.',
      ),
    );
    container.append(note);
  }

  async function readinessCard(container: HTMLElement) {
    const card = block('lab-card onboarding-readiness');
    card.append(el('strong', 'Environment readiness'));
    const summary = el('p', 'Checking local API, tool and worker readiness…');
    const list = el('ul');
    const actions = block('actions lab-actions');
    card.append(summary, list, actions);
    container.append(card);
    async function load() {
      summary.textContent = 'Checking local API, tool and worker readiness…';
      list.replaceChildren();
      actions.replaceChildren();
      try {
        const response = await fetch('/api/playground/readiness', { cache: 'no-store' });
        if (!response.ok) throw Error('unavailable');
        const raw = (await response.json()) as {
          checks: ReadinessCheck[];
          platform: string;
          ready: boolean;
        };
        const result = summarizeReadiness(raw.checks);
        const platform =
          raw.platform === 'win32' ? 'windows' : raw.platform === 'darwin' ? 'macos' : 'linux';
        summary.textContent = result.guidance;
        for (const check of raw.checks) {
          const item = el('li');
          item.className = check.ready ? 'ready' : 'missing';
          item.append(el('b', (check.ready ? 'Ready · ' : 'Needs attention · ') + check.label));
          item.append(el('span', ' ' + check.detail));
          if (!check.ready && check.repair) {
            const guidance = check.repair[platform] ?? check.repair.linux ?? check.detail;
            item.append(el('small', ' Repair: ' + guidance));
          }
          list.append(item);
        }
        const retry = el('button', 'Retry readiness');
        retry.type = 'button';
        retry.onclick = () => void load();
        actions.append(retry);
        if (!result.ready) {
          const draft = el('button', 'Draft scenario without a worker');
          draft.type = 'button';
          draft.onclick = () => callbacks.createEmpty('Draft project');
          const later = el('p', 'You can keep drafting now; use Start environment once readiness passes. Saved drafts stay usable without Docker.');
          actions.append(draft, later);
        }
      } catch {
        summary.textContent =
          'Readiness checks are served by the private playground API. This origin is read-only; drafting in the browser still works.';
        const retry = el('button', 'Retry readiness');
        retry.type = 'button';
        retry.onclick = () => void load();
        actions.append(retry);
      }
    }
    void load();
  }

  function renderEmpty(container: HTMLElement, server: boolean) {
    const name = el('input');
    name.value = '';
    name.maxLength = 30;
    name.autocomplete = 'off';
    const error = errorLine();
    const createButton = primaryButton('Create project', async () => {
      try {
        const clean = validName(name.value);
        if (server) {
          const id = await createProject(clean);
          openProject(id);
        } else callbacks.createEmpty(clean);
      } catch (failure) {
        error.textContent = (failure as Error).message;
      }
    });
    const note = el(
      'p',
      server
        ? 'Creates a named empty project with zero records and no worker. You can upload WASM, choose a template or restore a file later.'
        : 'This project is saved in this browser. Export a copy to move it to another device.',
    );
    container.append(note, field('Project name', name), error, createButton);
    if (server) void readinessCard(container);
    name.focus();
  }

  function renderWasm(container: HTMLElement) {
    const name = el('input');
    name.maxLength = 30;
    name.autocomplete = 'off';
    const fileInput = el('input');
    fileInput.type = 'file';
    fileInput.accept = '.wasm,application/wasm';
    fileInput.setAttribute('aria-label', 'Local WASM file');
    const preview = block('lab-note');
    preview.setAttribute('role', 'status');
    const error = errorLine();
    const createButton = primaryButton('Create project and inspect WASM', () => void submit());
    createButton.disabled = true;
    let selected: { file: File; bytes: ArrayBuffer; digest: string } | undefined;
    fileInput.onchange = async () => {
      error.textContent = '';
      selected = undefined;
      createButton.disabled = true;
      const file = fileInput.files?.[0];
      if (!file) {
        preview.textContent = '';
        return;
      }
      try {
        if (!/\.wasm$/i.test(file.name)) throw Error('Choose a compiled contract with a .wasm extension.');
        if (file.size === 0) throw Error('The selected WASM file is empty.');
        if (file.size > 1048576) throw Error('The selected WASM exceeds the 1 MiB contract limit.');
        const bytes = await file.arrayBuffer();
        const magic = new Uint8Array(bytes, 0, Math.min(8, bytes.byteLength));
        if (
          magic.length < 8 ||
          magic[0] !== 0x00 ||
          magic[1] !== 0x61 ||
          magic[2] !== 0x73 ||
          magic[3] !== 0x6d ||
          magic[4] !== 0x01 ||
          magic[5] !== 0x00 ||
          magic[6] !== 0x00 ||
          magic[7] !== 0x00
        )
          throw Error('File is not a WebAssembly module (bad magic or version header).');
        const digest = await sha256Hex(bytes);
        selected = { file, bytes, digest };
        preview.textContent =
          `Extension, 1 MiB size limit, magic header and SHA-256 checked · ${file.size} bytes · ${digest.slice(0, 12)}… ` +
          'Interface, constructor and supported types are inspected after creating the project; inspection-only reasons are shown before any deployment.';
        if (!name.value.trim()) name.value = file.name.replace(/\.wasm$/i, '').slice(0, 30);
        createButton.disabled = false;
      } catch (failure) {
        preview.textContent = '';
        error.textContent = (failure as Error).message;
      }
    };
    async function submit() {
      if (!selected) return;
      createButton.disabled = true;
      error.textContent = 'Creating project and inspecting WASM…';
      let projectId: string | undefined;
      try {
        const clean = validName(name.value);
        projectId = await createProject(clean);
        const ctx = await projectContext(projectId);
        const response = await fetch('/api/playground/artifacts', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/wasm',
            'X-SoroBox-Playground': 'save',
            'X-SoroBox-Playground-File': encodeURIComponent(selected.file.name),
            'X-SoroBox-Project': projectId,
            'X-SoroBox-Session': ctx.csrf,
          },
          body: selected.bytes,
        });
        const body = (await response.json()) as {
          artifact?: PlaygroundArtifact;
          error?: { message?: string; recovery?: string };
        };
        if (!response.ok || !body.artifact)
          throw Error(
            (body.error?.message ?? 'WASM inspection failed.') +
              (body.error?.recovery ? ' ' + body.error.recovery : ''),
          );
        const artifact = body.artifact;
        const reason =
          !artifact.deployment.ready
            ? artifact.deployment.reason ?? 'Inspection only: runtime deployment is not qualified for this artifact.'
            : artifact.inspectionOnly
              ? 'Inspection only: see interface reasons before deploying.'
              : '';
        openPanel(
          'Local WASM inspected',
          `${artifact.fileName} · Protocol ${artifact.requiredProtocol} · ${artifact.functions.length} function(s) · SHA-256 ${artifact.sha256.slice(0, 12)}…`,
        );
        if (reason) {
          panel.append(el('p', 'Inspection only — deployment is blocked: ' + reason));
          panel.append(el('p', 'You can still review the typed interface and draft a scenario without a worker.'));
        } else {
          panel.append(
            el(
              'p',
              'The interface is verified. Review constructor inputs, roles and a typed invocation next; no worker has started and nothing has been deployed.',
            ),
          );
        }
        option('Open typed deployment plan', () =>
          openProject(projectId!, 'playground/setup/' + artifact.id),
        );
      } catch (failure) {
        await discardEmptyProject(projectId);
        error.textContent = (failure as Error).message;
        createButton.disabled = false;
      }
    }
    container.append(
      el(
        'p',
        'Validate a compiled Soroban contract locally. The file is inspected by the private playground before any deployment; nothing is started automatically.',
      ),
      field('Project name', name),
      field('WASM file', fileInput, 'Compiled .wasm up to 1 MiB'),
      preview,
      error,
      createButton,
    );
  }

  function renderTestnet(container: HTMLElement) {
    const name = el('input');
    name.maxLength = 30;
    name.autocomplete = 'off';
    const address = el('input');
    address.placeholder = 'C…';
    address.setAttribute('aria-label', 'Testnet contract address');
    const error = errorLine();
    const createButton = primaryButton('Validate and import testnet contract', () => void submit());
    async function submit() {
      error.textContent = '';
      let projectId: string | undefined;
      try {
        const clean = validName(name.value);
        const target = address.value.trim();
        if (!/^C[A-Z2-7]{55}$/.test(target))
          throw Error('Enter a valid public Soroban contract address (C…, 56 characters).');
        createButton.disabled = true;
        error.textContent = 'Reading the contract instance and verifying its WASM code hash…';
        projectId = await createProject(clean);
        const ctx = await projectContext(projectId);
        const response = await fetch('/api/playground/lab', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-SoroBox-Session': ctx.csrf,
            'X-SoroBox-Project': projectId,
          },
          body: JSON.stringify({
            action: 'importTestnet',
            requestId: crypto.randomUUID(),
            contract: target,
          }),
        });
        const body = (await response.json()) as {
          imported?: { contract: string; artifactId: string; ledger: number; digest: string };
          error?: { message?: string; recovery?: string };
        };
        if (!response.ok || !body.imported)
          throw Error(
            (body.error?.message ?? 'Testnet import failed.') +
              (body.error?.recovery ? ' ' + body.error.recovery : ''),
          );
        const imported = body.imported;
        localStorage.setItem(
          storageKey('testnet:' + imported.artifactId, projectId),
          imported.contract,
        );
        openPanel(
          'Testnet contract imported',
          `Verified code at source ledger ${imported.ledger}.`,
        );
        panel.append(
          el(
            'p',
            'The imported record is the verified WASM code (SHA-256 ' +
              imported.digest.slice(0, 16) +
              '…). Testnet state is not captured by this import: choose Testnet fork in the deployment plan to read existing state through the read-only relay, or deploy a fresh private copy.',
          ),
          el('code', imported.contract),
        );
        option('Open deployment plan', () =>
          openProject(projectId!, 'playground/setup/' + imported.artifactId),
        );
      } catch (failure) {
        await discardEmptyProject(projectId);
        error.textContent = (failure as Error).message;
        createButton.disabled = false;
      }
    }
    container.append(
      el(
        'p',
        'Enter a deployed Stellar testnet contract. SoroBox validates the address, previews the source ledger and code identity through the read-only importer, and stores the verified WASM separately from captured state.',
      ),
      field('Project name', name),
      field('Contract address', address, 'Public C… address only — never a secret key'),
      error,
      createButton,
    );
  }

  async function renderTemplate(container: HTMLElement) {
    const loading = el('p', 'Loading bundled templates…');
    container.append(loading);
    let availability: Map<string, { available: boolean; path: string; reason?: string }> | undefined;
    try {
      const body = await getJson('/api/playground/examples');
      availability = new Map(
        (
          (body.examples ?? []) as Array<{
            digest: string;
            path: string;
            available: boolean;
            reason?: string;
          }>
        ).map((item) => [item.digest, item]),
      );
    } catch {
      availability = undefined;
    }
    loading.remove();
    const name = el('input');
    name.maxLength = 30;
    name.autocomplete = 'off';
    const select = el('select');
    select.setAttribute('aria-label', 'Bundled template');
    for (const preset of PRESETS) {
      const optionEl = el('option', preset.name);
      optionEl.value = preset.id;
      select.append(optionEl);
    }
    const detail = block('lab-card template-detail');
    const error = errorLine();
    const createButton = primaryButton('Create project and load template', () => void submit());
    function missing(): string[] {
      const preset = PRESETS.find((item) => item.id === select.value);
      if (!preset || !availability) return [];
      return preset.requirements
        .filter((requirement) => availability!.get(requirement.digest)?.available !== true)
        .map((requirement) => {
          const info = availability!.get(requirement.digest);
          return `${requirement.label} (${info?.reason ?? 'pinned file missing'})`;
        });
    }
    function describe() {
      const preset = PRESETS.find((item) => item.id === select.value);
      detail.replaceChildren();
      error.textContent = '';
      if (!preset) return;
      const missingItems = missing();
      detail.append(
        el('strong', preset.name),
        el('p', preset.description),
        el('p', 'License: Apache-2.0 (SoroBox fixtures and pinned artifacts).'),
        el('p', 'Requirements: ' + preset.requirements.map((item) => item.label).join(', ')),
        el('p', 'Roles: ' + preset.actors.map((actor) => `${actor.name} (${actor.role ?? 'participant'})`).join(', ')),
        el('p', 'Steps: ' + preset.steps.length + ' typed steps · ' + preset.deployments.length + ' deployment(s)'),
      );
      if (!availability) {
        detail.append(
          el('p', 'Bundled artifact availability could not be checked. Run on the private playground origin or retry.'),
        );
        createButton.disabled = true;
      } else if (missingItems.length) {
        const fix = block('lab-error');
        fix.setAttribute('role', 'alert');
        fix.append(
          el('p', 'Template cannot be loaded — missing pinned files: ' + missingItems.join('; ')),
          el('p', 'Repair: restore contracts/wasm files, run npm run setup, or run npm run fixtures:compatibility, then retry.'),
        );
        detail.append(fix);
        createButton.disabled = true;
      } else {
        createButton.disabled = false;
        if (!name.value.trim()) name.value = preset.name.slice(0, 30);
      }
    }
    async function submit() {
      const preset = PRESETS.find((item) => item.id === select.value);
      if (!preset) return;
      error.textContent = '';
      createButton.disabled = true;
      let projectId: string | undefined;
      try {
        const clean = validName(name.value);
        projectId = await createProject(clean);
        const ctx = await projectContext(projectId);
        await ctx.call({ action: 'loadExamples', digests: preset.requirements.map((item) => item.digest) });
        const artifactsResponse = await fetch('/api/playground/artifacts', {
          headers: { 'X-SoroBox-Project': projectId },
          cache: 'no-store',
        });
        const artifactsBody = (await artifactsResponse.json()) as { artifacts?: PlaygroundArtifact[] };
        const bySha = new Map(
          (artifactsBody.artifacts ?? []).map((artifact) => [artifact.sha256, artifact]),
        );
        const deployments = preset.deployments.map((item) => {
          const artifact = bySha.get(item.digest);
          if (!artifact) throw Error(`Pinned artifact ${item.digest} is missing after loading.`);
          return {
            alias: item.alias,
            artifactId: artifact.id,
            file: artifact.fileName,
            deployer: item.deployer,
            constructorArgs: item.constructorArgs ?? [],
            ...(item.dependsOn?.length ? { dependsOn: item.dependsOn } : {}),
          };
        });
        const envResult = (await ctx.call({
          action: 'environment',
          environment: {
            name: preset.name,
            actors: preset.actors.map((actor) => ({
              name: actor.name,
              xlm: actor.xlm,
              ...(actor.role ? { role: actor.role } : {}),
            })),
          },
        })) as { environment?: { id: string } };
        if (!envResult.environment) throw Error('Environment could not be saved.');
        const first = deployments[0]!;
        const scenarioResult = (await ctx.call({
          action: 'scenario',
          environmentId: envResult.environment.id,
          reviewedEnvironment: envResult.environment,
          deployments,
          artifactId: first.artifactId,
          deployer: first.deployer,
          constructorArgs: first.constructorArgs,
          ...(preset.installations?.length ? { installations: preset.installations } : {}),
          scenario: {
            name: preset.name.slice(0, 64),
            steps: preset.steps,
            metadata: {
              templateId: preset.id,
              license: 'Apache-2.0 (SoroBox fixtures)',
              requirements: preset.requirements.map((item) => ({ digest: item.digest, label: item.label })),
            },
          },
        })) as { scenario?: { id: string } };
        if (!scenarioResult.scenario) throw Error('Scenario could not be saved.');
        openProject(projectId, 'playground/edit/' + scenarioResult.scenario.id);
      } catch (failure) {
        await discardEmptyProject(projectId);
        error.textContent = (failure as Error).message;
        createButton.disabled = false;
      }
    }
    select.onchange = () => describe();
    describe();
    container.append(
      el(
        'p',
        'Review requirements, license, roles and steps before loading verified bundled artifacts in one action. Creates a draft scenario; no worker starts.',
      ),
      field('Template', select),
      detail,
      field('Project name', name),
      error,
      createButton,
    );
  }

  async function renderPath() {
    body.replaceChildren();
    const path = ONBOARDING_PATHS.find((item) => item.id === current)!;
    const content = block('onboarding-content');
    if (current !== 'empty') body.append(el('h3', path.title));
    body.append(content);
    if (current === 'empty') {
      const server = await apiAvailable();
      renderEmpty(content, server);
      return;
    }
    const server = await apiAvailable();
    if (!server) {
      serverRequired(content);
      return;
    }
    if (current === 'local-wasm') renderWasm(content);
    else if (current === 'testnet-contract') renderTestnet(content);
    else if (current === 'template') await renderTemplate(content);
  }

  setPressed();
  void renderPath();
}
