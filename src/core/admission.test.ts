import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FaultPlan, parseRelayFaultEnv, validateFaultRules } from './faults.js';
import { ADMISSION_PROFILES, admissionProfile, evaluateAdmission } from './admission.js';

test('fault rules are bounded, allowlisted, deterministic and isolated per plan', () => {
  const rules = validateFaultRules([
    { id: 'slow-read', method: 'getLedgerEntries', ordinal: 2, action: 'latency', delayMs: 250 },
    { id: 'drop-once', method: 'getLatestLedger', ordinal: 1, action: 'dropped-read' },
    { id: 'unavailable', method: 'getNetwork', ordinal: 1, action: 'unavailable', repetitions: 2 },
  ]);
  assert.equal(rules.length, 3);
  const plan = new FaultPlan(rules);
  assert.equal(plan.evaluate('getNetwork').outcome, 'error');
  assert.equal(plan.evaluate('getNetwork').outcome, 'error');
  assert.equal(plan.evaluate('getNetwork').outcome, 'pass');
  assert.equal(plan.evaluate('getLatestLedger').code, 'SOROBOX_FAULT_DROPPED_READ');
  assert.equal(plan.evaluate('getLatestLedger').outcome, 'pass');
  assert.equal(plan.evaluate('getLedgerEntries').delayMs, 0);
  const second = plan.evaluate('getLedgerEntries');
  assert.equal(second.delayMs, 250);
  assert.equal(second.outcome, 'pass');
  assert.equal(plan.evaluate('getLedgerEntries').delayMs, 0);
  assert.ok(plan.triggers.length >= 4);
  assert.ok(plan.summary().counts.getNetwork === 3);
  // Independent plan for another worker is unaffected.
  const other = new FaultPlan(rules);
  assert.equal(other.evaluate('getLatestLedger').outcome, 'error');
  for (const bad of [
    [{ id: 'x', method: 'sendTransaction', ordinal: 1, action: 'unavailable' }],
    [{ id: 'x', method: 'getNetwork', ordinal: 1, action: 'latency', delayMs: 999999 }],
    [{ id: 'x', method: 'getNetwork', ordinal: 1, action: 'unavailable', url: 'https://example.com' }],
    Array.from({ length: 9 }, (_, i) => ({ id: `r${i}`, method: 'getNetwork', ordinal: i + 1, action: 'unavailable' })),
  ])
    assert.throws(() => validateFaultRules(bad));
  assert.deepEqual(parseRelayFaultEnv(undefined), []);
  assert.throws(() => parseRelayFaultEnv('{'));
});

const baseEnvelope = {
  networkPassphrase: 'Test SDF Network ; September 2015',
  sourceAccount: 'GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7',
  sequence: '42',
  fee: '100',
  maxFee: '1000',
  operationCount: 1,
  operationTypes: ['invokeHostFunction'],
  signatures: [{ role: 'source', address: 'GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7', weight: 1, valid: true }],
};

test('admission separates envelope, account, credential and contract rejection layers', () => {
  const valid = evaluateAdmission({ envelope: baseEnvelope, contract: { status: 'success' } });
  assert.equal(valid.admitted, true);
  assert.equal(valid.firstRejectingLayer, 'none');
  assert.equal(valid.consumed.feeCharged, 'yes');
  assert.equal(valid.layers.length, 4);

  assert.equal(evaluateAdmission({ envelope: { ...baseEnvelope, signatures: [] } }).code, 'MISSING_SIGNATURE');
  assert.equal(evaluateAdmission({ envelope: { ...baseEnvelope, signatures: [{ ...baseEnvelope.signatures[0]!, address: 'G' + 'A'.repeat(55), valid: true }] } }).code, 'MISSING_SOURCE_SIGNATURE');
  assert.equal(
    evaluateAdmission({ envelope: { ...baseEnvelope, maxFee: '50' } }).code,
    'FEE_EXCEEDS_CAP',
  );
  assert.equal(
    evaluateAdmission({ envelope: { ...baseEnvelope, timeBounds: { maxTime: '100' }, currentTime: '101' } }).code,
    'TIME_BOUNDS_EXPIRED',
  );
  assert.equal(
    evaluateAdmission({ envelope: { ...baseEnvelope, operationSourceOverrides: [0] } }).code,
    'OPERATION_SOURCE_OVERRIDE',
  );
  assert.equal(
    evaluateAdmission({ envelope: { ...baseEnvelope, sequence: 'not-a-number' } }).code,
    'INVALID_SEQUENCE',
  );
  assert.equal(
    evaluateAdmission({
      envelope: { ...baseEnvelope, signatures: [{ ...baseEnvelope.signatures[0]!, valid: false }] },
    }).code,
    'INVALID_SIGNATURE',
  );
  // Weighted signer rejected on source-only profile, accepted on qualified profile.
  const weighted = {
    ...baseEnvelope,
    thresholds: { low: 1, med: 2, high: 3 },
    requiredWeight: 2,
    signatures: [
      { role: 'signer1', address: 'G' + 'A'.repeat(55), weight: 1, valid: true },
      { role: 'source', address: baseEnvelope.sourceAccount, weight: 1, valid: true },
    ],
  };
  assert.equal(evaluateAdmission({ envelope: weighted }).code, 'MULTI_SIGNER_UNSUPPORTED');
  const qualified = evaluateAdmission({
    envelope: weighted,
    profile: { id: 'qualified-threshold', supportsWeightedThresholds: true },
  });
  assert.equal(qualified.admitted, true);
  const insufficient = evaluateAdmission({
    envelope: { ...weighted, signatures: [{ ...weighted.signatures[0]!, weight: 1 }] },
    profile: { id: 'qualified-threshold', supportsWeightedThresholds: true },
  });
  assert.equal(insufficient.code, 'INSUFFICIENT_WEIGHT');
  assert.equal(insufficient.firstRejectingLayer, 'envelope');
});

test('credential and contract layers model nonce, expiry, role, invocation and wallet gaps', () => {
  const base = {
    envelope: baseEnvelope,
    representation: 'source-signature',
  };
  const sourceAddress = baseEnvelope.sourceAccount;
  assert.equal(
    evaluateAdmission({
      ...base,
      credential: { kind: 'source-signature', address: sourceAddress, signatureValid: true },
    }).admitted,
    true,
  );
  for (const [credential, code] of [
    [{ kind: 'address-credentials', missingSigner: true }, 'ADDRESS_CREDENTIALS_UNSUPPORTED'],
    [{ kind: 'wallet-custom-auth', address: sourceAddress }, 'WALLET_CREDENTIAL_UNSUPPORTED'],
    [{ kind: 'source-signature', missingSigner: true }, 'MISSING_SIGNER'],
    [{ kind: 'source-signature', signerRole: 'viewer', requiredRole: 'admin' }, 'WRONG_ROLE'],
    [{ kind: 'source-signature', expired: true }, 'CREDENTIAL_EXPIRED'],
    [{ kind: 'source-signature', nonce: 'n1', consumedNonces: ['n1'] }, 'NONCE_REPLAYED'],
    [{ kind: 'source-signature', invocationChanged: true }, 'INVOCATION_SCOPE_CHANGED'],
    [{ kind: 'source-signature', weight: 1, threshold: 2 }, 'INSUFFICIENT_WEIGHT'],
  ] as const)
    assert.equal(
      evaluateAdmission({ ...base, credential: credential as never }).code,
      code,
    );
  // Source-only profile models address creds as unsupported rather than accepted.
  const addressUnsupported = evaluateAdmission({
    ...base,
    credential: { kind: 'address-credentials', address: sourceAddress, signatureValid: true },
  });
  assert.equal(addressUnsupported.admitted, false);
  assert.equal(addressUnsupported.firstRejectingLayer, 'soroban-credentials');
  assert.equal(addressUnsupported.code, 'ADDRESS_CREDENTIALS_UNSUPPORTED');
  const walletUnsupported = evaluateAdmission({
    ...base,
    credential: { kind: 'wallet-custom-auth', address: sourceAddress, signatureValid: true },
  });
  assert.equal(walletUnsupported.code, 'WALLET_CREDENTIAL_UNSUPPORTED');
  // Qualified profile surfaces missing signer tests independently.
  const walletMissing = evaluateAdmission({
    ...base,
    profile: { id: 'qualified-wallet', supportsCustomWalletAuth: true },
    credential: { kind: 'wallet-custom-auth', missingSigner: true },
  });
  assert.equal(walletMissing.code, 'MISSING_SIGNER');

  const contractRejected = evaluateAdmission({
    envelope: baseEnvelope,
    contract: { status: 'rejected', errorDomain: 'contract', code: 4, name: 'WrongReleaseRole' },
  });
  assert.equal(contractRejected.admitted, false);
  assert.equal(contractRejected.firstRejectingLayer, 'contract-logic');
  assert.equal(contractRejected.code, 'WrongReleaseRole');
  assert.equal(contractRejected.consumed.contractStateWritten, false);
  const hostFailure = evaluateAdmission({
    envelope: baseEnvelope,
    contract: { status: 'rejected', errorDomain: 'host', code: 1 },
  });
  assert.equal(hostFailure.code, 'NON_CONTRACT_FAILURE');
  assert.equal(ADMISSION_PROFILES.length, 4);
  assert.equal(admissionProfile('private-weighted-v1')?.sourceOnly, false);
  assert.equal(admissionProfile('private-source-signature-v1')?.sourceOnly, true);
});

test('two-of-two requires the pinned second signer in the right slot', () => {
  const source = baseEnvelope.signatures[0]!;
  const cosigner = { ...source, role: 'cosigner', address: 'worker' };
  const check = (...signatures: typeof baseEnvelope.signatures) => evaluateAdmission({
    envelope: { ...baseEnvelope, signatures },
    profile: { id: 'private-two-of-two-v1', expectedCosigner: cosigner.address },
  });
  assert.equal(check(source, cosigner).admitted, true);
  for (const invalid of [check(source), check(source, source), check(cosigner, source),
    check(source, { ...cosigner, valid: false }), check(source, cosigner, source)])
    assert.equal(invalid.code, 'INVALID_SIGNER_PAIR');
});
