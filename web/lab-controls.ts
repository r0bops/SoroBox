import { navigateWorkspace } from './routes';
import { projectFetch } from './storage';
import type {
  Actor,
  Argument,
  Environment,
  LabState,
  LabResponse,
  LabRun,
  Step,
} from '../src/core/lab-types';
import type { PlaygroundArtifact, PlaygroundInput } from '../src/core/playground-types';
import { create, openPanel, panel } from './ui';
import { argumentEditor, displayTypedValue, typeMap, nodeForType, displayNode } from './typed-editor';
import './lab.css';

export let data: LabState & { csrf?: string } = { live: [], environments: [], history: [], scenarios: [] };
const api = '/api/playground/lab';
async function request(path: string, opts?: RequestInit) {
  const response = await projectFetch(api + path, { cache: 'no-store', ...opts });
  const result = await response.json();
  if (!response.ok) throw Error(result.error?.message ?? 'Could not reach the playground.');
  return result;
}
export async function syncLab() {
  data = await request('');
  window.dispatchEvent(new Event('lab-refresh'));
}
export async function getReport(id: string): Promise<LabRun> {
  return (await request('/' + encodeURIComponent(id))).run;
}
export async function send(
  action: string,
  body: object,
  requestId = crypto.randomUUID(),
): Promise<LabResponse> {
  if (!data.csrf) await syncLab();
  const result = await request('', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-SoroBox-Session': data.csrf! },
    body: JSON.stringify({ ...body, action, requestId }),
  });
  await syncLab();
  return result;
}
export function navigate(path = '') {
  panel.close();
  navigateWorkspace('playground', path);
}
export function box(cls = '', ...children: (Node | string)[]) {
  const el = create('div');
  el.className = cls;
  el.append(...children);
  return el;
}
export function btn(text: string, fn: () => void, cls = '') {
  const b = create('button', text);
  b.type = 'button';
  b.className = cls;
  b.onclick = fn;
  return b;
}
export function actions(...buttons: HTMLElement[]) {
  return box('actions lab-actions', ...buttons);
}
export function input(value = '', placeholder = '') {
  const el = create('input');
  el.value = value;
  el.placeholder = placeholder;
  el.autocomplete = 'off';
  return el;
}
export function select(items: [string, string][], selected?: string) {
  const el = create('select');
  for (const [value, title] of items) el.append(new Option(title, value));
  if (items.some(([v]) => v === selected)) el.value = selected!;
  return el;
}
export function field(text: string, control: HTMLElement, hint = '') {
  if (!control.hasAttribute('aria-label')) control.setAttribute('aria-label', text);
  const label = create('label');
  label.append(create('span', text), control);
  if (hint) label.append(create('small', hint));
  return label;
}
export function alertBox() {
  const el = box('lab-error');
  el.setAttribute('role', 'alert');
  return el;
}
export function warn(el: HTMLElement, error: unknown) {
  el.textContent =
    error instanceof Error ? error.message : 'Unexpected response. Refresh and check run history.';
  el.scrollIntoView({ block: 'nearest' });
}
export function details(title: string, ...children: Node[]) {
  const d = create('details');
  d.append(create('summary', title), ...children);
  return d;
}
export function dialog(title: string, body: string) {
  openPanel(title, body);
  const form = box('lab lab-dialog');
  panel.append(form);
  return form;
}
export function editEnvironment(env?: Environment, done?: (e: Environment) => void) {
  const form = dialog(
    env ? 'Edit environment' : 'New private environment',
    'Choose sandbox actors, descriptive roles and starting native XLM. Your contract token balances are separate. Changes take effect on new workers.',
  );
  const signed = create('input');
  signed.type = 'checkbox';
  signed.checked = !!env?.signed;
  const name = input(env?.name ?? '', 'Example · Transfer tests');
  const group = box('lab-stack');
  const actors = structuredClone(
    env?.actors?.map((actor) => ({
      name: actor.name,
      xlm: actor.xlm,
      role: actor.role ?? '',
      address: actor.address,
    })) ?? [{ name: 'Alice', xlm: '1000', role: '', address: '' }],
  );
  function draw() {
    group.replaceChildren();
    for (const actor of actors) {
      const who = input(actor.name),
        balance = input(actor.xlm),
        role = input(actor.role ?? '', 'Descriptive role (optional)');
      who.oninput = () => (actor.name = who.value);
      balance.oninput = () => (actor.xlm = balance.value);
      role.oninput = () => (actor.role = role.value);
      const row = box(
        'lab-inline',
        field('Actor name', who),
        field('Initial XLM', balance),
        field('Role', role),
      );
      if (actors.length > 1)
        row.append(
          btn('Remove', () => {
            actors.splice(actors.indexOf(actor), 1);
            draw();
          }),
        );
      group.append(row);
      if (actor.address) group.append(create('code', actor.address));
    }
    add.disabled = actors.length >= 10;
  }
  const add = btn('+ Add actor', () => {
    actors.push({ name: actors.length === 1 ? 'Bob' : '', address: '', xlm: '1000', role: '' });
    draw();
  });
  const error = alertBox();
  const save = btn(
    'Save environment',
    async () => {
      save.disabled = true;
      try {
        const result = await send('environment', {
          id: env?.id,
          environment: {
            name: name.value,
            signed: signed.checked,
            actors: actors.map(({ name: actorName, xlm, role }) => ({
              name: actorName,
              xlm,
              ...(role ? { role } : {}),
            })),
          },
        });
        panel.close();
        if (done) done(result.environment!);
      } catch (e) {
        warn(error, e);
      } finally {
        save.disabled = false;
      }
    },
    'primary',
  );
  draw();
  form.append(
    field('Environment name', name),
    field(
      'Verify actor signatures',
      signed,
      'Use new temporary addresses for every run. Choose actor references in saved steps. Only the selected actor signs. Other accounts cannot authorize this call.',
    ),
    group,
    actions(add),
    create(
      'p',
      'In trusted mode each actor keeps its address until renamed. In signed mode the worker generates new addresses at launch. The contract decides what each role may do.',
    ),
    error,
    actions(
      btn('Cancel', () => panel.close()),
      save,
    ),
  );
  name.focus();
}

export function actorOptions(actors: Actor[], chosen?: string) {
  return select(
    actors.map((a) => [a.name, a.name + ' · ' + a.address.slice(0, 6) + '…']),
    chosen,
  );
}
export function display(v?: Argument): string {
  if (!v) return 'Unavailable';
  return displayTypedValue(v);
}
export function expr(step: Step) {
  const target = step.deployment ? '[' + step.deployment + '] ' : '';
  return target + step.fn + '(' + step.args.map(display).join(', ') + ')';
}
export function outputType(artifact: PlaygroundArtifact, fn: string): string {
  const found = artifact.functions.find((f) => f.name === fn);
  if (!found) return 'void';
  const output = found.outputs[0];
  if (!output) return 'void';
  const types = typeMap(artifact);
  const node = nodeForType(output.type, types);
  return node.kind === 'result' ? displayNode(node.ok) : displayNode(node);
}
export function argumentsFor(
  spec: PlaygroundInput[],
  actors: Actor[],
  initial: Argument[] = [],
  refs: { id: string; type: string; name: string }[] = [],
  artifact?: PlaygroundArtifact,
  contracts: { alias: string }[] = [],
  token?: import('./token-tools').TokenInfo,
) {
  const el = box('lab-stack');
  const fallbackArtifact: PlaygroundArtifact =
    artifact ??
    ({
      id: '',
      fileName: '',
      sizeBytes: 0,
      sha256: '',
      requiredProtocol: 25,
      preRelease: 0,
      backendCeiling: 25,
      compatibility: 'compatible',
      status: 'ready',
      statusLabel: 'Ready for deployment',
      deployment: { ready: true },
      functions: [],
      constructor: { present: false, doc: '', inputs: [], signature: '', supported: true },
      types: [],
      signatures: [],
      createdAt: '',
      updatedAt: '',
      storedBytesVerified: true,
    } as PlaygroundArtifact);
  const editors = spec.map((inputSpec, i) => {
    const editor = argumentEditor(inputSpec, initial[i], {
      artifact: fallbackArtifact,
      actors,
      contracts,
      refs,
      showJson: true,
      token,
    });
    el.append(editor.el);
    return editor;
  });
  const read = () => editors.map((editor) => editor.read());
  return { el, read, literal: read };
}

export function confirmPrivate(
  title: string,
  message: string,
  summary: string[],
  accept: string,
  fn: () => void,
) {
  const form = dialog(title, message);
  form.append(
    ...summary.map((text) => create('code', text)),
    actions(
      btn('Cancel', () => panel.close()),
      btn(
        accept,
        () => {
          panel.close();
          fn();
        },
        'primary',
      ),
    ),
  );
}
