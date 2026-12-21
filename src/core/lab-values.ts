import { Keypair, StrKey, nativeToScVal, scValToNative, xdr } from '@stellar/stellar-sdk';
import { PlaygroundError } from './playground-errors.js';
import {
  typeNodeDisplay,
  parseTypeDisplay,
  encodeTypedValue,
  decodeTypedValue,
  typeMapOf,
  typedStructuralEquals,
  canonicalTyped,
  type ValueContext,
} from './typed-values.js';
import type { Argument, DeploymentPlan, Entry, Environment, Setup, Step, Typed } from './lab-types.js';
import type { PlaygroundArtifact, PlaygroundInput, TypeNode } from './playground-types.js';
import { PLAYGROUND_BACKEND_PROTOCOL } from './playground-types.js';

export const PLACEHOLDER_CONTRACT = StrKey.encodeContract(Buffer.alloc(32, 7));

export function check(ok: unknown, message: string, code = 'INVALID_INPUT'): asserts ok {
  if (!ok)
    throw new PlaygroundError(
      code,
      code === 'CONFLICT' ? 409 : 422,
      message,
      'Review the inputs and refresh the session before retrying.',
    );
}

export function label(name: unknown) {
  check(
    typeof name === 'string' && name.trim() && name.length <= 64 && !/[\x00-\x1f]|S[A-Z2-7]{55}/.test(name),
    'Enter a name of 1–64 characters without keys or control characters.',
  );
  return name.trim();
}

export function aliasLabel(name: unknown): string {
  check(
    typeof name === 'string' && /^[a-zA-Z0-9_-]{1,32}$/.test(name.trim()),
    'Choose a deployment alias of 1–32 letters, digits, hyphens or underscores.',
  );
  return name.trim();
}

export function stroops(xlm: string) {
  check(
    typeof xlm === 'string' && /^(0|[1-9]\d{0,11})(\.\d{1,7})?$/.test(xlm),
    'Enter native XLM with up to seven decimal places.',
  );
  const [whole, fraction = ''] = xlm.split('.');
  const n = BigInt(whole!) * 10000000n + BigInt(fraction.padEnd(7, '0'));
  check(n > 0n && n < 2n ** 63n, 'Choose a positive native balance within the signed 64-bit limit.');
  return n.toString();
}

export function environment(id: string, data: Environment, old?: Environment): Environment {
  check(
    Array.isArray(data?.actors) && data.actors.length > 0 && data.actors.length <= 10,
    'Choose 1–10 private actors.',
  );
  const actors = data.actors.map((actor) => {
    const name = label(actor?.name);
    stroops(actor.xlm);
    const existing = old?.actors.find((a) => a.name === name);
    const role =
      typeof actor.role === 'string' && actor.role.trim()
        ? actor.role
            .replace(/[\x00-\x1f\x7f]/g, ' ')
            .trim()
            .slice(0, 64)
        : undefined;
    return {
      name,
      xlm: actor.xlm,
      address: existing?.address ?? Keypair.random().publicKey(),
      ...(role ? { role } : {}),
    };
  });
  check(new Set(actors.map((a) => a.name)).size === actors.length, 'Actor names must be unique.');
  check(data.signed === undefined || typeof data.signed === 'boolean', 'Choose a valid authorization mode.');
  check(data.cosigned === undefined || (typeof data.cosigned === 'boolean' && (!data.cosigned || data.signed)),
    'Two signatures require a signed environment.');
  if (data.recipe !== undefined) {
    const r = data.recipe;
    check(r?.version === 1 && Array.isArray(r.deployments) && r.deployments.length > 0 && r.deployments.length <= 16 &&
      Array.isArray(r.initialSteps) && r.initialSteps.length <= 50 && Buffer.byteLength(JSON.stringify(r)) <= 128 * 1024 &&
      !/S[A-Z2-7]{55}/.test(JSON.stringify(r)), 'Choose a valid v1 environment plan with 1–16 deployments and up to 50 startup steps. Never include secret keys.');
    check(Object.keys(r).every(k => ['version','deployments','installations','faults','initialSteps','oracle'].includes(k)),
      'Unexpected recipe field.');
    if(r.oracle)check(typeof r.oracle.contract==='string' && StrKey.isValidContract(r.oracle.contract) &&
      Number.isSafeInteger(r.oracle.ledger) && r.oracle.ledger>0 && /^\d{1,39}$/.test(r.oracle.price) &&
      /^\d{1,20}$/.test(r.oracle.timestamp), 'Invalid oracle provenance.');
  }
  let signerPolicy: Environment['signerPolicy'];
  if (data.signerPolicy !== undefined) {
    const policy = data.signerPolicy;
    check(data.signed && !data.cosigned && policy && Array.isArray(policy.cosigners) &&
      policy.cosigners.length >= 1 && policy.cosigners.length <= 4,
      'Weighted signing requires verified signatures and one to four separate cosigners.');
    const weight = (value: number) => {
      check(Number.isInteger(value) && value >= 1 && value <= 255, 'Signer weights and threshold must be integers from 1 to 255.');
      return value;
    };
    const sourceWeight = weight(policy.sourceWeight);
    const threshold = weight(policy.threshold);
    const names = new Set(actors.map(a=>a.name));
    const cosigners = policy.cosigners.map(c => {
      const name = label(c?.name);
      check(!names.has(name), 'Each cosigner needs a distinct name, separate from the actors.');
      names.add(name);
      return {name,weight:weight(c.weight)};
    });
    check(threshold > sourceWeight && threshold <= sourceWeight + cosigners.reduce((n,c)=> n+c.weight,0),
      'Choose a threshold above the source weight and within the total signing weight.');
    signerPolicy = { sourceWeight, threshold, cosigners };
  }
  return { id, name: label(data.name), actors, ...(data.recipe ? {recipe:structuredClone(data.recipe)}:{}), ...(signerPolicy ? { signerPolicy } : {}), ...(data.signed ? { signed: true } : {}),
    ...(data.cosigned ? { cosigned: true } : {}) };
}

export function typeContext(artifact: PlaygroundArtifact, extra: Partial<ValueContext> = {}): ValueContext {
  return {
    types: typeMapOf(artifact.types),
    allowContext: artifact.requiredProtocol >= 23 && artifact.requiredProtocol <= PLAYGROUND_BACKEND_PROTOCOL,
    ...extra,
  };
}

export function inputNode(input: PlaygroundInput): TypeNode {
  if (input.type.node) return input.type.node;
  return parseTypeDisplay(input.type.display, { types: new Map() });
}

export function resultValueNode(fn: {
  outputs: Array<{ type: { display: string; node?: TypeNode } }>;
}): TypeNode {
  const output = fn.outputs[0];
  if (!output) return { kind: 'void' };
  const node = output.type.node ?? parseTypeDisplay(output.type.display, { types: new Map() });
  return node.kind === 'result' ? node.ok : node;
}

export function encode(arg: Typed, type: string): xdr.ScVal {
  const node = parseTypeDisplay(type, { types: new Map() });
  return encodeTypedValue(node, arg, { types: new Map() }, type);
}

export function decode(raw: string | null, type: string): Typed | undefined {
  if (!raw) return;
  const node = parseTypeDisplay(type, { types: new Map() });
  const sc = xdr.ScVal.fromXdr(raw, 'base64');
  return decodeTypedValue(node, sc, { types: new Map() }, type);
}

export function inputs(args: Typed[], spec: PlaygroundInput[], artifact?: PlaygroundArtifact): xdr.ScVal[] {
  check(Array.isArray(args) && args.length === spec.length, 'Incorrect number of arguments.');
  if (!artifact) {
    return args.map((arg, i) => encode(arg, spec[i]!.type.display));
  }
  const ctx = typeContext(artifact);
  return args.map((arg, i) => {
    const node = inputNode(spec[i]!);
    return encodeTypedValue(node, arg, ctx, spec[i]!.name);
  });
}

export function deploymentPlans(setup: Setup): DeploymentPlan[] {
  if (Array.isArray(setup.deployments) && setup.deployments.length) return setup.deployments;
  if (!setup.artifactId) return [];
  return [
    {
      alias: 'contract',
      artifactId: setup.artifactId,
      file: setup.file ?? 'contract.wasm',
      deployer: setup.deployer ?? '',
      constructorArgs: setup.constructorArgs ?? [],
    },
  ];
}

export function defaultDeploymentAlias(setup: Setup): string {
  return deploymentPlans(setup)[0]?.alias ?? 'contract';
}

function walkReferenceArgs(
  value: unknown,
  onRef: (kind: 'ref' | 'deploymentRef' | 'actorRef', value: string) => void,
): void {
  if (Array.isArray(value)) {
    for (const item of value) walkReferenceArgs(item, onRef);
    return;
  }
  if (typeof value !== 'object' || value === null) return;
  const record = value as Record<string, unknown>;
  for (const key of ['ref', 'deploymentRef', 'actorRef'] as const) {
    if (key in record && typeof record[key] === 'string') {
      onRef(key, record[key] as string);
      return;
    }
  }
  for (const child of Object.values(record)) walkReferenceArgs(child, onRef);
}

export interface ValidatedPlan {
  deployments: Array<DeploymentPlan & { artifact: PlaygroundArtifact }>;
  dependencies: Record<string, string[]>;
  order: string[];
}

export function validateDeploymentPlan(
  setup: Setup,
  getArtifact: (id: string) => PlaygroundArtifact,
): ValidatedPlan {
  const plans = deploymentPlans(setup);
  check(plans.length > 0 && plans.length <= 16, 'Choose 1–16 deployments in this environment.');
  const installs = setup.installations ?? [];
  check(
    Array.isArray(installs) &&
      new Set(installs).size === installs.length &&
      installs.length + plans.length <= 16,
    'Use up to 16 deployments and distinct code installations in total.',
  );
  for (const id of installs) {
    const artifact = getArtifact(id);
    check(
      artifact.storedBytesVerified && artifact.requiredProtocol <= PLAYGROUND_BACKEND_PROTOCOL,
      'Code installation requires a verified compatible artifact.',
    );
  }
  const env = setup.environment;
  check(env && Array.isArray(env.actors) && env.actors.length > 0, 'Save an environment with actors first.');
  const actorNames = new Set(env.actors.map((actor) => actor.name));
  check(actorNames.size === env.actors.length, 'Environment actor names must be unique.');
  const aliases = new Set<string>();
  const aliasList = plans.map((plan) => aliasLabel(plan.alias));
  check(new Set(aliasList).size === aliasList.length, 'Deployment aliases must be unique.');
  const aliasSet = new Set(aliasList);
  for (const alias of aliasList) {
    check(!actorNames.has(alias), `Deployment alias "${alias}" collides with an actor name.`);
  }
  const order = aliasList;
  const dependencies: Record<string, string[]> = {};
  const normalized: Array<DeploymentPlan & { artifact: PlaygroundArtifact }> = [];
  for (const rawPlan of plans) {
    const alias = aliasLabel(rawPlan.alias);
    check(!aliases.has(alias), 'Deployment aliases must be unique.');
    aliases.add(alias);
    check(actorNames.has(rawPlan.deployer), `Choose an environment actor as deployer for ${alias}.`);
    let artifact: PlaygroundArtifact;
    try {
      artifact = getArtifact(rawPlan.artifactId);
    } catch {
      throw new PlaygroundError(
        'INVALID_INPUT',
        422,
        `Missing uploaded contract for deployment ${alias}.`,
        'Upload the WASM artifact before saving the plan.',
      );
    }
    check(
      artifact.storedBytesVerified &&
        artifact.deployment.ready &&
        artifact.requiredProtocol <= PLAYGROUND_BACKEND_PROTOCOL,
      `Deployment ${alias} is not deployable: ${artifact.deployment.reason ?? 'check integrity, protocol and constructor.'}`,
    );
    const deps = new Set<string>();
    for (const dep of rawPlan.dependsOn ?? []) {
      check(typeof dep === 'string' && dep.length > 0, `Invalid dependency on ${alias}.`);
      deps.add(dep);
    }
    rawPlan.constructorArgs.forEach((raw, index) => {
      walkReferenceArgs(raw, (kind, value) => {
        if (kind === 'ref') {
          throw new PlaygroundError(
            'INVALID_INPUT',
            422,
            `Constructor argument ${index} for ${alias} cannot reference a scenario step.`,
            'Use an actor or earlier deployment address instead.',
          );
        }
        if (kind === 'actorRef') {
          check(actorNames.has(value), `Missing actor "${value}" referenced by ${alias}.`);
        } else if (kind === 'deploymentRef') {
          check(aliasSet.has(value), `Missing dependency deployment "${value}" required by ${alias}.`);
          check(value !== alias, `Deployment ${alias} cannot reference itself.`);
          deps.add(value);
        }
      });
    });
    for (const dep of deps) {
      check(aliasSet.has(dep), `Missing dependency deployment "${dep}" required by ${alias}.`);
      check(dep !== alias, `Deployment ${alias} cannot reference itself.`);
    }
    dependencies[alias] = [...deps];
    // Validate constructor arguments (with placeholder addresses for earlier deployments).
    const ctx = typeContext(artifact, {
      resolveActor: (name) => {
        const actor = env.actors.find((item) => item.name === name);
        check(actor, `Missing actor "${name}".`);
        return actor.address;
      },
      resolveDeployment: (target) => {
        check(aliasSet.has(target), `Missing dependency deployment "${target}".`);
        check(target !== alias, `Deployment ${alias} cannot reference itself.`);
        check(
          order.indexOf(target) < order.indexOf(alias),
          `Deployment ${alias} references ${target} before it is deployed.`,
        );
        return PLACEHOLDER_CONTRACT;
      },
    });
    if (rawPlan.testnet !== undefined) {
      check(
        typeof rawPlan.testnet === 'string' &&
          StrKey.isValidContract(rawPlan.testnet) &&
          !rawPlan.constructorArgs.length,
        'Testnet imports require a valid contract address and no constructor arguments.',
      );
      normalized.push({ ...rawPlan, alias, artifact });
      continue;
    }
    if (artifact.constructor.inputs.length !== (rawPlan.constructorArgs ?? []).length) {
      throw new PlaygroundError(
        'INVALID_INPUT',
        422,
        `Deployment ${alias} needs ${artifact.constructor.inputs.length} constructor argument(s).`,
        'Match the uploaded constructor signature.',
      );
    }
    artifact.constructor.inputs.forEach((input, index) => {
      encodeTypedValue(
        inputNode(input),
        rawPlan.constructorArgs[index],
        ctx,
        `${alias}.constructor.${input.name}`,
      );
    });
    normalized.push({ ...rawPlan, alias, artifact });
  }
  // Detect dependency cycles before order validation.
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const stack: string[] = [];
  const visit = (alias: string): void => {
    if (visited.has(alias)) return;
    if (visiting.has(alias)) {
      const start = stack.indexOf(alias);
      throw new PlaygroundError(
        'INVALID_INPUT',
        422,
        `Dependency cycle detected: ${[...stack.slice(start), alias].join(' → ')}.`,
        'Reorder deployments or use staged initialization; predicted contract IDs are never invented.',
      );
    }
    visiting.add(alias);
    stack.push(alias);
    for (const dep of dependencies[alias] ?? []) visit(dep);
    stack.pop();
    visiting.delete(alias);
    visited.add(alias);
  };
  for (const alias of order) visit(alias);
  for (let i = 0; i < order.length; i += 1) {
    const alias = order[i]!;
    for (const dep of dependencies[alias] ?? []) {
      if (order.indexOf(dep) > i) {
        throw new PlaygroundError(
          'INVALID_INPUT',
          422,
          `Dependency order error: ${alias} references ${dep}, which is deployed later.`,
          'Deploy dependencies before dependents or declare a staged initialization.',
        );
      }
    }
  }
  return { deployments: normalized, dependencies, order };
}

export function placeholderTyped(nodeRaw: TypeNode, ctx: ValueContext, depth = 0): Typed {
  if (depth > 12)
    throw new PlaygroundError(
      'INVALID_INPUT',
      422,
      'Type nesting too deep for placeholder.',
      'Use a simpler type.',
    );
  const node = nodeRaw;
  const display = typeNodeDisplay(node);
  switch (node.kind) {
    case 'primitive':
      switch (node.name) {
        case 'bool':
          return { type: 'bool', value: false };
        case 'muxed_address':
        case 'address':
          return { type: node.name, value: Keypair.random().publicKey() };
        case 'symbol':
          return { type: 'symbol', value: 'value' };
        case 'string':
          return { type: 'string', value: '' };
        case 'bytes':
          return { type: 'bytes', value: '' };
        case 'val':
          return { type: 'val', value: { type: 'i32', value: '0' } };
        case 'error':
          throw new PlaygroundError(
            'INVALID_INPUT',
            422,
            'Cannot create a placeholder host error.',
            'Use a valid expected error value.',
          );
        default:
          return { type: node.name, value: '0' };
      }
    case 'void':
      return { type: 'void', value: 'void' };
    case 'bytes_n':
      return { type: display, value: '00'.repeat(node.n) };
    case 'vec':
      return { type: display, value: [] };
    case 'map':
      return { type: display, value: [] };
    case 'option':
      return { type: display, value: { present: false } };
    case 'tuple':
      return { type: display, value: node.items.map((item) => placeholderTyped(item, ctx, depth + 1)) };
    case 'result':
      return { type: typeNodeDisplay(node.ok), value: placeholderTyped(node.ok, ctx, depth + 1).value };
    case 'builtin':
      throw new PlaygroundError(
        'INVALID_INPUT',
        422,
        'Context is a built-in auth type.',
        'Use a supported input type.',
      );
    case 'udt': {
      const def = ctx.types.get(node.name);
      if (!def)
        throw new PlaygroundError(
          'INVALID_INPUT',
          422,
          `Unknown type ${node.name}.`,
          'Refresh the uploaded interface.',
        );
      if (def.kind === 'struct') {
        const value: Record<string, Typed> = {};
        for (const field of def.fields) {
          const fieldNode = field.typeNode ?? parseTypeDisplay(field.type, ctx);
          value[field.name] = placeholderTyped(fieldNode, ctx, depth + 1);
        }
        return { type: def.name, value };
      }
      if (def.kind === 'enum') return { type: def.name, value: def.cases[0]?.name ?? '' };
      if (def.kind === 'error_enum') return { type: def.name, value: def.cases[0]?.name ?? '' };
      const field = def.fields[0];
      if (!field) return { type: def.name, value: { case: '', values: [] } };
      const caseNode = field.typeNode ?? parseTypeDisplay(field.type, ctx);
      if (caseNode.kind === 'void') return { type: def.name, value: { case: field.name, values: [] } };
      if (caseNode.kind === 'tuple') {
        return {
          type: def.name,
          value: {
            case: field.name,
            values: caseNode.items.map((item) => placeholderTyped(item, ctx, depth + 1)),
          },
        };
      }
      return { type: def.name, value: { case: field.name, values: [] } };
    }
  }
}

function nodesEquivalent(
  a: TypeNode,
  ctxA: ValueContext,
  b: TypeNode,
  ctxB: ValueContext,
  seen: Set<string>,
): boolean {
  const aBuiltin =
    (a.kind === 'builtin' && a.name === 'Context') ||
    (a.kind === 'udt' && a.name === 'Context' && !!ctxA.allowContext);
  const bBuiltin =
    (b.kind === 'builtin' && b.name === 'Context') ||
    (b.kind === 'udt' && b.name === 'Context' && !!ctxB.allowContext);
  if (aBuiltin || bBuiltin) return aBuiltin && bBuiltin;
  if (a.kind === 'udt' || b.kind === 'udt') {
    if (a.kind !== 'udt' || b.kind !== 'udt') return false;
    const pair = `${a.name}::${b.name}`;
    if (seen.has(pair)) return true;
    seen.add(pair);
    const defA = ctxA.types.get(a.name);
    const defB = ctxB.types.get(b.name);
    if (!defA || !defB || defA.kind !== defB.kind) return false;
    if (defA.kind === 'enum' || defA.kind === 'error_enum') {
      if (defB.kind !== defA.kind || defA.cases.length !== defB.cases.length) return false;
      return defA.cases.every((item, index) => {
        const other = defB.cases[index];
        return !!other && item.name === other.name && (item.value ?? index) === (other.value ?? index);
      });
    }
    if (defA.kind === 'union' && defB.kind === 'union') {
      if (defA.fields.length !== defB.fields.length) return false;
      return defA.fields.every((field, index) => {
        const other = defB.fields[index];
        if (!other || field.name !== other.name) return false;
        const nodeA = field.typeNode ?? parseTypeDisplay(field.type, ctxA);
        const nodeB = other.typeNode ?? parseTypeDisplay(other.type, ctxB);
        return nodesEquivalent(nodeA, ctxA, nodeB, ctxB, seen);
      });
    }
    if (defA.kind === 'struct' && defB.kind === 'struct') {
      if (defA.fields.length !== defB.fields.length) return false;
      return defA.fields.every((field, index) => {
        const other = defB.fields[index];
        if (!other || field.name !== other.name) return false;
        const nodeA = field.typeNode ?? parseTypeDisplay(field.type, ctxA);
        const nodeB = other.typeNode ?? parseTypeDisplay(other.type, ctxB);
        return nodesEquivalent(nodeA, ctxA, nodeB, ctxB, seen);
      });
    }
    return false;
  }
  if (a.kind !== b.kind) return false;
  switch (a.kind) {
    case 'primitive':
      return a.name === (b as typeof a).name;
    case 'void':
      return true;
    case 'builtin':
      return b.kind === 'builtin' && a.name === b.name;
    case 'bytes_n':
      return a.n === (b as typeof a).n;
    case 'vec':
      return nodesEquivalent(a.element, ctxA, (b as typeof a).element, ctxB, seen);
    case 'map':
      return (
        nodesEquivalent(a.key, ctxA, (b as typeof a).key, ctxB, seen) &&
        nodesEquivalent(a.value, ctxA, (b as typeof a).value, ctxB, seen)
      );
    case 'option':
      return nodesEquivalent(a.value, ctxA, (b as typeof a).value, ctxB, seen);
    case 'result':
      return (
        nodesEquivalent(a.ok, ctxA, (b as typeof a).ok, ctxB, seen) &&
        nodesEquivalent(a.error, ctxA, (b as typeof a).error, ctxB, seen)
      );
    case 'tuple': {
      const other = b as typeof a;
      return (
        a.items.length === other.items.length &&
        a.items.every((item, i) => nodesEquivalent(item, ctxA, other.items[i]!, ctxB, seen))
      );
    }
    default:
      return false;
  }
}

export function typesCompatible(
  expected: TypeNode,
  expectedArtifact: PlaygroundArtifact,
  source: TypeNode,
  sourceArtifact: PlaygroundArtifact,
): boolean {
  return nodesEquivalent(
    expected,
    typeContext(expectedArtifact),
    source,
    typeContext(sourceArtifact),
    new Set(),
  );
}

export interface PriorInfo {
  artifact: PlaygroundArtifact;
  node: TypeNode;
  failed?: boolean;
}

// A scenario can express an expiration relative to its own fresh ledger.
export function atLedger(arg: Argument, ledger?: number): Argument {
  if (
    !arg ||
    typeof arg !== 'object' ||
    !('type' in arg) ||
    arg.type !== 'u32' ||
    typeof arg.value !== 'object' ||
    !arg.value ||
    !('ledgerPlus' in arg.value)
  )
    return arg;
  const offset = arg.value.ledgerPlus;
  check(
    typeof offset === 'number' &&
      Number.isSafeInteger(offset) &&
      offset > 0 &&
      Object.keys(arg.value).length === 1 &&
      ledger !== undefined,
    'Choose a positive ledger offset.',
  );
  return { type: 'u32', value: String(ledger + offset) };
}

import { DIGEST as WALLET_DIGEST } from './example-catalog.js';

export function validateStep(
  step: Step,
  setup: Setup,
  getArtifact: (id: string) => PlaygroundArtifact,
  prior: Map<string, PriorInfo>,
): TypeNode {
  check(
    step && typeof step.id === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(step.id) && !prior.has(step.id),
    'Use a unique step ID.',
  );
  check(typeof step.fn === 'string' && (step.deployment === undefined || typeof step.deployment === 'string'), 'Invalid call target.');
  check(['simulate', 'apply', 'read', 'assert'].includes(step.kind), 'Unsupported operation.');
  check(
    setup.environment.actors.some((a) => a.name === step.actor),
    'Choose a private actor in this environment.',
  );
  const plans = deploymentPlans(setup);
  const targetAlias = step.deployment ?? plans[0]?.alias;
  const plan = plans.find((item) => item.alias === targetAlias);
  check(plan, `Deployment "${targetAlias ?? ''}" is not part of this setup.`);
  const artifact = getArtifact(plan.artifactId);
  const fn = artifact.functions.find((f) => f.name === step.fn);
  check(
    fn?.callable,
    `Function ${step.fn} is missing or unsupported${fn?.unsupportedReason ? ': ' + fn.unsupportedReason : '.'}`,
  );
  check(Array.isArray(step.args) && step.args.length === fn.inputs.length, 'Wrong argument count.');
  const ctx = typeContext(artifact, {
    resolveActor: (name) => {
      const actor = setup.environment.actors.find((item) => item.name === name);
      check(actor, `Missing actor "${name}".`);
      return actor.address;
    },
    resolveDeployment: (ref) => {
      const target = plans.find((item) => item.alias === ref);
      check(target, `Unknown deployment reference "${ref}".`);
      return PLACEHOLDER_CONTRACT;
    },
    resolveRef: (refId, expectedNode, path) => {
      const previous = prior.get(refId);
      check(previous && !previous.failed, 'Choose a previous output of matching type.');
      check(
        typesCompatible(expectedNode, artifact, previous.node, previous.artifact),
        `${path}: previous output type ${typeNodeDisplay(previous.node)} does not match ${typeNodeDisplay(expectedNode)}.`,
      );
      return placeholderTyped(expectedNode, ctx);
    },
  });
  step.args.forEach((arg, index) => {
    const input = fn.inputs[index]!;
    encodeTypedValue(inputNode(input), atLedger(arg, 0), ctx, input.name);
  });
  const declaredNode =
    fn.outputs[0]?.type.node ??
    (fn.outputs[0] ? parseTypeDisplay(fn.outputs[0].type.display, ctx) : ({ kind: 'void' } as TypeNode));
  const resultNode = declaredNode.kind === 'result' ? declaredNode.ok : declaredNode;
  if (step.kind === 'assert') {
    check(declaredNode.kind !== 'void', 'Choose an expected value for a non-void function.');
    check(step.expected, 'Choose an expected value.');
    encodeTypedValue(resultNode, step.expected, ctx, 'expected');
    check(
      step.compare === 'eq' ||
        !step.compare ||
        (resultNode.kind === 'primitive' &&
          /^[iu]\d+$/.test(resultNode.name) &&
          ['gt', 'lt', 'gte', 'lte'].includes(step.compare)),
      'Choose a valid comparison for a scalar integer result.',
    );
  }
  check(
    step.expectFailure === undefined || (step.expectFailure === true && step.kind === 'simulate'),
    'Expected rejections require a simulation.',
  );
  if (step.walletAuth !== undefined) {
    const env = setup.environment;
    const wallet = plans.find(item => item.alias === step.walletAuth?.alias);
    const delegates = step.walletAuth?.delegates;
    const from = step.args[0];
    check(env.signed && !env.cosigned && !env.signerPolicy && !step.omitSignature && !step.authActors &&
      wallet && !wallet.testnet && !plan.testnet && artifact.sha256 === WALLET_DIGEST.balances &&
      step.fn === 'transfer' && from && 'deploymentRef' in from && from.deploymentRef === wallet.alias &&
      (wallet.artifactId === 'art_' + WALLET_DIGEST.wallet07e ? delegates === undefined &&
      (step.walletAuth.wrongChallenge === undefined || (step.walletAuth.wrongChallenge === true && step.expectFailure)) :
      step.walletAuth.wrongChallenge === undefined && wallet.artifactId === 'art_' + WALLET_DIGEST.wallet07d && Array.isArray(delegates) &&
      delegates.length > 0 && delegates.length <= 4 && new Set(delegates).size === delegates.length &&
      delegates.every(name => name !== step.actor && env.actors.some(actor => actor.name === name))),
      'Use the signed wallet fixture and a protected transfer with the configured delegates.');
  }
  if (step.authActors !== undefined) {
    const env = setup.environment;
    check(env.signed && !env.cosigned && !env.signerPolicy && !step.omitSignature &&
      Array.isArray(step.authActors) && step.authActors.length <= 4 &&
      new Set(step.authActors).size === step.authActors.length &&
      step.authActors.every(name => name !== step.actor && env.actors.some(actor => actor.name === name)),
      'Choose up to four additional actors in a signed source-only environment.');
  }
  check(
    step.omitSignature === undefined ||
      (step.omitSignature === true &&
        setup.environment.signed &&
        step.kind === 'simulate' &&
        step.expectFailure &&
        step.expectError?.domain === 'authorization'),
    'Omitting a signature requires an expected authorization denial in a signed environment.',
  );
  if (step.expectError) {
    check(
      step.kind === 'simulate' && step.expectFailure === true,
      'Specific expected errors require an expected simulation rejection.',
    );
    check(
      (step.expectError.code === undefined || Number.isInteger(step.expectError.code)) &&
        (step.expectError.domain === undefined ||
          ['contract', 'host', 'authorization', 'any'].includes(step.expectError.domain)),
      'Malformed expected error assertion.',
    );
  }
  prior.set(step.id, {
    artifact,
    node: resultNode,
    ...(step.expectFailure ? { failed: true } : {}),
  });
  return resultNode;
}

export function resolveArgumentWithRefs(
  arg: Argument,
  input: PlaygroundInput,
  artifact: PlaygroundArtifact,
  setup: Setup,
  entries: Entry[],
  deployments: Record<string, { contract: string }>,
): Typed {
  const ctx = typeContext(artifact, {
    resolveActor: (name) => {
      const actor = setup.environment.actors.find((item) => item.name === name);
      check(actor, `Missing actor "${name}".`);
      return actor.address;
    },
    resolveDeployment: (ref) => {
      const plans = deploymentPlans(setup);
      check(
        plans.some((item) => item.alias === ref),
        `Unknown deployment reference "${ref}".`,
      );
      const deployed = deployments[ref];
      check(deployed, `Deployment "${ref}" is not available on this worker.`);
      return deployed.contract;
    },
    resolveRef: (refId) => {
      const entry = entries.find((item) => item.step.id === refId && !item.error && !item.rejected);
      check(entry?.result, 'Previous output unavailable.');
      return entry.result;
    },
  });
  const node = inputNode(input);
  const encoded = encodeTypedValue(node, arg, ctx, input.name);
  return decodeTypedValue(node, encoded, ctx, input.name);
}

export function resolveValueForNode(
  arg: Argument,
  node: TypeNode,
  artifact: PlaygroundArtifact,
  setup: Setup,
  entries: Entry[],
  deployments: Record<string, { contract: string }>,
  path = 'value',
): Typed {
  const ctx = typeContext(artifact, {
    resolveActor: (name) => {
      const actor = setup.environment.actors.find((item) => item.name === name);
      check(actor, `Missing actor "${name}".`);
      return actor.address;
    },
    resolveDeployment: (ref) => {
      const plans = deploymentPlans(setup);
      check(
        plans.some((item) => item.alias === ref),
        `Unknown deployment reference "${ref}".`,
      );
      const deployed = deployments[ref];
      check(deployed, `Deployment "${ref}" is not available on this worker.`);
      return deployed.contract;
    },
    resolveRef: (refId) => {
      const entry = entries.find((item) => item.step.id === refId && !item.error && !item.rejected);
      check(entry?.result, 'Previous output unavailable.');
      return entry.result;
    },
  });
  const encoded = encodeTypedValue(node, arg, ctx, path);
  return decodeTypedValue(node, encoded, ctx, path);
}

export function resolveValue(arg: Argument, entries: Entry[]): Typed {
  if (typeof arg === 'object' && arg !== null && 'ref' in arg) {
    check(typeof arg.ref === 'string', 'Previous output reference is malformed.');
    const prior = entries.find((e) => e.step.id === arg.ref && !e.error && !e.rejected)?.result;
    check(prior, 'Previous output unavailable.');
    return prior;
  }
  check(typeof arg === 'object' && arg !== null && 'type' in arg && 'value' in arg, 'Invalid typed value.');
  return { type: arg.type, value: arg.value };
}

export function matches(value: Typed, expected: Typed, compare: Step['compare']) {
  if (!compare || compare === 'eq') return typedStructuralEquals(value, expected);
  check(
    typeof value.value === 'string' &&
      typeof expected.value === 'string' &&
      /^(0|-?[1-9]\d*)$/.test(value.value) &&
      /^(0|-?[1-9]\d*)$/.test(expected.value),
    'Ordered comparison requires integer values.',
  );
  const a = BigInt(value.value);
  const b = BigInt(expected.value);
  return compare === 'gt' ? a > b : compare === 'lt' ? a < b : compare === 'gte' ? a >= b : a <= b;
}

export function resultMatchesExpected(value: Typed, expected: Typed, compare: Step['compare']): boolean {
  if (!compare || compare === 'eq') {
    if (value.type === expected.type) return canonicalTyped(value) === canonicalTyped(expected);
    // Result<T,E> success decodes as T; accept equivalent display only.
    return canonicalTyped(value) === canonicalTyped(expected);
  }
  return matches(value, expected, compare);
}

export { canonicalTyped, typedStructuralEquals, nativeToScVal, scValToNative };
