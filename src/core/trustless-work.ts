import { createHash, randomUUID } from 'node:crypto';
import { readTestnetCode } from './testnet-import.js';
import { contract as stellarContract, StrKey, TransactionBuilder } from '@stellar/stellar-sdk';
import { DatabaseSync } from 'node:sqlite';
import { PlaygroundError } from './playground-errors.js';

export const TRUSTLESS_WORK_PINNED = {
  apiOrigin: 'https://dev.api.trustlesswork.com',
  rpcUrl: 'https://soroban-testnet.stellar.org',
  passphrase: 'Test SDF Network ; September 2015',
  network: 'testnet',
  usdcSac: 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA',
  usdcDecimals: 7,
  localEscrowFixture: 'trustless-work-escrow',
  localUsdcExampleBaseUnits: 10_000_000_000n,
  localPlatformFeeBps: 250n,
  localExpectedPlatformBaseUnits: 250_000_000n,
  localExpectedFreelancerBaseUnits: 9_750_000_000n,
  candidateReleaseErrorCode: 2,
  candidateEarlyReleaseErrorCode: 1,
} as const;

export interface EscrowPayouts {
  amount: string;
  platformFeeBps: string;
  platform: string;
  freelancer: string;
  remainder: string;
}

/** Exact integer basis-point split for the local single-release fixture. */
export function computeEscrowPayouts(amount: bigint | string, feeBps: bigint | string): EscrowPayouts {
  const amountBig = typeof amount === 'bigint' ? amount : parseCanonical(amount, 'amount');
  const bps = typeof feeBps === 'bigint' ? feeBps : parseCanonical(feeBps, 'feeBps');
  if (amountBig < 0n || amountBig > (1n << 127n) - 1n)
    throw new PlaygroundError('INVALID_ESCROW_AMOUNT', 422, 'Escrow amount is outside i128 bounds.', 'Use a non-negative base-unit amount within i128.');
  if (bps < 0n || bps > 10000n)
    throw new PlaygroundError('INVALID_FEE_BPS', 422, 'Platform fee basis points must be between 0 and 10000.', 'Use 250 for the local 2.5% example.');
  const platform = (amountBig * bps) / 10000n;
  const freelancer = amountBig - platform;
  return {
    amount: amountBig.toString(),
    platformFeeBps: bps.toString(),
    platform: platform.toString(),
    freelancer: freelancer.toString(),
    remainder: (amountBig % 10000n).toString(),
  };
}

export function localEscrowRoleLabels() {
  const walletVerification = 'not performed: trusted-local authorization checks contract roles only, not wallet signatures';
  return [
    { role: 'Client', responsibility: 'Approver', check: 'contract role check on approve', walletVerification },
    { role: 'Freelancer', responsibility: 'Service provider', check: 'may not approve or release; unauthorized release returns contract error 1 in the local fixture', walletVerification },
    { role: 'ReleaseSigner', responsibility: 'Release signer', check: 'wrong signer is rejected with contract error 2 before payout', walletVerification },
    { role: 'Platform', responsibility: 'Token admin and fee recipient', check: 'receives the 250 bps platform share', walletVerification },
  ];
}

function parseCanonical(value: string, label: string): bigint {
  if (typeof value !== 'string' || !/^(0|[1-9]\d{0,38})$/.test(value))
    throw new PlaygroundError('INVALID_ESCROW_AMOUNT', 422, `${label} must be a canonical non-negative integer string.`, 'Use whole base units without decimals or exponents.');
  return BigInt(value);
}

function sha256(value: string | Buffer): string {
  return createHash('sha256').update(value).digest('hex');
}
function canonical(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  return (
    '{' +
    Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, item]) => JSON.stringify(key) + ':' + canonical(item))
      .join(',') +
    '}'
  );
}

export type TestnetOperation =
  | 'deploy-single-release'
  | 'fund-escrow'
  | 'mark-milestone-complete'
  | 'approve-milestone'
  | 'release-funds'
  | 'incorrect-release-role';

export interface TrustlessIntent {
  version: 1;
  operation: TestnetOperation;
  network: 'testnet';
  passphrase: string;
  apiOrigin: typeof TRUSTLESS_WORK_PINNED.apiOrigin;
  contract?: string;
  source: string;
  role: string;
  operations: Array<{
    kind: 'invoke-contract' | 'deployer-api';
    contract?: string;
    function?: string;
    argsXdr: string[];
  }>;
  amount?: string;
  feeLimitStroops: string;
  deadline: string;
  destination: string;
  authEntryCount?: number;
  engagementId?: string;
  intentHash: string;
}

export function buildTrustlessIntent(input: {
  operation: TestnetOperation;
  contract?: string;
  source: string;
  role: string;
  operations: TrustlessIntent['operations'];
  amount?: string;
  feeLimitStroops: string;
  deadline: string;
  destination?: string;
  authEntryCount?: number;
  engagementId?: string;
}): TrustlessIntent {
  if (!/^G[A-Z2-7]{55}$/.test(input.source))
    throw new PlaygroundError('INVALID_INTENT', 422, 'Source must be a valid public testnet account address.', 'Use a dedicated test identity address.');
  if (input.contract !== undefined && !/^C[A-Z0-9]{55}$/.test(input.contract))
    throw new PlaygroundError('INVALID_INTENT', 422, 'Contract must be a valid deployed contract address.', 'Capture the deployed escrow address first.');
  if (!/^\d+$/.test(input.feeLimitStroops) || BigInt(input.feeLimitStroops) > 10_000_000n)
    throw new PlaygroundError('INVALID_INTENT', 422, 'Fee limit must be a bounded stroop integer.', 'Review the fee cap; never sign an unbounded fee.');
  if (!/^\d{1,20}$/.test(input.deadline) || BigInt(input.deadline) <= 0n)
    throw new PlaygroundError('INVALID_INTENT', 422, 'Deadline must be a positive Unix timestamp.', 'Set a short explicit deadline.');
  if (input.amount !== undefined) {
    const amount = parseCanonical(input.amount, 'amount');
    if (amount <= 0n || amount > (1n << 127n) - 1n)
      throw new PlaygroundError('INVALID_INTENT', 422, 'Amount must be a positive i128 base-unit integer.', 'Use the exact base-unit amount.');
  }
  if (input.operations.length === 0 || input.operations.length > 4)
    throw new PlaygroundError('INVALID_INTENT', 422, 'Intent must contain 1–4 allowlisted operations.', 'Use one reviewed operation per submission.');
  for (const op of input.operations) {
    if (!['invoke-contract', 'deployer-api'].includes(op.kind))
      throw new PlaygroundError('INVALID_INTENT', 422, 'Unknown operation kind in intent.', 'Build intent through the typed adapter.');
    if (!Array.isArray(op.argsXdr) || op.argsXdr.some((arg) => typeof arg !== 'string' || arg.length > 16384))
      throw new PlaygroundError('INVALID_INTENT', 422, 'Operation arguments must be bounded XDR strings.', 'Encode arguments with the pinned SDK.');
  }
  if (input.destination !== undefined && !/^https:\/\/dev\.api\.trustlesswork\.com(\/|$)/.test(input.destination))
    throw new PlaygroundError('INVALID_DESTINATION', 422, 'Destination must stay on the approved Trustless Work development API origin.', 'Use only https://dev.api.trustlesswork.com.');
  const body = {
    version: 1 as const,
    operation: input.operation,
    network: 'testnet' as const,
    passphrase: TRUSTLESS_WORK_PINNED.passphrase,
    apiOrigin: TRUSTLESS_WORK_PINNED.apiOrigin,
    ...(input.contract ? { contract: input.contract } : {}),
    source: input.source,
    role: input.role,
    operations: input.operations,
    ...(input.amount !== undefined ? { amount: input.amount } : {}),
    feeLimitStroops: input.feeLimitStroops,
    deadline: input.deadline,
    destination: input.destination ?? TRUSTLESS_WORK_PINNED.apiOrigin,
    ...(input.authEntryCount !== undefined ? { authEntryCount: input.authEntryCount } : {}),
    ...(input.engagementId ? { engagementId: input.engagementId } : {}),
  };
  return { ...body, intentHash: sha256(canonical(body)) };
}

export interface PreparedTransactionCheck {
  valid: boolean;
  code?: string;
  message?: string;
  next?: string;
  operations: number;
  fee: string;
  source?: string;
}

/** Validate a prepared envelope against an independently built intent before signing. */
export function validatePreparedTransaction(envelopeXdr: string, intent: TrustlessIntent): PreparedTransactionCheck {
  const reject = (code: string, message: string, next: string): PreparedTransactionCheck => ({
    valid: false,
    code,
    message,
    next,
    operations: 0,
    fee: '0',
  });
  if (intent.network !== 'testnet' || intent.passphrase !== TRUSTLESS_WORK_PINNED.passphrase)
    return reject('WRONG_NETWORK', 'Intent is not bound to Stellar testnet.', 'Rebuild the intent with the pinned testnet configuration. No mainnet path exists.');
  let transaction;
  try {
    transaction = TransactionBuilder.fromXDR(envelopeXdr, TRUSTLESS_WORK_PINNED.passphrase);
  } catch {
    return reject('INVALID_ENVELOPE', 'Prepared envelope XDR could not be decoded for testnet.', 'Request a fresh prepared transaction.');
  }
  if ((transaction as unknown as { innerTransaction?: unknown }).innerTransaction)
    return reject('UNSUPPORTED_ENVELOPE', 'Fee-bump envelopes are rejected.', 'Use a single v1 transaction.');
  const tx = transaction as unknown as {
    source: string;
    sequence: string;
    timeBounds?: { maxTime: string };
    fee: string;
    operations: Array<{
      type: string;
      source?: string;
      func?: { invokeContract?: { contractAddress?: () => { toString?: () => string }; functionName?: () => string } };
      auth?: unknown[];
    }>;
    signatures: Array<unknown>;
  };
  if (tx.source !== intent.source)
    return reject('WRONG_SOURCE', `Prepared source ${tx.source} does not match the reviewed intent source ${intent.source}.`, 'Reject the payload and build a fresh intent.');
  if (BigInt(tx.fee) > BigInt(intent.feeLimitStroops))
    return reject('FEE_TOO_HIGH', `Prepared fee ${tx.fee} exceeds the reviewed limit ${intent.feeLimitStroops}.`, 'Reject the payload; do not raise the fee without a fresh review.');
  if (tx.operations.length !== intent.operations.length)
    return reject(
      'EXTRA_OPERATIONS',
      `Prepared transaction has ${tx.operations.length} operations; the reviewed intent has ${intent.operations.length}.`,
      'Reject extra or missing operations and request a fresh prepared transaction.',
    );
  if (tx.operations.some((op) => op.source))
    return reject('OPERATION_SOURCE_OVERRIDE', 'Prepared transaction overrides an operation source.', 'Reject the payload; only the reviewed source may sign.');
  if (tx.signatures.length > 0)
    return reject('ALREADY_SIGNED', 'Prepared envelope already contains signatures.', 'Request an unsigned payload before applying the reviewed test signer.');
  const deadline = tx.timeBounds?.maxTime;
  if (!deadline || BigInt(deadline) <= BigInt(Math.floor(Date.now() / 1000)) ||
      BigInt(deadline) > BigInt(intent.deadline))
    return reject('INVALID_DEADLINE', 'The prepared transaction has an expired or unreviewed time limit.', 'Request a fresh bounded envelope.');
  const authCount = tx.operations.reduce((count, op) => count + (op.auth?.length ?? 0), 0);
  if (authCount !== (intent.authEntryCount ?? 0))
    return reject('UNEXPECTED_AUTH', 'Authorization entry count differs from the reviewed intent.', 'Check the required signers.');
  for (let index = 0; index < tx.operations.length; index++) {
    const op = tx.operations[index]!;
    const expected = intent.operations[index]!;
    if (expected.kind !== 'invoke-contract' || !expected.contract || !expected.function ||
        (intent.contract && intent.contract !== expected.contract))
      return reject('UNVERIFIED_OPERATION', 'The exact contract and function must be independently reviewed.',
        'Do not sign opaque deployer payloads. Provide a concrete contract invocation.');
    if (op.type !== 'invokeHostFunction')
      return reject('UNEXPECTED_OPERATION', `Operation ${index} is ${op.type}, expected invokeHostFunction.`, 'Reject the payload and review the prepared action.');
    const invoke = (op as unknown as {
      func?: {
        invokeContract?: {
          contractAddress?: { contractId?: Uint8Array | { value?: Uint8Array } };
          functionName?: { toString?: () => string } | string;
          args?: unknown[];
        };
      };
    }).func?.invokeContract;
    if (!invoke)
      return reject('UNEXPECTED_OPERATION', `Operation ${index} is not an invoke-contract call.`, 'Reject the payload and review the prepared action.');
    const rawId = invoke.contractAddress?.contractId;
    const idBytes = rawId instanceof Uint8Array ? rawId : (rawId as { value?: Uint8Array } | undefined)?.value;
    if (expected.contract) {
      const contract = idBytes ? StrKey.encodeContract(Buffer.from(idBytes)) : '';
      if (!contract || contract !== expected.contract)
        return reject('WRONG_CONTRACT', `Operation ${index} targets ${contract || 'an unknown contract'}, not ${expected.contract}.`, 'Reject the payload and rebuild intent from the deployed escrow address.');
    }
    if (expected.function) {
      const fn = typeof invoke.functionName === 'string' ? invoke.functionName : invoke.functionName?.toString?.() ?? '';
      if (fn !== expected.function)
        return reject('WRONG_FUNCTION', `Operation ${index} calls ${fn}, not ${expected.function}.`, 'Reject the payload and rebuild intent.');
    }
    {
      const actual = (invoke.args ?? []).map((arg) => {
        const candidate = arg as { toXdr?: (format: string) => string };
        return typeof candidate.toXdr === 'function' ? candidate.toXdr('base64') : '';
      });
      if (canonical(actual) !== canonical(expected.argsXdr))
        return reject('CHANGED_ARGUMENTS', `Operation ${index} arguments do not match the independently constructed intent.`, 'Reject altered invocation payloads and request fresh preparation.');
    }
  }
  return {
    valid: true,
    operations: tx.operations.length,
    fee: tx.fee,
    source: tx.source,
  };
}

export interface TrustlessReview {
  version: 1;
  id: string;
  createdAt: string;
  intent: TrustlessIntent;
  publicAction: string;
  requiresExplicitApproval: true;
  approved: boolean;
  approvedAt?: string;
  approvalDigest: string;
}

export function createTrustlessReview(intent: TrustlessIntent): TrustlessReview {
  const body = {
    version: 1 as const,
    id: 'tw-review-' + randomUUID(),
    createdAt: new Date().toISOString(),
    intent,
    publicAction: `${intent.operation} on Stellar testnet as ${intent.role} from source ${intent.source.slice(0, 6)}…${intent.source.slice(-4)}`,
    requiresExplicitApproval: true as const,
    approved: false,
  };
  return { ...body, approvalDigest: sha256(canonical(body)) };
}

export function approveTrustlessReview(review: TrustlessReview, explicitApproval: boolean): TrustlessReview {
  if (explicitApproval !== true)
    throw new PlaygroundError('REVIEW_NOT_APPROVED', 422, 'A human must explicitly approve the reviewed public action.', 'Show the review screen and confirm the exact action.');
  const body = {
    ...review,
    approved: true,
    approvedAt: new Date().toISOString(),
  };
  const { approvalDigest: _old, ...rest } = body;
  return { ...rest, approvalDigest: sha256(canonical(rest)) } as TrustlessReview;
}

export function reviewMatchesIntent(review: TrustlessReview, intent: TrustlessIntent): boolean {
  return (
    review.intent.intentHash === intent.intentHash &&
    review.approved === true &&
    canonical(review.intent) === canonical(intent)
  );
}

/** Isolated Trustless Work testnet adapter config. Disabled by default; never mainnet. */
export interface TrustlessTestnetConfig {
  enabled: boolean;
  operatorApproved: boolean;
  apiKeyPresent: boolean;
  apiOrigin: string;
  rpcUrl: string;
  passphrase: string;
  network: string;
}

export function resolveTrustlessTestnetConfig(env: Record<string, string | undefined> = process.env): TrustlessTestnetConfig {
  const passphrase = env.SOROBOX_TW_NETWORK_PASSPHRASE ?? TRUSTLESS_WORK_PINNED.passphrase;
  const apiOrigin = (env.SOROBOX_TW_API_BASE ?? TRUSTLESS_WORK_PINNED.apiOrigin).replace(/\/$/, '');
  const rpcUrl = (env.SOROBOX_TW_RPC_URL ?? TRUSTLESS_WORK_PINNED.rpcUrl).replace(/\/$/, '');
  if (apiOrigin !== TRUSTLESS_WORK_PINNED.apiOrigin)
    throw new PlaygroundError('UNSUPPORTED_DESTINATION', 422, 'Trustless Work API destination is not the approved development origin.', 'Remove the override and use https://dev.api.trustlesswork.com.');
  if (rpcUrl !== TRUSTLESS_WORK_PINNED.rpcUrl)
    throw new PlaygroundError('UNSUPPORTED_DESTINATION', 422, 'Trustless Work RPC destination is not the pinned Stellar testnet RPC.', 'Remove the override and use https://soroban-testnet.stellar.org.');
  if (passphrase !== TRUSTLESS_WORK_PINNED.passphrase)
    throw new PlaygroundError('UNSUPPORTED_NETWORK', 422, 'Trustless Work integration is testnet-only; no mainnet path exists.', 'Set the pinned Stellar testnet passphrase.');
  return {
    enabled: env.SOROBOX_TW_TESTNET_ENABLED === '1',
    operatorApproved: env.SOROBOX_TW_OPERATOR_APPROVED === '1',
    apiKeyPresent: Boolean(env.SOROBOX_TW_TESTNET_API_KEY),
    apiOrigin,
    rpcUrl,
    passphrase,
    network: 'testnet',
  };
}

export class TrustlessApiError extends Error {
  constructor(
    readonly code: string,
    readonly phase: 'validation' | 'api' | 'signing' | 'submission' | 'confirmation',
    readonly status: number | null,
    message: string,
    readonly next: string,
    readonly retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = 'TrustlessApiError';
  }
}

export interface TrustlessTransport {
  fetch: typeof fetch;
}

const MAX_RESPONSE_BYTES = 256 * 1024;

/** Narrow Trustless Work API client with fixed origin, no redirects and bounded parsing. */
export class TrustlessWorkApiClient {
  private readonly apiKey: string;
  private readonly timeoutMs: number;
  constructor(options: { apiKey?: string; transport?: TrustlessTransport; timeoutMs?: number } = {}) {
    this.apiKey = options.apiKey ?? '';
    this.transport = options.transport ?? { fetch };
    this.timeoutMs = options.timeoutMs ?? 15_000;
  }
  private readonly transport: TrustlessTransport;

  private async call(
    method: 'GET' | 'POST',
    path: string,
    body?: unknown,
  ): Promise<{ status: number; data: unknown }> {
    if (typeof path !== 'string' || !path.startsWith('/') || path.includes('..'))
      throw new TrustlessApiError('INVALID_PATH', 'validation', null, 'Invalid Trustless Work API path.', 'Use a typed adapter operation.');
    const url = TRUSTLESS_WORK_PINNED.apiOrigin + path;
    if (new URL(url).origin !== TRUSTLESS_WORK_PINNED.apiOrigin)
      throw new TrustlessApiError('UNSUPPORTED_DESTINATION', 'validation', null, 'Destination escaped the approved API origin.', 'Keep all requests on https://dev.api.trustlesswork.com.');
    if (!this.apiKey)
      throw new TrustlessApiError('MISSING_CREDENTIALS', 'validation', null, 'Trustless Work API credentials are not configured on the backend.', 'Set SOROBOX_TW_TESTNET_API_KEY in the backend environment for a separately approved run.');
    let response: Response;
    try {
      response = await this.transport.fetch(url, {
        method,
        redirect: 'error',
        signal: AbortSignal.timeout(this.timeoutMs),
        headers: {
          accept: 'application/json',
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
          Authorization: `Bearer ${this.apiKey}`,
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch (error) {
      const name = (error as { name?: string }).name;
      throw new TrustlessApiError(
        name === 'TimeoutError' || name === 'AbortError' ? 'API_TIMEOUT' : 'API_TRANSPORT_ERROR',
        'submission',
        null,
        `Trustless Work request failed (${name === 'TimeoutError' || name === 'AbortError' ? 'timeout' : 'transport error'}); submission outcome is ambiguous.`,
        'Persist the intended hash and reconcile by hash before any retry; never resubmit blindly.',
      );
    }
    if (response.status === 401)
      throw new TrustlessApiError('API_UNAUTHORIZED', 'api', 401, 'Trustless Work rejected the API key (HTTP 401).', 'Verify the backend-only project key and dedicated testnet project; do not log or display the key.');
    if (response.status === 429) {
      const retryAfter = Number(response.headers.get('retry-after') ?? '0');
      throw new TrustlessApiError(
        'API_RATE_LIMITED',
        'api',
        429,
        'Trustless Work rate limited this request (HTTP 429).',
        'Wait for the Retry-After interval before retrying idempotent reads; do not duplicate submissions.',
        Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : undefined,
      );
    }
    if (!response.ok)
      throw new TrustlessApiError('API_HTTP_ERROR', 'api', response.status, `Trustless Work returned HTTP ${response.status}.`, 'Inspect the sanitized error envelope and correct the request before retrying.');
    const reader = response.body?.getReader();
    if (!reader) throw new TrustlessApiError('API_MALFORMED', 'api', response.status, 'Trustless Work returned an empty response body.', 'Retry the read or capture the failure for review.');
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > MAX_RESPONSE_BYTES)
          throw new TrustlessApiError('API_RESPONSE_TOO_LARGE', 'api', response.status, 'Trustless Work response exceeded 256 KiB.', 'Inspect the API state out of band; do not parse unbounded payloads.');
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    let data: unknown;
    try {
      data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
      throw new TrustlessApiError('API_MALFORMED', 'api', response.status, 'Trustless Work returned malformed JSON.', 'Capture the sanitized failure and verify the current API specification.');
    }
    return { status: response.status, data };
  }

  async requestPreparedTransaction(operation: TestnetOperation, intent: TrustlessIntent) {
    if (intent.network !== 'testnet' || intent.apiOrigin !== TRUSTLESS_WORK_PINNED.apiOrigin)
      throw new TrustlessApiError('UNSUPPORTED_DESTINATION', 'validation', null, 'Intent is not bound to the approved testnet API origin.', 'Rebuild the intent.');
    const paths: Record<TestnetOperation, string> = {
      'deploy-single-release': '/deployer/single-release',
      'fund-escrow': '/escrow/single-release/fund-escrow',
      'mark-milestone-complete': '/escrow/single-release/change-milestone-status',
      'approve-milestone': '/escrow/single-release/approve-milestone',
      'release-funds': '/escrow/single-release/release-funds',
      'incorrect-release-role': '/escrow/single-release/release-funds',
    };
    const { data } = await this.call('POST', paths[operation], {
      operation,
      intentHash: intent.intentHash,
      source: intent.source,
      contract: intent.contract,
      role: intent.role,
      amount: intent.amount,
      engagementId: intent.engagementId,
    });
    if (!data || typeof data !== 'object' || Array.isArray(data))
      throw new TrustlessApiError('API_MALFORMED', 'api', 200, 'Prepared transaction response is not an object.', 'Verify the current API specification before signing.');
    const record = data as Record<string, unknown>;
    const unsignedXdr =
      typeof record.unsignedXdr === 'string'
        ? record.unsignedXdr
        : typeof record.xdr === 'string'
          ? record.xdr
          : typeof record.unsignedTransaction === 'string'
            ? record.unsignedTransaction
            : null;
    if (!unsignedXdr)
      throw new TrustlessApiError('API_MALFORMED', 'api', 200, 'Prepared transaction response omitted unsigned XDR.', 'Verify the current API specification before signing; do not guess field names.');
    const check = validatePreparedTransaction(unsignedXdr, intent);
    if (!check.valid)
      throw new TrustlessApiError(check.code ?? 'INTENT_MISMATCH', 'validation', 200, check.message ?? 'Prepared transaction does not match intent.', check.next ?? 'Reject the payload.');
    return { unsignedXdr, check, raw: data };
  }

  async queryTransactionByHash(hash: string, rpc?: { call(method: string, params: Record<string, unknown>): Promise<unknown> }) {
    if (!/^[a-f0-9]{64}$/.test(hash))
      throw new TrustlessApiError('INVALID_HASH', 'validation', null, 'Transaction hash must be 64 hex characters.', 'Use the persisted intended hash.');
    if (!rpc)
      throw new TrustlessApiError('API_SPEC_UNVERIFIED', 'api', null, 'No verified read-only RPC transport was supplied for hash reconciliation.', 'Use the pinned testnet getTransaction RPC for reconciliation.');
    return rpc.call('getTransaction', { hash });
  }
}

export interface SubmissionRecord {
  id: string;
  sourceAccount: string;
  operation: TestnetOperation;
  intendedHash: string;
  intentHash: string;
  state: 'prepared' | 'submitting' | 'submitted' | 'confirmed' | 'pending_reconciliation' | 'failed';
  attempts: number;
  createdAt: string;
  updatedAt: string;
  receipt?: unknown;
  error?: string;
}

/** Persistent submission journal that serializes per source and prevents duplicate writes. */
export class SubmissionJournal {
  private db: DatabaseSync;
  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec(`PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS submissions(
  id TEXT PRIMARY KEY,
  source TEXT NOT NULL,
  operation TEXT NOT NULL,
  intended_hash TEXT NOT NULL,
  intent_hash TEXT NOT NULL,
  state TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  receipt TEXT,
  error TEXT
);`);
  }
  close() {
    this.db.close();
  }
  activeForSource(sourceAccount: string): SubmissionRecord | undefined {
    const row = this.db
      .prepare("SELECT * FROM submissions WHERE source=? AND state IN ('prepared','submitting','submitted','pending_reconciliation') ORDER BY created_at DESC LIMIT 1")
      .get(sourceAccount);
    return row ? this.record(row) : undefined;
  }
  private record(row: Record<string, unknown>): SubmissionRecord {
    return {
      id: String(row.id),
      sourceAccount: String(row.source),
      operation: String(row.operation) as TestnetOperation,
      intendedHash: String(row.intended_hash),
      intentHash: String(row.intent_hash),
      state: String(row.state) as SubmissionRecord['state'],
      attempts: Number(row.attempts),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
      ...(row.receipt ? { receipt: JSON.parse(String(row.receipt)) } : {}),
      ...(row.error ? { error: String(row.error) } : {}),
    };
  }
  list(): SubmissionRecord[] {
    return this.db
      .prepare('SELECT * FROM submissions ORDER BY created_at DESC')
      .all()
      .map((row) => this.record(row as Record<string, unknown>));
  }
  get(id: string): SubmissionRecord | undefined {
    const row = this.db.prepare('SELECT * FROM submissions WHERE id=?').get(id);
    return row ? this.record(row as Record<string, unknown>) : undefined;
  }
  begin(input: {
    id?: string;
    sourceAccount: string;
    operation: TestnetOperation;
    intendedHash: string;
    intentHash: string;
  }): SubmissionRecord {
    if (!/^[a-f0-9]{64}$/.test(input.intendedHash))
      throw new TrustlessApiError('INVALID_HASH', 'validation', null, 'Intended transaction hash must be 64 hex characters.', 'Persist the exact intended hash before submission.');
    const active = this.activeForSource(input.sourceAccount);
    if (active)
      throw new TrustlessApiError(
        'DUPLICATE_SUBMISSION',
        'submission',
        409,
        `Source account already has an unresolved ${active.operation} submission (${active.id}).`,
        'Reconcile the existing submission by hash before starting another write.',
      );
    const id = input.id ?? 'tw-' + randomUUID();
    const now = new Date().toISOString();
    this.db
      .prepare(
        'INSERT INTO submissions(id,source,operation,intended_hash,intent_hash,state,attempts,created_at,updated_at) VALUES(?,?,?,?,?,?,0,?,?)',
      )
      .run(id, input.sourceAccount, input.operation, input.intendedHash, input.intentHash, 'prepared', now, now);
    return this.get(id)!;
  }
  markSubmitting(id: string): SubmissionRecord {
    const row = this.get(id);
    if (!row) throw new TrustlessApiError('SUBMISSION_NOT_FOUND', 'submission', 404, 'Submission record not found.', 'Start with a persisted submission.');
    if (row.state !== 'prepared' && row.state !== 'pending_reconciliation')
      throw new TrustlessApiError('INVALID_TRANSITION', 'submission', 409, `Cannot submit from state ${row.state}.`, 'Reconcile or inspect the existing state.');
    this.db
      .prepare("UPDATE submissions SET state='submitting', attempts=attempts+1, updated_at=? WHERE id=?")
      .run(new Date().toISOString(), id);
    return this.get(id)!;
  }
  markSubmitted(id: string, receipt?: unknown): SubmissionRecord {
    this.db
      .prepare("UPDATE submissions SET state='submitted', receipt=?, updated_at=? WHERE id=?")
      .run(receipt === undefined ? null : JSON.stringify(receipt), new Date().toISOString(), id);
    return this.get(id)!;
  }
  markPending(id: string, error: string): SubmissionRecord {
    this.db
      .prepare("UPDATE submissions SET state='pending_reconciliation', error=?, updated_at=? WHERE id=?")
      .run(error.slice(0, 500), new Date().toISOString(), id);
    return this.get(id)!;
  }
  markConfirmed(id: string, receipt: unknown): SubmissionRecord {
    this.db
      .prepare("UPDATE submissions SET state='confirmed', receipt=?, error=NULL, updated_at=? WHERE id=?")
      .run(JSON.stringify(receipt), new Date().toISOString(), id);
    return this.get(id)!;
  }
  markFailed(id: string, error: string): SubmissionRecord {
    this.db
      .prepare("UPDATE submissions SET state='failed', error=?, updated_at=? WHERE id=?")
      .run(error.slice(0, 500), new Date().toISOString(), id);
    return this.get(id)!;
  }
  /** Reconcile ambiguous submissions by persisted hash on restart. */
  async reconcile(
    lookup: (hash: string) => Promise<
      | { status: 'SUCCESS'; ledger?: number; hash?: string; returnValue?: unknown }
      | { status: 'FAILED'; error: string }
      | { status: 'NOT_FOUND' }
      | { status: 'PENDING' }
    >,
  ) {
    const pending = this.list().filter((row) =>
      ['submitting', 'submitted', 'pending_reconciliation'].includes(row.state),
    );
    const results: SubmissionRecord[] = [];
    for (const record of pending) {
      let outcome;
      try {
        outcome = await lookup(record.intendedHash);
      } catch (error) {
        results.push(this.markPending(record.id, `Reconciliation error: ${(error as Error).message}`));
        continue;
      }
      if (outcome.status === 'SUCCESS') results.push(this.markConfirmed(record.id, outcome));
      else if (outcome.status === 'FAILED') results.push(this.markFailed(record.id, outcome.error));
      else if (outcome.status === 'PENDING') results.push(this.markPending(record.id, 'Chain status still pending.'));
      else results.push(this.markPending(record.id, 'Transaction not observed yet; keep pending and reconcile again.'));
    }
    return results;
  }
}

/**
 * Gated submission orchestrator. Refuses to write unless the integration is
 * explicitly enabled and the operator approved a review. Tests use only mocked
 * transports; no live transaction is sent by this module.
 */
export class TrustlessTestnetGate {
  readonly config: TrustlessTestnetConfig;
  constructor(env: Record<string, string | undefined> = process.env) {
    this.config = resolveTrustlessTestnetConfig(env);
  }
  assertWritable(approval: { approved?: boolean; env?: Record<string, string | undefined> } = {}) {
    const env = approval.env;
    const enabled = env ? env.SOROBOX_TW_TESTNET_ENABLED === '1' : this.config.enabled;
    const operatorApproved = env ? env.SOROBOX_TW_OPERATOR_APPROVED === '1' : this.config.operatorApproved;
    const apiKey = env ? Boolean(env.SOROBOX_TW_TESTNET_API_KEY) : this.config.apiKeyPresent;
    if (!enabled || !operatorApproved || !apiKey || approval.approved !== true) {
      const missing: string[] = [];
      if (!enabled) missing.push('SOROBOX_TW_TESTNET_ENABLED=1');
      if (!operatorApproved) missing.push('SOROBOX_TW_OPERATOR_APPROVED=1');
      if (!apiKey) missing.push('SOROBOX_TW_TESTNET_API_KEY');
      if (approval.approved !== true) missing.push('explicit review approval');
      throw new TrustlessApiError(
        'TESTNET_INTEGRATION_DISABLED',
        'validation',
        403,
        `Trustless Work testnet writes are disabled. Missing gate(s): ${missing.join(', ')}.`,
        'Provide dedicated testnet identities, a backend-only API key and separate explicit operator approval before enabling writes. No mainnet path exists.',
      );
    }
    return true;
  }
  assertPrepared(review: TrustlessReview, intent: TrustlessIntent, preparedXdr: string) {
    this.assertWritable({ approved: review.approved });
    if (!reviewMatchesIntent(review, intent))
      throw new TrustlessApiError('REVIEW_REQUIRED', 'validation', 409, 'Prepared action does not match an explicitly approved review.', 'Require fresh review and approval after any change.');
    return validatePreparedTransaction(preparedXdr, intent);
  }
}

// Read-only comparison. The local teaching fixture and upstream release can
// have different signatures. Never treat matching names as authorization.
export async function escrowInterface(address: unknown, reader?: Parameters<typeof readTestnetCode>[1]) {
  const { contract, bytes, digest, ledger } = await readTestnetCode(address, reader);
  const spec = await stellarContract.Spec.fromWasm(bytes);
  const functions = spec.funcs().map(fn => ({
    name: fn.name.toString(),
    inputs: fn.inputs.map(i => i.name.toString()),
    signatureHash: createHash('sha256').update(fn.toXdr()).digest('hex'),
  }));
  const missing = ['fund_escrow','approve_milestone','release_funds'].filter(name => !functions.some(f => f.name === name));
  return { contract, digest, ledger, functions, missing, writesEnabled: false as const };
}
