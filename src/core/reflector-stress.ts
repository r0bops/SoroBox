import { PlaygroundError } from './playground-errors.js';

export const REFLECTOR_STRESS_LIMITS = {
  maxPrice: (1n << 127n) - 1n,
  maxBps: 10000n,
  maxAgeSeconds: 31536000n,
} as const;

function fail(code: string, message: string, next: string): never {
  throw new PlaygroundError(code, 422, message, next);
}

function positive(value: bigint | string | number, label: string, max = REFLECTOR_STRESS_LIMITS.maxPrice): bigint {
  let parsed: bigint;
  try {
    if (typeof value === 'number' && !Number.isSafeInteger(value)) throw Error('unsafe');
    const text = String(value);
    if (!/^\d+$/.test(text)) throw Error('not integer');
    parsed = BigInt(text);
  } catch {
    fail('INVALID_REFLECTOR_INPUT', `${label} must be a canonical non-negative integer.`, 'Enter a whole number without decimals or exponents.');
  }
  if (parsed < 0n || parsed > max)
    fail('INVALID_REFLECTOR_INPUT', `${label} is outside [0, ${max}].`, 'Choose a value inside the i128/u64 bounds.');
  return parsed;
}

export interface ReflectorSyntheticInputs {
  capturedPrice: bigint;
  sourceTimestamp: bigint;
  observedAt: bigint;
  workerTime: bigint;
  thresholdBps: bigint;
  shockBps: bigint;
  maxAgeSeconds: bigint;
}

export interface ReflectorSyntheticPlan {
  captured: {
    price: string;
    sourceTimestamp: string;
    observeAt: string;
    capturedAgeSeconds: string;
    provenance: 'original-capture';
  };
  effectiveClock: {
    workerTime: string;
    note: string;
  };
  baseline: {
    price: string;
    threshold: string;
    timestamp: string;
    expectedEligible: true;
    synthetic: true;
  };
  shock: {
    price: string;
    threshold: string;
    timestamp: string;
    expectedEligible: boolean;
    synthetic: true;
  };
  stale: {
    price: string;
    threshold: string;
    timestamp: string;
    expectedEligible: false;
    synthetic: true;
  };
  exactBoundary: {
    timestamp: string;
    expectedEligible: true;
  };
  future: {
    timestamp: string;
    expectedEligible: false;
  };
  missing: {
    expectedEligible: false;
  };
  labels: {
    thresholdBps: string;
    shockBps: string;
    maxAgeSeconds: string;
    rebaseNote: string;
  };
}

export function expectedEligible(input: {
  price: bigint | null;
  observationTimestamp: bigint;
  workerTime: bigint;
  threshold: bigint;
  maxAge: bigint;
}): boolean {
  if (input.price === null || input.price <= 0n) return false;
  if (input.observationTimestamp > input.workerTime) return false;
  const age = input.workerTime - input.observationTimestamp;
  return age <= input.maxAge && input.price >= input.threshold;
}

export function buildReflectorSyntheticPlan(raw: Partial<Record<keyof ReflectorSyntheticInputs, bigint | string | number>> & {
  capturedPrice: bigint | string | number;
  sourceTimestamp: bigint | string | number;
  observedAt: bigint | string | number;
  workerTime: bigint | string | number;
}): ReflectorSyntheticPlan {
  const price = positive(raw.capturedPrice, 'Captured price');
  if (price <= 0n)
    fail('INVALID_REFLECTOR_INPUT', 'Captured price must be positive.', 'Use a positive captured quote.');
  const sourceTimestamp = positive(raw.sourceTimestamp, 'Source timestamp', 18446744073709551615n);
  const observedAt = positive(raw.observedAt, 'Observation time', 18446744073709551615n);
  const workerTime = positive(raw.workerTime, 'Worker time', 18446744073709551615n);
  const thresholdBps = positive(raw.thresholdBps ?? 9000n, 'Threshold basis points', REFLECTOR_STRESS_LIMITS.maxBps);
  const shockBps = positive(raw.shockBps ?? 7000n, 'Shock basis points', REFLECTOR_STRESS_LIMITS.maxBps);
  const maxAge = positive(raw.maxAgeSeconds ?? 900n, 'Maximum age', REFLECTOR_STRESS_LIMITS.maxAgeSeconds);
  if (observedAt < sourceTimestamp)
    fail('INVALID_REFLECTOR_INPUT', 'Observation time precedes the source timestamp.', 'Use the original capture timestamps.');
  if (workerTime < maxAge + 1n)
    fail('INVALID_REFLECTOR_INPUT', 'Worker clock is too small to construct a stale timestamp without underflow.', 'Advance or seed the worker clock with a realistic ledger time.');
  const capturedAge = observedAt - sourceTimestamp;
  const threshold = (price * thresholdBps) / 10000n;
  const shockPrice = (price * shockBps) / 10000n;
  if (shockPrice <= 0n)
    fail('INVALID_REFLECTOR_INPUT', 'Shock price rounds to zero.', 'Use a positive shock basis point value with the captured price.');
  if (threshold > REFLECTOR_STRESS_LIMITS.maxPrice || shockPrice > REFLECTOR_STRESS_LIMITS.maxPrice)
    fail('INVALID_REFLECTOR_INPUT', 'Derived price exceeds i128 bounds.', 'Use a smaller captured price or threshold.');
  if (workerTime < capturedAge)
    fail('INVALID_REFLECTOR_INPUT', 'Worker clock underflows captured age rebasing.', 'Use a worker clock at least as large as the captured age.');
  const baselineTimestamp = workerTime - capturedAge;
  const staleTimestamp = workerTime - maxAge - 1n;
  if (staleTimestamp < 0n)
    fail('INVALID_REFLECTOR_INPUT', 'Stale timestamp underflowed.', 'Use a larger worker clock.');
  return {
    captured: {
      price: price.toString(),
      sourceTimestamp: sourceTimestamp.toString(),
      observeAt: observedAt.toString(),
      capturedAgeSeconds: capturedAge.toString(),
      provenance: 'original-capture',
    },
    effectiveClock: {
      workerTime: workerTime.toString(),
      note: 'The consumer checks the effective ledger timestamp observed inside WASM; source, capture and synthetic times remain separate.',
    },
    baseline: {
      price: price.toString(),
      threshold: threshold.toString(),
      timestamp: baselineTimestamp.toString(),
      expectedEligible: true,
      synthetic: true,
    },
    shock: {
      price: shockPrice.toString(),
      threshold: threshold.toString(),
      timestamp: baselineTimestamp.toString(),
      expectedEligible: expectedEligible({
        price: shockPrice,
        observationTimestamp: baselineTimestamp,
        workerTime,
        threshold,
        maxAge,
      }),
      synthetic: true,
    },
    stale: {
      price: price.toString(),
      threshold: threshold.toString(),
      timestamp: staleTimestamp.toString(),
      expectedEligible: false,
      synthetic: true,
    },
    exactBoundary: {
      timestamp: (workerTime - maxAge).toString(),
      expectedEligible: true,
    },
    future: {
      timestamp: (workerTime + 1n).toString(),
      expectedEligible: false,
    },
    missing: { expectedEligible: false },
    labels: {
      thresholdBps: thresholdBps.toString(),
      shockBps: shockBps.toString(),
      maxAgeSeconds: maxAge.toString(),
      rebaseNote: 'Baseline timestamp is rebased from the original capture age using checked arithmetic.',
    },
  };
}
