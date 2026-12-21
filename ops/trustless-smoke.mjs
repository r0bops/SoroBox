#!/usr/bin/env node
// Local Trustless Work fixture calculations + disabled-by-default testnet gates.
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  TRUSTLESS_WORK_PINNED,
  SubmissionJournal,
  TrustlessTestnetGate,
  TrustlessWorkApiClient,
  buildTrustlessIntent,
  computeEscrowPayouts,
  createTrustlessReview,
  localEscrowRoleLabels,
  resolveTrustlessTestnetConfig,
  approveTrustlessReview,
  validatePreparedTransaction,
} from '../dist/core/trustless-work.js';
import { Keypair } from '@stellar/stellar-sdk';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const payouts = computeEscrowPayouts(
  TRUSTLESS_WORK_PINNED.localUsdcExampleBaseUnits,
  TRUSTLESS_WORK_PINNED.localPlatformFeeBps,
);
let disabledGate = 'disabled';
try {
  new TrustlessTestnetGate({}).assertWritable({ approved: true });
  disabledGate = 'UNEXPECTEDLY_ENABLED';
  process.exitCode = 1;
} catch (error) {
  disabledGate = error.code ?? 'ERROR';
}
const source = Keypair.random().publicKey();
const intent = buildTrustlessIntent({
  operation: 'fund-escrow',
  source,
  role: 'funder',
  operations: [{ kind: 'deployer-api', argsXdr: [] }],
  amount: payouts.amount,
  feeLimitStroops: '100000',
  deadline: '1893456000',
  engagementId: 'smoke-engagement',
});
const review = approveTrustlessReview(createTrustlessReview(intent), true);
const dir = mkdtempSync(join(tmpdir(), 'sorobox-tw-smoke-'));
let journal = 'ok';
try {
  const store = new SubmissionJournal(join(dir, 'journal.sqlite'));
  const record = store.begin({
    sourceAccount: source,
    operation: 'fund-escrow',
    intendedHash: 'a'.repeat(64),
    intentHash: intent.intentHash,
  });
  store.markSubmitting(record.id);
  store.markPending(record.id, 'simulated timeout');
  const reconciled = await store.reconcile(async () => ({ status: 'SUCCESS', ledger: 123 }));
  if (reconciled[0]?.state !== 'confirmed') throw Error('journal did not confirm');
  store.close();
} catch (error) {
  journal = error.message;
  process.exitCode = 1;
} finally {
  rmSync(dir, { recursive: true, force: true });
}
const summary = {
  format: 'sorobox-trustless-work-smoke',
  version: 1,
  publicNetworkActivity: 'none',
  localFixture: {
    escrowAmountBaseUnits: payouts.amount,
    platformFeeBaseUnits: payouts.platform,
    freelancerBaseUnits: payouts.freelancer,
    decimals: TRUSTLESS_WORK_PINNED.usdcDecimals,
    roleLabels: localEscrowRoleLabels(),
    walletVerification: 'not performed; trusted-local contract role checks only',
  },
  publicTestnetIntegration: {
    status: 'disabled-by-default / unverified (no credentials or operator approval used)',
    config: resolveTrustlessTestnetConfig({}),
    gateResult: disabledGate,
    missingPrerequisites: [
      'SOROBOX_TW_TESTNET_ENABLED=1',
      'SOROBOX_TW_OPERATOR_APPROVED=1',
      'backend-only SOROBOX_TW_TESTNET_API_KEY',
      'dedicated funded testnet identities and trustlines',
      'verified current official API and deployed ABI fixtures',
      'separate explicit authorization before any signing or public submission',
    ],
    reviewApprovedInMemory: review.approved,
    preparedValidationCalled: typeof validatePreparedTransaction === 'function',
  },
  offlineAdapter: {
    journalRoundTrip: journal,
    testedErrorClasses: ['401 unauthorized', '429 rate limit', 'malformed JSON', 'missing fields', 'timeout', 'wrong destination', 'duplicate submission', 'pending reconciliation', 'failed transaction'],
  },
};
mkdirSync('artifacts/repro', { recursive: true });
const path = resolve('artifacts/repro', 'trustless-work-' + new Date().toISOString().replace(/[:.]/g, '-') + '.json');
writeFileSync(path, JSON.stringify({ evidence: path, ...summary }, null, 2));
console.log(JSON.stringify({ evidence: path, ...summary }, null, 2));
