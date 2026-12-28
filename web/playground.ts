import { navigateWorkspace } from './routes';
import { localApiOrigin } from './local-api';
import { demoMode, projectFetch } from './storage';
import type {
  PlaygroundApiError,
  PlaygroundArtifact,
  PlaygroundConstructor,
  PlaygroundFunction,
  PlaygroundListResponse,
  PlaygroundTypeDefinition,
  PlaygroundTypeInfo,
  PlaygroundUploadResponse,
} from '../src/core/playground-types';
import { create, notify, openPanel, panel } from './ui';
import { pickWasmFile } from './wasm-file';
import './playground.css';

interface PlaygroundState {
  available: boolean;
  loaded: boolean;
  backendCeiling: number;
  maxBytes: number;
  artifacts: PlaygroundArtifact[];
}

const state: PlaygroundState = {
  available: false,
  loaded: !localApiOrigin,
  backendCeiling: 30,
  maxBytes: 1024 * 1024,
  artifacts: [],
};
const listeners = new Set<() => void>();
let refreshToken = 0;
let lastSignature = '';

class PlaygroundApiFailure extends Error {
  constructor(
    readonly status: number,
    readonly body?: PlaygroundApiError,
  ) {
    super(body?.error.message ?? 'The playground request failed.');
    this.name = 'PlaygroundApiFailure';
  }
}

export function playgroundState(): PlaygroundState {
  return state;
}

export function initPlayground(listener: () => void): void {
  listeners.add(listener);
  void refreshPlayground();
}

export async function refreshPlayground(): Promise<PlaygroundState> {
  if (!localApiOrigin) return state;
  const token = ++refreshToken;
  try {
    const response = await projectFetch('/api/playground/artifacts', {
      cache: 'no-store',
      headers: { Accept: 'application/json' },
    });
    const contentType = response.headers.get('content-type') ?? '';
    if (!contentType.includes('application/json')) throw new Error('Not a playground response');
    const body = (await response.json()) as Partial<PlaygroundListResponse>;
    if (token !== refreshToken) return state;
    if (response.ok && body.enabled === true && Array.isArray(body.artifacts)) {
      state.available = true;
      state.backendCeiling = body.backendCeiling ?? 30;
      state.maxBytes = body.maxBytes ?? 1024 * 1024;
      state.artifacts = body.artifacts;
    } else {
      state.available = false;
      state.artifacts = [];
    }
  } catch {
    if (token !== refreshToken) return state;
    state.available = false;
    state.artifacts = [];
  }
  state.loaded = true;
  const signature = JSON.stringify({
    available: state.available,
    artifacts: state.artifacts.map((artifact) => [
      artifact.id,
      artifact.fileName,
      artifact.status,
      artifact.storedBytesVerified,
    ]),
  });
  if (signature !== lastSignature) {
    lastSignature = signature;
    for (const listener of listeners) listener();
  }
  return state;
}

function upsertArtifact(artifact: PlaygroundArtifact): void {
  const index = state.artifacts.findIndex((entry) => entry.id === artifact.id);
  if (index >= 0) state.artifacts[index] = artifact;
  else state.artifacts = [artifact, ...state.artifacts];
  lastSignature = '';
  for (const listener of listeners) listener();
}

function errorFromResponse(body: unknown): PlaygroundApiError | undefined {
  if (
    typeof body === 'object' &&
    body !== null &&
    'error' in body &&
    typeof (body as { error?: unknown }).error === 'object' &&
    (body as { error?: unknown }).error !== null
  ) {
    const error = (body as { error: Record<string, unknown> }).error;
    if (
      typeof error.code === 'string' &&
      typeof error.message === 'string' &&
      typeof error.recovery === 'string'
    ) {
      return {
        error: {
          code: error.code,
          message: error.message,
          recovery: error.recovery,
          ...(error.details && typeof error.details === 'object'
            ? { details: error.details as Record<string, unknown> }
            : {}),
        },
      };
    }
  }
  return undefined;
}

async function uploadFileBytes(file: File): Promise<PlaygroundUploadResponse> {
  const response = await projectFetch('/api/playground/artifacts', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/wasm',
      'X-SoroBox-Playground': 'save',
      'X-SoroBox-Playground-File': encodeURIComponent(file.name),
    },
    body: await file.arrayBuffer(),
  });
  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  if (!response.ok) throw new PlaygroundApiFailure(response.status, errorFromResponse(body));
  if (typeof body !== 'object' || body === null || !('artifact' in body) || !('created' in body)) {
    throw new PlaygroundApiFailure(response.status);
  }
  return body as PlaygroundUploadResponse;
}

function failureTitle(error: PlaygroundApiFailure): string {
  const code = error.body?.error.code;
  if (code === 'UNSUPPORTED_PROTOCOL') return 'Upload rejected · Unsupported protocol';
  if (code === 'INVALID_ARTIFACT') return 'Upload rejected · Invalid artifact';
  if (code === 'ARTIFACT_TOO_LARGE') return 'Upload rejected · File too large';
  if (code === 'PLAYGROUND_UNAVAILABLE') return 'Playground unavailable';
  return 'Upload rejected';
}

function showFailure(error: unknown): void {
  if (error instanceof PlaygroundApiFailure && error.body) {
    const { error: detail } = error.body;
    openPanel(failureTitle(error), 'The local playground did not save an artifact record.');
    const alert = create('div', detail.message);
    alert.setAttribute('role', 'alert');
    panel.append(alert, create('p', detail.recovery), create('p', 'No artifact was saved.'));
    if (
      detail.details &&
      (detail.details.requiredProtocol !== undefined || detail.details.backendProtocol !== undefined)
    ) {
      const meta = create('dl');
      meta.className = 'playground-meta';
      const add = (label: string, value: string) => {
        meta.append(create('dt', label), create('dd', value));
      };
      if (detail.details.requiredProtocol !== undefined) {
        add('Required protocol', `Protocol ${String(detail.details.requiredProtocol)}`);
      }
      if (detail.details.backendProtocol !== undefined) {
        add('Backend ceiling', `Protocol ${String(detail.details.backendProtocol)}`);
      }
      panel.append(meta);
      if (Array.isArray(detail.details.signatures)) {
        panel.append(
          create('h3', 'Interface inspection only'),
          create('code', String(detail.details.sha256)),
        );
        for (const sig of detail.details.signatures) panel.append(create('p', String(sig)));
      }
    }
    panel.append(create('p', `Error code: ${detail.code}`));
    return;
  }
  openPanel(
    'Playground unavailable',
    'The local playground service did not respond. Check that npm run dev:playground is still running, then try the upload again.',
  );
}

function formatBytes(bytes: number): string {
  return `${bytes.toLocaleString('en-US')} bytes`;
}

function metaList(entries: Array<[string, string | Node]>): HTMLDListElement {
  const meta = create('dl');
  meta.className = 'playground-meta';
  for (const [label, value] of entries) {
    meta.append(create('dt', label));
    const dd = create('dd');
    if (typeof value === 'string') dd.textContent = value;
    else dd.append(value);
    meta.append(dd);
  }
  return meta;
}

function badge(text: string, kind: 'supported' | 'unsupported' | 'ready' | 'warning'): HTMLSpanElement {
  const el = create('span', text);
  el.className = `playground-badge ${kind}`;
  return el;
}

function typeStatus(type: PlaygroundTypeInfo): HTMLSpanElement {
  return badge(
    type.supported ? 'Supported' : (type.reason ?? `Unsupported type ${type.display}`),
    type.supported ? 'supported' : 'unsupported',
  );
}

function functionDetails(fn: PlaygroundFunction): HTMLDetailsElement {
  const item = create('details');
  item.className = 'playground-function';
  item.dataset.search = [
    fn.name,
    fn.signature,
    fn.doc,
    ...fn.inputs.map((input) => `${input.name} ${input.type.display}`),
    ...fn.outputs.map((output) => output.type.display),
  ]
    .join(' ')
    .toLowerCase();
  const summary = create('summary');
  summary.append(
    create('code', fn.signature),
    badge(
      fn.callable ? 'Supported signature' : 'Unsupported signature',
      fn.callable ? 'supported' : 'unsupported',
    ),
  );
  item.append(summary);
  if (fn.doc) item.append(create('p', fn.doc));
  const args = create('div');
  args.className = 'playground-params';
  args.append(create('strong', 'Arguments'));
  if (fn.inputs.length === 0) {
    args.append(create('p', 'None'));
  } else {
    const list = create('ul');
    for (const input of fn.inputs) {
      const row = create('li');
      row.append(create('code', `${input.name}: ${input.type.display}`), typeStatus(input.type));
      if (input.doc) row.append(create('span', ` ${input.doc}`));
      list.append(row);
    }
    args.append(list);
  }
  item.append(args);
  const returns = create('div');
  returns.className = 'playground-params';
  returns.append(create('strong', 'Return'));
  if (fn.outputs.length === 0) {
    returns.append(create('p', 'void'), badge('Supported', 'supported'));
  } else {
    const list = create('ul');
    for (const output of fn.outputs) {
      const row = create('li');
      row.append(create('code', output.type.display), typeStatus(output.type));
      list.append(row);
    }
    returns.append(list);
  }
  item.append(returns);
  if (fn.unsupportedReason) item.append(create('p', fn.unsupportedReason));

  return item;
}

function constructorDetails(
  constructor: PlaygroundConstructor,
  types: PlaygroundTypeDefinition[],
): HTMLElement {
  if (!constructor.present) return create('p', 'No constructor declared.');
  const item = create('details');
  item.className = 'playground-function';
  const summary = create('summary');
  summary.append(
    create('code', constructor.signature),
    constructor.supported
      ? badge('Supported constructor', 'supported')
      : badge('Unsupported constructor', 'unsupported'),
  );
  item.append(summary);
  if (constructor.doc) item.append(create('p', constructor.doc));
  const args = create('div');
  args.className = 'playground-params';
  args.append(create('strong', 'Arguments'));
  if (constructor.inputs.length === 0) {
    args.append(create('p', 'None'));
  } else {
    const list = create('ul');
    for (const input of constructor.inputs) {
      const row = create('li');
      row.append(create('code', `${input.name}: ${input.type.display}`), typeStatus(input.type));
      list.append(row);
    }
    args.append(list);
  }
  item.append(args);
  if (constructor.reason) item.append(create('p', constructor.reason));
  if (types.length === 0) item.append(create('p', 'No user-defined types referenced.'));
  return item;
}

function typeDefinitionDetails(type: PlaygroundTypeDefinition): HTMLDetailsElement {
  const item = create('details');
  item.className = 'playground-function';
  const summary = create('summary');
  summary.append(create('code', type.signature), badge(type.kind.replace('_', ' '), 'supported'));
  item.append(summary);
  if (type.doc) item.append(create('p', type.doc));
  const list = create('ul');
  for (const field of type.fields) {
    const row = create('li');
    row.append(create('code', `${field.name}: ${field.type}`));
    if (field.doc) row.append(create('span', ` ${field.doc}`));
    list.append(row);
  }
  for (const entry of type.cases) {
    const row = create('li');
    row.append(create('code', entry.value !== undefined ? `${entry.name} = ${entry.value}` : entry.name));
    if (entry.doc) row.append(create('span', ` ${entry.doc}`));
    list.append(row);
  }
  if (type.fields.length || type.cases.length) item.append(list);
  return item;
}

export async function reopenArtifact(id: string) {
  openPanel('Verifying saved contract…');
  try {
    const response = await projectFetch('/api/playground/artifacts/' + encodeURIComponent(id), {
      cache: 'no-store',
    });
    if (!response.ok) throw Error();
    const { artifact } = await response.json();
    if (!artifact.storedBytesVerified) throw Error();
    if (panel.open && panel.getAttribute('aria-label') === 'Verifying saved contract…')
      showArtifactDetail(artifact);
  } catch {
    void refreshPlayground();
    if (!panel.open || panel.getAttribute('aria-label') !== 'Verifying saved contract…') return;
    openPanel(
      'Verification failed',
      'Deployment blocked. Check the local service or re-upload the original file to restore this record.',
    );
    const retry = create('button', 'Reattach original WASM');
    retry.onclick = () => reattachLegacyWasm({ name: '', hash: id.slice(4), protocol: 25 }, () => {});
    panel.append(retry);
  }
}

export function showArtifactDetail(artifact: PlaygroundArtifact): void {
  openPanel(
    artifact.fileName,
    'Verified compiled WASM · Stored by digest in local playground storage (artifacts/playground).',
  );
  panel.classList.add('playground-detail');
  const stateRow = create('div');
  stateRow.className = 'playground-summary';
  stateRow.append(
    badge(artifact.statusLabel, artifact.status === 'ready' ? 'ready' : 'unsupported'),
    badge(
      artifact.deployment.ready ? 'Deployment ready' : 'Deployment blocked',
      artifact.deployment.ready ? 'supported' : 'unsupported',
    ),
  );
  panel.append(stateRow);
  if (artifact.storedBytesVerified) {
    const pin = create('button', 'Pin as version');
    pin.onclick = async () => {
      pin.disabled = true;
      try {
        const { pinArtifact } = await import('./versions');
        await pinArtifact(artifact.id);
      } catch (e) {
        panel.append(create('p', (e as Error).message));
        pin.disabled = false;
      }
    };
    panel.append(pin);
  }
  if (artifact.deployment.ready && artifact.storedBytesVerified) {
    const start = create('button', 'Open in playground');
    start.className = 'primary';
    start.onclick = () => {
      panel.close();
      navigateWorkspace('playground', 'setup/' + artifact.id);
    };
    panel.append(start);
  }

  const meta = metaList([
    ['File name', artifact.fileName],
    ['Size', formatBytes(artifact.sizeBytes)],
    ['SHA-256', create('code', artifact.sha256)],
    ['Required protocol', `Protocol ${artifact.requiredProtocol}`],
    ['Backend ceiling', `Protocol ${artifact.backendCeiling}`],
    ['Compatibility', artifact.compatibility === 'compatible' ? 'Compatible' : 'Unsupported protocol'],
    [
      'Deployment',
      artifact.deployment.ready
        ? 'Ready for deployment'
        : `Blocked — ${artifact.deployment.reason ?? 'Unsupported constructor'}`,
    ],
    ['Stored bytes', artifact.storedBytesVerified ? 'Verified' : 'Not verified'],
  ]);
  panel.append(meta);

  const notice = create(
    'p',
    'Interface inspection complete. Nothing was executed. Start a private worker to check runtime compatibility.',
  );
  notice.className = 'playground-notice';
  panel.append(notice);

  const constructorSection = create('section');
  constructorSection.className = 'playground-section';
  constructorSection.append(
    create('h3', 'Constructor'),
    constructorDetails(artifact.constructor, artifact.types),
  );
  panel.append(constructorSection);

  const functionsSection = create('section');
  functionsSection.className = 'playground-section';
  functionsSection.append(create('h3', 'Functions'));
  if (artifact.functions.length === 0) {
    functionsSection.append(create('p', 'No public functions declared.'));
  } else {
    const search = create('input');
    search.type = 'search';
    search.className = 'playground-search';
    search.placeholder = 'Search functions';
    search.setAttribute('aria-label', 'Search functions');
    const list = create('div');
    list.className = 'playground-functions';
    const empty = create('p', 'No functions match this search.');
    empty.hidden = true;
    for (const fn of artifact.functions) list.append(functionDetails(fn));
    search.oninput = () => {
      const query = search.value.trim().toLowerCase();
      let visible = 0;
      for (const item of Array.from(list.children) as HTMLDetailsElement[]) {
        const matches = !query || (item.dataset.search ?? '').includes(query);
        item.hidden = !matches;
        if (matches) visible += 1;
      }
      empty.hidden = visible > 0;
    };
    functionsSection.append(search, list, empty);
  }
  panel.append(functionsSection);

  if (artifact.types.length > 0) {
    const typesSection = create('section');
    typesSection.className = 'playground-section';
    typesSection.append(create('h3', 'Referenced types'));
    const list = create('div');
    list.className = 'playground-functions';
    for (const type of artifact.types) list.append(typeDefinitionDetails(type));
    typesSection.append(list);
    panel.append(typesSection);
  }

  const signaturesSection = create('section');
  signaturesSection.className = 'playground-section';
  signaturesSection.append(create('h3', 'Signatures'));
  if (artifact.signatures.length === 0) {
    signaturesSection.append(create('p', 'No callable signatures declared.'));
  } else {
    const list = create('div');
    list.className = 'playground-signatures';
    for (const signature of artifact.signatures) list.append(create('code', signature));
    signaturesSection.append(list);
  }
  panel.append(signaturesSection);

  const footer = create('footer');
  const close = create('button', 'Close');
  close.onclick = () => panel.close();
  footer.append(close);
  panel.append(footer);
}

export function handlePlaygroundFile(file: File, onUploaded?: (artifact: PlaygroundArtifact) => void): void {
  if (file.size === 0) {
    openPanel('Upload rejected · Empty file', 'The selected WASM file is empty. No artifact was saved.');
    return;
  }
  if (file.size > state.maxBytes) {
    openPanel(
      'Upload rejected · File too large',
      `The selected file is ${formatBytes(file.size)}. The limit is ${formatBytes(state.maxBytes)} (1 MiB). No artifact was saved.`,
    );
    panel.append(
      create(
        'p',
        'Compile a smaller contract or reduce the uploaded WASM to 1 MiB or less, then choose the file again.',
      ),
    );
    return;
  }
  openPanel(
    'Save compiled WASM?',
    'Saving keeps the original bytes on this machine in local playground storage (artifacts/playground), outside the browser and the web root.',
  );
  panel.classList.add('playground-detail');
  panel.append(
    metaList([
      ['File name', file.name || 'contract.wasm'],
      ['Size', formatBytes(file.size)],
      ['Stored as', 'Verified WASM bytes addressed by SHA-256 digest'],
    ]),
  );
  const notice = create(
    'p',
    'The server computes SHA-256 and verifies the Soroban protocol and interface before creating a saved record. The file is not executed.',
  );
  notice.className = 'playground-notice';
  panel.append(notice);
  const footer = create('footer');
  const cancel = create('button', 'Cancel');
  cancel.onclick = () => panel.close();
  const save = create('button', 'Save artifact');
  save.className = 'primary';
  save.onclick = () => {
    panel.close();
    void performUpload(file, onUploaded);
  };
  footer.append(cancel, save);
  panel.append(footer);
  save.focus();
}

async function validWasmHeader(file: File) {
  const header = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  return /\.wasm$/i.test(file.name) && [0, 97, 115, 109, 1, 0, 0, 0].every((n, i) => header[i] === n);
}

// For forms that already show a local-save action and need to keep the draft open.
export async function registerProjectWasm(file: File) {
  if (!file.size || file.size > state.maxBytes || !(await validWasmHeader(file)))
    throw Error('Choose a compiled .wasm file up to 1 MiB.');
  const {artifact} = await uploadFileBytes(file);
  upsertArtifact(artifact);
  return artifact;
}

async function performUpload(file: File, onUploaded?: (artifact: PlaygroundArtifact) => void): Promise<void> {
  const loadingTitle = 'Inspecting WASM…';
  openPanel(
    loadingTitle,
    'Saving the original bytes and verifying the Soroban protocol and interface on the local server.',
  );
  try {
    if (!(await validWasmHeader(file))) {
      if (panel.open && panel.getAttribute('aria-label') === loadingTitle)
        openPanel(
          'Upload rejected · Invalid WASM',
          'Choose a compiled .wasm binary. No bytes were sent to the server.',
        );
      return;
    }
    const result = await uploadFileBytes(file);
    const stillOpen = panel.open && panel.getAttribute('aria-label') === loadingTitle;
    upsertArtifact(result.artifact);
    notify(result.created ? 'Artifact saved' : 'Artifact already saved — using the existing record');
    onUploaded?.(result.artifact);
    if (stillOpen) showArtifactDetail(result.artifact);
  } catch (error) {
    if (panel.open && panel.getAttribute('aria-label') === loadingTitle) showFailure(error);
    else notify('Artifact was not saved. Choose the file again to review the error.');
  }
}

function sha256Hex(bytes: ArrayBuffer): Promise<string> {
  return crypto.subtle.digest('SHA-256', bytes).then((digest) =>
    Array.from(new Uint8Array(digest))
      .map((byte) => byte.toString(16).padStart(2, '0'))
      .join(''),
  );
}

export interface LegacyArtifact {
  name: string;
  hash: string;
  protocol: number;
}

export function reattachLegacyWasm(
  legacy: LegacyArtifact,
  onVerified: (artifact: PlaygroundArtifact) => void,
): void {
  pickWasmFile(async (file) => {
    if (file.size > state.maxBytes) return openPanel('File too large', 'Choose a file up to 1 MiB.');
    const bytes = await file.arrayBuffer();
    const digest = await sha256Hex(bytes);
    if (digest !== legacy.hash) {
      openPanel(
        'Digest mismatch',
        'The selected file does not match this legacy browser record. The record was left unchanged.',
      );
      panel.append(create('p', `Expected ${legacy.hash.slice(0, 12)}… · Selected ${digest.slice(0, 12)}…`));
      return;
    }
    if (!state.loaded) await refreshPlayground();
    if (!state.available) {
      openPanel(
        'Playground service unavailable',
        'The digest matches this legacy record, but the local playground service is not enabled.',
      );
      if (!localApiOrigin) {
        panel.append(create('p', 'After local setup, use Contracts → Upload WASM to register this file.'));
        const guide = create('a', 'Local setup instructions');
        guide.href = '/docs/installation#worker';
        panel.append(guide);
        return;
      }
      panel.append(
        create(
          'p',
          'Browser records stay on this port. Start npm run dev:playground, open the link below and select the file again. Only the expected digest crosses ports. Your original record stays here.',
        ),
      );
      const link = create('a', 'Verify in playground');
      link.href =
        'http://127.0.0.1:5191' +
        (demoMode ? '/demo/playground' : '/sandbox') +
        '/contracts?reattach=' +
        encodeURIComponent(legacy.hash);
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      panel.append(link);
      return;
    }
    handlePlaygroundFile(file, onVerified);
  });
}
