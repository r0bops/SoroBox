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
export async function verifyRegressionFile(fixture: Blob): Promise<LabResponse> {
  if (!data.csrf) await syncLab();
  return request('/regression', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-SoroBox-Session': data.csrf! },
    body: fixture,
  });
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
  const cosigned = create('input');
  cosigned.type = 'checkbox';
  cosigned.checked = !!env?.cosigned;
  cosigned.disabled = !signed.checked;
  signed.onchange = () => {
    cosigned.disabled = !signed.checked;
    if (!signed.checked) cosigned.checked = false;
  };
  const weighted = create('input');
  weighted.type = 'checkbox';
  weighted.checked = !!env?.signerPolicy;
  weighted.disabled = !signed.checked;
  const policyBox = box('lab-stack');
  const weightInput = (n: number) => {
    const el = input(String(n));
    el.type = 'number';
    el.min = '1';
    el.max = '255';
    return el;
  };
  const threshold = weightInput(env?.signerPolicy?.threshold ?? 2);
  const source = weightInput(env?.signerPolicy?.sourceWeight ?? 1);
  const signers = structuredClone(env?.signerPolicy?.cosigners ?? [{ name: 'Reviewer', weight: 1 }]);
  function drawSigners() {
    policyBox.replaceChildren();
    if (!weighted.checked) return;
    policyBox.append(box('lab-inline', field('Source weight', source), field('Required weight', threshold)));
    for (const signer of signers) {
      const signerName = input(signer.name);
      const weight = weightInput(signer.weight);
      signerName.oninput = () => (signer.name = signerName.value);
      weight.oninput = () => (signer.weight = weight.valueAsNumber);
      const row = box('lab-inline', field('Cosigner name', signerName), field('Weight', weight));
      if (signers.length > 1)
        row.append(
          btn('Remove cosigner', () => {
            signers.splice(signers.indexOf(signer), 1);
            drawSigners();
          }),
        );
      policyBox.append(row);
    }
    if (signers.length < 4)
      policyBox.append(
        actions(
          btn('Add cosigner', () => {
            signers.push({ name: '', weight: 1 });
            drawSigners();
          }),
        ),
      );
  }
  signed.addEventListener('change', () => {
    weighted.disabled = !signed.checked;
    if (!signed.checked) {
      weighted.checked = false;
      drawSigners();
    }
  });
  weighted.onchange = () => {
    if (weighted.checked) cosigned.checked = false;
    drawSigners();
  };
  cosigned.onchange = () => {
    if (cosigned.checked) weighted.checked = false;
    drawSigners();
  };
  drawSigners();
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
            recipe: env?.recipe,
            signed: signed.checked,
            cosigned: cosigned.checked,
            ...(weighted.checked
              ? {
                  signerPolicy: {
                    sourceWeight: source.valueAsNumber,
                    threshold: threshold.valueAsNumber,
                    cosigners: signers,
                  },
                }
              : {}),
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
      'Use new temporary addresses for every run. Choose actor references in saved steps. The selected actor signs as the transaction source.',
    ),
    field(
      'Require a second signature',
      cosigned,
      'Two of two. Each actor and a separate temporary worker signer must both sign. Enable actor signatures first. This tests envelope admission only.',
    ),
    field(
      'Use weighted signatures',
      weighted,
      'The source always signs. Choose extra private signers per call to meet the required weight or test a rejection.',
    ),
    policyBox,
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

// Signer names are references to disposable keys managed by the worker.
export function callSigners(env: Environment, actor: HTMLSelectElement, original?: Step) {
  const el = box('lab-stack');
  const choices = new Map<string, HTMLInputElement>();
  const weighted = env.signerPolicy;
  if (env.signed && !env.cosigned) {
    const group = details(weighted ? 'Envelope signatures' : 'Additional address credentials');
    const info = create('p');
    group.append(info);
    const rows = box('lab-inline');
    for (const signer of weighted?.cosigners ?? env.actors) {
      const choice = create('input');
      choice.type = 'checkbox';
      choice.checked = weighted
        ? (original?.signers?.includes(signer.name) ?? true)
        : !!original?.authActors?.includes(signer.name);
      choices.set(signer.name, choice);
      rows.append(field(signer.name + ('weight' in signer ? ' · weight ' + signer.weight : ''), choice));
    }
    function update() {
      if (weighted) {
        const total =
          weighted.sourceWeight +
          weighted.cosigners.reduce((sum, c) => sum + (choices.get(c.name)?.checked ? c.weight : 0), 0);
        info.textContent =
          'Signing weight ' +
          total +
          ' / ' +
          weighted.threshold +
          ' required' +
          (total < weighted.threshold ? ' · Expect a signature rejection.' : '');
      } else {
        info.textContent =
          'Select up to four additional actors to authorize this invocation. The source is already included.';
        for (const [name, choice] of choices) choice.disabled = name === actor.value;
      }
    }
    rows.onchange = update;
    actor.addEventListener('change', update);
    update();
    group.append(rows);
    if (weighted || env.actors.length > 1) el.append(group);
  }
  return {
    el,
    read(): Partial<Step> {
      const names = [...choices]
        .filter(([, control]) => control.checked && !control.disabled)
        .map(([name]) => name);
      if (weighted) return { signers: names };
      if (names.length > 4) throw Error('Select at most four additional actors.');
      return names.length ? { authActors: names } : {};
    },
  };
}

export function clockFields(previous?: Step) {
  const mode = select(
    [
      ['relative', 'Advance by'],
      ['absolute', 'Advance to'],
    ],
    previous?.targetSequence ? 'absolute' : 'relative',
  );
  const fields = box('lab-inline');
  const deltas = [input(String(previous?.ledgers ?? 1)), input(String(previous?.seconds ?? 5))];
  const targets = [input(String(previous?.targetSequence ?? '')), input(previous?.targetTimestamp ?? '')];
  for (const control of [...deltas, ...targets]) control.inputMode = 'numeric';
  function draw() {
    const [ledger, time] = mode.value === 'absolute' ? targets : deltas;
    fields.replaceChildren(
      field(mode.value === 'absolute' ? 'Target ledger' : 'Ledgers to close', ledger),
      field(mode.value === 'absolute' ? 'Target Unix time' : 'Total seconds to advance', time),
    );
  }
  mode.onchange = draw;
  draw();
  const el = box(
    'lab-stack',
    field('Clock mode', mode),
    fields,
    create(
      'small',
      'Absolute targets must be ahead of the worker clock. Relative advances are easier to replay on a fresh worker.',
    ),
  );
  function read() {
    const absolute = mode.value === 'absolute';
    const [ledger, time] = absolute ? targets : deltas;
    for (const [control, max] of [
      [ledger, absolute ? 4294967295n : 1000000n],
      [time, absolute ? 18446744073709551615n : 31536000n],
    ] as const) {
      if (!/^[1-9][0-9]{0,19}$/.test(control.value) || BigInt(control.value) > max)
        throw Error(control.getAttribute('aria-label') + ' must be a whole number from 1 to ' + max + '.');
    }
    return absolute
      ? { targetSequence: Number(ledger.value), targetTimestamp: time.value }
      : { ledgers: Number(ledger.value), seconds: Number(time.value) };
  }
  return { el, read };
}
