import { tokenUnits, tokenDisplay } from '../src/core/token-units';
import type { TokenInfo } from './token-tools';
import type { Actor, Argument, Typed } from '../src/core/lab-types';
import type {
  PlaygroundArtifact,
  PlaygroundTypeDefinition,
  PlaygroundTypeInfo,
  TypeNode,
} from '../src/core/playground-types';

function create<K extends keyof HTMLElementTagNameMap>(tag: K, text = ''): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  el.textContent = text;
  return el;
}
function box(cls = '', ...children: (Node | string)[]) {
  const el = create('div');
  el.className = cls;
  el.append(...children);
  return el;
}
function btn(text: string, fn: () => void, cls = '') {
  const el = create('button', text);
  el.type = 'button';
  el.className = cls;
  el.onclick = fn;
  return el;
}
function input(value = '', placeholder = '') {
  const el = create('input');
  el.value = value;
  el.placeholder = placeholder;
  el.autocomplete = 'off';
  return el;
}
function select(items: [string, string][], selected?: string) {
  const el = create('select');
  for (const [value, title] of items) el.append(new Option(title, value));
  if (items.some(([value]) => value === selected)) el.value = selected!;
  return el;
}
function field(text: string, control: HTMLElement, hint = '') {
  if (!control.hasAttribute('aria-label')) control.setAttribute('aria-label', text);
  const label = create('label');
  label.append(create('span', text), control);
  if (hint) label.append(create('small', hint));
  return label;
}

// Browser-side helpers for the typed value editors. The server re-validates
// every resolved value with the same uploaded interface before execution.

export function displayNode(node: TypeNode): string {
  switch (node.kind) {
    case 'primitive':
      return node.name;
    case 'void':
      return 'void';
    case 'bytes_n':
      return `BytesN<${node.n}>`;
    case 'vec':
      return `Vec<${displayNode(node.element)}>`;
    case 'map':
      return `Map<${displayNode(node.key)}, ${displayNode(node.value)}>`;
    case 'option':
      return `Option<${displayNode(node.value)}>`;
    case 'result':
      return `Result<${displayNode(node.ok)}, ${displayNode(node.error)}>`;
    case 'tuple':
      return `(${node.items.map(displayNode).join(', ')})`;
    case 'udt':
      return node.name;
    case 'builtin':
      return node.name;
  }
}

export function typeMap(artifact: PlaygroundArtifact): Map<string, PlaygroundTypeDefinition> {
  return new Map(artifact.types.map((def) => [def.name, def]));
}

function splitTop(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (ch === '<' || ch === '(') depth += 1;
    else if (ch === '>' || ch === ')') depth -= 1;
    else if (ch === ',' && depth === 0) {
      parts.push(text.slice(start, i).trim());
      start = i + 1;
    }
  }
  parts.push(text.slice(start).trim());
  return parts;
}

export function parseDisplay(text: string, types: Map<string, PlaygroundTypeDefinition>): TypeNode {
  const t = text.trim();
  if (t === 'void') return { kind: 'void' };
  if (t === 'Context') return { kind: 'builtin', name: 'Context' };
  if (
    /^(bool|address|muxed_address|symbol|string|u32|i32|u64|i64|u128|i128|u256|i256|bytes|val|error|timepoint|duration)$/.test(
      t,
    )
  ) {
    return { kind: 'primitive', name: t as never };
  }
  const bn = /^BytesN<(\d+)>$/.exec(t);
  if (bn) return { kind: 'bytes_n', n: Number(bn[1]) };
  if (t.startsWith('Vec<') && t.endsWith('>'))
    return { kind: 'vec', element: parseDisplay(t.slice(4, -1), types) };
  if (t.startsWith('Option<') && t.endsWith('>'))
    return { kind: 'option', value: parseDisplay(t.slice(7, -1), types) };
  if (t.startsWith('Result<') && t.endsWith('>')) {
    const p = splitTop(t.slice(7, -1));
    return {
      kind: 'result',
      ok: parseDisplay(p[0] ?? 'void', types),
      error: parseDisplay(p[1] ?? 'error', types),
    };
  }
  if (t.startsWith('Map<') && t.endsWith('>')) {
    const p = splitTop(t.slice(4, -1));
    return {
      kind: 'map',
      key: parseDisplay(p[0] ?? 'val', types),
      value: parseDisplay(p[1] ?? 'val', types),
    };
  }
  if (t.startsWith('(') && t.endsWith(')')) {
    const inner = t.slice(1, -1).trim();
    return { kind: 'tuple', items: inner ? splitTop(inner).map((item) => parseDisplay(item, types)) : [] };
  }
  if (types.has(t)) return { kind: 'udt', name: t };
  // Unknown persisted type: render as a primitive-like string input.
  return { kind: 'primitive', name: 'string' };
}

export function nodeForType(
  type: PlaygroundTypeInfo,
  types: Map<string, PlaygroundTypeDefinition>,
): TypeNode {
  return type.node ?? parseDisplay(type.display, types);
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export function typedFieldValue(type: string, value: unknown): Typed {
  return { type, value };
}

export function displayTypedValue(v: Typed | Argument | undefined): string {
  if (!v) return 'Unavailable';
  if ('ref' in v) return 'Step ' + v.ref.slice(0, 8);
  if ('deploymentRef' in v) return 'Contract · ' + v.deploymentRef;
  if ('actorRef' in v) return 'Actor · ' + v.actorRef;
  const value = v.value;
  if (v.type === 'u32' && isRecord(value) && 'ledgerPlus' in value)
    return 'Starting ledger + ' + value.ledgerPlus;
  if (typeof value === 'string' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value)) {
    if (v.type.startsWith('Vec<') || v.type.startsWith('(')) {
      return (
        '[' +
        value
          .map((item) => {
            if (isRecord(item) && typeof item.type === 'string') return displayTypedValue(item as Typed);
            if (isRecord(item) && 'key' in item && 'value' in item) {
              return displayTypedValue(item.key as Typed) + ': ' + displayTypedValue(item.value as Typed);
            }
            return JSON.stringify(item);
          })
          .join(', ') +
        ']'
      );
    }
    return JSON.stringify(value);
  }
  if (isRecord(value)) {
    if ('present' in value) {
      return value.present ? 'Some(' + displayTypedValue(value.value as Typed) + ')' : 'None';
    }
    if ('case' in value) {
      return `${value.case}(${Array.isArray(value.values) ? value.values.map((x) => displayTypedValue(x as Typed)).join(', ') : ''})`;
    }
    if ('key' in value && 'value' in value) {
      return displayTypedValue(value.key as Typed) + ': ' + displayTypedValue(value.value as Typed);
    }
    return Object.entries(value)
      .map(
        ([k, val]) =>
          `${k}: ${isRecord(val) && typeof val.type === 'string' ? displayTypedValue(val as Typed) : String(val)}`,
      )
      .join(', ');
  }
  return String(value);
}

interface RefChoices {
  actors: Actor[];
  contracts: { alias: string }[];
}

interface EditorCtx extends RefChoices {
  types: Map<string, PlaygroundTypeDefinition>;
}

function defaultRaw(node: TypeNode, ctx: EditorCtx): unknown {
  switch (node.kind) {
    case 'primitive':
      if (node.name === 'bool') return false;
      if (node.name === 'symbol') return '';
      if (node.name === 'val') return { type: 'i32', value: '0' };
      if (node.name === 'error') return { domain: 'contract' };
      return '';
    case 'void':
      return 'void';
    case 'bytes_n':
      return '00'.repeat(node.n);
    case 'vec':
      return [];
    case 'map':
      return [];
    case 'option':
      return { present: false };
    case 'tuple':
      return node.items.map((item) => defaultTyped(item, ctx));
    case 'result':
      return { ok: true, value: defaultTyped(node.ok, ctx) };
    case 'builtin':
      return '';
    case 'udt': {
      const def = ctx.types.get(node.name);
      if (!def) return {};
      if (def.kind === 'struct')
        return Object.fromEntries(def.fields.map((f) => [f.name, defaultTyped(fieldNode(f, ctx), ctx)]));
      if (def.kind === 'enum' || def.kind === 'error_enum') return def.cases[0]?.name ?? '';
      const f = def.fields[0];
      if (!f) return { case: '', values: [] };
      const caseNode = f.typeNode ?? parseDisplay(f.type, ctx.types);
      return {
        case: f.name,
        values: caseNode.kind === 'tuple' ? caseNode.items.map((item) => defaultTyped(item, ctx)) : [],
      };
    }
  }
}

function defaultTyped(node: TypeNode, ctx: EditorCtx): Typed {
  const value = defaultRaw(node, ctx);
  return { type: displayNode(node), value: value as never };
}

function fieldNode(field: { type: string; typeNode?: TypeNode }, ctx: EditorCtx): TypeNode {
  return field.typeNode ?? parseDisplay(field.type, ctx.types);
}

export interface ValueEditor {
  el: HTMLElement;
  read: () => Argument;
}

export function valueEditor(node: TypeNode, initial: unknown, ctx: EditorCtx, allowRefs = true): ValueEditor {
  const display = displayNode(node);
  const root = box('lab-value-editor');

  if (node.kind === 'primitive' && node.name === 'bool') {
    const control = select(
      [
        ['true', 'true'],
        ['false', 'false'],
      ],
      initial === true || (isRecord(initial) && initial.value === true) ? 'true' : 'false',
    );
    control.setAttribute('aria-label', display);
    root.append(control);
    return { el: root, read: () => ({ type: display, value: control.value === 'true' }) };
  }

  if (
    node.kind === 'primitive' &&
    ['address', 'muxed_address'].includes(node.name) &&
    allowRefs &&
    (ctx.actors.length || ctx.contracts.length)
  ) {
    const initialTyped = isRecord(initial) && typeof initial.type === 'string' ? initial : null;
    const initialRef = isRecord(initial) ? initial : null;
    const options: [string, string][] = [['literal', 'Enter address']];
    for (const actor of ctx.actors) options.push(['actor:' + actor.name, 'Actor · ' + actor.name]);
    for (const contract of ctx.contracts)
      options.push(['contract:' + contract.alias, 'Contract · ' + contract.alias]);
    const source = select(
      options,
      initialRef && 'actorRef' in initialRef
        ? 'actor:' + initialRef.actorRef
        : initialRef && 'deploymentRef' in initialRef
          ? 'contract:' + initialRef.deploymentRef
          : 'literal',
    );
    source.setAttribute('aria-label', display + ' reference');
    const literal = input(typeof initialTyped?.value === 'string' ? initialTyped.value : '', display === 'muxed_address' ? 'G…, C… or M…' : 'G… or C…');
    literal.setAttribute('aria-label', display + ' value');
    const sync = () => {
      literal.disabled = source.value !== 'literal';
      if (source.value.startsWith('actor:')) literal.value = '';
      else if (source.value.startsWith('contract:')) literal.value = '';
    };
    source.onchange = sync;
    sync();
    root.append(source, literal);
    return {
      el: root,
      read: () => {
        if (source.value.startsWith('actor:')) return { actorRef: source.value.slice(6) } as Argument;
        if (source.value.startsWith('contract:')) return { deploymentRef: source.value.slice(9) } as Argument;
        return { type: display, value: literal.value };
      },
    };
  }

  if (node.kind === 'void') {
    root.append(create('code', 'void'));
    return { el: root, read: () => ({ type: 'void', value: 'void' }) };
  }

  if (node.kind === 'bytes_n') {
    const control = input(
      typeof initial === 'object' && isRecord(initial) && typeof initial.value === 'string'
        ? initial.value
        : '00'.repeat(node.n),
      `${node.n * 2} hex characters`,
    );
    control.setAttribute('aria-label', display);
    root.append(control);
    return { el: root, read: () => ({ type: display, value: control.value.trim() }) };
  }

  if (node.kind === 'primitive') {
    if (node.name === 'val') {
      const initialTyped = isRecord(initial) && initial.type === 'val' ? initial.value : null;
      const control = create('textarea');
      control.rows = 2;
      control.value = JSON.stringify(initialTyped ?? { type: 'i32', value: '0' });
      control.setAttribute('aria-label', 'Val explicit type and value JSON');
      root.append(control);
      return {
        el: root,
        read: () => ({ type: 'val', value: parseEditorJson(control.value) }),
      };
    }
    const initialVal =
      isRecord(initial) && typeof initial.type === 'string'
        ? initial.value
        : node.name === 'bool'
          ? false
          : '';
    const control = input(
      typeof initialVal === 'string' || typeof initialVal === 'boolean' ? String(initialVal) : '',
      node.name === 'symbol'
        ? 'symbol'
        : node.name === 'string'
          ? 'text'
          : /^[ui]\d+$/.test(node.name)
            ? 'Whole number'
            : node.name,
    );
    if (node.name === 'bytes') control.placeholder = 'hex bytes';
    control.setAttribute('aria-label', display);
    root.append(control);
    return { el: root, read: () => ({ type: display, value: control.value }) };
  }

  if (node.kind === 'vec') {
    const list = box('lab-list');
    const initialItems = isRecord(initial) && Array.isArray(initial.value) ? initial.value : [];
    const editors: ValueEditor[] = [];
    const draw = () => {
      list.replaceChildren();
      editors.forEach((editor, index) => {
        const row = box('lab-list-row', editor.el);
        const up = btn('↑', () => {
          const [item] = editors.splice(index, 1);
          editors.splice(index - 1, 0, item!);
          draw();
        });
        up.disabled = index === 0;
        up.setAttribute('aria-label', `Move item ${index + 1} up`);
        const down = btn('↓', () => {
          const [item] = editors.splice(index, 1);
          editors.splice(index + 1, 0, item!);
          draw();
        });
        down.disabled = index === editors.length - 1;
        down.setAttribute('aria-label', `Move item ${index + 1} down`);
        const remove = btn('Remove', () => {
          editors.splice(index, 1);
          draw();
        });
        row.append(box('lab-row-actions', up, down, remove));
        list.append(row);
      });
    };
    for (const item of initialItems) editors.push(valueEditor(node.element, item, ctx, allowRefs));
    const add = btn('+ Add item', () => {
      editors.push(valueEditor(node.element, defaultTyped(node.element, ctx), ctx, allowRefs));
      draw();
    });
    draw();
    root.append(list, box('lab-row-actions', add));
    return {
      el: root,
      read: () => ({ type: display, value: editors.map((editor) => editor.read()) }),
    };
  }

  if (node.kind === 'tuple') {
    const initialItems = isRecord(initial) && Array.isArray(initial.value) ? initial.value : [];
    const editors = node.items.map((item, index) =>
      valueEditor(item, initialItems[index] ?? defaultTyped(item, ctx), ctx, allowRefs),
    );
    const rows = editors.map((editor, index) =>
      box('lab-tuple-row', create('small', `${index + 1} · ${displayNode(node.items[index]!)}`), editor.el),
    );
    root.append(...rows);
    return { el: root, read: () => ({ type: display, value: editors.map((editor) => editor.read()) }) };
  }

  if (node.kind === 'option') {
    const initialPresent = isRecord(initial) && isRecord(initial.value) && initial.value.present === true;
    const initialInner =
      initialPresent && isRecord(initial.value) && isRecord(initial.value.value)
        ? initial.value.value
        : defaultTyped(node.value, ctx);
    const toggle = select(
      [
        ['absent', 'None (absent)'],
        ['present', 'Some (present)'],
      ],
      initialPresent ? 'present' : 'absent',
    );
    toggle.setAttribute('aria-label', display + ' presence');
    const inner = valueEditor(node.value, initialInner, ctx, allowRefs);
    const sync = () => {
      inner.el.hidden = toggle.value !== 'present';
    };
    toggle.onchange = sync;
    sync();
    root.append(toggle, inner.el);
    return {
      el: root,
      read: () => ({
        type: display,
        value: toggle.value === 'present' ? { present: true, value: inner.read() } : { present: false },
      }),
    };
  }

  if (node.kind === 'map') {
    const list = box('lab-list');
    const initialRows = isRecord(initial) && Array.isArray(initial.value) ? initial.value : [];
    const rows: Array<{ key: ValueEditor; value: ValueEditor }> = [];
    const draw = () => {
      list.replaceChildren();
      rows.forEach((row, index) => {
        const remove = btn('Remove row', () => {
          rows.splice(index, 1);
          draw();
        });
        const up = btn('↑', () => {
          const [item] = rows.splice(index, 1);
          rows.splice(index - 1, 0, item!);
          draw();
        });
        up.disabled = index === 0;
        const down = btn('↓', () => {
          const [item] = rows.splice(index, 1);
          rows.splice(index + 1, 0, item!);
          draw();
        });
        down.disabled = index === rows.length - 1;
        list.append(
          box(
            'lab-map-row',
            box('', create('small', `Key ${index + 1}`), row.key.el),
            box('', create('small', 'Value'), row.value.el),
            box('lab-row-actions', up, down, remove),
          ),
        );
      });
    };
    for (const row of initialRows) {
      if (!isRecord(row)) continue;
      rows.push({
        key: valueEditor(node.key, row.key, ctx, allowRefs),
        value: valueEditor(node.value, row.value, ctx, allowRefs),
      });
    }
    const add = btn('+ Add map row', () => {
      rows.push({
        key: valueEditor(node.key, defaultTyped(node.key, ctx), ctx, allowRefs),
        value: valueEditor(node.value, defaultTyped(node.value, ctx), ctx, allowRefs),
      });
      draw();
    });
    draw();
    root.append(list, box('lab-row-actions', add));
    return {
      el: root,
      read: () => ({
        type: display,
        value: rows.map((row) => ({ key: row.key.read(), value: row.value.read() })),
      }),
    };
  }

  if (node.kind === 'result') {
    const initialOk = !isRecord(initial) || !isRecord(initial.value) || initial.value.ok !== false;
    const toggle = select(
      [
        ['ok', 'Ok'],
        ['err', 'Err'],
      ],
      initialOk ? 'ok' : 'err',
    );
    toggle.setAttribute('aria-label', display + ' result arm');
    const initialPayload =
      isRecord(initial) && isRecord(initial.value)
        ? initialOk
          ? initial.value.value
          : initial.value.error
        : undefined;
    const okEditor = valueEditor(node.ok, initialPayload ?? defaultTyped(node.ok, ctx), ctx, allowRefs);
    const errEditor = valueEditor(
      node.error,
      initialPayload ?? defaultTyped(node.error, ctx),
      ctx,
      allowRefs,
    );
    const sync = () => {
      okEditor.el.hidden = toggle.value !== 'ok';
      errEditor.el.hidden = toggle.value !== 'err';
    };
    toggle.onchange = sync;
    sync();
    root.append(toggle, okEditor.el, errEditor.el);
    return {
      el: root,
      read: () =>
        toggle.value === 'ok'
          ? ({ type: display, value: { ok: true, value: okEditor.read() } } as Argument)
          : ({ type: display, value: { ok: false, error: errEditor.read() } } as Argument),
    };
  }

  if (node.kind === 'udt') {
    const def = ctx.types.get(node.name);
    if (!def) {
      const control = input('', display);
      control.setAttribute('aria-label', display + ' JSON');
      root.append(control);
      return { el: root, read: () => ({ type: display, value: parseEditorJson(control.value) }) };
    }
    if (def.kind === 'struct') {
      const initialObj = isRecord(initial) && isRecord(initial.value) ? initial.value : {};
      const editors = def.fields.map((fieldDef) => {
        const fNode = fieldNode(fieldDef, ctx);
        return {
          field: fieldDef,
          editor: valueEditor(fNode, initialObj[fieldDef.name] ?? defaultTyped(fNode, ctx), ctx, allowRefs),
        };
      });
      for (const { field: fieldDef, editor } of editors) {
        root.append(box('lab-field', field(`${fieldDef.name} · ${fieldDef.type}`, editor.el, fieldDef.doc)));
      }
      return {
        el: root,
        read: () => ({
          type: display,
          value: Object.fromEntries(
            editors.map(({ field: fieldDef, editor }) => [fieldDef.name, editor.read()]),
          ),
        }),
      };
    }
    if (def.kind === 'enum' || def.kind === 'error_enum') {
      const initialCase =
        isRecord(initial) && typeof initial.value === 'string' ? initial.value : (def.cases[0]?.name ?? '');
      const control = select(
        def.cases.map((c) => [c.name, c.name]),
        initialCase,
      );
      control.setAttribute('aria-label', display + ' case');
      root.append(control);
      return { el: root, read: () => ({ type: display, value: control.value }) };
    }
    // union
    const initialCase =
      isRecord(initial) && isRecord(initial.case)
        ? ''
        : isRecord(initial) && typeof initial.value === 'object' && initial.value && 'case' in initial.value
          ? String((initial.value as { case: unknown }).case)
          : (def.fields[0]?.name ?? '');
    const initialValues =
      isRecord(initial) &&
      isRecord(initial.value) &&
      Array.isArray((initial.value as { values?: unknown }).values)
        ? (initial.value as { values: unknown[] }).values
        : [];
    const caseSelect = select(
      def.fields.map((f) => [f.name, f.name]),
      initialCase,
    );
    caseSelect.setAttribute('aria-label', display + ' case');
    const payload = box('lab-stack');
    let editors: ValueEditor[] = [];
    const drawPayload = () => {
      const fieldDef = def.fields.find((f) => f.name === caseSelect.value) ?? def.fields[0];
      payload.replaceChildren();
      if (!fieldDef) {
        editors = [];
        return;
      }
      const caseNode = fieldNode(fieldDef, ctx);
      if (caseNode.kind === 'void') {
        editors = [];
        payload.append(create('small', 'No payload'));
        return;
      }
      const items = caseNode.kind === 'tuple' ? caseNode.items : [];
      editors = items.map((item, index) =>
        valueEditor(item, initialValues[index] ?? defaultTyped(item, ctx), ctx, allowRefs),
      );
      items.forEach((item, index) =>
        payload.append(
          box('', create('small', `payload ${index + 1} · ${displayNode(item)}`), editors[index]!.el),
        ),
      );
    };
    caseSelect.onchange = drawPayload;
    drawPayload();
    root.append(caseSelect, payload);
    return {
      el: root,
      read: () => ({
        type: display,
        value: { case: caseSelect.value, values: editors.map((editor) => editor.read()) },
      }),
    };
  }

  // builtin / fallback
  const control = input('', display);
  control.setAttribute('aria-label', display);
  root.append(control);
  return { el: root, read: () => ({ type: display, value: control.value }) };
}

function parseEditorJson(text: string) {
  if (text.length > 131072) throw new Error('JSON exceeds the action size limit.');
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('Invalid JSON. Correct the value before continuing.');
  }
  if (!isRecord(parsed)) throw new Error('Enter a typed JSON object.');
  const pending: [unknown, number][] = [[parsed, 0]];
  let count = 0;
  while (pending.length) {
    const [item, depth] = pending.pop()!;
    if (++count > 24000 || depth > 64 || (Array.isArray(item) && item.length > 256))
      throw new Error('JSON exceeds the nested value or collection limit.');
    if (item && typeof item === 'object')
      for (const child of Object.values(item)) pending.push([child, depth + 1]);
  }
  return parsed;
}

export interface ArgumentEditor {
  el: HTMLElement;
  read: () => Argument;
  literal: () => Argument;
}

export interface ArgumentEditorContext {
  artifact: PlaygroundArtifact;
  actors: Actor[];
  contracts?: { alias: string }[];
  refs?: { id: string; type: string; name: string }[];
  showJson?: boolean;
  token?: TokenInfo;
}

export function argumentEditor(
  inputSpec: { name: string; doc: string; type: PlaygroundTypeInfo },
  initial: Argument | undefined,
  ctx: ArgumentEditorContext,
): ArgumentEditor {
  const types = typeMap(ctx.artifact);
  const node = nodeForType(inputSpec.type, types);
  const display = displayNode(node);
  const row = box('lab-stack lab-argument');
  const sources: [string, string][] = [['', 'Enter a value']];
  if (display === 'address' || display === 'muxed_address') {
    for (const actor of ctx.actors) sources.push(['actor:' + actor.name, 'Actor · ' + actor.name]);
    for (const contract of ctx.contracts ?? [])
      sources.push(['contract:' + contract.alias, 'Contract · ' + contract.alias]);
  }
  for (const ref of ctx.refs ?? []) if (ref.type === display) sources.push(['ref:' + ref.id, ref.name]);
  const relative =
    initial && 'type' in initial && isRecord(initial.value) && 'ledgerPlus' in initial.value
      ? String(initial.value.ledgerPlus)
      : '';
  const offset = input(relative || '1000', 'Ledgers after worker start');
  offset.setAttribute('aria-label', inputSpec.name + ' ledger offset');
  if (display === 'u32') sources.push(['ledger', 'Worker ledger + offset']);
  const savedRef = relative
    ? 'ledger'
    : initial && 'ref' in initial
      ? 'ref:' + initial.ref
      : initial && 'actorRef' in initial
        ? 'actor:' + initial.actorRef
        : initial && 'deploymentRef' in initial
          ? 'contract:' + initial.deploymentRef
          : '';
  const source = select(sources, savedRef);
  const valueHost = box('lab-editor-host');
  const error = box('lab-error');
  let usingRef = !!savedRef;
  let mode: 'form' | 'json' = 'form';
  let current: unknown =
    initial && !usingRef
      ? initial
      : {
          type: display,
          value: defaultRaw(node, { types, actors: ctx.actors, contracts: ctx.contracts ?? [] }),
        };
  let editor = valueEditor(
    node,
    current,
    { types, actors: ctx.actors, contracts: ctx.contracts ?? [] },
    true,
  );
  const jsonArea = create('textarea');
  jsonArea.rows = 4;
  jsonArea.setAttribute('aria-label', inputSpec.name + ' JSON');
  const jsonError = box('lab-error');
  const formWrap = box('lab-stack', editor.el);
  const token = ctx.token;
  const bindAmount = () => {
    if (
      !token ||
      display !== 'i128' ||
      !/(^|_)(amount|desired|min_amount|max_amount)(_|$)/.test(inputSpec.name)
    )
      return;
    const raw = editor.el.querySelector('input');
    if (!raw) return;
    const amount = input('', 'Display amount');
    const hint = create('small', 'The contract receives raw units.');
    const sync = () => {
      try {
        amount.value = raw.value ? tokenDisplay(raw.value, token.decimals) : '';
        hint.textContent = 'The contract receives raw units.';
      } catch {
        amount.value = '';
        hint.textContent = 'Enter whole raw units.';
      }
    };
    raw.oninput = sync;
    amount.oninput = () => {
      try {
        raw.value = tokenUnits(amount.value, token.decimals);
        hint.textContent = 'The contract receives ' + raw.value + ' raw units.';
      } catch (error) {
        raw.value = '';
        hint.textContent = error instanceof Error ? error.message : 'Invalid amount';
      }
    };
    sync();
    formWrap.prepend(
      field('Display amount · ' + token.symbol, amount),
      hint,
      create('small', 'Raw units · i128'),
    );
  };
  bindAmount();
  const jsonWrap = box('lab-stack', jsonArea, jsonError);
  jsonWrap.hidden = true;
  const jsonButtons = box('lab-row-actions');
  if (ctx.showJson !== false) {
    jsonButtons.append(
      btn('Form', () => switchMode('form')),
      btn('JSON', () => switchMode('json')),
    );
  }
  function switchMode(next: 'form' | 'json') {
    if (next === mode) return;
    if (next === 'json') {
      try {
        if (!usingRef) current = editor.read();
        error.textContent = '';
      } catch (e) {
        error.textContent = e instanceof Error ? e.message : 'Invalid value.';
        return;
      }
      jsonArea.value = JSON.stringify(current, null, 2);
      jsonError.textContent = '';
      mode = 'json';
    } else {
      try {
        const parsed = parseEditorJson(jsonArea.value);
        if (parsed.type !== display || !Object.hasOwn(parsed, 'value'))
          throw new Error('Expected a typed ' + display + ' value.');
        current = parsed;
        usingRef = false;
        editor = valueEditor(
          node,
          current,
          { types, actors: ctx.actors, contracts: ctx.contracts ?? [] },
          true,
        );
        formWrap.replaceChildren(editor.el);
        bindAmount();
        if (source.value && sources.length > 1) source.value = '';
        jsonError.textContent = '';
        mode = 'form';
      } catch (e) {
        jsonError.textContent = `${inputSpec.name}: invalid JSON (${e instanceof Error ? e.message : 'parse error'})`;
        return;
      }
    }
    error.textContent = '';
    formWrap.hidden = mode !== 'form';
    jsonWrap.hidden = mode !== 'json';
  }
  const syncSource = () => {
    usingRef = !!source.value;
    valueHost.hidden = usingRef;
    offset.hidden = source.value !== 'ledger';
    if (usingRef) error.textContent = '';
  };
  source.setAttribute('aria-label', inputSpec.name + ' source');
  source.onchange = () => {
    syncSource();
  };
  syncSource();
  valueHost.append(formWrap, jsonButtons, jsonWrap, error);
  const title = inputSpec.name + ' · ' + display;
  row.append(field(title, source, inputSpec.doc), offset, valueHost);
  const read = (): Argument => {
    if (usingRef) {
      if (source.value === 'ledger') return { type: 'u32', value: { ledgerPlus: Number(offset.value) } };
      if (source.value.startsWith('ref:')) return { ref: source.value.slice(4) };
      if (source.value.startsWith('actor:')) return { actorRef: source.value.slice(6) };
      if (source.value.startsWith('contract:')) return { deploymentRef: source.value.slice(9) };
    }
    if (mode === 'json') {
      try {
        return parseEditorJson(jsonArea.value) as Argument;
      } catch (e) {
        error.textContent = `${inputSpec.name}: invalid JSON (${e instanceof Error ? e.message : 'parse error'})`;
        throw new Error(error.textContent);
      }
    }
    return editor.read();
  };
  return { el: row, read, literal: read };
}

export function editorContext(
  artifact: PlaygroundArtifact,
  actors: Actor[],
  contracts: { alias: string }[] = [],
): { types: Map<string, PlaygroundTypeDefinition>; actors: Actor[]; contracts: { alias: string }[] } {
  return { types: typeMap(artifact), actors, contracts };
}
