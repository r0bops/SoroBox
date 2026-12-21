// Deterministic, bounded relay fault rules. No destinations, no host-wide
// changes, no interference with other workers.

export const FAULT_LIMITS = {
  maxRules: 8,
  maxDelayMs: 10_000,
  maxDurationMs: 60_000,
  maxRepetitions: 5,
} as const;

export const FAULT_METHODS = ['getNetwork', 'getLatestLedger', 'getLedgers', 'getLedgerEntries'] as const;
export type FaultMethod = (typeof FAULT_METHODS)[number];
export type FaultAction = 'latency' | 'timeout' | 'dropped-read' | 'unavailable';

export interface FaultRule {
  id: string;
  method: FaultMethod;
  ordinal: number;
  action: FaultAction;
  delayMs?: number;
  repetitions?: number;
  durationMs?: number;
  note?: string;
}

export interface FaultTriggerRecord {
  ruleId: string;
  method: string;
  ordinal: number;
  attempt: number;
  action: FaultAction;
  delayMs?: number;
  triggeredAt: string;
  recovery: string;
}

export interface FaultEvaluation {
  delayMs: number;
  outcome: 'pass' | 'error';
  rule?: FaultRule;
  attempt?: number;
  code?: string;
  message?: string;
}

export function validateFaultRules(raw: unknown): FaultRule[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw) || raw.length > FAULT_LIMITS.maxRules)
    throw Error(`Provide at most ${FAULT_LIMITS.maxRules} bounded fault rules.`);
  const ids = new Set<string>();
  const seen = new Set<string>();
  return raw.map((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw Error('Fault rule must be an object.');
    const rule = item as Record<string, unknown>;
    if (
      typeof rule.id !== 'string' ||
      !/^[A-Za-z0-9_-]{1,40}$/.test(rule.id) ||
      ids.has(rule.id)
    )
      throw Error('Fault rule ids must be unique short identifiers.');
    ids.add(rule.id);
    if (!FAULT_METHODS.includes(rule.method as FaultMethod))
      throw Error('Fault rule method must be an allowlisted private relay read.');
    if (!Number.isSafeInteger(rule.ordinal) || (rule.ordinal as number) < 1 || (rule.ordinal as number) > 1000)
      throw Error('Fault rule ordinal must be between 1 and 1000.');
    if (!['latency', 'timeout', 'dropped-read', 'unavailable'].includes(String(rule.action)))
      throw Error('Fault action must be latency, timeout, dropped-read or unavailable.');
    const key = `${rule.method}:${rule.ordinal}`;
    if (seen.has(key)) throw Error('Two fault rules target the same relay operation ordinal; keep rules deterministic.');
    seen.add(key);
    const delayMs = rule.delayMs === undefined ? undefined : Number(rule.delayMs);
    if (delayMs !== undefined && (!Number.isSafeInteger(delayMs) || delayMs < 0 || delayMs > FAULT_LIMITS.maxDelayMs))
      throw Error(`Fault delay must be between 0 and ${FAULT_LIMITS.maxDelayMs} ms.`);
    const repetitions = rule.repetitions === undefined ? 1 : Number(rule.repetitions);
    if (!Number.isSafeInteger(repetitions) || repetitions < 1 || repetitions > FAULT_LIMITS.maxRepetitions)
      throw Error(`Fault repetitions must be between 1 and ${FAULT_LIMITS.maxRepetitions}.`);
    const durationMs = rule.durationMs === undefined ? undefined : Number(rule.durationMs);
    if (
      durationMs !== undefined &&
      (!Number.isSafeInteger(durationMs) || durationMs < 1 || durationMs > FAULT_LIMITS.maxDurationMs)
    )
      throw Error(`Fault duration must be between 1 and ${FAULT_LIMITS.maxDurationMs} ms.`);
    if (rule.action === 'latency' && !delayMs) throw Error('Latency faults require delayMs.');
    for (const disallowed of ['url', 'destination', 'host', 'hosts', 'endpoint', 'headers'])
      if (disallowed in rule) throw Error(`Fault rules cannot supply ${disallowed}.`);
    return {
      id: rule.id,
      method: rule.method as FaultMethod,
      ordinal: rule.ordinal as number,
      action: rule.action as FaultAction,
      ...(delayMs !== undefined ? { delayMs } : {}),
      ...(rule.repetitions !== undefined ? { repetitions } : { repetitions: 1 }),
      ...(durationMs !== undefined ? { durationMs } : {}),
      ...(typeof rule.note === 'string' ? { note: rule.note.slice(0, 200) } : {}),
    };
  });
}

export class FaultPlan {
  private readonly counts = new Map<string, number>();
  readonly triggers: FaultTriggerRecord[] = [];
  private readonly startedAt = Date.now();
  constructor(
    readonly rules: FaultRule[],
    private readonly now: () => number = () => Date.now() - this.startedAt,
  ) {}

  /** Evaluate one relay read attempt against the per-worker rule set. */
  evaluate(method: string): FaultEvaluation {
    const ordinal = (this.counts.get(method) ?? 0) + 1;
    this.counts.set(method, ordinal);
    // Ordinal is the first attempt the rule targets; `repetitions` extends the
    // fault across consecutive attempts starting at that ordinal.
    const rule = this.rules.find(
      (item) =>
        item.method === method &&
        ordinal >= item.ordinal &&
        ordinal < item.ordinal + (item.repetitions ?? 1),
    );
    if (!rule) return { delayMs: 0, outcome: 'pass' };
    if (rule.durationMs !== undefined && this.now() > rule.durationMs) {
      return { delayMs: 0, outcome: 'pass' };
    }
    this.triggers.push({
      ruleId: rule.id,
      method,
      ordinal,
      attempt: this.counts.get(method) ?? ordinal,
      action: rule.action,
      ...(rule.delayMs !== undefined ? { delayMs: rule.delayMs } : {}),
      triggeredAt: new Date().toISOString(),
      recovery:
        rule.action === 'latency'
          ? 'Request continues after the configured delay.'
          : 'Transport error is isolated to this worker; retry or continue from saved evidence.',
    });
    if (rule.action === 'latency')
      return { delayMs: rule.delayMs ?? 0, outcome: 'pass', rule: { ...rule }, attempt: ordinal };
    const code =
      rule.action === 'timeout'
        ? 'SOROBOX_FAULT_TIMEOUT'
        : rule.action === 'dropped-read'
          ? 'SOROBOX_FAULT_DROPPED_READ'
          : 'SOROBOX_FAULT_UNAVAILABLE';
    return {
      delayMs: rule.action === 'timeout' ? rule.delayMs ?? 750 : rule.delayMs ?? 0,
      outcome: 'error',
      rule: { ...rule },
      attempt: ordinal,
      code,
      message: `${code}: injected ${rule.action} for ${method} ordinal ${ordinal}`,
    };
  }

  summary() {
    return {
      rules: this.rules.map((rule) => ({ ...rule })),
      triggers: this.triggers.map((trigger) => ({ ...trigger })),
      counts: Object.fromEntries(this.counts),
    };
  }
}

/** Validate a configured serialized rule list read by the private relay container. */
export function parseRelayFaultEnv(value: string | undefined): FaultRule[] {
  if (!value) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    throw Error('Invalid relay fault rules JSON.');
  }
  return validateFaultRules(parsed);
}
