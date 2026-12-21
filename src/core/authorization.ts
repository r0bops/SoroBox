import {
  Keypair,
  StrKey,
  TransactionBuilder,
  xdr,
  type FeeBumpTransaction,
  type Transaction,
} from '@stellar/stellar-sdk';
import type { CapabilityMatrix } from './capabilities.js';

export type AdmissionStatus = 'accepted' | 'rejected' | 'unsupported';
export type AdmissionPhase = 'validation' | 'signing' | 'authorization' | 'submission';

export interface SigningFailure {
  status: Exclude<AdmissionStatus, 'accepted'>;
  phase: AdmissionPhase;
  code: string;
  message: string;
  next: string;
  step?: string;
  method?: string;
  key?: string;
}

export interface SigningPlan {
  version: 1;
  network: { passphrase: string; networkId: string };
  envelope: {
    type: 'v1-transaction' | 'fee-bump' | 'unsupported';
    source?: string;
    sequence?: string;
    fee?: string;
    operations: number;
    operationTypes: string[];
    operationSourceOverrides: number[];
  };
  layers: Array<{
    layer:
      | 'transaction-envelope'
      | 'account-signer-weights'
      | 'operation-source'
      | 'soroban-address-credentials'
      | 'contract-invocation-tree'
      | 'wallet-custom-auth';
    checked: boolean;
    supported: boolean;
    description: string;
    detail?: string;
  }>;
  requiredRoles: Array<{
    role: string;
    address?: string;
    weight?: number;
    threshold?: number;
  }>;
  supplied: Array<{
    role: string;
    address?: string;
    hint?: string;
    signatureValid: boolean;
    weight?: number;
  }>;
  missingEvidence: string[];
  validity: { validUntilLedger?: number; validUntilTime?: string };
  admission: {
    status: AdmissionStatus;
    phase: AdmissionPhase;
    code?: string;
    message: string;
    next?: string;
  };
}

export interface AccountSignerRule {
  role: string;
  publicKey: string;
  weight: number;
}

export interface TransactionAdmissionRequest {
  envelopeXdr: string;
  networkPassphrase: string;
  expectedNetworkPassphrase?: string;
  expectedSource?: string;
  expectedSequence?: string;
  maxFee?: string;
  allowedOperations?: string[];
  account?: {
    thresholds: { low: number; med: number; high: number };
    level?: 'low' | 'med' | 'high';
    signers: AccountSignerRule[];
  };
  capabilities?: Pick<CapabilityMatrix, 'authorization'>;
}

function failure(
  status: Exclude<AdmissionStatus, 'accepted'>,
  phase: AdmissionPhase,
  code: string,
  message: string,
  next: string,
): SigningFailure {
  return { status, phase, code, message, next };
}

function base64Signature(signature: { value?: Uint8Array } | Uint8Array): Buffer {
  if (signature instanceof Uint8Array) return Buffer.from(signature);
  return Buffer.from(signature?.value ?? []);
}

function hintHex(hint: { value?: Uint8Array } | Uint8Array): string {
  const bytes = hint instanceof Uint8Array ? Buffer.from(hint) : Buffer.from(hint?.value ?? []);
  return bytes.toString('hex');
}

function describeEnvelope(tx: Transaction | FeeBumpTransaction): SigningPlan['envelope'] {
  const anyTx = tx as unknown as {
    innerTransaction?: Transaction;
    source?: string;
    sequence?: string;
    fee?: string;
    operations?: Array<{ type?: string; source?: string }>;
    constructor?: { name?: string };
  };
  if (anyTx.innerTransaction || tx.constructor.name === 'FeeBumpTransaction') {
    const inner = anyTx.innerTransaction;
    return {
      type: 'fee-bump',
      ...(inner?.source ? { source: inner.source } : {}),
      ...(inner?.sequence ? { sequence: inner.sequence } : {}),
      ...(inner?.fee ? { fee: inner.fee } : {}),
      operations: inner?.operations?.length ?? 0,
      operationTypes: inner?.operations?.map((op) => op.type ?? 'unknown') ?? [],
      operationSourceOverrides:
        inner?.operations
          ?.map((op, index) => (op.source ? index : -1))
          .filter((index) => index >= 0) ?? [],
    };
  }
  const source = anyTx.source ?? '';
  return {
    type: 'v1-transaction',
    source,
    sequence: anyTx.sequence ?? '0',
    fee: anyTx.fee ?? '0',
    operations: anyTx.operations?.length ?? 0,
    operationTypes: anyTx.operations?.map((op) => op.type ?? 'unknown') ?? [],
    operationSourceOverrides:
      anyTx.operations
        ?.map((op, index) => (op.source ? index : -1))
        .filter((index) => index >= 0) ?? [],
  };
}

/**
 * Inspect a transaction envelope and produce an inspectable signing plan.
 * The model applies the profile's actual admission coverage; unsupported
 * claims are reported as unsupported rather than accepted.
 */
export function inspectTransactionAdmission(request: TransactionAdmissionRequest): {
  plan: SigningPlan;
  failure?: SigningFailure;
} {
  const layers: SigningPlan['layers'] = [
    {
      layer: 'transaction-envelope',
      checked: true,
      supported: true,
      description: 'Decode the signed envelope, verify network passphrase, source, sequence, fee and Ed25519 signatures.',
    },
    {
      layer: 'account-signer-weights',
      checked: Boolean(request.account),
      supported: !!request.capabilities?.authorization.thresholds,
      description: 'Apply account signer weights and low/medium/high thresholds to supplied signatures.',
      ...(request.capabilities && !request.capabilities.authorization.thresholds
        ? { detail: 'Selected profile enforces a single source signature; weighted thresholds are modeled only.' }
        : {}),
    },
    {
      layer: 'operation-source',
      checked: true,
      supported: true,
      description: 'Reject operation-level source overrides on the qualified private profile.',
    },
    {
      layer: 'soroban-address-credentials',
      checked: false,
      supported: false,
      description: 'Custom Soroban address credentials are not enforced by the selected backend.',
    },
    {
      layer: 'contract-invocation-tree',
      checked: false,
      supported: false,
      description: 'Nested invocation trees require exact host authorization entries.',
    },
    {
      layer: 'wallet-custom-auth',
      checked: false,
      supported: !!request.capabilities?.authorization.customWalletCredentials,
      description: 'Smart-wallet __check_auth callbacks require wallet-specific credentials.',
    },
  ];
  const requiredRoles: SigningPlan['requiredRoles'] = request.account
    ? request.account.signers.map((signer) => ({
        role: signer.role,
        address: signer.publicKey,
        weight: signer.weight,
        threshold:
          request.account!.thresholds[
            request.account!.level ?? 'high'
          ],
      }))
    : [];
  const plan: SigningPlan = {
    version: 1,
    network: {
      passphrase: request.networkPassphrase,
      networkId: '',
    },
    envelope: {
      type: 'unsupported',
      operations: 0,
      operationTypes: [],
      operationSourceOverrides: [],
    },
    layers,
    requiredRoles,
    supplied: [],
    missingEvidence: [],
    validity: {},
    admission: {
      status: 'rejected',
      phase: 'validation',
      code: 'INVALID_ENVELOPE',
      message: 'Envelope has not been validated.',
    },
  };
  const reject = (err: SigningFailure) => {
    plan.admission = {
      status: err.status,
      phase: err.phase,
      code: err.code,
      message: err.message,
      next: err.next,
    };
    return { plan, failure: err };
  };
  let parsed: Transaction | FeeBumpTransaction;
  try {
    parsed = TransactionBuilder.fromXDR(request.envelopeXdr, request.networkPassphrase);
  } catch (error) {
    return reject(
      failure(
        'rejected',
        'validation',
        'INVALID_ENVELOPE',
        `Envelope XDR could not be decoded for this network: ${(error as Error).message}`,
        'Rebuild the transaction with the pinned SDK and the selected network passphrase.',
      ),
    );
  }
  const envelope = describeEnvelope(parsed);
  plan.envelope = envelope;
  if (envelope.type !== 'v1-transaction') {
    return reject(
      failure(
        'rejected',
        'validation',
        'UNSUPPORTED_ENVELOPE_TYPE',
        'Fee-bump and non-v1 envelopes are rejected before submission on this profile.',
        'Submit a single v1 transaction signed by the selected source identity.',
      ),
    );
  }
  const tx = parsed as Transaction;
  const hash = tx.hash();
  const signatures = (tx.signatures ?? []).map((sig) => ({
    hint: hintHex(sig.hint as unknown as { value?: Uint8Array }),
    bytes: base64Signature(sig.signature as unknown as { value?: Uint8Array }),
  }));
  const known = request.account?.signers ?? [];
  const matchedSigners = new Set<string>();
  for (const sig of signatures) {
    const entry: SigningPlan['supplied'][number] = {
      role: 'unknown signer',
      hint: sig.hint,
      signatureValid: false,
    };
    for (const signer of known) {
      if (!StrKey.isValidEd25519PublicKey(signer.publicKey)) continue;
      if (!entry.address) entry.address = signer.publicKey;
      let valid = false;
      try {
        valid = Keypair.fromPublicKey(signer.publicKey).verify(hash, sig.bytes);
      } catch {
        valid = false;
      }
      if (valid) {
        entry.role = signer.role;
        entry.address = signer.publicKey;
        entry.signatureValid = true;
        entry.weight = signer.weight;
        matchedSigners.add(signer.publicKey);
        break;
      }
    }
    if (!entry.address) {
      // Try the source key as the implicit single signer when no rule set was supplied.
      try {
        const valid = Keypair.fromPublicKey(envelope.source!).verify(hash, sig.bytes);
        if (valid) {
          entry.address = envelope.source;
          entry.role = 'source';
          entry.signatureValid = true;
          entry.weight = 1;
          matchedSigners.add(envelope.source!);
        }
      } catch {}
    }
    plan.supplied.push(entry);
  }
  if (tx.signatures && tx.signatures.length > 1 && request.capabilities && !request.capabilities.authorization.multipleSigners)
    return reject(
      failure(
        'unsupported',
        'validation',
        'UNSUPPORTED_MULTIPLE_SIGNERS',
        'The selected backend verifies exactly one source envelope signature; multi-signer envelopes are not admitted.',
        'Use the trust-local or single-source signed profile, or qualify a backend that enforces account thresholds.',
      ),
    );
  if (request.expectedNetworkPassphrase && request.networkPassphrase !== request.expectedNetworkPassphrase)
    return reject(
      failure(
        'rejected',
        'validation',
        'WRONG_NETWORK',
        'The transaction network passphrase does not match the selected network.',
        `Rebuild the transaction for ${request.expectedNetworkPassphrase}.`,
      ),
    );
  if (request.expectedSource && envelope.source !== request.expectedSource)
    return reject(
      failure(
        'rejected',
        'validation',
        'WRONG_SOURCE',
        `Envelope source ${envelope.source} does not match the selected actor ${request.expectedSource}.`,
        'Select the actor matching the envelope source and rebuild the transaction.',
      ),
    );
  if (request.expectedSequence !== undefined && envelope.sequence !== request.expectedSequence)
    return reject(
      failure(
        'rejected',
        'validation',
        'STALE_SEQUENCE',
        `Envelope sequence ${envelope.sequence} does not match the current account sequence ${request.expectedSequence}.`,
        'Rebuild with the current source account sequence.',
      ),
    );
  if (request.maxFee !== undefined) {
    try {
      if (BigInt(envelope.fee ?? '0') > BigInt(request.maxFee))
        return reject(
          failure(
            'rejected',
            'validation',
            'FEE_TOO_HIGH',
            `Envelope fee ${envelope.fee} exceeds the configured maximum ${request.maxFee}.`,
            'Lower the fee or raise the explicit fee cap after review.',
          ),
        );
    } catch {
      return reject(
        failure('rejected', 'validation', 'INVALID_FEE', 'Envelope fee is not an integer.', 'Rebuild the envelope.'),
      );
    }
  }
  if (envelope.operationSourceOverrides.length)
    return reject(
      failure(
        'rejected',
        'validation',
        'OPERATION_SOURCE_OVERRIDE_UNSUPPORTED',
        `Operation source overrides are not supported (operations ${envelope.operationSourceOverrides.join(', ')}).`,
        'Use the transaction source as every operation source on this private profile.',
      ),
    );
  if (request.allowedOperations) {
    const disallowed = envelope.operationTypes.filter((type) => !request.allowedOperations!.includes(type));
    if (disallowed.length)
      return reject(
        failure(
          'rejected',
          'validation',
          'UNSUPPORTED_OPERATION_TYPE',
          `Operation type(s) not allowed: ${[...new Set(disallowed)].join(', ')}.`,
          'Use only the allowlisted operation types for the qualified flow.',
        ),
      );
  }
  if (envelope.operations < 1)
    return reject(
      failure('rejected', 'validation', 'EMPTY_TRANSACTION', 'Envelope has no operations.', 'Add one reviewed operation.'),
    );
  if (request.account) {
    const level = request.account.level ?? 'high';
    const threshold = request.account.thresholds[level];
    let weight = 0;
    if (signatures.length > 0) {
      const valid = new Set<string>();
      for (const sig of signatures) {
        for (const signer of known) {
          if (valid.has(signer.publicKey)) continue;
          try {
            if (Keypair.fromPublicKey(signer.publicKey).verify(hash, sig.bytes)) {
              valid.add(signer.publicKey);
              weight += signer.weight;
              break;
            }
          } catch {}
        }
      }
    }
    const sourceSigner = known.find((signer) => signer.publicKey === envelope.source);
    if (!signatures.length)
      return reject(
        failure(
          'rejected',
          'signing',
          'MISSING_SIGNATURE',
          'No envelope signatures were supplied.',
          'Sign the transaction with the required test signer.',
        ),
      );
    if (!plan.supplied.some((item) => item.signatureValid))
      return reject(
        failure(
          'rejected',
          'signing',
          'INVALID_ENVELOPE_SIGNATURE',
          'No supplied envelope signature verifies against a configured test signer.',
          'Sign the exact envelope payload with a configured test key; never reuse production keys.',
        ),
      );
    if (weight < threshold) {
      plan.missingEvidence.push(`Account weight ${weight} is below the ${level} threshold ${threshold}.`);
      if (request.capabilities && !request.capabilities.authorization.thresholds)
        return reject(
          failure(
            'unsupported',
            'signing',
            'UNSUPPORTED_SIGNER_THRESHOLDS',
            `Signer weight ${weight} does not reach threshold ${threshold}, and the selected backend only enforces a single source signature.`,
            'Qualify an enforcing backend with account thresholds, or use one valid source signature on the single-source profile.',
          ),
        );
      return reject(
        failure(
          'rejected',
          'signing',
          'INSUFFICIENT_SIGNER_WEIGHT',
          `Signer weight ${weight} is below the ${level} threshold ${threshold}.`,
          'Add the missing signer(s) to reach the configured threshold.',
        ),
      );
    }
    if (sourceSigner && matchedSigners.has(envelope.source ?? '') === false && !request.capabilities?.authorization.multipleSigners)
      return reject(
        failure(
          'rejected',
          'signing',
          'SOURCE_SIGNATURE_REQUIRED',
          'Weight was supplied by other signers, but the single-source profile requires the source account signature.',
          'Sign with the actor source identity.',
        ),
      );
  } else {
    if (!signatures.length)
      return reject(
        failure(
          'rejected',
          'signing',
          'MISSING_SIGNATURE',
          'The envelope has no signatures.',
          'Sign the envelope with the temporary sandbox actor key.',
        ),
      );
    if (!plan.supplied.some((item) => item.signatureValid))
      return reject(
        failure(
          'rejected',
          'signing',
          'INVALID_ENVELOPE_SIGNATURE',
          'The envelope signature does not verify for the source account.',
          'Sign the exact transaction hash with the selected test identity.',
        ),
      );
  }
  plan.admission = {
    status: 'accepted',
    phase: 'validation',
    message: 'Envelope passed the modeled validation and signature checks for this profile.',
  };
  return { plan };
}

export interface AuthEntryContext {
  networkPassphrase: string;
  currentLedger: number;
  expectedRootXdr?: string[];
  usedNonces?: Set<string>;
  maxEntries?: number;
  maxDepth?: number;
  enforceHost?: boolean;
}

export interface AuthEntryResult {
  status: 'accepted' | 'rejected' | 'unsupported';
  phase: 'validation' | 'authorization';
  code?: string;
  message: string;
  next?: string;
  entryCount: number;
  sourceAccountEntries: number;
  addressEntries: number;
  verifiedByHost: boolean;
  entries: Array<{
    index: number;
    credential: 'source-account' | 'address' | 'unsupported';
    address?: string;
    nonce?: string;
    signatureExpirationLedger?: number;
    rootInvocationMatches?: boolean;
    valid: boolean;
  }>;
}

function invocationDepth(invocation: unknown, depth = 0, max = 16): number {
  const node = invocation as {
    subInvocations?: unknown[];
    sub_invocations?: unknown[];
  };
  if (depth > max) return depth;
  const children = node.subInvocations ?? node.sub_invocations ?? [];
  if (!Array.isArray(children) || !children.length) return depth;
  return Math.max(...children.map((child) => invocationDepth(child, depth + 1, max)));
}

function unwrapBytes(value: unknown): Uint8Array | undefined {
  if (value instanceof Uint8Array) return value;
  if (!value || typeof value !== 'object') return undefined;
  const record = value as Record<string, unknown>;
  if (record.value instanceof Uint8Array) return record.value;
  if (record.ed25519) return unwrapBytes(record.ed25519);
  if (record.value && typeof record.value === 'object') return unwrapBytes(record.value);
  return undefined;
}

function canonicalAuthFunction(invocation: unknown): string {
  const node = invocation as { toXdr?: (format: string) => string };
  return node?.toXdr ? node.toXdr('base64') : JSON.stringify(invocation);
}

// Structural validation of Soroban authorization entries. Host enforcement is
// still required for cryptographic contract and wallet credentials; this
// inspector separates modeling from enforcement.
export function inspectAuthEntries(entriesXdr: string[], context: AuthEntryContext): AuthEntryResult {
  const maxEntries = context.maxEntries ?? 32;
  const maxDepth = context.maxDepth ?? 8;
  const result: AuthEntryResult = {
    status: 'accepted',
    phase: 'authorization',
    message: 'Authorization entries passed structural checks.',
    entryCount: entriesXdr.length,
    sourceAccountEntries: 0,
    addressEntries: 0,
    verifiedByHost: context.enforceHost === true,
    entries: [],
  };
  const reject = (
    code: string,
    message: string,
    next: string,
    index?: number,
  ): AuthEntryResult => {
    const entry = index !== undefined ? result.entries[index] : undefined;
    if (entry) entry.valid = false;
    result.status = 'rejected';
    result.phase = 'authorization';
    result.code = code;
    result.message = message;
    result.next = next;
    return result;
  };
  if (entriesXdr.length > maxEntries)
    return reject('AUTH_ENTRY_LIMIT', `Too many authorization entries (${entriesXdr.length} > ${maxEntries}).`, 'Reduce protected invocations or split the transaction.');
  const expected = new Set(context.expectedRootXdr ?? []);
  const seenNonces = context.usedNonces ?? new Set<string>();
  const localNonces = new Set<string>();
  for (let index = 0; index < entriesXdr.length; index++) {
    let entry: xdr.SorobanAuthorizationEntry;
    try {
      entry = xdr.SorobanAuthorizationEntry.fromXdr(entriesXdr[index]!, 'base64');
    } catch {
      return reject('INVALID_AUTH_ENTRY', `Authorization entry ${index} is not valid XDR.`, 'Re-encode the authorization entry with the pinned SDK.', index);
    }
    result.entries.push({ index, credential: 'unsupported', valid: true });
    const row = result.entries[index]!;
    const credentials = entry.credentials;
    const credType = String(
      (credentials as unknown as { type?: string }).type ??
        (credentials as unknown as { switch?: () => { name?: string } }).switch?.().name ??
        '',
    );
    if (/sorobanCredentialsSourceAccount/i.test(credType)) {
      row.credential = 'source-account';
      result.sourceAccountEntries++;
    } else if (/sorobanCredentialsAddress/i.test(credType) && /^sorobanCredentialsAddress$/i.test(credType)) {
      row.credential = 'address';
      result.addressEntries++;
      // Generated XDR classes expose fields directly or through an arm value
      // depending on the SDK version. Inspect the bounded known fields only.
      const credAny = credentials as unknown as Record<string, unknown>;
      const addressCred = (credAny.address ?? credAny.value ?? {}) as {
        nonce?: bigint | string;
        signatureExpirationLedger?: number;
        signature?: { type?: string; tag?: string };
      };
      const addr = (credentials as unknown as { address?: { address?: unknown } }).address?.address as
        | { type?: string; accountId?: unknown; contractId?: unknown }
        | undefined;
      const accountBytes = unwrapBytes(addr?.accountId);
      const contractBytes = unwrapBytes(addr?.contractId);
      if (addr?.type === 'scAddressTypeAccount' && accountBytes) {
        row.address = StrKey.encodeEd25519PublicKey(Buffer.from(accountBytes));
      } else if (addr?.type === 'scAddressTypeContract' && contractBytes) {
        row.address = StrKey.encodeContract(Buffer.from(contractBytes));
      }
      const nonce = addressCred?.nonce;
      if (nonce !== undefined) row.nonce = String(nonce);
      const expiration = addressCred?.signatureExpirationLedger;
      row.signatureExpirationLedger = expiration;
      if (expiration === undefined || !Number.isSafeInteger(expiration))
        return reject('INVALID_AUTH_EXPIRY', `Authorization entry ${index} has no valid signature expiration ledger.`, 'Set signatureExpirationLedger from the reviewed authorization.', index);
      if (expiration <= context.currentLedger)
        return reject(
          'AUTH_EXPIRED',
          `Authorization entry ${index} expired at ledger ${expiration}; current ledger is ${context.currentLedger}.`,
          'Request fresh authorization credentials before submitting.',
          index,
        );
      if (row.nonce === undefined)
        return reject('MISSING_NONCE', `Authorization entry ${index} is missing its replay-prevention nonce.`, 'Use the SDK to build address credentials with a fresh nonce.', index);
      if (localNonces.has(row.nonce) || seenNonces.has(row.nonce))
        return reject('NONCE_REUSE', `Authorization entry ${index} reuses nonce ${row.nonce}.`, 'Rebuild the authorization with a fresh nonce.', index);
      localNonces.add(row.nonce);
      const sig = addressCred?.signature;
      const sigType = String(sig?.type ?? sig?.tag ?? '');
      if (!sig || /^scvVoid$/i.test(sigType) || /^void$/i.test(sigType))
        return reject('MISSING_AUTH_SIGNATURE', `Authorization entry ${index} has no signature payload.`, 'Sign the authorization entry with the approved test identity.', index);
    } else {
      row.valid = false;
      return reject(
        'UNSUPPORTED_CREDENTIAL',
        `Authorization entry ${index} uses credential type ${credType || 'unknown'}, which this profile does not model.`,
        'Use source-account credentials or qualify an enforcing backend with address credentials.',
        index,
      );
    }
    const invocation = entry.rootInvocation;
    const canonical = canonicalAuthFunction(invocation);
    if (expected.size > 0) {
      const matched = expected.has(canonical);
      row.rootInvocationMatches = matched;
      if (!matched)
        return reject(
          'ALTERED_INVOCATION',
          `Authorization entry ${index} does not match the reviewed invocation tree.`,
          'Rebuild the signing plan from the exact intended operation before signing.',
          index,
        );
    }
    const depth = invocationDepth(invocation);
    if (depth > maxDepth)
      return reject('AUTH_TREE_DEPTH', `Authorization entry ${index} tree depth ${depth} exceeds ${maxDepth}.`, 'Reduce nested authorization depth.', index);
  }
  if (context.enforceHost && result.addressEntries > 0 && result.status === 'accepted') {
    result.status = 'unsupported';
    result.code = 'HOST_CREDENTIAL_ENFORCEMENT_UNAVAILABLE';
    result.message =
      'Address credentials are structurally valid, but the selected backend enforces source-account credentials only.';
    result.next =
      'Use a qualified host interface that enforces address credentials and wallet callbacks before claiming cryptographic verification.';
  } else if (!context.enforceHost && result.addressEntries > 0) {
    result.message =
      'Authorization entries passed structural checks only; cryptographic enforcement was not exercised by a host.';
  }
  return result;
}

/** Ephemeral, backend-managed test identities scoped to one session. */
export class TestKeystore {
  readonly sessionId: string;
  private readonly keys = new Map<string, Keypair>();
  private disposed = false;
  constructor(label = 'test-session') {
    this.sessionId = label;
  }
  create(alias: string): string {
    if (this.disposed) throw Error('Test keystore is disposed.');
    if (!/^[a-zA-Z0-9_.-]{1,32}$/.test(alias)) throw Error('Invalid test signer alias.');
    if (this.keys.has(alias)) throw Error('Duplicate test signer alias.');
    const keypair = Keypair.random();
    this.keys.set(alias, keypair);
    return keypair.publicKey();
  }
  publicKey(alias: string): string {
    const keypair = this.keys.get(alias);
    if (!keypair) throw Error(`Unknown test signer ${alias}.`);
    return keypair.publicKey();
  }
  sign(alias: string, message: Buffer): Buffer {
    const keypair = this.keys.get(alias);
    if (!keypair) throw Error(`Unknown test signer ${alias}.`);
    return Buffer.from(keypair.sign(message));
  }
  signTransaction(alias: string, transaction: { hash(): Buffer; signatures: unknown[]; sign(kp: Keypair): void }): void {
    const keypair = this.keys.get(alias);
    if (!keypair) throw Error(`Unknown test signer ${alias}.`);
    if (transaction.signatures.length === 0) transaction.sign(keypair);
    else transaction.signatures.push(keypair.sign(transaction.hash()) as never);
  }
  verify(publicKey: string, message: Buffer, signature: Buffer): boolean {
    if (!StrKey.isValidEd25519PublicKey(publicKey)) return false;
    try {
      return Keypair.fromPublicKey(publicKey).verify(message, signature);
    } catch {
      return false;
    }
  }
  identities(): Array<{ alias: string; publicKey: string; role: 'temporary-test-identity' }> {
    return [...this.keys.entries()].map(([alias, key]) => ({
      alias,
      publicKey: key.publicKey(),
      role: 'temporary-test-identity',
    }));
  }
  dispose(): void {
    this.keys.clear();
    this.disposed = true;
  }
  /** Secrets are never serialized. */
  toJSON() {
    return { sessionId: this.sessionId, identities: this.identities(), disposed: this.disposed };
  }
}
