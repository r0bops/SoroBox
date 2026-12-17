import type {
  Actor,
  Argument,
  Environment,
  LabState,
  LabResponse,
  LabRun,
  Step,
  Typed,
} from '../src/core/lab-types';
import type { PlaygroundArtifact, PlaygroundInput } from '../src/core/playground-types';
import { create, openPanel, panel } from './ui';
import './lab.css';

export let data: LabState & { csrf?: string } = { live: [], environments: [], history: [], scenarios: [] };
const api = '/api/playground/lab';
async function request(path: string, opts?: RequestInit) {
  const response = await fetch(api + path, { cache: 'no-store', ...opts });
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
  const hash = '#/new/playground' + (path ? '/' + path : '');
  if (location.hash === hash) window.dispatchEvent(new HashChangeEvent('hashchange'));
  else location.hash = hash;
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
  control.setAttribute('aria-label', text);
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
    'Choose sandbox actors and starting native XLM. Your contract’s token balances are separate. Changes take effect on new workers.',
  );
  const name = input(env?.name ?? '', 'Example · Transfer tests');
  const group = box('lab-stack');
  const actors = structuredClone(env?.actors ?? [{ name: 'Alice', xlm: '1000', address: '' }]);
  function draw() {
    group.replaceChildren();
    for (const actor of actors) {
      const who = input(actor.name),
        balance = input(actor.xlm);
      who.oninput = () => (actor.name = who.value);
      balance.oninput = () => (actor.xlm = balance.value);
      const row = box('lab-inline', field('Actor name', who), field('Initial XLM', balance));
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
    actors.push({ name: actors.length === 1 ? 'Bob' : '', address: '', xlm: '1000' });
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
          environment: { name: name.value, actors: actors.map(({ name, xlm }) => ({ name, xlm })) },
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
    group,
    actions(add),
    create('p', 'Each new actor gets a local public address. Renaming an actor creates a new identity.'),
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
  if ('ref' in v) return 'Step ' + v.ref.slice(0, 8);
  return v.type === 'string' ? JSON.stringify(v.value) : String(v.value);
}
export function expr(step: Step) {
  return step.fn + '(' + step.args.map(display).join(', ') + ')';
}
export function outputType(artifact: PlaygroundArtifact, fn: string) {
  return artifact.functions.find((f) => f.name === fn)?.outputs[0]?.type.display ?? 'void';
}
export function argumentsFor(
  spec: PlaygroundInput[],
  actors: Actor[],
  initial: Argument[] = [],
  refs: { id: string; type: string; name: string }[] = [],
) {
  const el = box('lab-stack');
  const fields = spec.map((arg, i) => {
    const type = arg.type.display,
      saved = initial[i];
    const value = saved && 'value' in saved ? String(saved.value) : '';
    const control =
      type === 'bool'
        ? select(
            [
              ['true', 'true'],
              ['false', 'false'],
            ],
            value,
          )
        : input(value, type === 'address' ? 'G… or C…' : /^[ui]\d+$/.test(type) ? 'Whole number' : type);
    const title = arg.name + ' · ' + type;
    const row = box('lab-stack', field(title, control, arg.doc));
    const sources: [string, string][] = [['', 'Enter a value']];
    if (type === 'address') for (const a of actors) sources.push([a.address, a.name + ' · sandbox address']);
    for (const ref of refs) if (ref.type === type) sources.push(['ref:' + ref.id, ref.name]);
    const source = select(sources, saved && 'ref' in saved ? 'ref:' + saved.ref : value);
    function changed() {
      control.disabled = !!source.value;
      if (source.value) control.value = source.value.startsWith('ref:') ? '' : source.value;
    }
    if (sources.length > 1) {
      source.setAttribute('aria-label', arg.name + ' source');
      row.prepend(source);
      source.onchange = changed;
      changed();
    }
    el.append(row);
    return (): Argument =>
      source.value.startsWith('ref:')
        ? { ref: source.value.slice(4) }
        : { type, value: type === 'bool' ? control.value === 'true' : control.value };
  });
  return { el, read: () => fields.map((f) => f()), literal: () => fields.map((f) => f() as Typed) };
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
