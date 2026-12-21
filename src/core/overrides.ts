import { Address, StrKey, xdr } from '@stellar/stellar-sdk';
import { PlaygroundError } from './playground-errors.js';
import type { Actor } from './lab-types.js';

export const OVERRIDE_LIMITS = {
  valueBytes: 64 * 1024,
  keyBytes: 16 * 1024,
  maxStroops: 9223372036854775807n, // i64 max
  maxTokenAmount: (1n << 127n) - 1n, // i128 max
  maxOperationsPerRun: 100,
} as const;

export type { OverrideKind, OverrideRequest, OverrideDurability } from './override-types.js';
import type { OverrideKind, OverrideRequest, OverrideDurability } from './override-types.js';

export interface OverrideOperation {
  id: string;
  kind: OverrideKind;
  provenance: 'local-only';
  target: string;
  durability?: OverrideDurability;
  keyXdr?: string;
  actor?: string;
  address?: string;
  tokenKind?: 'sep41' | 'sac';
  oldValue: string;
  proposedValue: string;
  liveUntilLedgerSeq?: number | null;
  createdAt: string;
  revisionBefore: number;
  revisionAfter: number;
  restorePointId?: string;
  status: 'applied';
  note: string;
}

export interface OverrideContext {
  actors: Actor[];
  contracts: string[];
  signed: boolean;
}

function invalid(message: string, next: string): PlaygroundError {
  return new PlaygroundError('INVALID_OVERRIDE', 422, message, next);
}

function integerString(value: unknown, label: string, max: bigint): string {
  if (typeof value !== 'string' || !/^(0|[1-9]\d{0,38})$/.test(value))
    throw invalid(
      `${label} must be a canonical non-negative decimal integer string.`,
      'Enter whole units as a decimal string without separators or exponents.',
    );
  const parsed = BigInt(value);
  if (parsed > max)
    throw invalid(`${label} exceeds the supported range.`, `Use a value up to ${max.toString()}.`);
  return parsed.toString();
}

function decodeBase64Xdr(
  value: unknown,
  label: string,
  maxBytes: number,
  parse: (bytes: Buffer) => unknown,
): Buffer {
  if (
    typeof value !== 'string' ||
    !value ||
    value.length % 4 !== 0 ||
    value.length > Math.ceil((maxBytes * 4) / 3) + 8
  )
    throw invalid(
      `${label} must be bounded base64 XDR.`,
      'Provide exact base64-encoded XDR from the typed editor.',
    );
  const bytes = Buffer.from(value, 'base64');
  if (bytes.toString('base64') !== value || !bytes.length || bytes.length > maxBytes)
    throw invalid(
      `${label} is not canonical base64 or exceeds ${maxBytes} bytes.`,
      'Reduce the value and retry.',
    );
  try {
    parse(bytes);
  } catch {
    throw invalid(`${label} is not valid XDR for its declared type.`, 'Check the XDR type and encoding.');
  }
  return bytes;
}

function validContract(value: unknown, label: string): string {
  if (typeof value !== 'string' || !StrKey.isValidContract(value))
    throw invalid(
      `${label} must be a valid contract address (C…).`,
      'Choose a deployed contract from this environment.',
    );
  return value;
}

export function storageLedgerKey(contract: string, keyXdr: string, durability: OverrideDurability): string {
  const key = xdr.ScVal.fromXdr(Buffer.from(keyXdr, 'base64'));
  const ledgerKey = xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: new Address(contract).toScAddress(),
      key,
      durability:
        durability === 'temporary'
          ? xdr.ContractDataDurability.temporary
          : xdr.ContractDataDurability.persistent,
    }),
  );
  return ledgerKey.toXdr('base64');
}

export function validateOverrideRequest(raw: unknown, context: OverrideContext): OverrideRequest {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw))
    throw invalid('Override must be an object.', 'Use the typed state override editor.');
  const data = raw as Record<string, unknown>;
  for (const key of Object.keys(data))
    if (
      ![
        'kind',
        'contract',
        'keyXdr',
        'valueXdr',
        'durability',
        'liveUntilLedgerSeq',
        'actor',
        'address',
        'amount',
        'amountStroops',
        'tokenKind',
        'issuer',
        'code',
        'creditLimit',
        'authorized',
        'restore',
        'entryId',
      ].includes(key)
    )
      throw invalid(`Unknown override field "${key}".`, 'Remove unexpected fields and retry.');
  if (data.kind === 'classic-credit') {
    const holder = context.actors.find((a) => a.name === data.actor);
    const issuer = context.actors.find((a) => a.name === data.issuer);
    if (!holder || !issuer || issuer.address === holder.address)
      throw invalid('Choose distinct holder and issuer actors.', 'Add another actor to your recipe.');
    if (typeof data.code !== 'string' || !/^[A-Za-z0-9]{1,12}$/.test(data.code))
      throw invalid(
        'Asset codes require 1–12 ASCII letters or digits.',
        'Use the exact case of the issued asset.',
      );
    const amountStroops = integerString(data.amountStroops, 'Credit balance', OVERRIDE_LIMITS.maxStroops);
    const creditLimit =
      data.creditLimit === undefined
        ? undefined
        : integerString(data.creditLimit, 'Credit limit', OVERRIDE_LIMITS.maxStroops);
    if (creditLimit !== undefined && (creditLimit === '0' || BigInt(creditLimit) < BigInt(amountStroops)))
      throw invalid(
        'Credit limit must be positive and cover the balance.',
        'Increase the limit or reduce the balance.',
      );
    if (data.authorized !== undefined && typeof data.authorized !== 'boolean')
      throw invalid('Invalid trustline authorization.', 'Choose Authorized or Restricted.');
    return {
      kind: data.kind,
      actor: holder.name,
      issuer: issuer.name,
      code: data.code,
      amountStroops,
      ...(creditLimit ? { creditLimit } : {}),
      ...(data.authorized !== undefined ? { authorized: data.authorized } : {}),
    };
  }
  if (data.kind === 'lifetime') {
    if (
      typeof data.entryId !== 'string' ||
      !/^[a-f0-9]{64}$/.test(data.entryId) ||
      typeof data.restore !== 'boolean' ||
      typeof data.liveUntilLedgerSeq !== 'number' ||
      !Number.isSafeInteger(data.liveUntilLedgerSeq) ||
      data.liveUntilLedgerSeq < 1 ||
      data.liveUntilLedgerSeq > 0xffffffff
    )
      throw invalid('Invalid lifetime target.', 'Choose an existing entry and a valid last live ledger.');
    return {
      kind: data.kind,
      entryId: data.entryId,
      restore: data.restore,
      liveUntilLedgerSeq: data.liveUntilLedgerSeq,
    };
  }
  const contracts = new Set(context.contracts);
  if (data.kind === 'contract-storage') {
    const contract = validContract(data.contract, 'Target contract');
    if (!contracts.has(contract))
      throw invalid(
        'Target contract is not active in this private run.',
        'Choose a deployment in the current environment.',
      );
    const durability = data.durability ?? 'persistent';
    if (durability !== 'persistent' && durability !== 'temporary' && durability !== 'instance')
      throw invalid(
        'Choose instance, persistent or temporary storage.',
        'Select an existing member to edit instance storage.',
      );
    const keyBytes = decodeBase64Xdr(data.keyXdr, 'Storage key', OVERRIDE_LIMITS.keyBytes, (bytes) =>
      xdr.ScVal.fromXdr(bytes),
    );
    try {
      xdr.ScVal.fromXdr(keyBytes);
    } catch {
      throw invalid('Storage key must be a single ScVal.', 'Use exact SCVal XDR.');
    }
    const decodedKey = xdr.ScVal.fromXdr(keyBytes);
    if (decodedKey.type === 'scvLedgerKeyContractInstance' || decodedKey.type === 'scvLedgerKeyNonce')
      throw invalid('Reserved ledger key.', 'Choose a data key in the storage explorer.');
    if (durability === 'instance' && data.liveUntilLedgerSeq != null)
      throw invalid('The instance lifetime is shared.', 'Change it in Entry lifetimes.');
    let valueXdr: string | null = null;
    if (data.valueXdr === undefined)
      throw invalid('Missing storage value.', 'Pass null explicitly to delete a key.');
    if (data.valueXdr !== null) {
      decodeBase64Xdr(data.valueXdr, 'Storage value', OVERRIDE_LIMITS.valueBytes, (bytes) =>
        xdr.ScVal.fromXdr(bytes),
      );
      valueXdr = String(data.valueXdr);
      const value = xdr.ScVal.fromXdr(valueXdr, 'base64');
      if (['scvContractInstance', 'scvLedgerKeyContractInstance', 'scvLedgerKeyNonce'].includes(value.type))
        throw invalid('Reserved storage value.', 'Choose a contract data value.');
    }
    let liveUntilLedgerSeq: number | undefined;
    if (data.liveUntilLedgerSeq !== undefined && data.liveUntilLedgerSeq !== null) {
      if (
        typeof data.liveUntilLedgerSeq !== 'number' ||
        !Number.isSafeInteger(data.liveUntilLedgerSeq) ||
        data.liveUntilLedgerSeq < 1 ||
        data.liveUntilLedgerSeq > 0xffffffff
      )
        throw invalid('TTL target must be a positive ledger sequence.', 'Enter a valid live-until ledger.');
      liveUntilLedgerSeq = data.liveUntilLedgerSeq;
    }
    return {
      kind: 'contract-storage',
      contract,
      keyXdr: String(data.keyXdr),
      valueXdr,
      durability,
      ...(liveUntilLedgerSeq !== undefined ? { liveUntilLedgerSeq } : {}),
    };
  }
  if (data.kind === 'native-xlm') {
    const actorName = data.actor;
    if (typeof actorName !== 'string' || !actorName)
      throw invalid(
        'Choose an actor for a native XLM balance override.',
        'Select an actor from this environment.',
      );
    const actor = context.actors.find((item) => item.name === actorName);
    if (!actor)
      throw invalid(
        'Native XLM override target must be an actor in this run.',
        'Select an actor from this environment.',
      );
    if (!StrKey.isValidEd25519PublicKey(actor.address))
      throw invalid('Actor address is invalid.', 'Restart the session to derive a valid test identity.');
    const amountRaw = data.amountStroops ?? data.amount;
    const amountStroops = integerString(amountRaw, 'Stroops', OVERRIDE_LIMITS.maxStroops);
    return { kind: 'native-xlm', actor: actor.name, amountStroops };
  }
  if (data.kind === 'sep41-token') {
    const contract = validContract(data.contract, 'Token contract');
    if (!contracts.has(contract))
      throw invalid(
        'Token contract is not active in this private run.',
        'Choose a deployed token contract in this environment.',
      );
    if (
      typeof data.address !== 'string' ||
      !(StrKey.isValidEd25519PublicKey(data.address) || StrKey.isValidContract(data.address))
    )
      throw invalid(
        'Balance address must be a valid account or contract address.',
        'Choose an actor or contract address.',
      );
    const amount = integerString(data.amount, 'Token amount', OVERRIDE_LIMITS.maxTokenAmount);
    const tokenKind = data.tokenKind === 'sac' ? 'sac' : 'sep41';
    return { kind: 'sep41-token', contract, address: data.address, amount, tokenKind };
  }
  throw invalid('Unsupported override kind.', 'Use contract-storage, native-xlm or sep41-token.');
}

export function describeOverride(request: OverrideRequest): {
  target: string;
  proposed: string;
  units: string;
  durability: string;
} {
  switch (request.kind) {
    case 'contract-storage':
      return {
        target: `${request.contract} · storage key ${request.keyXdr.slice(0, 24)}…`,
        proposed:
          request.valueXdr === null
            ? 'delete key'
            : `SCVal XDR (${Buffer.from(request.valueXdr, 'base64').length} bytes)`,
        units: 'raw XDR',
        durability:
          request.durability +
          (request.liveUntilLedgerSeq ? ` · live through ${request.liveUntilLedgerSeq}` : ''),
      };
    case 'classic-credit':
      return {
        target: request.actor + ' · ' + request.code + ' issued by ' + request.issuer,
        proposed:
          request.amountStroops +
          ' stroops' +
          (request.creditLimit ? ' · limit ' + request.creditLimit : '') +
          (request.authorized === undefined ? '' : request.authorized ? ' · authorized' : ' · restricted'),
        units: 'stroops',
        durability: 'private trustline',
      };
    case 'lifetime':
      return {
        target: (request.restore ? 'Restore ' : 'Extend ') + request.entryId,
        proposed: String(request.liveUntilLedgerSeq),
        units: 'last live ledger',
        durability: 'private entry',
      };
    case 'native-xlm':
      return {
        target: `actor ${request.actor} · native XLM account balance`,
        proposed: request.amountStroops + ' stroops',
        units: 'stroops (exact integer)',
        durability: 'account ledger entry',
      };
    case 'sep41-token':
      return {
        target: `${request.tokenKind === 'sac' ? 'SAC' : 'SEP-41'} token ${request.contract} · balance of ${request.address}`,
        proposed: request.amount,
        units: 'token base units (exact integer)',
        durability: 'contract storage via verified balance/mint/burn adapter',
      };
  }
}

export function validateOverrideOperation(raw: unknown): OverrideOperation {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw))
    throw invalid('Invalid recorded override operation.', 'Remove the malformed override and retry.');
  const op = raw as OverrideOperation;
  if (!['contract-storage', 'native-xlm', 'sep41-token', 'classic-credit', 'lifetime'].includes(op.kind))
    throw invalid('Unknown recorded override kind.', 'Use a captured or newly created override.');
  if (op.provenance !== 'local-only')
    throw invalid(
      'Override provenance must be local-only.',
      'Private overrides cannot claim public provenance.',
    );
  if (
    typeof op.id !== 'string' ||
    typeof op.createdAt !== 'string' ||
    !Number.isFinite(Date.parse(op.createdAt))
  )
    throw invalid('Invalid override identifier or timestamp.', 'Recreate the override.');
  if (typeof op.oldValue !== 'string' || typeof op.proposedValue !== 'string')
    throw invalid(
      'Recorded override is missing before/after values.',
      'Restore a checkpoint before retrying.',
    );
  return op;
}

export function validateOverrideHistory(raw: unknown): OverrideOperation[] {
  if (!Array.isArray(raw) || raw.length > OVERRIDE_LIMITS.maxOperationsPerRun)
    throw invalid('Too many recorded override operations.', 'Start a fresh branch to continue.');
  return raw.map(validateOverrideOperation);
}

export function overrideDisplaySummary(run: { overrides?: OverrideOperation[] }) {
  return (run.overrides ?? []).map((op) => ({
    id: op.id,
    kind: op.kind,
    target: op.target,
    oldValue: op.oldValue,
    proposedValue: op.proposedValue,
    provenance: op.provenance,
    restorePointId: op.restorePointId,
    status: op.status,
  }));
}
