import { PlaygroundError } from './playground-errors.js';
import {
  PLAYGROUND_MAX_FUNCTIONS,
  PLAYGROUND_MAX_INPUTS,
  PLAYGROUND_MAX_MEMBERS,
  PLAYGROUND_MAX_SPEC_ENTRIES,
  PLAYGROUND_MAX_TYPE_DEPTH,
  PLAYGROUND_MAX_TYPE_NODES,
  PLAYGROUND_MAX_TYPES,
  PLAYGROUND_SUPPORTED_TYPES,
  type PlaygroundCase,
  type PlaygroundConstructor,
  type PlaygroundDeployment,
  type PlaygroundField,
  type PlaygroundFunction,
  type PlaygroundInput,
  type PlaygroundOutput,
  type PlaygroundTypeDefinition,
  type PlaygroundTypeInfo,
} from './playground-types.js';

const KNOWN_UNSUPPORTED_PRIMITIVES = new Set([
  'bytes',
  'val',
  'error',
  'timepoint',
  'duration',
  'u256',
  'i256',
  'muxed_address',
]);

export interface NormalizedContractSpec {
  functions: PlaygroundFunction[];
  constructor: PlaygroundConstructor;
  types: PlaygroundTypeDefinition[];
  signatures: string[];
  status: 'ready' | 'unsupported_signature';
  deployment: PlaygroundDeployment;
}

interface SpecContext {
  typeNodes: number;
  udtRefs: Set<string>;
}

function invalid(message: string): never {
  throw new PlaygroundError(
    'INVALID_ARTIFACT',
    422,
    message,
    'Upload a compiled Soroban contract with a valid Protocol 25 interface spec.',
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function nameText(value: unknown, max: number, label: string): string {
  if (typeof value !== 'string') invalid(`${label} is missing a name.`);
  const cleaned = value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
  if (!cleaned) invalid(`${label} has an empty name.`);
  if (cleaned.length > max) invalid(`${label} name is too long.`);
  return cleaned;
}

function docText(value: unknown): string {
  if (value === undefined) return '';
  if (typeof value !== 'string') invalid('Contract documentation text is malformed.');
  const cleaned = value
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ')
    .trim();
  return cleaned.length > 2000 ? `${cleaned.slice(0, 2000)}…` : cleaned;
}

function countTypeNode(ctx: SpecContext): void {
  ctx.typeNodes += 1;
  if (ctx.typeNodes > PLAYGROUND_MAX_TYPE_NODES) {
    invalid('Contract spec contains too many type nodes.');
  }
}

function parseType(raw: unknown, ctx: SpecContext, depth = 0): PlaygroundTypeInfo {
  if (depth > PLAYGROUND_MAX_TYPE_DEPTH) {
    invalid(`Type nesting exceeds the supported depth of ${PLAYGROUND_MAX_TYPE_DEPTH}.`);
  }
  countTypeNode(ctx);

  if (typeof raw === 'string') {
    const type = raw.trim().toLowerCase();
    if (!type) invalid('Contract spec contains an empty type.');
    if (type === 'void') return { display: 'void', kind: 'void', supported: true };
    if (PLAYGROUND_SUPPORTED_TYPES.has(type)) {
      return { display: type, kind: 'primitive', supported: true };
    }
    if (KNOWN_UNSUPPORTED_PRIMITIVES.has(type)) {
      return {
        display: type,
        kind: 'primitive',
        supported: false,
        reason: `Unsupported type ${type}.`,
      };
    }
    invalid(`Contract spec contains an unknown type "${type}".`);
  }

  if (!isRecord(raw)) invalid('Contract spec contains a malformed type definition.');
  const entries = Object.entries(raw);
  if (entries.length !== 1) invalid('Contract spec contains a malformed type definition.');
  const [kind, value] = entries[0]!;
  if (!isRecord(value)) invalid('Contract spec contains a malformed complex type.');

  const nested = (key: string): PlaygroundTypeInfo => {
    if (!(key in value)) invalid(`Contract spec type ${kind} is missing ${key}.`);
    return parseType(value[key], ctx, depth + 1);
  };

  switch (kind) {
    case 'udt': {
      const name = nameText(value.name, 128, 'User-defined type');
      ctx.udtRefs.add(name);
      return {
        display: name,
        kind: 'udt',
        supported: false,
        reason: `Unsupported user-defined type ${name}.`,
      };
    }
    case 'vec': {
      const display = `Vec<${nested('element_type').display}>`;
      return { display, kind: 'complex', supported: false, reason: `Unsupported type ${display}.` };
    }
    case 'map': {
      const key = nested('key_type');
      const val = nested('value_type');
      const display = `Map<${key.display}, ${val.display}>`;
      return { display, kind: 'complex', supported: false, reason: `Unsupported type ${display}.` };
    }
    case 'option': {
      const display = `Option<${nested('value_type').display}>`;
      return { display, kind: 'complex', supported: false, reason: `Unsupported type ${display}.` };
    }
    case 'result': {
      const ok = nested('ok_type');
      const err = nested('error_type');
      const display = `Result<${ok.display}, ${err.display}>`;
      return { display, kind: 'complex', supported: false, reason: `Unsupported type ${display}.` };
    }
    case 'tuple': {
      const rawItems = value.value_types ?? value.elements ?? value.types ?? value.items;
      if (!Array.isArray(rawItems)) invalid('Contract spec tuple type is malformed.');
      if (rawItems.length > PLAYGROUND_MAX_MEMBERS) invalid('Contract spec tuple has too many elements.');
      const items = rawItems.map((item) => parseType(item, ctx, depth + 1).display);
      const display = `(${items.join(', ')})`;
      return { display, kind: 'complex', supported: false, reason: `Unsupported type ${display}.` };
    }
    case 'bytes_n':
      if (typeof value.n !== 'number' || !Number.isInteger(value.n) || value.n < 0 || value.n > 0xffffffff)
        invalid('Invalid fixed byte length.');
      return {
        display: 'BytesN<' + value.n + '>',
        kind: 'complex',
        supported: false,
        reason: 'Unsupported type BytesN<' + value.n + '>.',
      };
    default:
      invalid('Contract spec contains an unsupported type shape.');
  }
}

function parseInput(raw: unknown, ctx: SpecContext, label: string, seenNames: Set<string>): PlaygroundInput {
  if (!isRecord(raw)) invalid(`${label} is malformed.`);
  const name = nameText(raw.name, 128, `${label} argument`);
  if (seenNames.has(name)) invalid(`${label} declares duplicate argument "${name}".`);
  seenNames.add(name);
  if (!('type_' in raw)) invalid(`${label} argument "${name}" is missing its type.`);
  let type = parseType(raw.type_, ctx, 0);
  if (type.kind === 'void') {
    type = { ...type, supported: false, reason: 'void cannot be used as an argument.' };
  }
  return { name, doc: docText(raw.doc), type };
}

function parseFunction(
  raw: Record<string, unknown>,
  ctx: SpecContext,
): {
  name: string;
  doc: string;
  inputs: PlaygroundInput[];
  outputs: PlaygroundOutput[];
} {
  const name = nameText(raw.name, 128, 'Function');
  const doc = docText(raw.doc);
  if (!Array.isArray(raw.inputs)) invalid(`Function "${name}" is missing its parameter list.`);
  if (raw.inputs.length > PLAYGROUND_MAX_INPUTS) {
    invalid(`Function "${name}" has more than ${PLAYGROUND_MAX_INPUTS} parameters.`);
  }
  if (!Array.isArray(raw.outputs)) invalid(`Function "${name}" is missing its return list.`);
  if (raw.outputs.length > 8) invalid(`Function "${name}" declares too many return values.`);
  const names = new Set<string>();
  const inputs = raw.inputs.map((input) => parseInput(input, ctx, `Function "${name}"`, names));
  const outputs: PlaygroundOutput[] = raw.outputs.map((output) => ({
    type: parseType(output, ctx, 0),
  }));
  return { name, doc, inputs, outputs };
}

function parseCase(raw: unknown, label: string, seen: Set<string>): PlaygroundCase {
  if (!isRecord(raw)) invalid(`${label} case is malformed.`);
  const name = nameText(raw.name, 128, `${label} case`);
  if (seen.has(name)) invalid(`${label} declares duplicate case "${name}".`);
  seen.add(name);
  let value: number | undefined;
  if (raw.value !== undefined) {
    if (
      typeof raw.value !== 'number' ||
      !Number.isInteger(raw.value) ||
      raw.value < 0 ||
      raw.value > 0xffffffff
    ) {
      invalid(`${label} case "${name}" has an invalid numeric value.`);
    }
    value = raw.value;
  }
  return { name, doc: docText(raw.doc), ...(value !== undefined ? { value } : {}) };
}

function parseStruct(raw: Record<string, unknown>, ctx: SpecContext): PlaygroundTypeDefinition {
  const name = nameText(raw.name, 128, 'Struct');
  const doc = docText(raw.doc);
  if (!Array.isArray(raw.fields)) invalid(`Struct "${name}" is missing its fields.`);
  if (raw.fields.length > PLAYGROUND_MAX_MEMBERS) invalid(`Struct "${name}" has too many fields.`);
  const seen = new Set<string>();
  const fields: PlaygroundField[] = raw.fields.map((field) => {
    if (!isRecord(field)) invalid(`Struct "${name}" has a malformed field.`);
    const fieldName = nameText(field.name, 128, `Struct "${name}" field`);
    if (seen.has(fieldName)) invalid(`Struct "${name}" declares duplicate field "${fieldName}".`);
    seen.add(fieldName);
    if (!('type_' in field)) invalid(`Struct "${name}" field "${fieldName}" is missing its type.`);
    const type = parseType(field.type_, ctx, 0).display;
    return { name: fieldName, doc: docText(field.doc), type };
  });
  return {
    kind: 'struct',
    name,
    doc,
    signature: `struct ${name} { ${fields.map((field) => `${field.name}: ${field.type}`).join('; ')} }`,
    fields,
    cases: [],
  };
}

function parseEnum(raw: Record<string, unknown>, kind: 'enum' | 'error_enum'): PlaygroundTypeDefinition {
  const label = kind === 'enum' ? 'Enum' : 'Error enum';
  const name = nameText(raw.name, 128, label);
  const doc = docText(raw.doc);
  if (!Array.isArray(raw.cases)) invalid(`${label} "${name}" is missing its cases.`);
  if (raw.cases.length > PLAYGROUND_MAX_MEMBERS) invalid(`${label} "${name}" has too many cases.`);
  const seen = new Set<string>();
  const cases = raw.cases.map((item) => parseCase(item, label, seen));
  return {
    kind,
    name,
    doc,
    signature: `${kind === 'enum' ? 'enum' : 'error enum'} ${name} { ${cases
      .map((item) => (item.value !== undefined ? `${item.name} = ${item.value}` : item.name))
      .join(', ')} }`,
    fields: [],
    cases,
  };
}

function parseUnion(raw: Record<string, unknown>, ctx: SpecContext): PlaygroundTypeDefinition {
  const name = nameText(raw.name, 128, 'Union');
  const doc = docText(raw.doc);
  if (!Array.isArray(raw.cases)) invalid(`Union "${name}" is missing its cases.`);
  if (raw.cases.length > PLAYGROUND_MAX_MEMBERS) invalid(`Union "${name}" has too many cases.`);
  const seen = new Set<string>();
  const fields: PlaygroundField[] = [];
  for (const item of raw.cases) {
    if (!isRecord(item)) invalid(`Union "${name}" has a malformed case.`);
    let inner: Record<string, unknown>;
    let types: unknown[] = [];
    if (isRecord(item.void_v0)) inner = item.void_v0;
    else if (isRecord(item.tuple_v0)) {
      inner = item.tuple_v0;
      if (!Array.isArray(inner.type_)) invalid(`Union "${name}" tuple case is malformed.`);
      types = inner.type_;
    } else {
      invalid(`Union "${name}" has an unsupported case shape.`);
    }
    const caseName = nameText(inner.name, 128, `Union "${name}" case`);
    if (seen.has(caseName)) invalid(`Union "${name}" declares duplicate case "${caseName}".`);
    seen.add(caseName);
    if (types.length > PLAYGROUND_MAX_MEMBERS) invalid(`Union "${name}" case has too many elements.`);
    const type = types.length
      ? `(${types.map((entry) => parseType(entry, ctx, 0).display).join(', ')})`
      : 'void';
    fields.push({ name: caseName, doc: docText(inner.doc), type });
  }
  return {
    kind: 'union',
    name,
    doc,
    signature: `union ${name} { ${fields.map((field) => `${field.name}: ${field.type}`).join('; ')} }`,
    fields,
    cases: [],
  };
}

function evaluateFunction(
  name: string,
  doc: string,
  inputs: PlaygroundInput[],
  outputs: PlaygroundOutput[],
): PlaygroundFunction {
  const reasons: string[] = [];
  for (const input of inputs) {
    if (!input.type.supported) {
      reasons.push(
        `Argument ${input.name}: ${input.type.reason ?? `Unsupported type ${input.type.display}.`}`,
      );
    }
  }
  if (outputs.length > 1) reasons.push('Multiple return values are not supported.');
  for (const output of outputs) {
    if (!output.type.supported) {
      reasons.push(`Return value: ${output.type.reason ?? `Unsupported type ${output.type.display}.`}`);
    }
  }
  const returnText = outputs.length === 0 ? 'void' : outputs.map((output) => output.type.display).join(', ');
  const signature = `${name}(${inputs.map((input) => `${input.name}: ${input.type.display}`).join(', ')}) -> ${returnText}`;
  return {
    name,
    doc,
    inputs,
    outputs,
    signature,
    callable: reasons.length === 0,
    ...(reasons.length ? { unsupportedReason: reasons.join(' ') } : {}),
  };
}

export function normalizeContractSpec(raw: unknown): NormalizedContractSpec {
  if (!Array.isArray(raw)) invalid('Contract interface spec must be a JSON array of entries.');
  if (raw.length === 0) invalid('Contract interface spec is missing.');
  if (raw.length > PLAYGROUND_MAX_SPEC_ENTRIES) {
    invalid(`Contract interface spec has more than ${PLAYGROUND_MAX_SPEC_ENTRIES} entries.`);
  }

  const ctx: SpecContext = { typeNodes: 0, udtRefs: new Set<string>() };
  const functions: PlaygroundFunction[] = [];
  const types: PlaygroundTypeDefinition[] = [];
  const seenFunctions = new Set<string>();
  const seenTypes = new Set<string>();
  let constructor: PlaygroundConstructor = {
    present: false,
    doc: '',
    inputs: [],
    signature: '',
    supported: true,
  };

  for (const entry of raw) {
    if (!isRecord(entry)) invalid('Contract interface spec contains a malformed entry.');
    const keys = Object.keys(entry);
    if (keys.length !== 1) invalid('Contract interface spec contains a conflicting entry.');
    const kind = keys[0]!;
    const value = entry[kind];
    if (!isRecord(value)) invalid(`Contract interface spec entry ${kind} is malformed.`);

    switch (kind) {
      case 'function_v0': {
        const parsed = parseFunction(value, ctx);
        if (seenFunctions.has(parsed.name)) {
          invalid(`Contract spec contains conflicting entries for "${parsed.name}".`);
        }
        seenFunctions.add(parsed.name);
        if (parsed.name === '__constructor') {
          const supported = parsed.inputs.every((arg) => arg.type.supported) && !parsed.outputs.length;
          constructor = {
            present: true,
            doc: parsed.doc,
            inputs: parsed.inputs,
            signature: `__constructor(${parsed.inputs
              .map((input) => `${input.name}: ${input.type.display}`)
              .join(', ')})`,
            supported,
            reason: supported
              ? undefined
              : 'Unsupported constructor signature. Private deployment is blocked.',
          };
        } else {
          if (functions.length >= PLAYGROUND_MAX_FUNCTIONS) {
            invalid(`Contract declares more than ${PLAYGROUND_MAX_FUNCTIONS} functions.`);
          }
          functions.push(evaluateFunction(parsed.name, parsed.doc, parsed.inputs, parsed.outputs));
        }
        break;
      }
      case 'udt_struct_v0':
      case 'udt_enum_v0':
      case 'udt_error_enum_v0':
      case 'udt_union_v0': {
        if (types.length >= PLAYGROUND_MAX_TYPES) {
          invalid(`Contract declares more than ${PLAYGROUND_MAX_TYPES} type definitions.`);
        }
        const type =
          kind === 'udt_struct_v0'
            ? parseStruct(value, ctx)
            : kind === 'udt_union_v0'
              ? parseUnion(value, ctx)
              : parseEnum(value, kind === 'udt_enum_v0' ? 'enum' : 'error_enum');
        if (seenTypes.has(type.name)) {
          invalid(`Contract spec contains conflicting type definitions for "${type.name}".`);
        }
        seenTypes.add(type.name);
        types.push(type);
        break;
      }
      case 'event_v0':
        break;
      default:
        invalid(`Contract interface spec contains an unsupported entry "${kind}".`);
    }
  }

  for (const reference of ctx.udtRefs) {
    if (!seenTypes.has(reference)) invalid(`Contract spec references undefined type "${reference}".`);
  }

  const signatures = [
    ...(constructor.present ? [constructor.signature] : []),
    ...functions.map((fn) => fn.signature),
  ];
  const deployment = !constructor.supported ? { ready: false, reason: constructor.reason } : { ready: true };
  return {
    functions,
    constructor,
    types,
    signatures,
    status: !constructor.supported ? 'unsupported_signature' : 'ready',
    deployment,
  };
}
