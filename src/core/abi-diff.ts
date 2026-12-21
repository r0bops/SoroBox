// Browser-safe deep ABI comparison with recursion guards. An ABI match never
// claims behavior is unchanged.

import type {
  PlaygroundConstructor,
  PlaygroundField,
  PlaygroundFunction,
  PlaygroundTypeDefinition,
  TypeNode,
} from './playground-types.js';

export interface AbiShape {
  functions: PlaygroundFunction[];
  constructor: PlaygroundConstructor;
  types: PlaygroundTypeDefinition[];
}

export type AbiChangeKind = 'identical' | 'additive' | 'breaking' | 'unknown';

export interface AbiChange {
  kind: AbiChangeKind;
  path: string;
  summary: string;
  before?: string;
  after?: string;
  category:
    | 'constructor'
    | 'function'
    | 'parameter'
    | 'return'
    | 'type'
    | 'field'
    | 'case'
    | 'binding'
    | 'unsupported';
}

export interface AbiDiffResult {
  classification: Exclude<AbiChangeKind, 'identical'> | 'identical';
  changes: AbiChange[];
  counts: Record<AbiChangeKind, number>;
  behaviorGuarantee: 'none';
  note: string;
  affectedSteps?: Array<{ stepId: string; fn: string; reason: string }>;
}

const MAX_DEPTH = 24;

function nodeDisplay(node: TypeNode): string {
  switch (node.kind) {
    case 'primitive':
      return node.name;
    case 'void':
      return 'void';
    case 'bytes_n':
      return `BytesN<${node.n}>`;
    case 'vec':
      return `Vec<${nodeDisplay(node.element)}>`;
    case 'map':
      return `Map<${nodeDisplay(node.key)}, ${nodeDisplay(node.value)}>`;
    case 'option':
      return `Option<${nodeDisplay(node.value)}>`;
    case 'result':
      return `Result<${nodeDisplay(node.ok)}, ${nodeDisplay(node.error)}>`;
    case 'tuple':
      return `(${node.items.map(nodeDisplay).join(', ')})`;
    case 'udt':
      return node.name;
    case 'builtin':
      return node.name;
  }
}

function typeLabel(info: { display?: string; node?: TypeNode } | undefined): string {
  if (!info) return 'unknown';
  if (info.display) return info.display;
  return info.node ? nodeDisplay(info.node) : 'unknown';
}

function fieldLabel(field: PlaygroundField): string {
  return `${field.type} ${field.name}`;
}

interface CompareContext {
  a: AbiShape;
  b: AbiShape;
  changes: AbiChange[];
  visited: Set<string>;
  depth: number;
}

function push(ctx: CompareContext, change: AbiChange) {
  ctx.changes.push(change);
}

function compareTypesByName(
  ctx: CompareContext,
  aName: string,
  bName: string,
  path: string,
  depth: number,
) {
  if (depth > MAX_DEPTH) {
    push(ctx, {
      kind: 'unknown',
      path,
      summary: `Type comparison exceeded the safe depth at ${aName} → ${bName}.`,
      category: 'unsupported',
    });
    return;
  }
  const key = `${aName}→${bName}`;
  if (ctx.visited.has(key)) return;
  ctx.visited.add(key);
  const a = ctx.a.types.find((item) => item.name === aName);
  const b = ctx.b.types.find((item) => item.name === bName);
  if (!a || !b) {
    push(ctx, {
      kind: 'unknown',
      path,
      summary: `Nested type ${aName} → ${bName} could not be fully resolved.`,
      before: aName,
      after: bName,
      category: 'unsupported',
    });
    return;
  }
  if (a.kind !== b.kind) {
    push(ctx, {
      kind: 'breaking',
      path,
      summary: `Type ${aName} changed from ${a.kind} to ${b.kind}.`,
      before: a.kind,
      after: b.kind,
      category: 'type',
    });
    return;
  }
  if (a.kind === 'error_enum') {
    const aNames = new Set(a.cases.map((item) => item.name));
    const bNames = new Set(b.cases.map((item) => item.name));
    for (const item of a.cases) {
      if (!bNames.has(item.name)) {
        push(ctx, {
          kind: 'breaking',
          path: `${path}.cases.${item.name}`,
          summary: `Error case ${item.name} removed from ${aName}.`,
          category: 'case',
        });
      } else {
        const next = b.cases.find((candidate) => candidate.name === item.name)!;
        if ((item.value ?? 0) !== (next.value ?? 0)) {
          push(ctx, {
            kind: 'breaking',
            path: `${path}.cases.${item.name}`,
            summary: `Error code for ${item.name} changed from ${item.value ?? 0} to ${next.value ?? 0}.`,
            before: String(item.value ?? 0),
            after: String(next.value ?? 0),
            category: 'case',
          });
        }
      }
    }
    for (const item of b.cases)
      if (!aNames.has(item.name)) {
        push(ctx, {
          kind: 'additive',
          path: `${path}.cases.${item.name}`,
          summary: `Error case ${item.name} added to ${aName}.`,
          category: 'case',
        });
      }
    // Field metadata (docs) is not semantic; names/values were compared.
  } else {
    // Struct/union/enum: field order and names bind positional encoding.
    if (a.fields.length !== b.fields.length) {
      const added = b.fields.filter((item) => !a.fields.some((left) => left.name === item.name));
      const removed = a.fields.filter((item) => !b.fields.some((right) => right.name === item.name));
      if (added.length && !removed.length && added.every((item) => a.fields.indexOf(item as unknown as PlaygroundField) < 0))
        push(ctx, {
          kind: 'breaking',
          path: `${path}.fields`,
          summary: `Type ${aName} added field(s) ${added.map((item) => item.name).join(', ')}; existing positional bindings change.`,
          before: String(a.fields.length),
          after: String(b.fields.length),
          category: 'field',
        });
      else
        push(ctx, {
          kind: 'breaking',
          path: `${path}.fields`,
          summary: `Type ${aName} field list changed.`,
          before: a.fields.map(fieldLabel).join(', '),
          after: b.fields.map(fieldLabel).join(', '),
          category: 'field',
        });
    }
    const max = Math.max(a.fields.length, b.fields.length);
    for (let i = 0; i < max; i++) {
      const left = a.fields[i];
      const right = b.fields[i];
      const fieldPath = `${path}.${left?.name ?? right?.name ?? `field${i}`}`;
      if (!left || !right) continue;
      if (left.name !== right.name)
        push(ctx, {
          kind: 'breaking',
          path: `${fieldPath}.name`,
          summary: `Field ${i} of ${aName} renamed ${left.name} → ${right.name}. Name bindings change.`,
          before: left.name,
          after: right.name,
          category: 'binding',
        });
      compareTypeNodes(ctx, left.typeNode, right.typeNode, left.type, right.type, fieldPath, depth + 1);
    }
    if (a.kind === 'enum' || a.kind === 'union') {
      const aCases = new Set(a.cases.map((item) => item.name));
      const bCases = new Set(b.cases.map((item) => item.name));
      for (const item of a.cases)
        if (!bCases.has(item.name))
          push(ctx, {
            kind: 'breaking',
            path: `${path}.case.${item.name}`,
            summary: `${a.kind} ${aName} removed case ${item.name}.`,
            category: 'case',
          });
      for (const item of b.cases)
        if (!aCases.has(item.name))
          push(ctx, {
            kind: a.kind === 'enum' ? 'additive' : 'breaking',
            path: `${path}.case.${item.name}`,
            summary: `${a.kind} ${aName} added case ${item.name}.`,
            category: 'case',
          });
    }
  }
  // Stable signature (excludes docs by construction in normalized spec).
  if (a.signature !== b.signature && !ctx.changes.some((item) => item.path.startsWith(path)))
    push(ctx, {
      kind: 'unknown',
      path: `${path}.signature`,
      summary: `Type ${aName} signature changed without a resolved field-level difference.`,
      before: a.signature,
      after: b.signature,
      category: 'binding',
    });
}

function compareTypeNodes(
  ctx: CompareContext,
  a: TypeNode | undefined,
  b: TypeNode | undefined,
  aDisplay: string,
  bDisplay: string,
  path: string,
  depth: number,
) {
  if (depth > MAX_DEPTH) {
    push(ctx, { kind: 'unknown', path, summary: 'Type nesting exceeded the comparison depth.', category: 'unsupported' });
    return;
  }
  if (!a || !b) {
    if (aDisplay === bDisplay) return;
    push(ctx, {
      kind: 'unknown',
      path,
      summary: `Type shape unavailable for ${aDisplay} → ${bDisplay}; compare through the saved ABI spec.`,
      before: aDisplay,
      after: bDisplay,
      category: 'unsupported',
    });
    return;
  }
  if (a.kind !== b.kind) {
    // Equivalent primitive display forms (for example aliases) still break encoding.
    push(ctx, {
      kind: 'breaking',
      path,
      summary: `Type changed from ${aDisplay} (${a.kind}) to ${bDisplay} (${b.kind}).`,
      before: aDisplay,
      after: bDisplay,
      category: 'parameter',
    });
    return;
  }
  switch (a.kind) {
    case 'primitive':
    case 'builtin': {
      const aNamed = a as { name: string };
      const bNamed = b as { name: string };
      if (a.kind === 'primitive' && b.kind === 'primitive' && aNamed.name !== bNamed.name)
        push(ctx, { kind: 'breaking', path, summary: `Primitive changed ${aNamed.name} → ${bNamed.name}.`, before: aNamed.name, after: bNamed.name, category: 'parameter' });
      if (a.kind === 'builtin' && b.kind === 'builtin' && aNamed.name !== bNamed.name)
        push(ctx, { kind: 'breaking', path, summary: `Builtin changed ${aNamed.name} → ${bNamed.name}.`, before: aNamed.name, after: bNamed.name, category: 'parameter' });
      break;
    }
    case 'void':
      break;
    case 'bytes_n':
      if (a.n !== (b as Extract<TypeNode, { kind: 'bytes_n' }>).n)
        push(ctx, {
          kind: 'breaking',
          path,
          summary: `Fixed byte width changed ${a.n} → ${(b as Extract<TypeNode, { kind: 'bytes_n' }>).n}.`,
          before: String(a.n),
          after: String((b as Extract<TypeNode, { kind: 'bytes_n' }>).n),
          category: 'parameter',
        });
      break;
    case 'vec':
      compareTypeNodes(ctx, a.element, (b as Extract<TypeNode, { kind: 'vec' }>).element, nodeDisplay(a.element), nodeDisplay((b as Extract<TypeNode, { kind: 'vec' }>).element), `${path}[]`, depth + 1);
      break;
    case 'option':
      compareTypeNodes(ctx, a.value, (b as Extract<TypeNode, { kind: 'option' }>).value, nodeDisplay(a.value), nodeDisplay((b as Extract<TypeNode, { kind: 'option' }>).value), `${path}.option`, depth + 1);
      break;
    case 'map': {
      const other = b as Extract<TypeNode, { kind: 'map' }>;
      compareTypeNodes(ctx, a.key, other.key, nodeDisplay(a.key), nodeDisplay(other.key), `${path}.key`, depth + 1);
      compareTypeNodes(ctx, a.value, other.value, nodeDisplay(a.value), nodeDisplay(other.value), `${path}.value`, depth + 1);
      break;
    }
    case 'result': {
      const other = b as Extract<TypeNode, { kind: 'result' }>;
      compareTypeNodes(ctx, a.ok, other.ok, nodeDisplay(a.ok), nodeDisplay(other.ok), `${path}.ok`, depth + 1);
      compareTypeNodes(ctx, a.error, other.error, nodeDisplay(a.error), nodeDisplay(other.error), `${path}.error`, depth + 1);
      break;
    }
    case 'tuple': {
      const other = b as Extract<TypeNode, { kind: 'tuple' }>;
      if (a.items.length !== other.items.length)
        push(ctx, {
          kind: 'breaking',
          path,
          summary: `Tuple arity changed ${a.items.length} → ${other.items.length}.`,
          before: String(a.items.length),
          after: String(other.items.length),
          category: 'parameter',
        });
      for (let i = 0; i < Math.min(a.items.length, other.items.length); i++)
        compareTypeNodes(ctx, a.items[i], other.items[i], nodeDisplay(a.items[i]!), nodeDisplay(other.items[i]!), `${path}.${i}`, depth + 1);
      break;
    }
    case 'udt': {
      const other = b as Extract<TypeNode, { kind: 'udt' }>;
      if (a.name !== other.name) {
        // Compare by structure, but record the renaming as a binding change.
        compareTypesByName(ctx, a.name, other.name, `${path}.${other.name}`, depth + 1);
        const hasBreaking = ctx.changes.some((change) => change.path.startsWith(`${path}.${other.name}`) && change.kind === 'breaking');
        if (!hasBreaking)
          push(ctx, {
            kind: 'breaking',
            path,
            summary: `User-defined type renamed ${a.name} → ${other.name}; saved bindings reference the old name.`,
            before: a.name,
            after: other.name,
            category: 'binding',
          });
      } else compareTypesByName(ctx, a.name, a.name, `${path}.${a.name}`, depth + 1);
      break;
    }
  }
}

/** Deeply compare two inspected ABI shapes. */
export function compareAbi(a: AbiShape, b: AbiShape, scenario?: { steps: Array<{ id: string; fn: string }> }): AbiDiffResult {
  const ctx: CompareContext = { a, b, changes: [], visited: new Set(), depth: 0 };

  // Constructor
  const ca = a.constructor;
  const cb = b.constructor;
  if (!ca?.present && cb?.present)
    push(ctx, {
      kind: 'breaking',
      path: 'constructor',
      summary: `Constructor added with ${cb.inputs.length} parameter(s).`,
      category: 'constructor',
    });
  else if (ca?.present && !cb?.present)
    push(ctx, {
      kind: 'breaking',
      path: 'constructor',
      summary: 'Constructor was removed.',
      category: 'constructor',
    });
  else if (ca?.present && cb?.present) {
    if (ca.inputs.length !== cb.inputs.length)
      push(ctx, {
        kind: 'breaking',
        path: 'constructor.inputs',
        summary: `Constructor parameter count changed ${ca.inputs.length} → ${cb.inputs.length}.`,
        before: String(ca.inputs.length),
        after: String(cb.inputs.length),
        category: 'constructor',
      });
    for (let i = 0; i < Math.max(ca.inputs.length, cb.inputs.length); i++) {
      const left = ca.inputs[i];
      const right = cb.inputs[i];
      if (!left || !right) continue;
      if (left.name !== right.name)
        push(ctx, {
          kind: 'breaking',
          path: `constructor.inputs[${i}].name`,
          summary: `Constructor parameter ${i} renamed ${left.name} → ${right.name}.`,
          before: left.name,
          after: right.name,
          category: 'constructor',
        });
      compareTypeNodes(ctx, left.type.node, right.type.node, left.type.display, right.type.display, `constructor.inputs[${i}].type`, 1);
    }
  }

  // Functions
  const aFns = new Map(a.functions.map((fn) => [fn.name, fn]));
  const bFns = new Map(b.functions.map((fn) => [fn.name, fn]));
  const affected = new Map<string, string>();

  for (const fn of a.functions) {
    const next = bFns.get(fn.name);
    if (!next) {
      push(ctx, {
        kind: 'breaking',
        path: `functions.${fn.name}`,
        summary: `Function ${fn.name} was removed.`,
        category: 'function',
      });
      affected.set(fn.name, 'Function removed from candidate ABI.');
      continue;
    }
    if (fn.inputs.length !== next.inputs.length) {
      push(ctx, {
        kind: 'breaking',
        path: `functions.${fn.name}.inputs`,
        summary: `Function ${fn.name} parameter count changed ${fn.inputs.length} → ${next.inputs.length}.`,
        before: String(fn.inputs.length),
        after: String(next.inputs.length),
        category: 'parameter',
      });
      affected.set(fn.name, 'Parameter count changed.');
    }
    for (let i = 0; i < Math.max(fn.inputs.length, next.inputs.length); i++) {
      const left = fn.inputs[i];
      const right = next.inputs[i];
      if (!left || !right) continue;
      if (left.name !== right.name) {
        push(ctx, {
          kind: 'breaking',
          path: `functions.${fn.name}.inputs[${i}].name`,
          summary: `Parameter ${i} renamed ${left.name} → ${right.name}; named argument bindings change.`,
          before: left.name,
          after: right.name,
          category: 'binding',
        });
        affected.set(fn.name, `Parameter ${i} renamed.`);
      }
      const before = ctx.changes.length;
      compareTypeNodes(
        ctx,
        left.type.node,
        right.type.node,
        left.type.display,
        right.type.display,
        `functions.${fn.name}.inputs[${i}].type`,
        1,
      );
      if (ctx.changes.length > before) affected.set(fn.name, `Parameter ${i} type changed.`);
    }
    const leftRet = fn.outputs[0];
    const rightRet = next.outputs[0];
    if (Boolean(leftRet) !== Boolean(rightRet)) {
      push(ctx, {
        kind: 'breaking',
        path: `functions.${fn.name}.returns`,
        summary: `Function ${fn.name} return presence changed.`,
        category: 'return',
      });
      affected.set(fn.name, 'Return value presence changed.');
    } else if (leftRet && rightRet) {
      const before = ctx.changes.length;
      compareTypeNodes(
        ctx,
        leftRet.type.node,
        rightRet.type.node,
        leftRet.type.display,
        rightRet.type.display,
        `functions.${fn.name}.returns[0].type`,
        1,
      );
      if (ctx.changes.length > before) affected.set(fn.name, 'Return type changed.');
    }
    if (fn.signature !== next.signature && ctx.changes.length === 0)
      push(ctx, {
        kind: 'unknown',
        path: `functions.${fn.name}.signature`,
        summary: `Function ${fn.name} signature changed without resolved input/output differences.`,
        before: fn.signature,
        after: next.signature,
        category: 'unsupported',
      });
  }
  for (const fn of b.functions)
    if (!aFns.has(fn.name))
      push(ctx, {
        kind: 'additive',
        path: `functions.${fn.name}`,
        summary: `Function ${fn.name} added.`,
        category: 'function',
      });

  // Named types added or compared through referenced UDTs above.
  for (const type of b.types)
    if (!a.types.some((left) => left.name === type.name))
      push(ctx, {
        kind: 'additive',
        path: `types.${type.name}`,
        summary: `Type ${type.name} added.`,
        category: 'type',
      });
  // Types removed are breaking even if no function directly referenced them.
  for (const type of a.types)
    if (!b.types.some((right) => right.name === type.name))
      push(ctx, {
        kind: 'breaking',
        path: `types.${type.name}`,
        summary: `Type ${type.name} removed.`,
        category: 'type',
      });
  // Compare same-named types that may not be reached by current functions.
  for (const type of a.types)
    if (b.types.some((right) => right.name === type.name))
      compareTypesByName(ctx, type.name, type.name, `types.${type.name}`, 1);

  // Multiple field issues are enough; dedupe identical paths/messages.
  const unique = new Map<string, AbiChange>();
  for (const change of ctx.changes) {
    const key = `${change.kind}:${change.path}:${change.summary}`;
    if (!unique.has(key)) unique.set(key, change);
  }
  const changes = [...unique.values()].slice(0, 200);
  const counts: Record<AbiChangeKind, number> = { identical: 0, additive: 0, breaking: 0, unknown: 0 };
  for (const change of changes) counts[change.kind]++;
  const classification: AbiDiffResult['classification'] = counts.breaking
    ? 'breaking'
    : counts.unknown
      ? 'unknown'
      : counts.additive
        ? 'additive'
        : 'identical';
  const affectedSteps = scenario
    ? scenario.steps.flatMap((step) => {
        const reason = affected.get(step.fn);
        return reason ? [{ stepId: step.id, fn: step.fn, reason }] : [];
      })
    : undefined;
  return {
    classification,
    changes,
    counts,
    behaviorGuarantee: 'none',
    note:
      classification === 'identical'
        ? 'ABI interfaces match structurally. This does not guarantee identical runtime behavior.'
        : 'Review affected paths and bindings. An ABI match or additive change gives no guarantee of matching behavior.',
    ...(affectedSteps ? { affectedSteps } : {}),
  };
}

/** Build a safe comparison context from inspected artifact interfaces. */
export function abiShapeOf(artifact: AbiShape): AbiShape {
  return {
    functions: artifact.functions,
    constructor: artifact.constructor,
    types: artifact.types,
  };
}

export function abiFingerprintShape(shape: AbiShape): string {
  // Pure canonical serialization excluding docs and display labels that do not
  // bind encoding. Callers hash the returned text with SHA-256.
  const types = [...shape.types]
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    .map((type) => ({
      name: type.name,
      kind: type.kind,
      fields: type.fields.map((field) => ({ name: field.name, type: field.type, node: field.typeNode ?? null })),
      cases: type.cases.map((item) => ({ name: item.name, value: item.value ?? null })),
    }));
  return JSON.stringify({
    constructor: {
      present: shape.constructor.present,
      inputs: shape.constructor.inputs.map((input) => ({ name: input.name, display: input.type.display, node: input.type.node ?? null })),
    },
    functions: [...shape.functions]
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
      .map((fn) => ({
        name: fn.name,
        inputs: fn.inputs.map((input) => ({ name: input.name, display: input.type.display, node: input.type.node ?? null })),
        outputs: fn.outputs.map((output) => ({ display: output.type.display, node: output.type.node ?? null })),
      })),
    types,
  });
}

export { typeLabel };
