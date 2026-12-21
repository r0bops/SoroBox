import { createHash } from 'node:crypto';
import { StrKey, xdr } from '@stellar/stellar-sdk';
import type { Actor, Deployment, LabRun, Setup, Step } from './lab-types.js';
import { check, deploymentPlans } from './lab-values.js';
import { validateOverrideRequest, type OverrideRequest } from './overrides.js';

const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
type Override = NonNullable<Step['override']>;
type Bindings = NonNullable<Override['bindings']>;
type Target = Pick<Deployment, 'alias' | 'contract'>;

// Only rewrite typed address fields. Never replace byte patterns in contract
// programs, serialized application blobs, receipts or untrusted text.
function remapWire(value: unknown, addresses: Map<string, string>, field = ''): void {
  if (value instanceof Uint8Array) {
    if ((field === 'ed25519' || field === 'contractId') && value.length === 32) {
      const contract = field === 'contractId';
      const previous = contract ? StrKey.encodeContract(value) : StrKey.encodeEd25519PublicKey(value);
      const fresh = addresses.get(previous);
      if (fresh) value.set(contract ? StrKey.decodeContract(fresh) : StrKey.decodeEd25519PublicKey(fresh));
    } else if (field === 'bytes' || field === 'str') {
      const blob = Buffer.from(value);
      for (const [previous, fresh] of addresses) {
        if (previous === fresh) continue;
        const bytes = previous.startsWith('G')
          ? StrKey.decodeEd25519PublicKey(previous)
          : StrKey.decodeContract(previous);
        check(
          !blob.includes(Buffer.from(bytes)) && !blob.includes(previous),
          'An address is embedded in opaque storage. Recreate the state using address-typed inputs.',
        );
      }
    }
  } else if (Array.isArray(value) && (field === 'map' || field === 'storage') && value.length > 1) {
    // Soroban maps must stay strictly ordered. A new address may sort on
    // the other side of the other actors. Don't guess composite ordering.
    const keys = value.map((entry) => xdr.ScVal.fromXdrObject(entry.key).toXdr('base64'));
    for (const entry of value) remapWire(entry, addresses);
    const current = value.map((entry) => xdr.ScVal.fromXdrObject(entry.key));
    if (keys.some((k, i) => k !== current[i]!.toXdr('base64'))) {
      check(
        current.every((k) => k.type === 'scvAddress'),
        'A signed address is embedded in a composite map key. Recreate this state from the scenario.',
      );
      const sorted = value
        .map((entry, i) => ({ entry, bytes: Buffer.from(current[i]!.toXdr()) }))
        .sort((a, b) => Buffer.compare(a.bytes, b.bytes));
      check(
        sorted.every((item, i) => !i || !item.bytes.equals(sorted[i - 1]!.bytes)),
        'Rebinding would merge distinct map keys.',
      );
      value.splice(0, value.length, ...sorted.map((item) => item.entry));
    }
  } else if (value && typeof value === 'object') {
    for (const [key, child] of Object.entries(value)) remapWire(child, addresses, key);
  }
}

function ledgerKey(encoded: string, addresses: Map<string, string>) {
  const key = xdr.LedgerKey.fromXdr(encoded, 'base64');
  check(key.toXdr('base64') === encoded, 'Invalid recorded ledger key.');
  const wire = key.toXdrObject();
  remapWire(wire, addresses);
  return xdr.LedgerKey.fromXdrObject(wire);
}

function scVal(encoded: string, addresses: Map<string, string>) {
  const value = xdr.ScVal.fromXdr(encoded, 'base64');
  check(value.toXdr('base64') === encoded, 'Invalid storage XDR.');
  const wire = value.toXdrObject();
  remapWire(wire, addresses);
  return xdr.ScVal.fromXdrObject(wire).toXdr('base64');
}

// Build a derived copy. Imported actor balances and trustlines must come
// from the checkpoint, never from the recipe's initial funding amounts.
export function reboundState(raw: unknown, previous: Actor[], fresh: Actor[]) {
  const actors = new Map(previous.map((actor) => [actor.address, actor.name]));
  const addresses = new Map<string, string>();
  for (const [address, name] of actors) {
    const target = fresh.find((actor) => actor.name === name);
    check(
      target &&
        StrKey.isValidEd25519PublicKey(address) &&
        StrKey.isValidEd25519PublicKey(target.address) &&
        !actors.has(target.address),
      'Restore needs fresh test identities for all signed actors.',
    );
    addresses.set(address, target.address);
  }
  check(
    previous.length > 0 &&
      fresh.length === previous.length &&
      addresses.size === previous.length &&
      new Set(addresses.values()).size === fresh.length,
    'Signed checkpoint identities must be unique.',
  );
  const input = raw as { entries: { key: string; xdr?: string; absent?: boolean }[] };
  check(Array.isArray(input?.entries) && input.entries.length <= 20000, 'Invalid signed checkpoint entries.');
  const keys = new Set<string>();
  const balances = new Map<string, string>();
  const entries = input.entries.map((row) => {
    const key = ledgerKey(row.key, addresses);
    const encoded = key.toXdr('base64');
    check(!keys.has(encoded), 'Rebinding would merge distinct ledger keys.');
    keys.add(encoded);
    if (row.absent) return { ...row, key: encoded };
    check(typeof row.xdr === 'string', 'Signed checkpoint entry has no value.');
    const value = xdr.LedgerEntry.fromXdr(row.xdr, 'base64');
    check(value.toXdr('base64') === row.xdr, 'Invalid checkpoint entry XDR.');
    const wire = value.toXdrObject();
    remapWire(wire, addresses);
    const entry = xdr.LedgerEntry.fromXdrObject(wire);
    if (key.type === 'account') {
      check(
        entry.data.type === 'account' &&
          entry.data.account.accountId.toXdr('base64') === key.account.accountId.toXdr('base64'),
        'Checkpoint account and key disagree.',
      );
      const identity = key.account.accountId;
      if (identity.type === 'publicKeyTypeEd25519')
        balances.set(
          StrKey.encodeEd25519PublicKey(identity.ed25519.value),
          entry.data.account.balance.toString(),
        );
    }
    return { ...row, key: encoded, xdr: entry.toXdr('base64') };
  });
  for (const actor of fresh)
    check(
      balances.has(actor.address),
      'Checkpoint lacks the funded account for ' +
        actor.name +
        '. Refusing to recreate it from initial funding.',
    );
  return { checkpoint: { ...input, entries }, balances, addresses };
}

// Persist only stable names for ordinary targets. Embedded addresses in
// storage XDR need bindings back to the source identities as well.
export function recordOverride(
  request: OverrideRequest,
  run: LabRun,
  deployments: Target[],
  lifetimeKey?: string,
): Step {
  const actors = run.setup.environment.actors;
  const op: Override = { request: structuredClone(request) };
  const target = op.request;
  if (target.kind === 'contract-storage' || target.kind === 'sep41-token') {
    const dep = deployments.find((d) => d.contract === target.contract);
    check(dep, 'Choose an active deployment.');
    target.contract = dep.alias;
  }
  if (target.kind === 'lifetime') {
    check(lifetimeKey, 'Cannot record a lifetime without its full ledger key.');
    op.lifetimeKey = lifetimeKey;
  }
  if (
    (target.kind === 'lifetime' || target.kind === 'contract-storage') &&
    target.liveUntilLedgerSeq !== undefined
  ) {
    check(
      run.clock && run.clock.sequence <= target.liveUntilLedgerSeq,
      'The lifetime must be live at this ledger.',
    );
    op.liveFor = target.liveUntilLedgerSeq - run.clock.sequence;
  }
  if (target.kind === 'contract-storage' || target.kind === 'lifetime' || target.kind === 'sep41-token') {
    const bindings: Bindings = {};
    for (const actor of actors) bindings[actor.address] = { actorRef: actor.name };
    for (const d of deployments) bindings[d.contract] = { deploymentRef: d.alias };
    op.bindings = bindings;
  }
  return {
    id: crypto.randomUUID(),
    kind: 'override',
    actor: run.setup.deployer,
    fn: 'override',
    args: [],
    override: op,
  };
}

export function resolveOverride(
  step: Step,
  setup: Setup,
  active?: Target[],
  sequence?: number,
): OverrideRequest {
  const op = step.override;
  check(
    step.kind === 'override' &&
      step.fn === 'override' &&
      Array.isArray(step.args) &&
      step.args.length === 0 &&
      Object.keys(step).every((k) => ['id', 'kind', 'fn', 'args', 'actor', 'override'].includes(k)) &&
      setup.environment.actors.some((a) => a.name === step.actor),
    'Invalid private override step.',
  );
  check(
    op &&
      typeof op === 'object' &&
      op.request &&
      typeof op.request === 'object' &&
      Object.keys(op).every((k) => ['request', 'bindings', 'liveFor', 'lifetimeKey'].includes(k)),
    'Missing or malformed override request.',
  );
  const actors = setup.environment.actors;
  const targets =
    active ??
    deploymentPlans(setup).map((d, i) => ({
      alias: d.alias,
      contract: StrKey.encodeContract(Buffer.alloc(32, i + 1)),
    }));
  const lookup = (name: string) => targets.find((d) => d.alias === name)?.contract;
  const actor = (name: string) => actors.find((a) => a.name === name)?.address;
  const addresses = new Map<string, string>();
  if (op.bindings !== undefined) {
    check(
      typeof op.bindings === 'object' &&
        op.bindings !== null &&
        !Array.isArray(op.bindings) &&
        Object.keys(op.bindings).length <= 100,
      'Invalid address bindings.',
    );
    for (const [key, ref] of Object.entries(op.bindings)) {
      check(
        ref && typeof ref === 'object' && Object.keys(ref).length === 1,
        'Malformed private override binding.',
      );
      const target =
        'actorRef' in ref && StrKey.isValidEd25519PublicKey(key)
          ? actor(ref.actorRef)
          : 'deploymentRef' in ref && StrKey.isValidContract(key)
            ? lookup(ref.deploymentRef)
            : undefined;
      check(target, 'Unknown actor or deployment in private override.');
      addresses.set(key, target);
    }
  }
  const raw = structuredClone(op.request);
  const allowed = {
    'native-xlm': ['actor', 'amountStroops'],
    'classic-credit': ['actor', 'issuer', 'code', 'amountStroops', 'creditLimit', 'authorized'],
    'sep41-token': ['contract', 'address', 'amount', 'tokenKind'],
    'contract-storage': ['contract', 'keyXdr', 'valueXdr', 'durability', 'liveUntilLedgerSeq'],
    lifetime: ['entryId', 'restore', 'liveUntilLedgerSeq'],
  };
  check(
    typeof raw.kind === 'string' &&
      Object.hasOwn(allowed, raw.kind) &&
      Object.keys(raw).every((k) => k === 'kind' || allowed[raw.kind].includes(k)),
    'Unexpected private override fields.',
  );
  if (raw.kind === 'contract-storage') {
    check(raw.valueXdr !== undefined, 'Provide a storage value, or explicit null to delete.');
    check(raw.durability !== 'instance' || op.liveFor === undefined, 'Use the shared instance lifetime.');
  }
  if (raw.kind === 'sep41-token')
    check(
      raw.tokenKind === undefined || raw.tokenKind === 'sep41' || raw.tokenKind === 'sac',
      'Invalid token kind.',
    );
  if (raw.kind === 'contract-storage' || raw.kind === 'sep41-token') {
    const resolved = lookup(raw.contract);
    check(resolved, 'Use a deployment alias for the override target.');
    raw.contract = resolved;
  }
  if (raw.kind === 'sep41-token') {
    const named = actor(raw.address);
    check(!named || !lookup(raw.address), 'Use an unambiguous token holder.');
    raw.address = addresses.get(raw.address) ?? named ?? lookup(raw.address) ?? raw.address;
  }
  const result = validateOverrideRequest(raw, {
    actors,
    contracts: targets.map((t) => t.contract),
    signed: !!setup.environment.signed,
  });
  if (result.kind === 'contract-storage') {
    result.keyXdr = scVal(result.keyXdr, addresses);
    if (result.valueXdr !== null) result.valueXdr = scVal(result.valueXdr, addresses);
  }
  if (result.kind === 'lifetime') {
    check(
      typeof op.lifetimeKey === 'string' &&
        op.lifetimeKey.length <= 32768 &&
        digest(Buffer.from(op.lifetimeKey, 'base64')) === result.entryId,
      'Lifetime key does not match its recorded ID.',
    );
    const key = ledgerKey(op.lifetimeKey, addresses);
    check(key.type === 'contractCode' || key.type === 'contractData', 'Expected a contract ledger entry.');
    result.entryId = digest(key.toXdr());
  } else check(op.lifetimeKey === undefined, 'Unexpected lifetime key.');
  if (op.liveFor !== undefined) {
    check(
      (result.kind === 'lifetime' || result.kind === 'contract-storage') &&
        Number.isSafeInteger(op.liveFor) &&
        op.liveFor >= 0 &&
        op.liveFor <= 0xffffffff,
      'Invalid relative storage lifetime.',
    );
    if (active) {
      check(
        sequence !== undefined && sequence + op.liveFor <= 0xffffffff,
        'Worker clock unavailable or lifetime out of range.',
      );
      result.liveUntilLedgerSeq = sequence + op.liveFor;
    }
  }
  return result;
}
