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
  type PrimitiveTypeName,
  type TypeNode,
} from './playground-types.js';

const KNOWN_UNSUPPORTED_PRIMITIVES = new Set(['muxed_address']);
const BUILTIN_CONTEXT_PROTOCOL_MIN = 23;

export interface NormalizeSpecOptions {
  requiredProtocol?: number;
}

export interface NormalizedContractSpec {
  functions: PlaygroundFunction[];
  constructor: PlaygroundConstructor;
  types: PlaygroundTypeDefinition[];
  signatures: string[];
  status: 'ready' | 'unsupported_signature';
  deployment: PlaygroundDeployment;
  hostCallbacks: string[];
}

interface SpecContext {
  typeNodes: number;
  udtRefs: Set<string>;
  requiredProtocol: number;
}

interface RawInput {
  name: string;
  doc: string;
  type: PlaygroundTypeInfo;
}

interface PendingFunction {
  name: string;
  doc: string;
  inputs: RawInput[];
  outputs: PlaygroundOutput[];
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

function displayNode(node: TypeNode): string {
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

export function typeNodeDisplay(node: TypeNode): string {
  return displayNode(node);
}

function infoForNode(node: TypeNode): PlaygroundTypeInfo {
  const display = displayNode(node);
  if (node.kind === 'void') return { display, kind: 'void', supported: true, node };
  if (node.kind === 'primitive') {
    const supported = PLAYGROUND_SUPPORTED_TYPES.has(node.name);
    return {
      display,
      kind: 'primitive',
      supported,
      node,
      ...(!supported ? { reason: `Unsupported type ${node.name}.` } : {}),
    };
  }
  if (node.kind === 'udt') {
    return { display, kind: 'udt', supported: true, node };
  }
  if (node.kind === 'builtin') {
    return { display, kind: 'builtin', supported: true, node };
  }
  if (node.kind === 'bytes_n') {
    return { display, kind: 'complex', supported: true, node };
  }
  return { display, kind: 'complex', supported: true, node };
}

function parseType(raw: unknown, ctx: SpecContext, depth = 0): PlaygroundTypeInfo {
  if (depth > PLAYGROUND_MAX_TYPE_DEPTH) {
    invalid(`Type nesting exceeds the supported depth of ${PLAYGROUND_MAX_TYPE_DEPTH}.`);
  }
  countTypeNode(ctx);

  if (typeof raw === 'string') {
    const type = raw.trim().toLowerCase();
    if (!type) invalid('Contract spec contains an empty type.');
    if (type === 'void') return infoForNode({ kind: 'void' });
    if (PLAYGROUND_SUPPORTED_TYPES.has(type)) {
      return infoForNode({ kind: 'primitive', name: type as PrimitiveTypeName });
    }
    if (KNOWN_UNSUPPORTED_PRIMITIVES.has(type)) {
      return infoForNode({ kind: 'primitive', name: type as PrimitiveTypeName });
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
  const nestedNode = (key: string): TypeNode => {
    const type = nested(key);
    return type.node ?? { kind: 'primitive', name: 'val' };
  };

  switch (kind) {
    case 'udt': {
      const name = nameText(value.name, 128, 'User-defined type');
      ctx.udtRefs.add(name);
      return infoForNode({ kind: 'udt', name });
    }
    case 'vec': {
      const element = nestedNode('element_type');
      return infoForNode({ kind: 'vec', element });
    }
    case 'map': {
      const key = nestedNode('key_type');
      const val = nestedNode('value_type');
      return infoForNode({ kind: 'map', key, value: val });
    }
    case 'option':
      return infoForNode({ kind: 'option', value: nestedNode('value_type') });
    case 'result': {
      const ok = nestedNode('ok_type');
      const err = nestedNode('error_type');
      return infoForNode({ kind: 'result', ok, error: err });
    }
    case 'tuple': {
      const rawItems = value.value_types ?? value.elements ?? value.types ?? value.items;
      if (!Array.isArray(rawItems)) invalid('Contract spec tuple type is malformed.');
      if (rawItems.length > PLAYGROUND_MAX_MEMBERS) invalid('Contract spec tuple has too many elements.');
      const items = rawItems.map((item) => parseType(item, ctx, depth + 1).node ?? ({ kind: 'primitive', name: 'val' } as TypeNode));
      return infoForNode({ kind: 'tuple', items });
    }
    case 'bytes_n':
      if (typeof value.n !== 'number' || !Number.isInteger(value.n) || value.n < 0 || value.n > 0xffffffff)
        invalid('Invalid fixed byte length.');
      return infoForNode({ kind: 'bytes_n', n: value.n });
    default:
      invalid('Contract spec contains an unsupported type shape.');
  }
}

function parseInput(raw: unknown, ctx: SpecContext, label: string, seenNames: Set<string>): RawInput {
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
): PendingFunction {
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
    const type = parseType(field.type_, ctx, 0);
    return { name: fieldName, doc: docText(field.doc), type: type.display, ...(type.node ? { typeNode: type.node } : {}) };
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
    let isTuple = false;
    if (isRecord(item.void_v0)) inner = item.void_v0;
    else if (isRecord(item.tuple_v0)) {
      inner = item.tuple_v0;
      isTuple = true;
      if (!Array.isArray(inner.type_)) invalid(`Union "${name}" tuple case is malformed.`);
      types = inner.type_;
    } else {
      invalid(`Union "${name}" has an unsupported case shape.`);
    }
    const caseName = nameText(inner.name, 128, `Union "${name}" case`);
    if (seen.has(caseName)) invalid(`Union "${name}" declares duplicate case "${caseName}".`);
    seen.add(caseName);
    if (types.length > PLAYGROUND_MAX_MEMBERS) invalid(`Union "${name}" case has too many elements.`);
    const parsedTypes = types.map((entry) => parseType(entry, ctx, 0));
    const node: TypeNode = isTuple
      ? { kind: 'tuple', items: parsedTypes.map((t) => t.node ?? ({ kind: 'primitive', name: 'val' } as TypeNode)) }
      : { kind: 'void' };
    const type = isTuple
      ? `(${parsedTypes.map((entry) => entry.display).join(', ')})`
      : 'void';
    fields.push({ name: caseName, doc: docText(inner.doc), type, typeNode: node });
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

interface TypeEvaluation {
  supported: boolean;
  reason?: string;
}

function evaluateType(
  node: TypeNode,
  typeMap: Map<string, PlaygroundTypeDefinition>,
  allowContext: boolean,
  visiting: Set<string>,
  memo: Map<string, TypeEvaluation>,
): TypeEvaluation {
  switch (node.kind) {
    case 'primitive':
      return PLAYGROUND_SUPPORTED_TYPES.has(node.name)
        ? { supported: true }
        : { supported: false, reason: `Unsupported type ${node.name}.` };
    case 'void':
      return { supported: true };
    case 'bytes_n':
      return { supported: true };
    case 'builtin':
      return allowContext ? { supported: true } : { supported: false, reason: 'Unsupported built-in type Context for this protocol.' };
    case 'vec':
    case 'option': {
      const inner = node.kind === 'vec' ? node.element : node.value;
      const evaluated = evaluateType(inner, typeMap, allowContext, visiting, memo);
      return evaluated.supported
        ? { supported: true }
        : { supported: false, reason: evaluated.reason ?? `Unsupported nested type in ${displayNode(node)}.` };
    }
    case 'map': {
      const key = evaluateType(node.key, typeMap, allowContext, visiting, memo);
      if (!key.supported) return key;
      return evaluateType(node.value, typeMap, allowContext, visiting, memo);
    }
    case 'result': {
      const ok = evaluateType(node.ok, typeMap, allowContext, visiting, memo);
      if (!ok.supported) return ok;
      if (node.error.kind === 'primitive' && node.error.name === 'error') return { supported: true };
      return evaluateType(node.error, typeMap, allowContext, visiting, memo);
    }
    case 'tuple': {
      for (const item of node.items) {
        const evaluated = evaluateType(item, typeMap, allowContext, visiting, memo);
        if (!evaluated.supported) return evaluated;
      }
      return { supported: true };
    }
    case 'udt': {
      if (node.name === 'Context' && allowContext) return { supported: true };
      if (memo.has(node.name)) return memo.get(node.name)!;
      const def = typeMap.get(node.name);
      if (!def) return { supported: false, reason: `Undefined user-defined type ${node.name}.` };
      if (visiting.has(node.name)) return { supported: true };
      visiting.add(node.name);
      let result: TypeEvaluation = { supported: true };
      if (def.kind === 'struct' || def.kind === 'union') {
        for (const field of def.fields) {
          if (!field.typeNode) continue;
          const evaluated = evaluateType(field.typeNode, typeMap, allowContext, visiting, memo);
          if (!evaluated.supported) {
            result = { supported: false, reason: evaluated.reason ?? `Unsupported type in ${def.name}.` };
            break;
          }
        }
      }
      visiting.delete(node.name);
      memo.set(node.name, result);
      return result;
    }
  }
}

function applyEvaluated(info: PlaygroundTypeInfo, evaluation: TypeEvaluation): PlaygroundTypeInfo {
  if (info.supported !== evaluation.supported || (evaluation.reason && !info.reason)) {
    return {
      ...info,
      supported: evaluation.supported,
      ...(evaluation.reason ? { reason: evaluation.reason } : { reason: undefined }),
      ...(evaluation.supported ? { reason: undefined } : {}),
    };
  }
  if (info.node && info.node.kind === 'udt' && info.node.name === 'Context' && evaluation.supported) {
    return { ...info, kind: 'builtin', node: { kind: 'builtin', name: 'Context' } };
  }
  return info;
}

function evaluateFunction(
  parsed: PendingFunction,
  evaluate: (type: PlaygroundTypeInfo) => PlaygroundTypeInfo,
): PlaygroundFunction {
  const { name, doc } = parsed;
  const inputs: PlaygroundInput[] = parsed.inputs.map((input) => ({
    ...input,
    type: evaluate(input.type),
  }));
  const outputs: PlaygroundOutput[] = parsed.outputs.map((output) => ({
    type: evaluate(output.type),
  }));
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

function collectUdtRefs(node: TypeNode | undefined, refs: Set<string>): void {
  if (!node) return;
  switch (node.kind) {
    case 'udt':
      refs.add(node.name);
      break;
    case 'vec':
      collectUdtRefs(node.element, refs);
      break;
    case 'map':
      collectUdtRefs(node.key, refs);
      collectUdtRefs(node.value, refs);
      break;
    case 'option':
      collectUdtRefs(node.value, refs);
      break;
    case 'result':
      collectUdtRefs(node.ok, refs);
      collectUdtRefs(node.error, refs);
      break;
    case 'tuple':
      for (const item of node.items) collectUdtRefs(item, refs);
      break;
    default:
      break;
  }
}

export function normalizeContractSpec(raw: unknown, options: NormalizeSpecOptions = {}): NormalizedContractSpec {
  if (!Array.isArray(raw)) invalid('Contract interface spec must be a JSON array of entries.');
  if (raw.length === 0) invalid('Contract interface spec is missing.');
  if (raw.length > PLAYGROUND_MAX_SPEC_ENTRIES) {
    invalid(`Contract interface spec has more than ${PLAYGROUND_MAX_SPEC_ENTRIES} entries.`);
  }

  const requiredProtocol = options.requiredProtocol ?? 25;
  const allowContext = requiredProtocol >= BUILTIN_CONTEXT_PROTOCOL_MIN && requiredProtocol <= 25;
  const ctx: SpecContext = { typeNodes: 0, udtRefs: new Set<string>(), requiredProtocol };
  const pendingFunctions: PendingFunction[] = [];
  const pendingCallbackFunctions: PendingFunction[] = [];
  const types: PlaygroundTypeDefinition[] = [];
  const seenFunctions = new Set<string>();
  const seenTypes = new Set<string>();
  const hostCallbacks: string[] = [];
  let pendingConstructor: (PendingFunction & { outputs: PlaygroundOutput[] }) | null = null;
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
          pendingConstructor = parsed;
        } else if (parsed.name === '__check_auth') {
          hostCallbacks.push(parsed.name);
          pendingCallbackFunctions.push(parsed);
        } else {
          if (pendingFunctions.length >= PLAYGROUND_MAX_FUNCTIONS) {
            invalid(`Contract declares more than ${PLAYGROUND_MAX_FUNCTIONS} functions.`);
          }
          pendingFunctions.push(parsed);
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

  // Collect references stored in type definitions too, so undefined types in
  // an unused type are still rejected (matching Stage 2 behaviour).
  const allRefs = new Set<string>(ctx.udtRefs);
  for (const def of types) {
    for (const field of def.fields) collectUdtRefs(field.typeNode, allRefs);
  }
  for (const reference of allRefs) {
    if (reference === 'Context' && allowContext) continue;
    if (!seenTypes.has(reference)) invalid(`Contract spec references undefined type "${reference}".`);
  }

  const typeMap = new Map(types.map((type) => [type.name, type]));
  // Named types can expand far beyond the encoded spec. Count the expanded
  // tree before building placeholders, JSON editors or nested XDR values.
  function boundedShape(root: TypeNode): TypeEvaluation | undefined {
    let count = 0;
    let bytes = 0;
    const path = new Set<string>();
    function visit(node: TypeNode, depth: number): boolean {
      if (++count > 4000 || depth > 12) return false;
      const child = (item: TypeNode) => visit(item, depth + 1);
      switch (node.kind) {
        case 'bytes_n':
          bytes += node.n;
          return bytes <= 65536;
        case 'vec': return child(node.element);
        case 'option': return child(node.value);
        case 'map': return child(node.key) && child(node.value);
        case 'tuple': return node.items.every(child);
        case 'result': return child(node.ok) && child(node.error);
        case 'udt': {
          if (path.has(node.name)) return false;
          path.add(node.name);
          const ok = typeMap.get(node.name)?.fields.every(field => !field.typeNode || child(field.typeNode)) ?? true;
          path.delete(node.name);
          return ok;
        }
        default: return true;
      }
    }
    if (!visit(root, 0)) return { supported: false, reason: 'Recursive or oversized expanded type exceeds the sandbox value limits.' };
  }
  const memo = new Map<string, TypeEvaluation>();
  const evaluateNode = (node: TypeNode | undefined): TypeEvaluation => {
    if (!node) return { supported: true };
    return boundedShape(node) ?? evaluateType(node, typeMap, allowContext, new Set(), memo);
  };
  const evaluateInfo = (info: PlaygroundTypeInfo): PlaygroundTypeInfo => {
    if (!info.node) return info;
    const evaluation = evaluateNode(info.node);
    return applyEvaluated(info, evaluation);
  };
  // Constructor inputs are evaluated after all types are known.
  if (pendingConstructor) {
    const parsed = pendingConstructor;
    const inputs = parsed.inputs.map((input) => ({ ...input, type: evaluateInfo(input.type) }));
    const supported =
      inputs.every((arg) => arg.type.supported) && parsed.outputs.length === 0;
    constructor = {
      present: true,
      doc: parsed.doc,
      inputs,
      signature: `__constructor(${inputs.map((input) => `${input.name}: ${input.type.display}`).join(', ')})`,
      supported,
      reason: supported ? undefined : 'Unsupported constructor signature. Private deployment is blocked.',
    };
  }
  // Validate callback types too, keeping the callback out of ordinary callable functions.
  for (const callback of pendingCallbackFunctions) {
    for (const input of callback.inputs) evaluateInfo(input.type);
    for (const output of callback.outputs) evaluateInfo(output.type);
  }

  const functions = pendingFunctions.map((parsed) => evaluateFunction(parsed, evaluateInfo));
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
    hostCallbacks,
  };
}
