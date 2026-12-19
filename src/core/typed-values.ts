import { Address, Keypair, StrKey, nativeToScVal, scValToNative, scvSortedMap, xdr } from '@stellar/stellar-sdk';
import { PlaygroundError } from './playground-errors.js';
import {
  PLAYGROUND_MAX_TYPE_DEPTH,
  type PlaygroundTypeDefinition,
  type PrimitiveTypeName,
  type TypeNode,
} from './playground-types.js';
import { typeNodeDisplay } from './playground-spec.js';
export { typeNodeDisplay } from './playground-spec.js';
import type { Typed } from './lab-types.js';

export const MAX_VALUE_DEPTH = 12;
export const MAX_VALUE_NODES = 4000;
export const MAX_COLLECTION_ITEMS = 256;
export const MAX_STRING_BYTES = 4096;
export const MAX_BYTES_BYTES = 65536;

export interface ValueContext {
  types: Map<string, PlaygroundTypeDefinition>;
  allowContext?: boolean;
  resolveRef?: (ref: string, expected: TypeNode, path: string) => Typed;
  resolveDeployment?: (alias: string, expected: TypeNode, path: string) => string;
  resolveActor?: (name: string, expected: TypeNode, path: string) => string;
}

interface Budget {
  nodes: number;
  depth: number;
  ctx: ValueContext;
}

function fail(message: string, code = 'INVALID_INPUT', path?: string): never {
  if (path && path !== '$') message = `${path}: ${message}`;
  throw new PlaygroundError(
    code,
    code === 'CONFLICT' ? 409 : 422,
    message,
    'Review the typed inputs and retry. Values must match the uploaded contract interface.',
  );
}

export function typeMapOf(defs: PlaygroundTypeDefinition[] | undefined): Map<string, PlaygroundTypeDefinition> {
  return new Map((defs ?? []).map((def) => [def.name, def]));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) && !Buffer.isBuffer(value);
}

function spend(budget: Budget, path: string, depth: number): void {
  budget.nodes += 1;
  if (budget.nodes > MAX_VALUE_NODES) fail('Value contains too many nodes.', 'RESULT_LIMIT', path);
  if (depth > MAX_VALUE_DEPTH) fail(`Value nesting exceeds depth ${MAX_VALUE_DEPTH}.`, 'RESULT_LIMIT', path);
  budget.depth = Math.max(budget.depth, depth);
}

function childPath(path: string, key: string | number): string {
  if (typeof key === 'number') return `${path}[${key}]`;
  return path === '$' ? key : `${path}.${key}`;
}

function resolveTypeNode(node: TypeNode, ctx: ValueContext, path: string): TypeNode {
  if (node.kind === 'udt' && node.name === 'Context' && ctx.allowContext) {
    return { kind: 'builtin', name: 'Context' };
  }
  return node;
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

export function parseTypeDisplay(display: string, ctx: ValueContext, path = '$', depth = 0): TypeNode {
  if (depth > PLAYGROUND_MAX_TYPE_DEPTH) fail(`Type nesting exceeds ${PLAYGROUND_MAX_TYPE_DEPTH}.`, 'INVALID_INPUT', path);
  const text = display.trim();
  if (!text) fail('Empty type tag.', 'INVALID_INPUT', path);
  if (text === 'void') return { kind: 'void' };
  if (text === 'Context' && ctx.allowContext) return { kind: 'builtin', name: 'Context' };
  const primitives = new Set([
    'bool', 'address', 'muxed_address', 'symbol', 'string', 'u32', 'i32', 'u64', 'i64', 'u128', 'i128',
    'u256', 'i256', 'bytes', 'val', 'error', 'timepoint', 'duration',
  ]);
  if (primitives.has(text)) return { kind: 'primitive', name: text as never };
  let match = /^BytesN<(\d+)>$/.exec(text);
  if (match) {
    const n = Number(match[1]);
    if (!Number.isSafeInteger(n) || n < 0 || n > MAX_BYTES_BYTES) fail(`Invalid BytesN length in "${text}".`, 'INVALID_INPUT', path);
    return { kind: 'bytes_n', n };
  }
  if (text.startsWith('Vec<') && text.endsWith('>')) {
    return { kind: 'vec', element: parseTypeDisplay(text.slice(4, -1), ctx, path, depth + 1) };
  }
  if (text.startsWith('Option<') && text.endsWith('>')) {
    return { kind: 'option', value: parseTypeDisplay(text.slice(7, -1), ctx, path, depth + 1) };
  }
  if (text.startsWith('Result<') && text.endsWith('>')) {
    const inner = splitTop(text.slice(7, -1));
    if (inner.length !== 2) fail('Result type tag needs two arguments.', 'INVALID_INPUT', path);
    return {
      kind: 'result',
      ok: parseTypeDisplay(inner[0]!, ctx, path, depth + 1),
      error: parseTypeDisplay(inner[1]!, ctx, path, depth + 1),
    };
  }
  if (text.startsWith('Map<') && text.endsWith('>')) {
    const inner = splitTop(text.slice(4, -1));
    if (inner.length !== 2) fail('Map type tag needs two arguments.', 'INVALID_INPUT', path);
    return {
      kind: 'map',
      key: parseTypeDisplay(inner[0]!, ctx, path, depth + 1),
      value: parseTypeDisplay(inner[1]!, ctx, path, depth + 1),
    };
  }
  if (text.startsWith('(') && text.endsWith(')')) {
    const inner = text.slice(1, -1).trim();
    if (!inner) return { kind: 'tuple', items: [] };
    return {
      kind: 'tuple',
      items: splitTop(inner).map((item) => parseTypeDisplay(item, ctx, path, depth + 1)),
    };
  }
  if (ctx.types.has(text)) return { kind: 'udt', name: text };
  fail(`Unknown type tag "${text}".`, 'INVALID_INPUT', path);
}

function expectTyped(raw: unknown, expected: TypeNode, path: string): { type: string; value: unknown } {
  if (!isRecord(raw) || typeof raw.type !== 'string' || !('value' in raw)) {
    fail(`Expected a typed value for ${typeNodeDisplay(expected)}.`, 'INVALID_INPUT', path);
  }
  const expectedDisplay = typeNodeDisplay(expected);
  if (raw.type !== expectedDisplay && !(expected.kind === 'udt' && raw.type === expected.name)) {
    fail(`Expected type ${expectedDisplay}, received ${raw.type}.`, 'INVALID_INPUT', path);
  }
  return { type: raw.type, value: raw.value };
}

function decimalString(raw: unknown, type: string, path: string): string {
  if (typeof raw !== 'string' || !/^(0|-?[1-9]\d{0,77})$/.test(raw)) {
    fail(`Enter ${type} as a canonical decimal string without leading zeros.`, 'INVALID_INPUT', path);
  }
  const bits = Number(/(\d+)$/.exec(type)![1]);
  const signed = type.startsWith('i');
  const value = BigInt(raw);
  const limit = 1n << BigInt(bits - (signed ? 1 : 0));
  if (value < (signed ? -limit : 0n) || value >= limit) {
    fail(`Value ${raw} is outside the ${type} range.`, 'INVALID_INPUT', path);
  }
  return raw;
}

function encodeInteger(type: string, raw: unknown, path: string): xdr.ScVal {
  const value = decimalString(raw, type, path);
  if (type === 'u32') return xdr.ScVal.scvU32(Number(value));
  if (type === 'i32') return xdr.ScVal.scvI32(Number(value));
  const big = BigInt(value);
  if (type === 'u64') return xdr.ScVal.scvU64(xdr.Uint64.fromString(value));
  if (type === 'i64') return xdr.ScVal.scvI64(xdr.Int64.fromString(value));
  if (type === 'timepoint') return xdr.ScVal.scvTimepoint(xdr.Uint64.fromString(value));
  if (type === 'duration') return xdr.ScVal.scvDuration(xdr.Uint64.fromString(value));
  return nativeToScVal(big, { type: type as 'u128' | 'i128' | 'u256' | 'i256' });
}

function validateAddress(raw: unknown, path: string): string {
  if (
    typeof raw !== 'string' ||
    (!StrKey.isValidEd25519PublicKey(raw) && !StrKey.isValidContract(raw))
  ) {
    fail('Enter a valid G or C address.', 'INVALID_INPUT', path);
  }
  return raw;
}

function validateHex(raw: unknown, length: number | null, path: string): Buffer {
  if (typeof raw !== 'string' || raw.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(raw)) {
    fail('Enter bytes as an even-length hexadecimal string.', 'INVALID_INPUT', path);
  }
  const bytes = Buffer.from(raw, 'hex');
  if (bytes.length > MAX_BYTES_BYTES) fail(`Bytes exceed ${MAX_BYTES_BYTES} bytes.`, 'RESULT_LIMIT', path);
  if (length !== null && bytes.length !== length) {
    fail(`Expected exactly ${length} bytes (${length * 2} hex characters), received ${bytes.length}.`, 'INVALID_INPUT', path);
  }
  return bytes;
}

function resolveReference(raw: Record<string, unknown>, expected: TypeNode, budget: Budget, path: string): unknown {
  if ('ref' in raw) {
    if (typeof raw.ref !== 'string' || !raw.ref) fail('Previous output reference is malformed.', 'INVALID_INPUT', path);
    if (!budget.ctx.resolveRef) fail('Previous output references are not available here.', 'INVALID_INPUT', path);
    const prior = budget.ctx.resolveRef(raw.ref, expected, path);
    return prior;
  }
  if ('deploymentRef' in raw) {
    if (typeof raw.deploymentRef !== 'string' || !raw.deploymentRef) fail('Contract reference is malformed.', 'INVALID_INPUT', path);
    if (expected.kind !== 'primitive' || !['address', 'muxed_address'].includes(expected.name)) {
      fail(`Contract reference can only be used for address arguments, not ${typeNodeDisplay(expected)}.`, 'INVALID_INPUT', path);
    }
    if (!budget.ctx.resolveDeployment) fail('Contract references are not available here.', 'INVALID_INPUT', path);
    const address = budget.ctx.resolveDeployment(raw.deploymentRef, expected, path);
    return { type: expected.name, value: address };
  }
  if ('actorRef' in raw) {
    if (typeof raw.actorRef !== 'string' || !raw.actorRef) fail('Actor reference is malformed.', 'INVALID_INPUT', path);
    if (expected.kind !== 'primitive' || !['address', 'muxed_address'].includes(expected.name)) {
      fail(`Actor reference can only be used for address arguments, not ${typeNodeDisplay(expected)}.`, 'INVALID_INPUT', path);
    }
    if (!budget.ctx.resolveActor) fail('Actor references are not available here.', 'INVALID_INPUT', path);
    const address = budget.ctx.resolveActor(raw.actorRef, expected, path);
    return { type: expected.name, value: address };
  }
  return raw;
}

function encodeNode(nodeRaw: TypeNode, raw: unknown, budget: Budget, depth: number, path: string): xdr.ScVal {
  spend(budget, path, depth);
  const node = resolveTypeNode(nodeRaw, budget.ctx, path);
  if (isRecord(raw) && ('ref' in raw || 'deploymentRef' in raw || 'actorRef' in raw)) {
    if (Object.keys(raw).length !== 1) fail('Use exactly one reference without a literal value.', 'INVALID_INPUT', path);
    const resolved = resolveReference(raw, node, budget, path);
    return encodeNode(node, resolved, budget, depth, path);
  }
  if (node.kind === 'void') {
    const typed = expectTyped(raw, node, path);
    if (typed.value !== 'void' && typed.value !== null) fail('void values must use "void".', 'INVALID_INPUT', path);
    return xdr.ScVal.scvVoid();
  }
  if (node.kind === 'builtin') {
    fail('Built-in authorization contexts cannot be supplied as ordinary inputs.', 'UNSUPPORTED_SIGNATURE', path);
  }
  if (node.kind === 'primitive') {
    const typed = expectTyped(raw, node, path);
    const value = typed.value;
    switch (node.name) {
      case 'bool':
        if (typeof value !== 'boolean') fail('Choose true or false.', 'INVALID_INPUT', path);
        return xdr.ScVal.scvBool(value);
      case 'u32':
      case 'i32':
      case 'u64':
      case 'i64':
      case 'u128':
      case 'i128':
      case 'u256':
      case 'i256':
      case 'timepoint':
      case 'duration':
        return encodeInteger(node.name, value, path);
      case 'muxed_address':
        if (typeof value === 'string' && StrKey.isValidMed25519PublicKey(value))
          return new Address(value).toScVal();
        return new Address(validateAddress(value, path)).toScVal();
      case 'address':
        return new Address(validateAddress(value, path)).toScVal();
      case 'symbol': {
        if (typeof value !== 'string' || !/^[a-zA-Z0-9_]{0,32}$/.test(value)) {
          fail('Symbols allow up to 32 letters, digits or underscores.', 'INVALID_INPUT', path);
        }
        return xdr.ScVal.scvSymbol(value);
      }
      case 'string': {
        if (typeof value !== 'string' || Buffer.byteLength(value) > MAX_STRING_BYTES || /S[A-Z2-7]{55}/.test(value)) {
          fail(`Enter a string up to ${MAX_STRING_BYTES} bytes. Never enter secret keys.`, 'INVALID_INPUT', path);
        }
        return xdr.ScVal.scvString(value);
      }
      case 'bytes':
        return xdr.ScVal.scvBytes(validateHex(value, null, path));
      case 'val': {
        const inner = raw as Record<string, unknown>;
        const tagRaw = inner?.value;
        if (!isRecord(tagRaw) || typeof tagRaw.type !== 'string') {
          fail('Val values require an explicit inner {"type":"…","value":…} tag.', 'INVALID_INPUT', path);
        }
        const innerNode = parseTypeDisplay(tagRaw.type, budget.ctx, path, depth + 1);
        if (innerNode.kind === 'udt' || innerNode.kind === 'result' || innerNode.kind === 'builtin' ||
            (innerNode.kind === 'primitive' && (innerNode.name === 'val' || innerNode.name === 'error'))) {
          fail(`Val tag "${tagRaw.type}" is not a safe supported variant.`, 'INVALID_INPUT', path);
        }
        return encodeNode(innerNode, tagRaw, budget, depth + 1, path);
      }
      case 'error':
        fail('Raw host error values cannot be used as inputs.', 'INVALID_INPUT', path);
    }
  }
  if (node.kind === 'bytes_n') {
    const typed = expectTyped(raw, node, path);
    return xdr.ScVal.scvBytes(validateHex(typed.value, node.n, path));
  }
  if (node.kind === 'vec') {
    const typed = expectTyped(raw, node, path);
    if (!Array.isArray(typed.value)) fail('Vec value must be a list.', 'INVALID_INPUT', path);
    if (typed.value.length > MAX_COLLECTION_ITEMS) fail(`Vec exceeds ${MAX_COLLECTION_ITEMS} items.`, 'RESULT_LIMIT', path);
    const values = typed.value.map((item, index) =>
      encodeNode(node.element, item, budget, depth + 1, childPath(path, index)),
    );
    return xdr.ScVal.scvVec(values);
  }
  if (node.kind === 'tuple') {
    const typed = expectTyped(raw, node, path);
    if (!Array.isArray(typed.value)) fail('Tuple value must be a list.', 'INVALID_INPUT', path);
    if (typed.value.length !== node.items.length) {
      fail(`Expected ${node.items.length} tuple element(s), received ${typed.value.length}.`, 'INVALID_INPUT', path);
    }
    const tupleValues = typed.value as unknown[];
    if (node.items.length === 0) return xdr.ScVal.scvVoid();
    return xdr.ScVal.scvVec(
      node.items.map((item, index) => encodeNode(item, tupleValues[index], budget, depth + 1, childPath(path, index))),
    );
  }
  if (node.kind === 'option') {
    const typed = expectTyped(raw, node, path);
    if (!isRecord(typed.value) || typeof typed.value.present !== 'boolean') {
      fail('Option values require {"present": true, "value": …} or {"present": false}.', 'INVALID_INPUT', path);
    }
    if (!typed.value.present) {
      if ('value' in typed.value && typed.value.value !== undefined) fail('Absent option must not include a value.', 'INVALID_INPUT', path);
      return xdr.ScVal.scvVoid();
    }
    if (!('value' in typed.value)) fail('Present option requires a value.', 'INVALID_INPUT', path);
    return encodeNode(node.value, typed.value.value, budget, depth + 1, childPath(path, 'value'));
  }
  if (node.kind === 'map') {
    const typed = expectTyped(raw, node, path);
    if (!Array.isArray(typed.value)) fail('Map value must be a list of {"key": …, "value": …} rows.', 'INVALID_INPUT', path);
    if (typed.value.length > MAX_COLLECTION_ITEMS) fail(`Map exceeds ${MAX_COLLECTION_ITEMS} entries.`, 'RESULT_LIMIT', path);
    const seen = new Set<string>();
    const entries: xdr.ScMapEntry[] = [];
    typed.value.forEach((entry, index) => {
      const entryPath = childPath(path, index);
      if (!isRecord(entry) || !('key' in entry) || !('value' in entry)) {
        fail('Map entries require key and value.', 'INVALID_INPUT', entryPath);
      }
      const encodedKey = encodeNode(node.key, entry.key, budget, depth + 1, childPath(entryPath, 'key'));
      const encodedValue = encodeNode(node.value, entry.value, budget, depth + 1, childPath(entryPath, 'value'));
      const keyHash = encodedKey.toXDR('base64');
      if (seen.has(keyHash)) fail('Duplicate map key after encoding.', 'INVALID_INPUT', childPath(entryPath, 'key'));
      seen.add(keyHash);
      entries.push(new xdr.ScMapEntry({ key: encodedKey, val: encodedValue }));
    });
    return scvSortedMap(entries);
  }
  if (node.kind === 'result') {
    const typed = expectTyped(raw, node, path);
    if (!isRecord(typed.value) || typeof typed.value.ok !== 'boolean') {
      fail('Result values require {"ok": true, "value": …} or {"ok": false, "error": …}.', 'INVALID_INPUT', path);
    }
    if (typed.value.ok) return encodeNode(node.ok, typed.value.value, budget, depth + 1, childPath(path, 'value'));
    return encodeErrorNode(node.error, typed.value.error, budget, depth + 1, childPath(path, 'error'));
  }
  if (node.kind === 'udt') {
    const def = budget.ctx.types.get(node.name);
    if (!def) fail(`Unknown user-defined type ${node.name}.`, 'INVALID_INPUT', path);
    if (def.kind === 'struct') {
      const typed = expectTyped(raw, node, path);
      if (!isRecord(typed.value)) fail(`Struct ${def.name} must be an object of typed fields.`, 'INVALID_INPUT', path);
      const keys = Object.keys(typed.value);
      const fieldNames = new Set(def.fields.map((field) => field.name));
      for (const key of keys) if (!fieldNames.has(key)) fail(`Unknown field "${key}" on ${def.name}.`, 'INVALID_INPUT', childPath(path, key));
      const entries: xdr.ScMapEntry[] = [];
      for (const field of def.fields) {
        if (!(field.name in typed.value)) fail(`Missing field "${field.name}" on ${def.name}.`, 'INVALID_INPUT', childPath(path, field.name));
        const fieldNode = field.typeNode ?? parseTypeDisplay(field.type, budget.ctx, childPath(path, field.name));
        entries.push(
          new xdr.ScMapEntry({
            key: xdr.ScVal.scvSymbol(field.name),
            val: encodeNode(fieldNode, typed.value[field.name], budget, depth + 1, childPath(path, field.name)),
          }),
        );
      }
      return scvSortedMap(entries);
    }
    if (def.kind === 'enum') {
      const typed = expectTyped(raw, node, path);
      if (typeof typed.value !== 'string') fail(`Enum ${def.name} value must be a case name.`, 'INVALID_INPUT', path);
      const index = def.cases.findIndex((item) => item.name === typed.value);
      if (index < 0) fail(`Unknown case "${typed.value}" for enum ${def.name}.`, 'INVALID_INPUT', path);
      const item = def.cases[index]!;
      return xdr.ScVal.scvU32(item.value ?? index);
    }
    if (def.kind === 'error_enum') {
      return encodeErrorNode(node, raw, budget, depth, path);
    }
    if (def.kind === 'union') {
      const typed = expectTyped(raw, node, path);
      if (!isRecord(typed.value) || typeof typed.value.case !== 'string') {
        fail(`Union ${def.name} value must be {"case": "…", "values": [...]}.`, 'INVALID_INPUT', path);
      }
      const unionValue = typed.value as Record<string, unknown>;
      const field = def.fields.find((item) => item.name === unionValue.case);
      if (!field) fail(`Unknown case "${String(unionValue.case)}" for union ${def.name}.`, 'INVALID_INPUT', childPath(path, 'case'));
      const values = unionValue.values ?? [];
      if (!Array.isArray(values)) fail('Union payload values must be a list.', 'INVALID_INPUT', childPath(path, 'values'));
      const caseNode = field.typeNode ?? parseTypeDisplay(field.type, budget.ctx, path);
      if (caseNode.kind === 'void') {
        if (values.length) fail(`Union case ${field.name} takes no payload.`, 'INVALID_INPUT', childPath(path, 'values'));
        return xdr.ScVal.scvVec([xdr.ScVal.scvSymbol(field.name)]);
      }
      if (caseNode.kind !== 'tuple') fail('Malformed union case metadata.', 'INVALID_INPUT', path);
      if (values.length !== caseNode.items.length) {
        fail(`Union case ${field.name} expects ${caseNode.items.length} value(s).`, 'INVALID_INPUT', childPath(path, 'values'));
      }
      return xdr.ScVal.scvVec([
        xdr.ScVal.scvSymbol(field.name),
        ...caseNode.items.map((item, index) => encodeNode(item, values[index], budget, depth + 1, childPath(childPath(path, 'values'), index))),
      ]);
    }
  }
  fail('Unsupported type while encoding value.', 'UNSUPPORTED_SIGNATURE', path);
}

function encodeErrorNode(nodeRaw: TypeNode, raw: unknown, budget: Budget, depth: number, path: string): xdr.ScVal {
  const node = resolveTypeNode(nodeRaw, budget.ctx, path);
  if (node.kind === 'primitive' && node.name === 'error') {
    const typed = expectTyped(raw, node, path);
    if (isRecord(typed.value) && typeof typed.value.code === 'number') {
      return xdr.ScVal.scvError(xdr.ScError.sceContract(typed.value.code));
    }
    fail('Raw host errors cannot be asserted as contract error values.', 'INVALID_INPUT', path);
  }
  if (node.kind === 'udt') {
    const def = budget.ctx.types.get(node.name);
    if (def?.kind !== 'error_enum') fail(`Type ${node.name} is not an error enum.`, 'INVALID_INPUT', path);
    const typed = expectTyped(raw, node, path);
    let name: string;
    if (typeof typed.value === 'string') name = typed.value;
    else if (isRecord(typed.value) && typeof typed.value.name === 'string') name = typed.value.name;
    else fail(`Error enum ${def.name} value must be a case name.`, 'INVALID_INPUT', path);
    const index = def.cases.findIndex((item) => item.name === name);
    if (index < 0) fail(`Unknown error case "${name}" for ${def.name}.`, 'INVALID_INPUT', path);
    const item = def.cases[index]!;
    return xdr.ScVal.scvError(xdr.ScError.sceContract(item.value ?? index));
  }
  if (node.kind === 'result') return encodeErrorNode(node.error, raw, budget, depth, path);
  fail('Unsupported error type.', 'UNSUPPORTED_SIGNATURE', path);
}

export function encodeTypedValue(node: TypeNode, raw: unknown, ctx: ValueContext, path = '$'): xdr.ScVal {
  const budget: Budget = { nodes: 0, depth: 0, ctx };
  return encodeNode(node, raw, budget, 0, path);
}

function scTypeOf(value: xdr.ScVal): string {
  return String((value as unknown as { type?: string }).type ?? '');
}

function scalarDecode(node: TypeNode, sc: xdr.ScVal, path: string): unknown {
  const type = scTypeOf(sc);
  if (node.kind === 'void') {
    if (type !== 'scvVoid') fail(`Expected void, received ${type}.`, 'RESULT_MISMATCH', path);
    return 'void';
  }
  if (node.kind === 'primitive') {
    const expectedType: Record<string, string> = {
      bool: 'scvBool', u32: 'scvU32', i32: 'scvI32', u64: 'scvU64', i64: 'scvI64',
      u128: 'scvU128', i128: 'scvI128', u256: 'scvU256', i256: 'scvI256',
      address: 'scvAddress', muxed_address: 'scvAddress', symbol: 'scvSymbol', string: 'scvString', bytes: 'scvBytes',
      timepoint: 'scvTimepoint', duration: 'scvDuration', error: 'scvError',
    };

    if (node.name === 'error') {
      if (type !== 'scvError') fail(`Expected an error value, received ${type}.`, 'RESULT_MISMATCH', path);
      return decodeErrorVal(sc);
    }
    const want = expectedType[node.name];
    if (want && type !== want) fail(`Expected ${want} for ${node.name}, received ${type}.`, 'RESULT_MISMATCH', path);
    switch (node.name) {
      case 'bool': {
        const value = scValToNative(sc);
        if (typeof value !== 'boolean') fail('Expected boolean.', 'RESULT_MISMATCH', path);
        return value;
      }
      case 'u32':
      case 'i32': {
        const value = scValToNative(sc);
        return String(value);
      }
      case 'u64':
      case 'i64':
      case 'u128':
      case 'i128':
      case 'u256':
      case 'i256':
      case 'timepoint':
      case 'duration': {
        const value = scValToNative(sc);
        return String(typeof value === 'bigint' ? value : BigInt(value as string | number));
      }
      case 'muxed_address':
      case 'address':
        return Address.fromScVal(sc).toString();
      case 'symbol':
      case 'string': {
        const value = scValToNative(sc);
        if (Buffer.byteLength(String(value)) > MAX_STRING_BYTES) fail('Returned string exceeds the value limit.', 'RESULT_LIMIT', path);
        return String(value);
      }
      case 'bytes': {
        const value = scValToNative(sc);
        if ((value as Uint8Array).byteLength > MAX_BYTES_BYTES) fail('Returned bytes exceed the value limit.', 'RESULT_LIMIT', path);
        return Buffer.from(value as Uint8Array).toString('hex');
      }
    }
  }
  if (node.kind === 'bytes_n') {
    if (type !== 'scvBytes') fail(`Expected scvBytes for BytesN<${node.n}>, received ${type}.`, 'RESULT_MISMATCH', path);
    const bytes = Buffer.from(scValToNative(sc) as Uint8Array);
    if (bytes.length !== node.n) fail(`BytesN<${node.n}> returned ${bytes.length} bytes.`, 'RESULT_MISMATCH', path);
    return bytes.toString('hex');
  }
  fail('Unsupported scalar result type.', 'UNSUPPORTED_SIGNATURE', path);
}

function decodeErrorVal(sc: xdr.ScVal): { domain: string; code?: number; name?: string } {
  const err = (sc as unknown as { value?: Record<string, unknown> }).value ?? {};
  const kind = String(err.type ?? '');
  if (kind === 'sceContract' || kind === 'sceContractError') return { domain: 'contract', code: Number(err.contractCode ?? err.code) };
  const code = typeof err.code === 'number' ? err.code : typeof err.contractCode === 'number' ? err.contractCode : undefined;
  return { domain: 'host', code, name: kind || 'host' };
}

function symbolText(sc: xdr.ScVal): string | null {
  if (scTypeOf(sc) !== 'scvSymbol') return null;
  return String(scValToNative(sc));
}

function decodeNode(nodeRaw: TypeNode, sc: xdr.ScVal, budget: Budget, depth: number, path: string): Typed {
  spend(budget, path, depth);
  const node = resolveTypeNode(nodeRaw, budget.ctx, path);
  const type = scTypeOf(sc);
  if (node.kind === 'void') {
    return { type: 'void', value: scalarDecode(node, sc, path) };
  }
  if (node.kind === 'primitive') {
    if (node.name === 'val') return { type: 'val', value: anyValToTyped(sc, depth, path, budget) };
    return { type: node.name, value: scalarDecode(node, sc, path) };
  }
  if (node.kind === 'bytes_n') {
    return { type: typeNodeDisplay(node), value: scalarDecode(node, sc, path) };
  }
  if (node.kind === 'vec') {
    if (type !== 'scvVec') fail(`Expected Vec, received ${type}.`, 'RESULT_MISMATCH', path);
    const items = (sc as unknown as { value: xdr.ScVal[] }).value ?? [];
    if (items.length > MAX_COLLECTION_ITEMS) fail('Returned Vec is too large.', 'RESULT_LIMIT', path);
    return {
      type: typeNodeDisplay(node),
      value: items.map((item, index) => decodeNode(node.element, item, budget, depth + 1, childPath(path, index))),
    };
  }
  if (node.kind === 'tuple') {
    if (node.items.length === 0) {
      if (type !== 'scvVoid') fail(`Expected void for unit tuple, received ${type}.`, 'RESULT_MISMATCH', path);
      return { type: '()', value: [] };
    }
    if (type !== 'scvVec') fail(`Expected tuple Vec, received ${type}.`, 'RESULT_MISMATCH', path);
    const items = (sc as unknown as { value: xdr.ScVal[] }).value ?? [];
    if (items.length !== node.items.length) fail(`Tuple has ${items.length} values, expected ${node.items.length}.`, 'RESULT_MISMATCH', path);
    return {
      type: typeNodeDisplay(node),
      value: node.items.map((item, index) => decodeNode(item, items[index]!, budget, depth + 1, childPath(path, index))),
    };
  }
  if (node.kind === 'option') {
    if (type === 'scvVoid') return { type: typeNodeDisplay(node), value: { present: false } };
    return {
      type: typeNodeDisplay(node),
      value: { present: true, value: decodeNode(node.value, sc, budget, depth + 1, childPath(path, 'value')) },
    };
  }
  if (node.kind === 'map') {
    if (type !== 'scvMap') fail(`Expected Map, received ${type}.`, 'RESULT_MISMATCH', path);
    const entries = (sc as unknown as { value: xdr.ScMapEntry[] }).value ?? [];
    if (entries.length > MAX_COLLECTION_ITEMS) fail('Returned Map is too large.', 'RESULT_LIMIT', path);
    return {
      type: typeNodeDisplay(node),
      value: entries.map((entry, index) => ({
        key: decodeNode(node.key, entry.key, budget, depth + 1, childPath(childPath(path, index), 'key')),
        value: decodeNode(node.value, entry.val, budget, depth + 1, childPath(childPath(path, index), 'value')),
      })),
    };
  }
  if (node.kind === 'result') {
    if (type === 'scvError') {
      return { type: typeNodeDisplay(node.error), value: decodeNode(node.error, sc, budget, depth + 1, path).value };
    }
    return decodeNode(node.ok, sc, budget, depth + 1, path);
  }
  if (node.kind === 'builtin') {
    fail('Built-in Context values are only used by host auth callbacks.', 'RESULT_MISMATCH', path);
  }
  if (node.kind === 'udt') {
    const def = budget.ctx.types.get(node.name);
    if (!def) fail(`Unknown user-defined type ${node.name}.`, 'RESULT_MISMATCH', path);
    if (def.kind === 'struct') {
      if (type !== 'scvMap') fail(`Expected struct ${def.name} as Map, received ${type}.`, 'RESULT_MISMATCH', path);
      const map = (sc as unknown as { value: xdr.ScMapEntry[] }).value ?? [];
      const byName = new Map<string, xdr.ScVal>();
      for (const entry of map) {
        const name = symbolText(entry.key);
        if (name === null) fail(`Struct ${def.name} contains a non-symbol key.`, 'RESULT_MISMATCH', path);
        if (byName.has(name)) fail(`Struct ${def.name} contains duplicate field ${name}.`, 'RESULT_MISMATCH', path);
        byName.set(name, entry.val);
      }
      const out: Record<string, Typed> = {};
      for (const field of def.fields) {
        const value = byName.get(field.name);
        if (!value) fail(`Struct ${def.name} is missing field "${field.name}".`, 'RESULT_MISMATCH', childPath(path, field.name));
        const fieldNode = field.typeNode ?? parseTypeDisplay(field.type, budget.ctx, childPath(path, field.name));
        out[field.name] = decodeNode(fieldNode, value, budget, depth + 1, childPath(path, field.name));
      }
      if (byName.size !== def.fields.length) {
        const known = new Set(def.fields.map((f) => f.name));
        const extra = [...byName.keys()].find((name) => !known.has(name));
        fail(`Struct ${def.name} returned unknown field "${extra}".`, 'RESULT_MISMATCH', path);
      }
      return { type: def.name, value: out };
    }
    if (def.kind === 'enum') {
      if (type !== 'scvU32') fail(`Expected enum ${def.name} as U32, received ${type}.`, 'RESULT_MISMATCH', path);
      const value = Number(scValToNative(sc));
      const found = def.cases.find((item, index) => (item.value ?? index) === value);
      if (!found) fail(`Enum ${def.name} returned unknown discriminant ${value}.`, 'RESULT_MISMATCH', path);
      return { type: def.name, value: found.name };
    }
    if (def.kind === 'error_enum') {
      if (type !== 'scvError') fail(`Expected error enum ${def.name}, received ${type}.`, 'RESULT_MISMATCH', path);
      const info = decodeErrorVal(sc);
      const found = def.cases.find((item, index) => (item.value ?? index) === info.code);
      return { type: def.name, value: found ? found.name : `#${info.code ?? 'unknown'}` };
    }
    if (def.kind === 'union') {
      if (type !== 'scvVec') fail(`Expected union ${def.name} as Vec, received ${type}.`, 'RESULT_MISMATCH', path);
      const items = (sc as unknown as { value: xdr.ScVal[] }).value ?? [];
      const caseName = items[0] ? symbolText(items[0]) : null;
      if (!caseName) fail(`Union ${def.name} is missing its case symbol.`, 'RESULT_MISMATCH', path);
      const field = def.fields.find((item) => item.name === caseName);
      if (!field) fail(`Union ${def.name} returned unknown case "${caseName}".`, 'RESULT_MISMATCH', path);
      const caseNode = field.typeNode ?? parseTypeDisplay(field.type, budget.ctx, path);
      if (caseNode.kind === 'void') {
        if (items.length !== 1) fail(`Union ${def.name} void case carries extra payload.`, 'RESULT_MISMATCH', path);
        return { type: def.name, value: { case: caseName, values: [] } };
      }
      if (caseNode.kind !== 'tuple') fail('Malformed union metadata.', 'UNSUPPORTED_SIGNATURE', path);
      if (items.length - 1 !== caseNode.items.length) fail(`Union ${def.name} payload length mismatch.`, 'RESULT_MISMATCH', path);
      return {
        type: def.name,
        value: {
          case: caseName,
          values: caseNode.items.map((item, index) =>
            decodeNode(item, items[index + 1]!, budget, depth + 1, childPath(childPath(path, 'values'), index)),
          ),
        },
      };
    }
  }
  fail('Unsupported result type.', 'UNSUPPORTED_SIGNATURE', path);
}

function anyValToTyped(sc: xdr.ScVal, depth: number, path: string, budget: Budget): Typed {
  if (depth > MAX_VALUE_DEPTH) fail('Val nesting exceeds limit.', 'RESULT_LIMIT', path);
  const type = scTypeOf(sc);
  const base: Record<string, string> = {
    scvBool: 'bool', scvU32: 'u32', scvI32: 'i32', scvU64: 'u64', scvI64: 'i64',
    scvU128: 'u128', scvI128: 'i128', scvU256: 'u256', scvI256: 'i256',
    scvAddress: 'address', scvSymbol: 'symbol', scvString: 'string', scvBytes: 'bytes',
    scvTimepoint: 'timepoint', scvDuration: 'duration', scvVoid: 'void',
  };
  if (base[type]) {
    const name = base[type]!;
    const node: TypeNode = name === 'void' ? { kind: 'void' } : { kind: 'primitive', name: name as PrimitiveTypeName };
    return { type: name, value: scalarDecode(node, sc, path) };
  }
  const nested = (value: xdr.ScVal, at: string) => {
    spend(budget, at, depth + 1);
    return anyValToTyped(value, depth + 1, at, budget);
  };
  if (type === 'scvVec') {
    const items = (sc as unknown as { value: xdr.ScVal[] }).value ?? [];
    if (items.length > MAX_COLLECTION_ITEMS) fail('Returned Vec is too large.', 'RESULT_LIMIT', path);
    return { type: 'Vec<Val>', value: items.map((item, i) => nested(item, childPath(path, i))) };
  }
  if (type === 'scvMap') {
    const entries = (sc as unknown as { value: xdr.ScMapEntry[] }).value ?? [];
    if (entries.length > MAX_COLLECTION_ITEMS) fail('Returned Map is too large.', 'RESULT_LIMIT', path);
    return {
      type: 'Map<Val, Val>',
      value: entries.map((entry, i) => ({
        key: nested(entry.key, childPath(childPath(path, i), 'key')),
        value: nested(entry.val, childPath(childPath(path, i), 'value')),
      })),
    };
  }
  if (type === 'scvError') return { type: 'error', value: decodeErrorVal(sc) };
  fail(`Val result has unsupported variant ${type}.`, 'RESULT_MISMATCH', path);
}

export function decodeTypedValue(node: TypeNode, sc: xdr.ScVal, ctx: ValueContext, path = '$'): Typed {
  const budget: Budget = { nodes: 0, depth: 0, ctx };
  return decodeNode(node, sc, budget, 0, path);
}

export function typedStructuralEquals(a: Typed, b: Typed): boolean {
  return canonicalTyped(a) === canonicalTyped(b);
}

export function canonicalTyped(value: Typed): string {
  return JSON.stringify(sortValue(value));
}

function sortValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortValue);
  if (isRecord(value)) {
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(value).sort()) sorted[key] = sortValue(value[key]);
    return sorted;
  }
  return value;
}

export function displayTyped(value: Typed | undefined): string {
  if (!value) return 'Unavailable';
  const v = value.value;
  if (typeof v === 'string' || typeof v === 'boolean') return String(v);
  if (Array.isArray(v)) {
    if (value.type.startsWith('Vec<') || value.type.startsWith('(')) {
      return '[' + v.map((item) => (isRecord(item) && 'type' in item ? displayTyped(item as Typed) : JSON.stringify(item))).join(', ') + ']';
    }
    return JSON.stringify(v);
  }
  if (isRecord(v)) return JSON.stringify(v);
  return String(v);
}

export { validateAddress, Keypair };
