import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  capabilityUnavailableReason,
  evidenceFromEntry,
  rejectionSatisfiesContractExpectation,
} from './evidence.js';
import { capabilityMatrix, checkRequirements, staticCapabilityMatrix, type CapabilityMatrix } from './capabilities.js';

test('matched contract rejection is a passing assertion while execution stays rejected', () => {
  const result = evidenceFromEntry({
    step: { id: 'deposit', kind: 'simulate', expectFailure: true, args: [] },
    rejected: true,
    expectedErrorMatched: { code: 2, name: 'NegativeAmount' },
  });
  assert.equal(result.execution, 'rejected');
  assert.equal(result.assertion, 'passed');
  assert.equal(result.failureLayer, 'contract_logic');
  assert.equal(result.code, 'contract:2');
  assert.equal(result.completeness.level, 'partial');
});

test('transport, timeout, unsupported and input failures never satisfy a contract rejection', () => {
  for (const [domain, layer, execution] of [
    ['transport', 'transport', 'transport_error'],
    ['input', 'validation', 'input_invalid'],
    ['unsupported_signature', 'unsupported', 'unsupported'],
  ] as const) {
    const result = evidenceFromEntry(
      {
        step: { id: 'x', kind: 'simulate', expectFailure: true, args: [] },
        error: 'failed',
        errorInfo: { domain, message: 'failed' },
      },
      { expectedRejection: true },
    );
    assert.equal(result.execution, execution);
    assert.equal(result.failureLayer, layer);
    assert.equal(result.assertion, 'not_run');
  }
  assert.equal(
    rejectionSatisfiesContractExpectation({ domain: 'host', code: 1 }, { domain: 'contract' }),
    false,
  );
  const timeout = evidenceFromEntry({
    step: { id: 'x', kind: 'simulate', args: [] },
    error: 'RPC timeout',
    errorInfo: { domain: 'transport', code: 'TIMEOUT', message: 'RPC timeout' },
  });
  assert.equal(timeout.execution, 'timeout');
  assert.equal(timeout.failureLayer, 'transport');
  const budget = evidenceFromEntry({
    step: { id: 'fib', kind: 'simulate', args: [] },
    error: 'HostError: Error(Budget, ExceededLimit)',
    errorInfo: { domain: 'host', message: 'HostError: Error(Budget, ExceededLimit)' },
  });
  assert.equal(budget.failureLayer, 'host_budget');
  assert.equal(budget.assertion, 'not_run');
});

test('apply without a confirmed receipt is unknown, not applied', () => {
  const result = evidenceFromEntry({
    step: { id: 'write', kind: 'apply', args: [] },
    result: { type: 'bool', value: true },
  });
  assert.equal(result.execution, 'unknown');
  assert.ok(result.completeness.missing.includes('receipt'));
  assert.equal(result.assertion, 'passed');
  const applied = evidenceFromEntry({
    step: { id: 'write', kind: 'apply', args: [] },
    result: { type: 'bool', value: true },
    receipt: { hash: 'abc', ledger: 1, status: 'success' },
    evidence: { trace: 'unavailable' },
  });
  assert.equal(applied.execution, 'applied');
  assert.equal(applied.assertion, 'passed');
});

test('legacy partial reports stay readable with explicit missing evidence', () => {
  const result = evidenceFromEntry({
    step: { id: 'read', kind: 'read', actor: 'Alice', fn: 'get', args: [] },
    at: new Date().toISOString(),
    duration: 1,
    result: { type: 'u64', value: '1' },
    evidence: { trace: 'unavailable', traceReason: 'Legacy report' },
  });
  assert.equal(result.execution, 'read');
  assert.equal(result.assertion, 'passed');
  assert.equal(result.completeness.level, 'partial');
  assert.ok(result.completeness.missing.includes('trace'));
  assert.equal(evidenceFromEntry(undefined).completeness.level, 'missing');
  assert.equal(evidenceFromEntry({ step: { id: 'x', kind: 'read', args: [] }, pending: true }).execution, 'interrupted');
});

test('missing backend fields and unknown handshake features fail capability checks closed', () => {
  const matrix = capabilityMatrix(
    { version: 2, signed: true },
    { protocol: 30, networkPassphrase: 'Test SDF Network ; September 2015', networkId: 'a'.repeat(64), backendVersion: '0.9.5' },
  );
  assert.equal(matrix.ttl.expiryEnforcement, false);
  assert.equal(matrix.authorization.thresholds, false);
  assert.equal(matrix.authorization.multipleSigners, false);
  const check = checkRequirements(matrix, ['ttl.expiryEnforcement', 'auth.thresholds', 'unknown.capability']);
  assert.equal(check.supported, false);
  assert.equal(check.reasons.length, 3);
  assert.match(capabilityUnavailableReason(matrix, 'ttl.expiryEnforcement') ?? '', /metadata only/);
  assert.match(capabilityUnavailableReason(matrix, 'auth.thresholds') ?? '', /one source signature/);
  const unknown = checkRequirements(matrix, ['ttl.expiryEnforcement']);
  assert.equal(unknown.supported, false);
});

test('supported trusted-local profile exposes source-signature limits explicitly', () => {
  const matrix: CapabilityMatrix = staticCapabilityMatrix(false);
  assert.match(capabilityUnavailableReason(matrix, 'auth.verified-signatures') ?? '', /trusted-local/);
  assert.equal(matrix.authorization.selected, 'trusted-local');
  assert.equal(matrix.authorization.modes.includes('verified-signatures'), false);
  assert.match(capabilityUnavailableReason(matrix, 'auth.verified-signatures') ?? '', /trusted-local/);
  assert.match(capabilityUnavailableReason(matrix, 'state.verified-historical') ?? '', /No verified connected archival provider/);
  assert.match(capabilityUnavailableReason(matrix, 'ttl.restoration') ?? '', /does not expose archival restoration/);
});
