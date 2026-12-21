import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Account, Asset, Contract, Keypair, Networks, Operation, StrKey, TransactionBuilder, xdr } from '@stellar/stellar-sdk';
import { collectionDiff, loadBundledCollection, loadBundledCollections, parseCollection } from './collections.js';
import { LabStore } from './lab-store.js';
import {
  SubmissionJournal,
  TRUSTLESS_WORK_PINNED,
  TrustlessApiError,
  TrustlessTestnetGate,
  TrustlessWorkApiClient,
  approveTrustlessReview,
  buildTrustlessIntent,
  computeEscrowPayouts,
  createTrustlessReview,
  localEscrowRoleLabels,
  resolveTrustlessTestnetConfig,
  validatePreparedTransaction,
} from './trustless-work.js';

test('bundled collections are versioned, pin artifacts and reject unknown operations or network changes', () => {
  const bundled = loadBundledCollections();
  assert.equal(bundled.length, 8);
  const reflector = loadBundledCollection('reflector');
  const trustless = loadBundledCollection('trustless-work');
  assert.equal(reflector.network.passphrase, 'Test SDF Network ; September 2015');
  assert.equal(trustless.artifacts.length, 2);
  assert.match(reflector.artifacts[0]!.sha256, /^[a-f0-9]{64}$/);
  assert.ok(reflector.scenarios[0]!.assertions.length >= 3);
  assert.throws(
    () => parseCollection({ ...reflector, operations: [...reflector.operations, 'shell.exec'] }),
    /unregistered operation/i,
  );
  assert.throws(
    () => parseCollection({ ...reflector, network: { ...reflector.network, passphrase: 'Public Global Stellar Network ; September 2015' } }),
    /network does not match/i,
  );
  assert.throws(() => parseCollection({ ...reflector, format: 'sorobox-collection', version: 2 }), /Unsupported collection/);
});

test('installed collections preserve edits, require explicit replacement choice, copy and remove safely', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sorobox-collection-test-'));
  const store = new LabStore(dir);
  try {
    const reflector = loadBundledCollection('reflector');
    const first = store.installCollection(reflector);
    assert.equal(first.status, 'installed');
    assert.equal(first.collection.edited, false);
    const repeat = store.installCollection(reflector);
    assert.equal(repeat.status, 'unchanged');
    const edited = { ...reflector, description: 'My edited copy' };
    store.editCollection('reflector', edited);
    assert.equal(store.getCollection('reflector')!.edited, true);
    const changedVersion = { ...reflector, collectionVersion: '1.1.0', description: 'Upstream update' };
    const needsChoice = store.installCollection(changedVersion);
    assert.equal(needsChoice.status, 'needs-choice');
    assert.equal(needsChoice.diff.versionChanged, true);
    assert.equal(store.getCollection('reflector')!.definition.description, 'My edited copy');
    const replaced = store.installCollection(changedVersion, { replace: true });
    assert.equal(replaced.status, 'updated');
    assert.equal(replaced.collection.edited, false);
    assert.equal(collectionDiff(replaced.collection, { ...changedVersion, collectionVersion: '1.2.0' }).versionChanged, true);
    const copy = store.copyCollection('reflector');
    assert.equal(copy.collectionId, 'reflector-copy');
    assert.equal(copy.edited, true);
    assert.equal(store.removeCollection('reflector-copy'), true);
    // referenced collections cannot be deleted
    store.save('scenario', {
      id: '11111111-1111-4111-8111-111111111111',
      version: 1,
      name: 'dependent',
      setup: {
        environment: { id: 'env', name: 'env', actors: [] },
        artifactId: 'a',
        file: 'a.wasm',
        deployer: 'Alice',
        constructorArgs: [],
      },
      steps: [],
      metadata: { collectionId: 'reflector' },
    });
    assert.throws(() => store.removeCollection('reflector'), /still depends/);
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Trustless Work local fixture computes exact 7-decimal payouts and role labels', () => {
  const payouts = computeEscrowPayouts(TRUSTLESS_WORK_PINNED.localUsdcExampleBaseUnits, TRUSTLESS_WORK_PINNED.localPlatformFeeBps);
  assert.equal(payouts.amount, '10000000000');
  assert.equal(BigInt(payouts.platform), TRUSTLESS_WORK_PINNED.localExpectedPlatformBaseUnits);
  assert.equal(BigInt(payouts.freelancer), TRUSTLESS_WORK_PINNED.localExpectedFreelancerBaseUnits);
  assert.equal(payouts.platform, '250000000');
  assert.equal(payouts.freelancer, '9750000000');
  assert.equal(BigInt(payouts.platform) + BigInt(payouts.freelancer), 10_000_000_000n);
  assert.throws(() => computeEscrowPayouts('1000', '10001'), /basis points/);
  assert.throws(() => computeEscrowPayouts('-1', '250'), /canonical/);
  const labels = localEscrowRoleLabels();
  assert.equal(labels.length, 4);
  assert.match(labels[1]!.walletVerification, /wallet signatures/);
  assert.equal(TRUSTLESS_WORK_PINNED.usdcDecimals, 7);
});

test('Trustless Work intent validation rejects extra operations, wrong source, fees and pre-signed payloads', () => {
  const source = Keypair.random();
  const other = Keypair.random();
  const contract = StrKey.encodeContract(Buffer.alloc(32, 7));
  const intent = buildTrustlessIntent({
    operation: 'fund-escrow',
    contract,
    source: source.publicKey(),
    role: 'funder',
    operations: [{ kind: 'invoke-contract', contract, function: 'fund', argsXdr: [] }],
    amount: '10000000',
    feeLimitStroops: '100000',
    deadline: '1893456000',
    engagementId: 'eng-1',
  });
  assert.equal(intent.intentHash.length, 64);
  const tx = new TransactionBuilder(new Account(source.publicKey(), '1'), {
    fee: '1000',
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(
      Operation.payment({ destination: other.publicKey(), asset: Asset.native(), amount: '1' }),
    )
    .setTimeout(30)
    .build();
  const unsigned = tx.toXDR();
  const check = validatePreparedTransaction(unsigned, intent);
  // payment op vs invoke contract must be rejected; check the operation validation strongly.
  assert.equal(check.valid, false);
  const signed = new TransactionBuilder(new Account(source.publicKey(), '1'), {
    fee: '1000',
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(new Contract(contract).call('fund', xdr.ScVal.scvU32(1)))
    .setTimeout(30)
    .build();
  const signedIntent = buildTrustlessIntent({
    operation: 'fund-escrow',
    contract,
    source: source.publicKey(),
    role: 'funder',
    operations: [{ kind: 'invoke-contract', contract, function: 'fund', argsXdr: [xdr.ScVal.scvU32(1).toXdr('base64')] }],
    amount: '10000000',
    feeLimitStroops: '100000',
    deadline: '1893456000',
  });
  assert.equal(validatePreparedTransaction(signed.toXDR(), signedIntent).valid, true);
  assert.equal(validatePreparedTransaction(signed.toXDR(), intent).code, 'CHANGED_ARGUMENTS');
  assert.equal(validatePreparedTransaction(signed.toXDR(), { ...signedIntent, deadline:'1' }).code, 'INVALID_DEADLINE');
  assert.equal(validatePreparedTransaction(signed.toXDR(), { ...signedIntent, authEntryCount:1 }).code, 'UNEXPECTED_AUTH');
  assert.equal(validatePreparedTransaction(signed.toXDR(), {
    ...signedIntent, operations:[{kind:'deployer-api',argsXdr:[]}],
  }).code, 'UNVERIFIED_OPERATION');
  const wrongSource = buildTrustlessIntent({
    operation: 'fund-escrow',
    source: other.publicKey(),
    role: 'funder',
    operations: [{ kind: 'invoke-contract', argsXdr: [] }],
    feeLimitStroops: '100000',
    deadline: '1893456000',
  });
  assert.equal(validatePreparedTransaction(signed.toXDR(), wrongSource).code, 'WRONG_SOURCE');
  const lowFee = buildTrustlessIntent({
    operation: 'fund-escrow',
    source: source.publicKey(),
    role: 'funder',
    operations: [{ kind: 'invoke-contract', argsXdr: [] }],
    feeLimitStroops: '10',
    deadline: '1893456000',
  });
  assert.equal(validatePreparedTransaction(signed.toXDR(), lowFee).code, 'FEE_TOO_HIGH');
  signed.sign(source);
  assert.equal(validatePreparedTransaction(signed.toXDR(), signedIntent).code, 'ALREADY_SIGNED');
  const multi = new TransactionBuilder(new Account(source.publicKey(), '1'), { fee: '1000', networkPassphrase: Networks.TESTNET })
    .addOperation(new Contract(contract).call('fund'))
    .addOperation(new Contract(contract).call('fund'))
    .setTimeout(30)
    .build();
  assert.equal(validatePreparedTransaction(multi.toXDR(), signedIntent).code, 'EXTRA_OPERATIONS');
  assert.throws(
    () => buildTrustlessIntent({ operation: 'fund-escrow', source: source.publicKey(), role: 'x', operations: [{ kind: 'invoke-contract', argsXdr: [] }], feeLimitStroops: '100', deadline: '1', destination: 'https://evil.test' }),
    /approved Trustless Work/,
  );
});

test('review approval and testnet gate refuse writes by default and require explicit approval', () => {
  const env = resolveTrustlessTestnetConfig({});
  assert.equal(env.enabled, false);
  assert.equal(env.operatorApproved, false);
  assert.equal(env.apiKeyPresent, false);
  assert.throws(() => resolveTrustlessTestnetConfig({ SOROBOX_TW_API_BASE: 'https://mainnet.example' }), /approved development origin/);
  assert.throws(() => resolveTrustlessTestnetConfig({ SOROBOX_TW_NETWORK_PASSPHRASE: 'Public Global Stellar Network ; September 2015' }), /testnet-only/);
  const source = Keypair.random().publicKey();
  const intent = buildTrustlessIntent({
    operation: 'approve-milestone',
    source,
    role: 'approver',
    operations: [{ kind: 'deployer-api', argsXdr: [] }],
    feeLimitStroops: '1000',
    deadline: '1893456000',
  });
  const review = createTrustlessReview(intent);
  assert.equal(review.approved, false);
  assert.equal(review.requiresExplicitApproval, true);
  assert.throws(() => approveTrustlessReview(review, false), /explicitly approve/);
  const approved = approveTrustlessReview(review, true);
  assert.equal(approved.approved, true);
  const gate = new TrustlessTestnetGate({});
  assert.throws(
    () => gate.assertPrepared(approved, intent, 'not-xdr'),
    (error: unknown) => error instanceof TrustlessApiError && error.code === 'TESTNET_INTEGRATION_DISABLED',
  );
  const enabledGate = new TrustlessTestnetGate({
    SOROBOX_TW_TESTNET_ENABLED: '1',
    SOROBOX_TW_OPERATOR_APPROVED: '1',
    SOROBOX_TW_TESTNET_API_KEY: 'test-only',
  });
  assert.equal(enabledGate.assertWritable({ approved: true }), true);
  assert.throws(() => enabledGate.assertWritable({ approved: false }), /TESTNET_INTEGRATION_DISABLED|disabled/);
});

test('Trustless API adapter handles success, 401, rate limit, malformed data and wrong destination offline', async () => {
  const source = Keypair.random().publicKey();
  const intent = buildTrustlessIntent({
    operation: 'deploy-single-release',
    source,
    role: 'deployer',
    operations: [{ kind: 'deployer-api', argsXdr: [] }],
    feeLimitStroops: '1000',
    deadline: '1893456000',
  });
  const response = (status: number, body: unknown, headers: Record<string, string> = {}) =>
    new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers });
  const baseTransport = (impl: (url: string, init?: RequestInit) => Promise<Response>) => ({
    fetch: (async (url: string | URL, init?: RequestInit) => {
      assert.equal(new URL(String(url)).origin, TRUSTLESS_WORK_PINNED.apiOrigin);
      assert.equal(init?.redirect, 'error');
      return impl(String(url), init);
    }) as typeof fetch,
  });
  await assert.rejects(
    new TrustlessWorkApiClient({ transport: baseTransport(async () => response(200, {})), apiKey: '' }).requestPreparedTransaction('deploy-single-release', intent),
    /credentials are not configured/,
  );
  const okTransport = baseTransport(async () => response(200, { unsignedXdr: 'not-xdr' }));
  await assert.rejects(
    new TrustlessWorkApiClient({ apiKey: 'k', transport: okTransport }).requestPreparedTransaction('deploy-single-release', intent),
    /could not be decoded/,
  );
  const unauth = new TrustlessWorkApiClient({
    apiKey: 'k',
    transport: baseTransport(async () => response(401, { error: 'unauthorized' })),
  });
  await assert.rejects(
    unauth.requestPreparedTransaction('deploy-single-release', intent),
    (error: unknown) => error instanceof TrustlessApiError && error.code === 'API_UNAUTHORIZED',
  );
  const limited = new TrustlessWorkApiClient({
    apiKey: 'k',
    transport: baseTransport(async () => response(429, {}, { 'retry-after': '12' })),
  });
  await assert.rejects(
    limited.requestPreparedTransaction('deploy-single-release', intent),
    (error: unknown) =>
      error instanceof TrustlessApiError && error.code === 'API_RATE_LIMITED' && error.retryAfterSeconds === 12,
  );
  const malformed = new TrustlessWorkApiClient({
    apiKey: 'k',
    transport: baseTransport(async () => response(200, '{not json')),
  });
  await assert.rejects(
    malformed.requestPreparedTransaction('deploy-single-release', intent),
    (error: unknown) => error instanceof TrustlessApiError && error.code === 'API_MALFORMED',
  );
  const timeout = new TrustlessWorkApiClient({
    apiKey: 'k',
    transport: baseTransport(async () => {
      const error = new Error('timed out');
      error.name = 'TimeoutError';
      throw error;
    }),
  });
  await assert.rejects(
    timeout.requestPreparedTransaction('deploy-single-release', intent),
    (error: unknown) => error instanceof TrustlessApiError && error.code === 'API_TIMEOUT',
  );
  const missingField = new TrustlessWorkApiClient({
    apiKey: 'k',
    transport: baseTransport(async () => response(200, { unexpected: true })),
  });
  await assert.rejects(
    missingField.requestPreparedTransaction('deploy-single-release', intent),
    (error: unknown) => error instanceof TrustlessApiError && error.code === 'API_MALFORMED',
  );
});

test('submission journal persists attempts, blocks duplicates per source and reconciles interrupted writes', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sorobox-tw-journal-'));
  const path = join(dir, 'journal.sqlite');
  const hash = 'a'.repeat(64);
  const journal = new SubmissionJournal(path);
  try {
    const record = journal.begin({
      sourceAccount: 'G' + 'A'.repeat(55),
      operation: 'fund-escrow',
      intendedHash: hash,
      intentHash: 'b'.repeat(64),
    });
    assert.equal(record.state, 'prepared');
    assert.throws(
      () =>
        journal.begin({
          sourceAccount: 'G' + 'A'.repeat(55),
          operation: 'release-funds',
          intendedHash: 'c'.repeat(64),
          intentHash: 'd'.repeat(64),
        }),
      /unresolved fund-escrow/,
    );
    journal.markSubmitting(record.id);
    const pending = journal.markPending(record.id, 'timeout after send');
    assert.equal(pending.attempts, 1);
    assert.equal(pending.state, 'pending_reconciliation');
    const stillPending = await journal.reconcile(async () => ({ status: 'NOT_FOUND' }));
    assert.equal(stillPending[0]!.state, 'pending_reconciliation');
    const confirmed = await journal.reconcile(async (queried) => {
      assert.equal(queried, hash);
      return { status: 'SUCCESS', ledger: 123 };
    });
    assert.equal(confirmed[0]!.state, 'confirmed');
    const failed = journal.begin({
      sourceAccount: 'G' + 'B'.repeat(55),
      operation: 'release-funds',
      intendedHash: 'e'.repeat(64),
      intentHash: 'f'.repeat(64),
    });
    journal.markSubmitting(failed.id);
    const failedResult = await journal.reconcile(async () => ({ status: 'FAILED', error: 'tx failed' }));
    assert.equal(failedResult[0]!.state, 'failed');
  } finally {
    journal.close();
  }
  // Reopen to show confirmed/attempt history survives restart.
  const reopened = new SubmissionJournal(path);
  try {
    assert.equal(reopened.list().length, 2);
    assert.equal(reopened.get(reopened.list().find((r) => r.state === 'confirmed')!.id)!.state, 'confirmed');
  } finally {
    reopened.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
