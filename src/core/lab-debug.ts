import { xdr } from '@stellar/stellar-sdk';
import type { DebugRecord } from './lab-types.js';

type Evidence = {
  events?: string[];
  auth?: string[];
  transactionData?: string | null;
  result?: string | null;
  transactionResult?: string;
  meta?: string;
};

// Worker evidence is optional. Bound both wire data and rendered JSON per call,
// and preserve a malformed record for inspection without failing the call.
export function decodeEvidence(source: Evidence): DebugRecord[] {
  const records: DebugRecord[] = [];
  let remaining = 32768;
  const add = (label: string, raw: unknown, decode: (raw: string) => unknown) => {
    if (typeof raw !== 'string' || !raw) return;
    if (raw.length > Math.min(16384, remaining)) {
      records.push({ label, decoded: 'XDR omitted due to the report size limit.' });
      return;
    }
    remaining -= raw.length;
    let decoded: string;
    try {
      // Stellar SDK's JSON form preserves ScVal types, nested invocations,
      // contract addresses and both sets of resource footprint keys.
      const json = JSON.stringify(decode(raw), null, 2);
      decoded = json.length > 8192 ? json.slice(0, 8192) + '… (truncated)' : json;
    } catch {
      decoded = 'Could not decode this XDR.';
    }
    records.push({ label, raw, decoded });
  };
  add('Return value', source.result, (r) => xdr.ScVal.fromXdr(r, 'base64'));
  add('Resources and footprint', source.transactionData, (r) =>
    xdr.SorobanTransactionData.fromXdr(r, 'base64'),
  );
  for (const raw of Array.isArray(source.auth) ? source.auth.slice(0, 8) : []) {
    add('Requested authorization', raw, (r) => xdr.SorobanAuthorizationEntry.fromXdr(r, 'base64'));
  }
  for (const raw of Array.isArray(source.events) ? source.events.slice(0, 8) : []) {
    add('Event or diagnostic', raw, (r) => xdr.DiagnosticEvent.fromXdr(r, 'base64'));
  }
  add('Transaction result', source.transactionResult, (r) => xdr.TransactionResult.fromXdr(r, 'base64'));
  add('Transaction metadata', source.meta, (r) => xdr.TransactionMeta.fromXdr(r, 'base64'));
  return records;
}
