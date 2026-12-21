// Browser-safe, versioned test suite definitions, validation and exact parsers.
// No Node imports and no arbitrary expression evaluation.

import type { Step } from './lab-types.js';

export const SUITE_FORMAT = 'sorobox-suite' as const;
export const SUITE_VERSION = 1 as const;
export const SUITE_LIMITS = {
  bytes: 1024 * 1024,
  entries: 32,
  cases: 1000,
  columns: 64,
  valueBytes: 32 * 1024,
  bindings: 64,
  expectations: 64,
  textBytes: 1024 * 1024,
} as const;

export type SuiteScalar = string | number | boolean | null;

export interface SuitePolicy {
  isolation: 'fresh' | 'checkpoint';
  parallelism: 1;
  failFast: boolean;
}

export interface SuiteBinding {
  name: string;
  type: string;
  stepId: string;
  path: Array<string | number>;
  default?: SuiteScalar;
  description?: string;
}

export interface SuiteCase {
  id: string;
  values: Record<string, SuiteScalar>;
  expect?: SuiteExpectation[];
}

export interface SuiteExpectation {
  stepId: string;
  outcome: 'applied' | 'returned' | 'rejected' | 'failed' | 'skipped';
  domain?: string;
  code?: number;
  name?: string;
  equals?: { type: string; value: unknown };
  compare?: 'eq' | 'gte' | 'lte' | 'gt' | 'lt';
}

export interface SuiteEntry {
  id: string;
  scenario: { id: string; revision: number };
  bindings: SuiteBinding[];
  defaults?: Record<string, SuiteScalar>;
  /** Optional steps executed on the isolated case environment before the scenario body. */
  setupSteps?: Step[];
  /** Optional steps always attempted while the case worker is available. */
  teardownSteps?: Step[];
  cases: SuiteCase[];
}

export interface SuiteDefinition {
  format: typeof SUITE_FORMAT;
  version: typeof SUITE_VERSION;
  id: string;
  revision: number;
  name: string;
  description?: string;
  policy: SuitePolicy;
  entries: SuiteEntry[];
}

export type SuiteJobStatus =
  | 'queued'
  | 'running'
  | 'passed'
  | 'failed'
  | 'cancelled'
  | 'interrupted'
  | 'blocked'
  | 'invalid';

export interface SuiteCaseResult {
  entryId: string;
  caseId: string;
  key: string;
  state: 'passed' | 'failed' | 'invalid' | 'blocked' | 'interrupted' | 'cancelled' | 'skipped';
  runId?: string;
  checkpointHash?: string;
  runState?: string;
  expectations?: Array<{
    stepId: string;
    expected: SuiteExpectation;
    matched: boolean;
    actual?: {
      execution?: string;
      assertion?: string;
      failureLayer?: string;
      result?: unknown;
      rejected?: boolean;
    };
    reason?: string;
  }>;
  error?: string;
  failureLayer?: string;
  durationMs?: number;
  skippedReason?: string;
}

export interface SuiteJob {
  id: string;
  suiteId: string;
  suiteRevision: number;
  suiteHash: string;
  requestId: string;
  status: SuiteJobStatus;
  totalCases: number;
  counts: {
    passed: number;
    failed: number;
    invalid: number;
    blocked: number;
    interrupted: number;
    cancelled: number;
    skipped: number;
  };
  cases: SuiteCaseResult[];
  planDigest: string;
  isolation?: SuitePolicy['isolation'];
  candidate?: { alias: string; sha256: string };
  source?: 'live' | 'capture' | 'offline';
  fixtures?: Record<string, { id: string; hash: string }>;
  revision: number;
  startedAt: string;
  finishedAt?: string;
  attempt: number;
  parentJobId?: string;
  selectedKeys?: string[];
  cancelled?: boolean;
  error?: string;
  cleanup?: string;
}

export interface SuiteDiagnostic {
  severity: 'error' | 'warning';
  code: string;
  message: string;
  entryId?: string;
  caseId?: string;
  binding?: string;
  field?: string;
  row?: number;
  column?: string;
  next: string;
}

export interface SuiteCaseExpansion {
  entryId: string;
  caseId: string;
  scenario: { id: string; revision: number };
  values: Record<string, SuiteScalar>;
  typed: Record<string, { type: string; value: unknown }>;
  expect: SuiteExpectation[];
}

class ExactNumber {
  constructor(readonly lexeme: string) {}
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isExactNumber(value: unknown): value is ExactNumber {
  return value instanceof ExactNumber;
}

/** Parse bounded JSON preserving every numeric lexeme exactly. */
export function parseJsonExact(
  text: string,
  limits: { bytes: number; depth: number; nodes: number; stringBytes: number } = {
    bytes: SUITE_LIMITS.bytes,
    depth: 48,
    nodes: 200000,
    stringBytes: SUITE_LIMITS.valueBytes,
  },
): unknown {
  if (BufferByteLength(text) > limits.bytes) throw Error(`JSON exceeds ${limits.bytes} bytes.`);
  let index = 0;
  let nodes = 0;
  const fail = (message: string): never => {
    throw Error(`${message} at offset ${index}.`);
  };
  const ws = () => {
    while (index < text.length && /[\t\n\r ]/.test(text[index]!)) index++;
  };
  const count = () => {
    if (++nodes > limits.nodes) fail('JSON contains too many values');
  };
  function string(): string {
    if (text[index] !== '"') fail('Expected string');
    index++;
    let out = '';
    while (index < text.length) {
      const ch = text[index++]!;
      if (ch === '"') {
        if (BufferByteLength(out) > limits.stringBytes) fail('JSON string exceeds the value limit');
        return out;
      }
      if (ch === '\\') {
        const esc = text[index++];
        if (esc === '"' || esc === '\\' || esc === '/') out += esc;
        else if (esc === 'b') out += '\b';
        else if (esc === 'f') out += '\f';
        else if (esc === 'n') out += '\n';
        else if (esc === 'r') out += '\r';
        else if (esc === 't') out += '\t';
        else if (esc === 'u') {
          const hex = text.slice(index, index + 4);
          if (!/^[0-9a-fA-F]{4}$/.test(hex)) fail('Invalid unicode escape');
          const code = Number.parseInt(hex, 16);
          if (code >= 0xd800 && code <= 0xdfff) fail('Surrogate escapes are not accepted in suite JSON');
          out += String.fromCharCode(code);
          index += 4;
        } else fail('Invalid escape sequence');
      } else {
        if (ch.charCodeAt(0) < 0x20) fail('Unescaped control character');
        out += ch;
      }
    }
    return fail('Unterminated string');
  }
  function value(depth: number): unknown {
    count();
    if (depth > limits.depth) fail('JSON nesting exceeds the limit');
    ws();
    const ch = text[index];
    if (ch === undefined) fail('Unexpected end of JSON');
    if (ch === '"') return string();
    if (ch === '{') {
      index++;
      const out: Record<string, unknown> = {};
      ws();
      if (text[index] === '}') {
        index++;
        return out;
      }
      for (;;) {
        ws();
        const key = string();
        if (key === '__proto__' || key === 'prototype' || key === 'constructor')
          fail('Forbidden object key');
        ws();
        if (text[index++] !== ':') fail('Expected colon');
        if (Object.hasOwn(out, key)) fail('Duplicate object key');
        out[key] = value(depth + 1);
        ws();
        const next = text[index++];
        if (next === '}') return out;
        if (next !== ',') fail('Expected comma or closing brace');
      }
    }
    if (ch === '[') {
      index++;
      const out: unknown[] = [];
      ws();
      if (text[index] === ']') {
        index++;
        return out;
      }
      for (;;) {
        out.push(value(depth + 1));
        ws();
        const next = text[index++];
        if (next === ']') return out;
        if (next !== ',') fail('Expected comma or closing bracket');
      }
    }
    if (text.startsWith('true', index)) {
      index += 4;
      return true;
    }
    if (text.startsWith('false', index)) {
      index += 5;
      return false;
    }
    if (text.startsWith('null', index)) {
      index += 4;
      return null;
    }
    const match = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(text.slice(index));
    if (match) {
      index += match[0].length;
      return new ExactNumber(match[0]);
    }
    return fail('Unexpected token');
  }
  const result = value(0);
  ws();
  if (index !== text.length) fail('Trailing characters');
  return result;
}

function BufferByteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

function normalizeScalar(value: unknown, label: string): SuiteScalar {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') {
    if (typeof value === 'string' && BufferByteLength(value) > SUITE_LIMITS.valueBytes)
      throw Error(`${label} exceeds the 32 KiB value limit.`);
    return value;
  }
  if (isExactNumber(value)) return value.lexeme;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  throw Error(`${label} must be a scalar value.`);
}

const INTEGER_TYPES: Record<string, { signed: boolean; bits: number }> = {
  i8: { signed: true, bits: 8 },
  u8: { signed: false, bits: 8 },
  i16: { signed: true, bits: 16 },
  u16: { signed: false, bits: 16 },
  i32: { signed: true, bits: 32 },
  u32: { signed: false, bits: 32 },
  i64: { signed: true, bits: 64 },
  u64: { signed: false, bits: 64 },
  i128: { signed: true, bits: 128 },
  u128: { signed: false, bits: 128 },
  i256: { signed: true, bits: 256 },
  u256: { signed: false, bits: 256 },
  timepoint: { signed: false, bits: 64 },
  duration: { signed: false, bits: 64 },
};

export function validateBindingType(type: string): {
  ok: boolean;
  reason?: string;
  node?: string;
} {
  if (type === 'bool' || type === 'string' || type === 'symbol' || type === 'address' || type === 'bytes' || type === 'Val')
    return { ok: true, node: type.toLowerCase() };
  const int = INTEGER_TYPES[type];
  if (!int) return { ok: false, reason: `Unsupported binding type ${type}.` };
  return { ok: true, node: type };
}

/** Validate a scalar against a declared binding type before any worker starts. */
export function scalarToTyped(type: string, value: unknown): { ok: true; typed: { type: string; value: unknown } } | { ok: false; reason: string } {
  if (typeof value !== 'string' && typeof value !== 'boolean' && typeof value !== 'number' && !isExactNumber(value))
    return { ok: false, reason: `Value for ${type} must be a scalar.` };
  const scalar = isExactNumber(value) ? value.lexeme : value;
  if (type in INTEGER_TYPES) {
    const int = INTEGER_TYPES[type]!;
    if (typeof scalar === 'number') {
      if (!Number.isSafeInteger(scalar)) return { ok: false, reason: `Value for ${type} must be an exact integer string.` };
    }
    const text = String(scalar);
    if (!/^-?(0|[1-9]\d*)$/.test(text))
      return { ok: false, reason: `Value "${text.slice(0, 40)}" is not a canonical decimal integer for ${type}.` };
    const parsed = BigInt(text);
    const min = int.signed ? -(1n << BigInt(int.bits - 1)) : 0n;
    const max = int.signed ? (1n << BigInt(int.bits - 1)) - 1n : (1n << BigInt(int.bits)) - 1n;
    if (parsed < min || parsed > max)
      return { ok: false, reason: `Value ${text} is outside the ${type} range.` };
    return { ok: true, typed: { type, value: parsed.toString() } };
  }
  if (type === 'bool') {
    if (typeof scalar !== 'boolean') return { ok: false, reason: 'bool values must be true or false, not strings.' };
    return { ok: true, typed: { type: 'bool', value: scalar } };
  }
  if (typeof scalar !== 'string') return { ok: false, reason: `${type} values must be strings.` };
  if (BufferByteLength(scalar) > SUITE_LIMITS.valueBytes)
    return { ok: false, reason: `${type} value exceeds 32 KiB.` };
  if (type === 'address' && !/^[GC][A-Z2-7]{55}$/.test(scalar))
    return { ok: false, reason: 'address must be a valid Stellar account or contract address.' };
  if (type === 'symbol' && !/^[A-Za-z0-9_]{1,64}$/.test(scalar))
    return { ok: false, reason: 'symbol must be 1–64 letters, digits or underscores.' };
  if (type === 'bytes' && !/^(?:[0-9a-fA-F]{2})*$/.test(scalar))
    return { ok: false, reason: 'bytes must be an even-length hexadecimal string.' };
  return { ok: true, typed: { type: type.toLowerCase(), value: scalar } };
}

const BINDING_TYPES = new Set([
  'bool',
  'string',
  'symbol',
  'address',
  'bytes',
  'Val',
  ...Object.keys(INTEGER_TYPES),
]);

function validatePath(path: unknown, label: string, issues: SuiteDiagnostic[]): path is Array<string | number> {
  if (!Array.isArray(path) || path.length < 2 || path.length > 4) {
    issues.push({
      severity: 'error',
      code: 'INVALID_BINDING_PATH',
      message: `${label} path must start with ["args", index] and optionally traverse fields.`,
      field: label,
      next: 'Use a path such as ["args", 0] or ["args", 0, "field"].',
    });
    return false;
  }
  if (path[0] !== 'args' || !Number.isSafeInteger(path[1]) || (path[1] as number) < 0 || (path[1] as number) >= 32) {
    issues.push({
      severity: 'error',
      code: 'INVALID_BINDING_PATH',
      message: `${label} must address a typed positional argument ["args", 0..31].`,
      field: label,
      next: 'Bind explicit typed arguments; arbitrary expressions are not permitted.',
    });
    return false;
  }
  for (const segment of path.slice(2)) {
    if (typeof segment !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(segment) || /^(__proto__|constructor|prototype)$/.test(segment)) {
      issues.push({
        severity: 'error',
        code: 'INVALID_BINDING_PATH',
        message: `${label} has an invalid field segment.`,
        field: label,
        next: 'Use a named struct field segment without prototype keys.',
      });
      return false;
    }
  }
  return true;
}

/** Validate and normalize a suite definition without touching a worker. */
export function parseSuite(raw: unknown): SuiteDefinition {
  const issues: SuiteDiagnostic[] = [];
  const fail = () => {
    const error = new Error(issues.map((issue) => issue.message).join(' ')) as Error & {
      code: string;
      diagnostics: SuiteDiagnostic[];
    };
    error.code = 'INVALID_SUITE';
    error.diagnostics = issues;
    throw error;
  };
  if (!isRecord(raw)) {
    issues.push({ severity: 'error', code: 'INVALID_SUITE', message: 'Expected a suite object.', next: 'Use format sorobox-suite version 1.' });
    return fail();
  }
  if (raw.format !== SUITE_FORMAT || raw.version !== SUITE_VERSION) {
    issues.push({
      severity: 'error',
      code: 'UNSUPPORTED_SUITE_VERSION',
      message: 'Unsupported suite format or version.',
      next: 'Install a version 1 sorobox-suite definition.',
    });
    return fail();
  }
  const id = raw.id;
  if (typeof id !== 'string' || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(id))
    issues.push({ severity: 'error', code: 'INVALID_SUITE', message: 'Suite id must be lowercase letters, digits and hyphens.', field: 'id', next: 'Choose a stable suite id.' });
  if (!Number.isSafeInteger(raw.revision) || (raw.revision as number) < 1)
    issues.push({ severity: 'error', code: 'INVALID_SUITE', message: 'Suite revision must be a positive integer.', field: 'revision', next: 'Use revision 1 or higher.' });
  if (typeof raw.name !== 'string' || !raw.name.trim() || raw.name.length > 120)
    issues.push({ severity: 'error', code: 'INVALID_SUITE', message: 'Suite name is required (up to 120 characters).', field: 'name', next: 'Name the suite.' });
  const policyRaw = raw.policy ?? {};
  if (!isRecord(policyRaw))
    issues.push({ severity: 'error', code: 'INVALID_POLICY', message: 'Policy must be an object.', next: 'Review the suite policy.' });
  const policy: SuitePolicy = {
    isolation: (policyRaw as Record<string, unknown>)?.isolation === 'checkpoint' ? 'checkpoint' : 'fresh',
    parallelism: 1,
    failFast: (policyRaw as Record<string, unknown>)?.failFast === true,
  };
  if (isRecord(policyRaw) && policyRaw.isolation !== undefined && !['fresh', 'checkpoint'].includes(String(policyRaw.isolation)))
    issues.push({ severity: 'error', code: 'INVALID_POLICY', message: 'Isolation must be fresh or checkpoint.', next: 'Use fresh isolation for this backend unless a verified checkpoint path exists.' });
  if (isRecord(policyRaw) && policyRaw.parallelism !== undefined && policyRaw.parallelism !== 1)
    issues.push({ severity: 'error', code: 'INVALID_POLICY', message: 'Serial execution (parallelism 1) is required.', next: 'Set parallelism to 1.' });
  if (!Array.isArray(raw.entries) || raw.entries.length < 1 || raw.entries.length > SUITE_LIMITS.entries) {
    issues.push({ severity: 'error', code: 'INVALID_SUITE', message: `Suite needs 1–${SUITE_LIMITS.entries} entries.`, next: 'Add a scenario entry.' });
    return fail();
  }
  const entryIds = new Set<string>();
  let totalCases = 0;
  const entries: SuiteEntry[] = [];
  raw.entries.forEach((entryRaw, entryIndex) => {
    const entryId = isRecord(entryRaw) && typeof entryRaw.id === 'string' ? entryRaw.id : `entry-${entryIndex + 1}`;
    if (!isRecord(entryRaw)) {
      issues.push({ severity: 'error', code: 'INVALID_ENTRY', message: 'Entry must be an object.', entryId, next: 'Fix the entry.' });
      return;
    }
    if (typeof entryRaw.id !== 'string' || !/^[A-Za-z0-9_-]{1,40}$/.test(entryRaw.id))
      issues.push({ severity: 'error', code: 'INVALID_ENTRY', message: 'Entry id is invalid.', entryId, next: 'Use 1–40 letters, digits, hyphens or underscores.' });
    else if (entryIds.has(entryRaw.id))
      issues.push({ severity: 'error', code: 'DUPLICATE_ENTRY', message: `Duplicate entry id ${entryRaw.id}.`, entryId, next: 'Use unique entry ids.' });
    else entryIds.add(entryRaw.id);
    const scenario = entryRaw.scenario;
    if (
      !isRecord(scenario) ||
      typeof scenario.id !== 'string' ||
      !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(scenario.id) ||
      !Number.isSafeInteger(scenario.revision) ||
      (scenario.revision as number) < 1
    )
      issues.push({ severity: 'error', code: 'INVALID_SCENARIO_PIN', message: 'Entry must pin a scenario id and positive revision.', entryId, next: 'Pin an immutable scenario revision.' });
    const bindings: SuiteBinding[] = [];
    const bindingNames = new Set<string>();
    if (!Array.isArray(entryRaw.bindings) || entryRaw.bindings.length > SUITE_LIMITS.bindings)
      issues.push({ severity: 'error', code: 'INVALID_BINDING', message: 'Entry bindings are missing or exceed the limit.', entryId, next: 'Provide typed bindings.' });
    else
      entryRaw.bindings.forEach((bindingRaw, bindingIndex) => {
        const label = `bindings[${bindingIndex}]`;
        if (!isRecord(bindingRaw)) {
          issues.push({ severity: 'error', code: 'INVALID_BINDING', message: 'Binding must be an object.', entryId, field: label, next: 'Fix the binding.' });
          return;
        }
        const name = typeof bindingRaw.name === 'string' ? bindingRaw.name : '';
        if (!/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(name) || /^(__proto__|constructor|prototype)$/.test(name))
          issues.push({ severity: 'error', code: 'INVALID_BINDING', message: `Binding name "${name}" is invalid.`, entryId, field: label, next: 'Use a stable typed variable name.' });
        else if (bindingNames.has(name))
          issues.push({ severity: 'error', code: 'AMBIGUOUS_BINDING', message: `Duplicate binding name ${name}.`, entryId, binding: name, next: 'Binding names must be unique within an entry.' });
        else bindingNames.add(name);
        const type = typeof bindingRaw.type === 'string' ? bindingRaw.type : '';
        if (!BINDING_TYPES.has(type))
          issues.push({ severity: 'error', code: 'UNSUPPORTED_BINDING_TYPE', message: `Binding ${BindingLabel(name)} has unsupported type "${type}".`, entryId, binding: name, next: 'Use a supported scalar type.' });
        const stepId = typeof bindingRaw.stepId === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(bindingRaw.stepId) ? bindingRaw.stepId : '';
        if (!stepId)
          issues.push({ severity: 'error', code: 'INVALID_BINDING_STEP', message: `Binding ${BindingLabel(name)} needs a stable stepId.`, entryId, binding: name, next: 'Bind an existing step ID.' });
        if (!validatePath(bindingRaw.path, `bindings[${bindingIndex}].path`, issues)) return;
        let defaultValue: SuiteScalar | undefined;
        if (bindingRaw.default !== undefined) {
          const normalized = normalizeScalar(bindingRaw.default, `binding ${name} default`);
          const typed = scalarToTyped(type, normalized);
          if (!typed.ok)
            issues.push({ severity: 'error', code: 'INVALID_BINDING_VALUE', message: `Binding ${name} default: ${typed.reason}`, entryId, binding: name, next: 'Correct the default value.' });
          defaultValue = normalized;
        }
        bindings.push({
          name,
          type,
          stepId: stepId || `missing-${bindingIndex}`,
          path: bindingRaw.path as Array<string | number>,
          ...(defaultValue !== undefined ? { default: defaultValue } : {}),
          ...(typeof bindingRaw.description === 'string' ? { description: bindingRaw.description.slice(0, 200) } : {}),
        });
      });
    const defaults: Record<string, SuiteScalar> = {};
    if (entryRaw.defaults !== undefined) {
      if (!isRecord(entryRaw.defaults))
        issues.push({ severity: 'error', code: 'INVALID_DEFAULTS', message: 'Entry defaults must be an object.', entryId, next: 'Use named scalar defaults.' });
      else
        for (const [name, value] of Object.entries(entryRaw.defaults)) {
          if (!bindingNames.has(name))
            issues.push({ severity: 'error', code: 'UNKNOWN_BINDING', message: `Default references unknown binding ${name}.`, entryId, binding: name, next: 'Declare the binding first.' });
          else {
            const scalar = normalizeScalar(value, `default ${name}`);
            const binding = bindings.find((item) => item.name === name);
            if (!binding) {
              issues.push({ severity: 'error', code: 'INVALID_BINDING', message: `Default ${name} has no valid binding declaration.`, entryId, binding: name, next: 'Fix the binding declaration.' });
              continue;
            }
            const typed = scalarToTyped(binding.type, scalar);
            if (!typed.ok) issues.push({ severity: 'error', code: 'INVALID_BINDING_VALUE', message: `Default ${name}: ${typed.reason}`, entryId, binding: name, next: 'Correct the default value.' });
            defaults[name] = scalar;
          }
        }
    }
    if (!Array.isArray(entryRaw.cases) || entryRaw.cases.length < 1)
      issues.push({ severity: 'error', code: 'INVALID_CASES', message: 'Each entry needs at least one case.', entryId, next: 'Add a typed case row.' });
    const cases: SuiteCase[] = [];
    const caseIds = new Set<string>();
    if (Array.isArray(entryRaw.cases)) {
      if (entryRaw.cases.length > SUITE_LIMITS.cases)
        issues.push({ severity: 'error', code: 'CASE_LIMIT', message: `Expanded case count exceeds ${SUITE_LIMITS.cases}.`, entryId, next: 'Reduce rows or split the suite.' });
      totalCases += entryRaw.cases.length;
      entryRaw.cases.forEach((caseRaw, caseIndex) => {
        if (!isRecord(caseRaw)) {
          issues.push({ severity: 'error', code: 'INVALID_CASE', message: 'Case must be an object.', entryId, row: caseIndex + 1, next: 'Fix the case row.' });
          return;
        }
        const caseId = typeof caseRaw.id === 'string' ? caseRaw.id : '';
        if (!/^[A-Za-z0-9_-]{1,40}$/.test(caseId))
          issues.push({ severity: 'error', code: 'INVALID_CASE', message: 'Case id is invalid.', entryId, caseId: caseId || undefined, row: caseIndex + 1, next: 'Use 1–40 letters, digits, hyphens or underscores.' });
        else if (caseIds.has(caseId))
          issues.push({ severity: 'error', code: 'DUPLICATE_CASE', message: `Duplicate case id ${caseId}.`, entryId, caseId, next: 'Use unique case ids.' });
        else caseIds.add(caseId);
        const values: Record<string, SuiteScalar> = {};
        if (!isRecord(caseRaw.values))
          issues.push({ severity: 'error', code: 'INVALID_CASE', message: 'Case values must be an object.', entryId, caseId, next: 'Provide named typed values.' });
        else {
          for (const [name, rawValue] of Object.entries(caseRaw.values)) {
            if (!bindingNames.has(name)) {
              issues.push({ severity: 'error', code: 'UNKNOWN_BINDING', message: `Case references unknown binding ${name}.`, entryId, caseId, binding: name, next: 'Remove the unknown value or declare its binding.' });
              continue;
            }
            let scalar: SuiteScalar;
            try {
              scalar = normalizeScalar(rawValue, `case ${caseId} value ${name}`);
            } catch (error) {
              issues.push({ severity: 'error', code: 'INVALID_CASE_VALUE', message: (error as Error).message, entryId, caseId, binding: name, next: 'Use a bounded scalar value.' });
              continue;
            }
            const binding = bindings.find((item) => item.name === name);
            if (!binding) {
              issues.push({ severity: 'error', code: 'INVALID_BINDING', message: `Case ${caseId} value ${name} has no valid binding declaration.`, entryId, caseId, binding: name, next: 'Fix the binding declaration.' });
              continue;
            }
            const typed = scalarToTyped(binding.type, scalar);
            if (!typed.ok) {
              issues.push({ severity: 'error', code: 'INVALID_BINDING_VALUE', message: `Case ${caseId} · ${name}: ${typed.reason}`, entryId, caseId, binding: name, next: 'Correct the value to match the declared type.' });
              continue;
            }
            values[name] = scalar;
          }
          for (const binding of bindings) {
            if (!(binding.name in values) && !(binding.name in defaults) && binding.default === undefined)
              issues.push({ severity: 'error', code: 'MISSING_BINDING_VALUE', message: `Case ${caseId} has no value, suite default or scenario default for ${binding.name}.`, entryId, caseId, binding: binding.name, next: 'Set an explicit value, including zero or false.' });
          }
        }
        const expect: SuiteExpectation[] = [];
        if (caseRaw.expect !== undefined) {
          if (!Array.isArray(caseRaw.expect) || caseRaw.expect.length > SUITE_LIMITS.expectations)
            issues.push({ severity: 'error', code: 'INVALID_EXPECTATION', message: 'Case expectations are invalid or exceed the limit.', entryId, caseId, next: 'Use a bounded list of step expectations.' });
          else
            for (const item of caseRaw.expect) {
              if (!isRecord(item) || typeof item.stepId !== 'string' || !['applied', 'returned', 'rejected', 'failed', 'skipped'].includes(String(item.outcome)))
                issues.push({ severity: 'error', code: 'INVALID_EXPECTATION', message: 'Expectation needs stepId and outcome.', entryId, caseId, next: 'Review the expectation.' });
              else {
                if (item.code !== undefined && !Number.isSafeInteger(item.code))
                  issues.push({ severity: 'error', code: 'INVALID_EXPECTATION', message: 'Expectation code must be an integer.', entryId, caseId, next: 'Use the contract error code from the fixture.' });
                if (item.equals !== undefined && (!isRecord(item.equals) || typeof item.equals.type !== 'string' || !('value' in item.equals)))
                  issues.push({ severity: 'error', code: 'INVALID_EXPECTATION', message: 'Expectation equals must be a typed value.', entryId, caseId, next: 'Use {type, value}.' });
                expect.push({
                  stepId: item.stepId,
                  outcome: item.outcome as SuiteExpectation['outcome'],
                  ...(typeof item.domain === 'string' ? { domain: item.domain } : {}),
                  ...(typeof item.code === 'number' ? { code: item.code } : {}),
                  ...(typeof item.name === 'string' ? { name: item.name } : {}),
                  ...(isRecord(item.equals) ? { equals: { type: String(item.equals.type), value: item.equals.value } } : {}),
                  ...(typeof item.compare === 'string' && ['eq', 'gte', 'lte', 'gt', 'lt'].includes(item.compare)
                    ? { compare: item.compare as SuiteExpectation['compare'] }
                    : {}),
                });
              }
            }
        }
        cases.push({ id: caseId || `case-${caseIndex + 1}`, values, ...(expect.length ? { expect } : {}) });
      });
    }
    const setupSteps = parseLifecycleSteps(entryRaw.setupSteps, 'setupSteps', entryId, issues);
    const teardownSteps = parseLifecycleSteps(entryRaw.teardownSteps, 'teardownSteps', entryId, issues);
    for (const step of setupSteps ?? [])
      if (teardownSteps?.some((item) => item.id === step.id))
        issues.push({ severity: 'error', code: 'DUPLICATE_STEP_ID', message: `Entry ${entryId} uses lifecycle step id ${step.id} in both setup and teardown.`, entryId, next: 'Use distinct step ids.' });
    entries.push({
      id: entryId,
      scenario: isRecord(scenario)
        ? { id: String(scenario.id ?? ''), revision: Number(scenario.revision ?? 0) }
        : { id: '', revision: 0 },
      bindings,
      ...(Object.keys(defaults).length ? { defaults } : {}),
      ...(setupSteps?.length ? { setupSteps } : {}),
      ...(teardownSteps?.length ? { teardownSteps } : {}),
      cases,
    });
  });
  if (totalCases > SUITE_LIMITS.cases)
    issues.push({ severity: 'error', code: 'CASE_LIMIT', message: `Suite expands to ${totalCases} cases; the limit is ${SUITE_LIMITS.cases}.`, next: 'Reduce cases and use a second job for the remainder.' });
  if (issues.some((issue) => issue.severity === 'error')) fail();
  return {
    format: SUITE_FORMAT,
    version: SUITE_VERSION,
    id: String(id),
    revision: Number(raw.revision),
    name: String(raw.name).trim(),
    ...(typeof raw.description === 'string' ? { description: raw.description.slice(0, 500) } : {}),
    policy,
    entries,
  };
}

function BindingLabel(name: string) {
  return name ? `"${name}"` : '(unnamed)';
}

const SUITE_STEP_KINDS = ['read', 'simulate', 'apply', 'assert', 'advance', 'override'] as const;
const MAX_SUITE_LIFECYCLE_STEPS = 10;

function parseLifecycleSteps(
  raw: unknown,
  label: 'setupSteps' | 'teardownSteps',
  entryId: string,
  issues: SuiteDiagnostic[],
): Step[] | undefined {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw) || raw.length > MAX_SUITE_LIFECYCLE_STEPS) {
    issues.push({
      severity: 'error',
      code: 'INVALID_LIFECYCLE',
      message: `Entry ${entryId} ${label} must be a list of at most ${MAX_SUITE_LIFECYCLE_STEPS} steps.`,
      entryId,
      next: 'Keep setup and teardown bounded and declarative.',
    });
    return undefined;
  }
  const steps: Step[] = [];
  const ids = new Set<string>();
  for (const [index, item] of raw.entries()) {
    if (!isRecord(item)) {
      issues.push({ severity: 'error', code: 'INVALID_LIFECYCLE', message: `Entry ${entryId} ${label}[${index}] must be an object.`, entryId, next: 'Use a scenario step.' });
      continue;
    }
    const id = typeof item.id === 'string' ? item.id : '';
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(id) || ids.has(id)) {
      issues.push({ severity: 'error', code: 'INVALID_LIFECYCLE', message: `Entry ${entryId} ${label} step ids must be unique short identifiers.`, entryId, next: 'Rename the lifecycle step.' });
      continue;
    }
    ids.add(id);
    if (!SUITE_STEP_KINDS.includes(item.kind as (typeof SUITE_STEP_KINDS)[number])) {
      issues.push({ severity: 'error', code: 'INVALID_LIFECYCLE', message: `Entry ${entryId} ${label} step ${id} has an unsupported kind.`, entryId, next: 'Use read, simulate, apply, assert, advance or override.' });
      continue;
    }
    if (typeof item.actor !== 'string' || typeof item.fn !== 'string' || !Array.isArray(item.args)) {
      issues.push({ severity: 'error', code: 'INVALID_LIFECYCLE', message: `Entry ${entryId} ${label} step ${id} needs actor, fn and args.`, entryId, next: 'Complete the step definition.' });
      continue;
    }
    // Copy only known declarative fields; reject unexpected keys rather than
    // forwarding arbitrary objects into the runner.
    const allowed = new Set([
      'id', 'kind', 'actor', 'fn', 'args', 'deployment', 'ledgers', 'seconds', 'expected', 'compare',
      'expectFailure', 'omitSignature', 'expectError', 'targetSequence', 'targetTimestamp', 'override', 'signers', 'authActors', 'walletAuth',
    ]);
    for (const key of Object.keys(item))
      if (!allowed.has(key)) {
        issues.push({ severity: 'error', code: 'INVALID_LIFECYCLE', message: `Entry ${entryId} ${label} step ${id} contains unsupported field ${key}.`, entryId, next: 'Use only supported step fields.' });
      }
    let cloned: Step;
    try {
      const serialized = JSON.stringify(item);
      if (BufferByteLength(serialized) > SUITE_LIMITS.valueBytes) throw Error('Step exceeds 32 KiB.');
      if (/S[A-Z2-7]{55}/.test(serialized)) throw Error('Secret keys are forbidden.');
      cloned = JSON.parse(serialized) as Step;
    } catch (error) {
      issues.push({ severity: 'error', code: 'INVALID_LIFECYCLE', message: `Entry ${entryId} ${label} step ${id}: ${(error as Error).message}`, entryId, next: 'Reduce or sanitize the step.' });
      continue;
    }
    steps.push(cloned);
  }
  return steps;
}

export function parseSuiteJson(text: string): SuiteDefinition {
  if (BufferByteLength(text) > SUITE_LIMITS.bytes) throw Error('Suite file exceeds the 1 MiB limit.');
  const raw = parseJsonExact(text, { bytes: SUITE_LIMITS.bytes, depth: 32, nodes: 50000, stringBytes: SUITE_LIMITS.valueBytes });
  // Suite metadata numbers are small; values keep exact numeric lexemes.
  const revive = (value: unknown, exact: boolean): unknown => {
    if (value instanceof ExactNumber) {
      if (exact) return value.lexeme;
      if (!/^-?\d+$/.test(value.lexeme)) return value.lexeme;
      const parsed = BigInt(value.lexeme);
      if (parsed >= -9007199254740991n && parsed <= 9007199254740991n) return Number(parsed);
      return value.lexeme;
    }
    if (Array.isArray(value)) return value.map((item) => revive(item, exact));
    if (isRecord(value)) {
      const out: Record<string, unknown> = {};
      for (const [key, item] of Object.entries(value))
        out[key] = revive(item, exact || key === 'values' || key === 'defaults');
      return out;
    }
    return value;
  };
  const revived = revive(raw, false) as Record<string, unknown>;
  return parseSuite(revived);
}

export interface ScenarioLookup {
  id: string;
  version: number;
  steps: Array<{ id: string; kind: string; fn: string; actor: string; args: unknown[] }>;
  setup?: { artifactId?: string; deployments?: Array<{ artifactId: string; alias: string }> };
}

export interface SuiteValidationContext {
  scenario(id: string, revision: number): ScenarioLookup | undefined;
  artifact?(artifactId: string):
    | {
        functions?: Array<{ name: string; inputs: Array<{ name: string; type: { display: string } }> }>;
      }
    | undefined;
}

/** Validate suite references, step IDs and argument positions before worker allocation. */
export function validateSuite(
  suite: SuiteDefinition,
  context: SuiteValidationContext,
): SuiteDiagnostic[] {
  const issues: SuiteDiagnostic[] = [];
  for (const entry of suite.entries) {
    const scenario = context.scenario(entry.scenario.id, entry.scenario.revision);
    if (!scenario || scenario.version !== entry.scenario.revision) {
      issues.push({
        severity: 'error',
        code: 'SCENARIO_PIN_MISSING',
        message: `Entry ${entry.id} pins scenario ${entry.scenario.id} revision ${entry.scenario.revision}, which is not saved in this project.`,
        entryId: entry.id,
        next: 'Save the scenario revision or update the suite pin.',
      });
      continue;
    }
    const steps = new Map(scenario.steps.map((step) => [step.id, step]));
    const bindingTargets = new Set<string>();
    for (const binding of entry.bindings) {
      const step = steps.get(binding.stepId);
      if (!step) {
        issues.push({
          severity: 'error',
          code: 'UNKNOWN_STEP_ID',
          message: `Binding ${binding.name} targets step ${binding.stepId}, which is not in scenario revision ${scenario.version}.`,
          entryId: entry.id,
          binding: binding.name,
          next: 'Bind a stable step ID from the pinned scenario.',
        });
        continue;
      }
      const index = binding.path[1] as number;
      const arg = step.args?.[index];
      const targetKey = `${binding.stepId}:${binding.path.join('.')}`;
      if (bindingTargets.has(targetKey)) {
        issues.push({
          severity: 'error',
          code: 'AMBIGUOUS_BINDING_TARGET',
          message: `Two bindings target ${targetKey}.`,
          entryId: entry.id,
          binding: binding.name,
          next: 'Bind each typed argument path once.',
        });
      }
      bindingTargets.add(targetKey);
      if (arg !== undefined && isRecord(arg) && ('ref' in arg || 'deploymentRef' in arg || 'actorRef' in arg)) {
        issues.push({
          severity: 'warning',
          code: 'BINDING_OVERRIDES_REFERENCE',
          message: `Binding ${binding.name} replaces a scenario reference at ${binding.stepId} args[${index}].`,
          entryId: entry.id,
          binding: binding.name,
          next: 'Keep the reference in the scenario or bind a literal argument.',
        });
      }
      const artifactId =
        scenario.setup?.deployments?.find((plan) => plan.alias === (step as { deployment?: string }).deployment)?.artifactId ??
        scenario.setup?.deployments?.[0]?.artifactId ??
        scenario.setup?.artifactId;
      const artifact = artifactId && context.artifact ? context.artifact(artifactId) : undefined;
      const fn = artifact?.functions?.find((item) => item.name === step.fn);
      if (artifact && !fn) {
        issues.push({
          severity: 'error',
          code: 'FUNCTION_MISSING',
          message: `Step ${binding.stepId} calls ${step.fn}, which is not in the saved artifact interface.`,
          entryId: entry.id,
          binding: binding.name,
          next: 'Update the scenario to match the pinned artifact.',
        });
      } else if (fn) {
        const input = fn.inputs[index];
        if (!input) {
          issues.push({
            severity: 'error',
            code: 'ARGUMENT_INDEX_OUT_OF_RANGE',
            message: `Binding ${binding.name} targets argument ${index} of ${step.fn}, which takes ${fn.inputs.length} inputs.`,
            entryId: entry.id,
            binding: binding.name,
            next: 'Choose a declared typed argument position.',
          });
        } else if (binding.path.length > 2) {
          const rootType = input.type.display;
          const referenced = context.artifact?.(artifactId ?? '')?.functions;
          void referenced;
          if (!/^[A-Z]/.test(rootType) && !rootType.startsWith('(')) {
            issues.push({
              severity: 'warning',
              code: 'FIELD_PATH_ON_PRIMITIVE',
              message: `Binding ${binding.name} traverses fields of primitive ${rootType}.`,
              entryId: entry.id,
              binding: binding.name,
              next: 'Remove the field segments or use an explicit typed struct argument.',
            });
          }
        } else if (binding.type !== input.type.display && pageTypeCompatible(binding.type, input.type.display) === false) {
          issues.push({
            severity: 'error',
            code: 'BINDING_TYPE_MISMATCH',
            message: `Binding ${binding.name} declares ${binding.type} but ${step.fn} argument ${index} is ${input.type.display}.`,
            entryId: entry.id,
            binding: binding.name,
            next: 'Match the declared ABI type; implicit numeric conversions are rejected.',
          });
        }
      }
      for (const caseRow of entry.cases) {
        const raw = caseRow.values[binding.name] ?? entry.defaults?.[binding.name] ?? binding.default;
        if (raw === undefined) continue;
        const typed = scalarToTyped(binding.type, raw);
        if (!typed.ok)
          issues.push({
            severity: 'error',
            code: 'INVALID_BINDING_VALUE',
            message: `Entry ${entry.id} case ${caseRow.id} · ${binding.name}: ${typed.reason}`,
            entryId: entry.id,
            caseId: caseRow.id,
            binding: binding.name,
            next: 'Correct the value before running the suite.',
          });
      }
    }
    for (const caseRow of entry.cases) {
      for (const expectation of caseRow.expect ?? []) {
        if (!steps.has(expectation.stepId))
          issues.push({
            severity: 'error',
            code: 'EXPECTATION_STEP_MISSING',
            message: `Case ${caseRow.id} expects step ${expectation.stepId}, which is not in the pinned scenario.`,
            entryId: entry.id,
            caseId: caseRow.id,
            next: 'Update the expectation step ID.',
          });
        if (expectation.outcome === 'rejected' && !expectation.domain)
          issues.push({
            severity: 'warning',
            code: 'REJECTION_DOMAIN_UNSPECIFIED',
            message: `Case ${caseRow.id} expects a rejection at ${expectation.stepId} without a declared domain; any non-contract failure will not satisfy a contract rejection.`,
            entryId: entry.id,
            caseId: caseRow.id,
            next: 'Declare domain "contract" and the actual error code.',
          });
      }
    }
  }
  return issues;
}

function pageTypeCompatible(bindingType: string, abiType: string): boolean | undefined {
  const normalized = bindingType.toLowerCase();
  if (normalized === 'val' || abiType === 'Val' || abiType === 'val') return true;
  if (normalized === abiType.toLowerCase()) return true;
  return false;
}

/** Expand entries/cases in declaration order with binding precedence. */
export function expandSuite(suite: SuiteDefinition): SuiteCaseExpansion[] {
  const expansions: SuiteCaseExpansion[] = [];
  for (const entry of suite.entries) {
    for (const caseRow of entry.cases) {
      const values: Record<string, SuiteScalar> = {};
      const typed: Record<string, { type: string; value: unknown }> = {};
      for (const binding of entry.bindings) {
        const precedence: Array<SuiteScalar | undefined> = [
          entry.defaults?.[binding.name],
          binding.default,
          caseRow.values[binding.name],
        ];
        const chosen =
          caseRow.values[binding.name] !== undefined
            ? caseRow.values[binding.name]
            : entry.defaults?.[binding.name] !== undefined
              ? entry.defaults![binding.name]
              : binding.default;
        void precedence;
        if (chosen === undefined) continue;
        const converted = scalarToTyped(binding.type, chosen);
        if (!converted.ok) throw Error(`Case ${caseRow.id} · ${binding.name}: ${converted.reason}`);
        values[binding.name] = chosen;
        typed[binding.name] = converted.typed;
      }
      expansions.push({
        entryId: entry.id,
        caseId: caseRow.id,
        scenario: { ...entry.scenario },
        values,
        typed,
        expect: caseRow.expect ?? [],
      });
      if (expansions.length > SUITE_LIMITS.cases) throw Error('Expanded case count exceeds 1000.');
    }
  }
  return expansions;
}

/** Apply bindings to a scenario copy without mutating the saved revision. */
export function applySuiteBindings(
  scenario: {
    id: string;
    version: number;
    name: string;
    setup: unknown;
    steps: Array<Record<string, unknown>>;
    metadata?: Record<string, unknown>;
    requiredCapabilities?: string[];
  },
  entry: SuiteEntry,
  typed: Record<string, { type: string; value: unknown }>,
): {
  id: string;
  version: number;
  name: string;
  setup: unknown;
  steps: Array<Record<string, unknown>>;
  metadata?: Record<string, unknown>;
  requiredCapabilities?: string[];
} {
  const copy = JSON.parse(JSON.stringify(scenario)) as typeof scenario;
  for (const binding of entry.bindings) {
    const value = typed[binding.name];
    if (!value) continue;
    const step = copy.steps.find((item) => item.id === binding.stepId);
    if (!step) throw Error(`Step ${binding.stepId} no longer exists in the scenario copy.`);
    if (!Array.isArray(step.args)) step.args = [];
    let container: unknown = step.args;
    for (let i = 1; i < binding.path.length - 1; i++) {
      const segment = binding.path[i] as string | number;
      if (typeof segment === 'number') {
        if (!Array.isArray(container)) throw Error('Path traverses a non-array value.');
        container = container[segment];
      } else {
        if (!isRecord(container)) throw Error('Path traverses a non-object value.');
        container = container[segment];
      }
      if (container === undefined) throw Error('Binding path does not exist in the scenario step.');
    }
    const last = binding.path.at(-1)!;
    if (typeof last === 'number') {
      if (!Array.isArray(container)) throw Error('Binding target is not an array.');
      const source = binding.path.length === 2 ? container : (container as unknown[]);
      if (binding.path.length === 2) source[last] = value;
      else {
        // Field-level binding is only meaningful when the containing object is
        // an explicit typed argument; reject silent replacement otherwise.
        const existing = (source as unknown[])[binding.path[1] as number];
        throw Error(
          `Field binding ${binding.path.join('.')} requires a struct argument; replace the whole typed argument ${JSON.stringify(existing)} explicitly.`,
        );
      }
    } else {
      if (!isRecord(container)) throw Error('Binding target is not an object.');
      container[last] = value;
    }
  }
  return copy;
}

export interface CsvTable {
  headers: string[];
  rows: Array<{ row: number; values: string[] }>;
  warnings: SuiteDiagnostic[];
}

/** RFC 4180 CSV parser with exact string cells and bounded input. Never evaluates formulas. */
export function parseCsv(text: string, options: { maxBytes?: number; maxColumns?: number; maxRows?: number } = {}): CsvTable {
  const maxBytes = options.maxBytes ?? SUITE_LIMITS.bytes;
  const maxColumns = options.maxColumns ?? SUITE_LIMITS.columns;
  const maxRows = options.maxRows ?? SUITE_LIMITS.cases;
  if (BufferByteLength(text) > maxBytes) throw Error(`CSV exceeds ${maxBytes} bytes.`);
  const input = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const records: Array<{ row: number; cells: string[] }> = [];
  let index = 0;
  let row = 1;
  const warnings: SuiteDiagnostic[] = [];
  while (index < input.length) {
    const cells: string[] = [];
    for (;;) {
      let cell = '';
      if (input[index] === '"') {
        index++;
        let closed = false;
        while (index < input.length) {
          const ch = input[index++]!;
          if (ch === '"') {
            if (input[index] === '"') {
              cell += '"';
              index++;
            } else {
              closed = true;
              break;
            }
          } else cell += ch;
        }
        if (!closed) throw Error(`CSV row ${row} has an unterminated quoted field.`);
        if (index < input.length && input[index] !== ',' && input[index] !== '\n' && input[index] !== '\r')
          throw Error(`CSV row ${row} has characters after a closing quote.`);
      } else {
        while (index < input.length && input[index] !== ',' && input[index] !== '\n' && input[index] !== '\r')
          cell += input[index++]!;
      }
      if (BufferByteLength(cell) > SUITE_LIMITS.valueBytes)
        throw Error(`CSV row ${row} has a cell larger than 32 KiB.`);
      cells.push(cell);
      if (cells.length > maxColumns) throw Error(`CSV row ${row} exceeds ${maxColumns} columns.`);
      if (input[index] === ',') {
        index++;
        continue;
      }
      if (input[index] === '\r') {
        index++;
        if (input[index] === '\n') index++;
      } else if (input[index] === '\n') index++;
      break;
    }
    if (cells.every((cell) => cell === '')) {
      if (index < input.length) warnings.push({ severity: 'warning', code: 'EMPTY_ROW_SKIPPED', message: `Empty CSV row ${row} skipped.`, row, next: 'Remove blank rows.' });
      row++;
      continue;
    }
    records.push({ row, cells });
    row++;
    if (records.length > maxRows + 1) throw Error(`CSV exceeds ${maxRows} data rows.`);
  }
  if (!records.length) throw Error('CSV is empty; include an explicit header row.');
  const header = records[0]!;
  if (header.cells.some((name) => !/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(name) || /^(__proto__|constructor|prototype)$/.test(name)))
    throw Error('CSV headers must be unique identifier-like names without prototype keys.');
  if (new Set(header.cells).size !== header.cells.length) throw Error('CSV headers must be unique.');
  const headers = header.cells;
  const rows = records.slice(1).map((record) => {
    if (record.cells.length !== headers.length)
      throw Error(`CSV row ${record.row} has ${record.cells.length} columns; expected ${headers.length}.`);
    for (const [i, cell] of record.cells.entries())
      if (/^[=+@]/.test(cell) && !/^[+-]?\d/.test(cell))
        warnings.push({
          severity: 'warning',
          code: 'FORMULA_LIKE_CELL_LITERAL',
          message: `CSV row ${record.row} column ${headers[i]} starts with a spreadsheet formula character; it is kept as literal text and never evaluated.`,
          row: record.row,
          column: headers[i],
          next: 'Export with spreadsheet-formula escaping when sharing.',
        });
    return { row: record.row, values: record.cells };
  });
  return { headers, rows, warnings };
}

export interface BoundaryOptions {
  binding: SuiteBinding;
  thresholds?: string[];
  balances?: string[];
}

/** Deterministic boundary rows around zero, type limits and user thresholds. */
export function boundaryRows(suite: SuiteDefinition): SuiteCase[] {
  const cases: SuiteCase[] = [];
  const seen = new Set<string>();
  for (const entry of suite.entries) {
    for (const binding of entry.bindings) {
      const int = INTEGER_TYPES[binding.type];
      if (!int) continue;
      const min = int.signed ? -(1n << BigInt(int.bits - 1)) : 0n;
      const max = int.signed ? (1n << BigInt(int.bits - 1)) - 1n : (1n << BigInt(int.bits)) - 1n;
      const candidates = new Set<string>();
      const add = (n: bigint) => {
        if (n >= min && n <= max) candidates.add(n.toString());
      };
      add(-1n);
      add(0n);
      add(1n);
      add(min);
      add(max);
      add(min + 1n);
      add(max - 1n);
      if (!int.signed) add(-1n); // Negative unsigned row must validate before execution as invalid.
      const values = [100n, 99n, 101n];
      for (const value of values) add(value);
      for (const threshold of [entry.defaults?.[binding.name], binding.default]) {
        if (typeof threshold === 'string' && /^-?\d+$/.test(threshold)) {
          const n = BigInt(threshold);
          add(n - 1n);
          add(n);
          add(n + 1n);
        }
      }
      for (const value of candidates) {
        const key = `${entry.id}:${binding.name}:${value}`;
        if (seen.has(key)) continue;
        const typed = scalarToTyped(binding.type, value);
        if (!typed.ok) continue;
        seen.add(key);
        cases.push({ id: `${binding.name}-${value.replace('-', 'neg')}`.slice(0, 40), values: { [binding.name]: value } });
        if (cases.length >= SUITE_LIMITS.cases) return cases;
      }
    }
  }
  return cases;
}
