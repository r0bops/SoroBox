import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Keypair, TransactionBuilder, nativeToScVal, xdr } from '@stellar/stellar-sdk';
import { REFLECTOR_PINNED, captureReflectorQuote, validateSavedReflectorCapture } from './reflector-live.js';
import { buildReflectorSyntheticPlan, expectedEligible } from './reflector-stress.js';
import saved from '../../contracts/reflector-btc-usd.json' with { type: 'json' };

const PASS = 'Test SDF Network ; September 2015';
function xdrMap(price: bigint, timestamp: bigint) {
  return xdr.ScVal.scvMap([
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol('price'), val: nativeToScVal(price, { type: 'i128' }) }),
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol('timestamp'), val: nativeToScVal(timestamp, { type: 'u64' }) }),
  ]).toXdr('base64');
}

function fakeReader(options: {
  passphrase?: string;
  decimals?: number;
  price?: bigint;
  timestamp?: bigint;
  missing?: boolean;
  isVoid?: boolean;
} = {}) {
  return {
    async call<T>(method: string, params?: Record<string, unknown>): Promise<T> {
      if (method === 'getNetwork') return { passphrase: options.passphrase ?? PASS, protocolVersion: 30 } as T;
      if (method === 'getLedgerEntries') return { latestLedger: 6348000, entries: [] } as T;
      if (method === 'simulateTransaction') {
        const parsed = TransactionBuilder.fromXDR(params!.transaction as string, PASS);
        const op = parsed.operations[0] as unknown as {
          func?: { invokeContract?: { functionName?: { toString?: () => string } } };
        };
        const fn = String(op.func?.invokeContract?.functionName ?? '');
        let result: string;
        if (fn === 'base') result = xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('Other'), xdr.ScVal.scvSymbol('USD')]).toXdr('base64');
        else if (fn === 'decimals') result = xdr.ScVal.scvU32(options.decimals ?? 14).toXdr('base64');
        else if (options.missing || options.isVoid) result = xdr.ScVal.scvVoid().toXdr('base64');
        else result = xdrMap(options.price ?? 4770010087415660149n, options.timestamp ?? 1796761500n);
        return { results: [{ xdr: result }], latestLedger: 6348000, minResourceFee: '100' } as T;
      }
      throw Error(`unexpected method ${method}`);
    },
  };
}

const verifySource = async () => ({ digest: REFLECTOR_PINNED.wasmSha256, ledger: 6348000 });

async function captureError(
  reader: ReturnType<typeof fakeReader>,
  now: () => number,
  verify: () => Promise<{ digest: string; ledger: number }> = verifySource,
): Promise<{ code?: string; message: string; next?: string }> {
  try {
    await captureReflectorQuote({ reader, verifySource: verify, now, simulationSource: Keypair.random().publicKey() });
  } catch (error) {
    return {
      code: (error as { code?: string }).code,
      message: (error as Error).message,
      next: (error as { recovery?: string }).recovery,
    };
  }
  throw new Error('Expected capture to fail');
}

test('live Reflector capture verifies source, ABI, freshness, scale and timestamps', async () => {
  const source = Keypair.random().publicKey();
  const ok = await captureReflectorQuote({
    reader: fakeReader(),
    verifySource,
    now: () => (1796761736 + 5) * 1000,
    simulationSource: source,
  });
  assert.equal(ok.price, '4770010087415660149');
  assert.equal(ok.decimals, 14);
  assert.equal(ok.ageSeconds, 241);
  assert.equal(ok.sourceTimestamp, '1796761500');
  assert.equal(ok.simulationLedger, 6348000);
  assert.equal(ok.provenance.readOnly, true);
  assert.equal(ok.provenance.codeVerified, true);
  assert.equal(ok.synthetic, false);
  assert.ok(ok.resultXdr.length > 10);
  assert.equal(ok.contentHash.length, 64);
  assert.deepEqual(ok.base, ['Other', 'USD']);

  const stale = await captureError(fakeReader({ timestamp: 1796761500n }), () => (1796761500 + 901) * 1000);
  assert.equal(stale.code, 'REFLECTOR_QUOTE_STALE');
  assert.match(stale.next ?? '', /saved capture/i);
  const exact = await captureReflectorQuote({
    reader: fakeReader({ timestamp: 1796761500n }),
    verifySource,
    now: () => (1796761500 + 900) * 1000,
    simulationSource: source,
  });
  assert.equal(exact.ageSeconds, 900);
  assert.equal((await captureError(fakeReader({ timestamp: 1796762000n }), () => 1796761500 * 1000)).code, 'REFLECTOR_QUOTE_FUTURE');
  assert.equal((await captureError(fakeReader({ missing: true }), () => 1796761736 * 1000)).code, 'REFLECTOR_QUOTE_MISSING');
  assert.equal((await captureError(fakeReader({ isVoid: true }), () => 1796761736 * 1000)).code, 'REFLECTOR_QUOTE_MISSING');
  assert.equal((await captureError(fakeReader({ decimals: 7 }), () => 1796761736 * 1000)).code, 'REFLECTOR_SCALE_CHANGED');
  assert.equal((await captureError(fakeReader({ price: 0n }), () => 1796761736 * 1000)).code, 'REFLECTOR_QUOTE_INVALID');
  assert.equal(
    (await captureError(fakeReader({ passphrase: 'Public Global Stellar Network ; September 2015' }), () => 1796761736 * 1000)).code,
    'REFLECTOR_WRONG_NETWORK',
  );
  assert.equal(
    (await captureError(fakeReader(), () => 1796761736 * 1000, async (): Promise<{ digest: string; ledger: number }> => ({ digest: 'f'.repeat(64), ledger: 6348000 }))).code,
    'REFLECTOR_SOURCE_CHANGED',
  );
});

test('saved Reflector capture remains valid and immutable provenance is preserved', () => {
  const savedCapture = validateSavedReflectorCapture(saved);
  assert.equal(savedCapture.simulationLedger, 6147617);
  assert.equal(savedCapture.price, '4770010087415660149');
  assert.equal(savedCapture.decimals, 14);
  assert.equal(savedCapture.network, 'Stellar testnet');
  assert.throws(() => validateSavedReflectorCapture({ ...saved, price: '0' }), /positive canonical/);
  assert.throws(() => validateSavedReflectorCapture({ ...saved, contract: 'C' + 'A'.repeat(55) }), /does not match/);
  assert.throws(() => validateSavedReflectorCapture({ ...saved, decimals: 7 }), /decimals/);
});

test('Reflector synthetic plan uses exact base units, rebased clock, stale boundary and edited threshold', () => {
  const plan = buildReflectorSyntheticPlan({
    capturedPrice: 4770010087415660149n,
    sourceTimestamp: 1796761500n,
    observedAt: 1796761736n,
    workerTime: 1800000000n,
    thresholdBps: 9000n,
    shockBps: 7000n,
    maxAgeSeconds: 900n,
  });
  assert.equal(plan.baseline.threshold, ((4770010087415660149n * 9000n) / 10000n).toString());
  assert.equal(plan.shock.price, ((4770010087415660149n * 7000n) / 10000n).toString());
  assert.equal(plan.shock.timestamp, plan.baseline.timestamp);
  assert.equal(plan.baseline.expectedEligible, true);
  assert.equal(plan.shock.expectedEligible, false);
  assert.equal(plan.stale.expectedEligible, false);
  assert.equal(plan.stale.timestamp, (1800000000n - 900n - 1n).toString());
  assert.equal(plan.exactBoundary.expectedEligible, true);
  assert.equal(plan.future.expectedEligible, false);
  assert.equal(plan.missing.expectedEligible, false);
  assert.equal(plan.baseline.synthetic, true);
  const edited = buildReflectorSyntheticPlan({
    capturedPrice: 4770010087415660149n,
    sourceTimestamp: 1796761500n,
    observedAt: 1796761736n,
    workerTime: 1800000000n,
    thresholdBps: 6500n,
  });
  assert.equal(edited.shock.expectedEligible, true);
  assert.equal(edited.baseline.expectedEligible, true);
  assert.equal(edited.stale.expectedEligible, false);
  assert.equal(expectedEligible({ price: 900n, observationTimestamp: 100n, workerTime: 1000n, threshold: 900n, maxAge: 900n }), true);
  assert.equal(expectedEligible({ price: 899n, observationTimestamp: 100n, workerTime: 1000n, threshold: 900n, maxAge: 900n }), false);
  assert.throws(
    () => buildReflectorSyntheticPlan({ capturedPrice: 100n, sourceTimestamp: 10n, observedAt: 5n, workerTime: 1000n }),
    /precedes/,
  );
  assert.throws(
    () => buildReflectorSyntheticPlan({ capturedPrice: 100n, sourceTimestamp: 0n, observedAt: 1n, workerTime: 500n, maxAgeSeconds: 900n }),
    /too small/,
  );
});
