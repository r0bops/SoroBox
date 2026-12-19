import { xdr } from '@stellar/stellar-sdk';
import type { StorageChange } from './lab-types.js';

type Value = { xdr: string | null; ttl: number | null; sha256: string } | null;
export type WriteSet = { changes: { key: string; before: Value; after: Value }[] };

// Preserve distinct absent, deleted, and large entries. The worker hashes
// complete values before applying the reporting limits.
export function storageDiff(set: WriteSet): StorageChange[] {
  let remaining = 128 * 1024;
  const render = (value: Value) => {
    if (!value) return 'Absent';
    const summary = 'SHA-256 ' + value.sha256 + (value.ttl === null ? '' : ' · Live through ' + value.ttl);
    if (!value.xdr || remaining < 1) return summary;
    const data = JSON.stringify(xdr.LedgerEntry.fromXdr(value.xdr, 'base64'), null, 2);
    if (data.length > remaining) return summary;
    remaining -= data.length;
    return data + '\n' + summary;
  };
  const rows = set.changes.slice(0, 128).map((change) => ({
    key: JSON.stringify(xdr.LedgerKey.fromXdr(change.key, 'base64')).slice(0, 2048),
    before: render(change.before),
    after: render(change.after),
  }));
  if (set.changes.length > 128)
    rows.push({ key: 'Additional writes omitted', before: '', after: String(set.changes.length - 128) });
  return rows;
}
