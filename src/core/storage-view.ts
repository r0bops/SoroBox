import { Address, Contract, scValToNative, xdr } from '@stellar/stellar-sdk';
import { check, encode } from './lab-values.js';
import type { StorageRow } from './lab-types.js';
import type { OverrideRequest } from './override-types.js';

type StorageEdit = Extract<OverrideRequest, { kind: 'contract-storage' }>;
type Read = (
  keys: string[],
) => Promise<{ entries?: Array<{ key: string; xdr: string; liveUntilLedgerSeq?: number }> }>;

function show(value: xdr.ScVal) {
  const type = value.type.slice(3).toLowerCase();
  let display: string;
  try {
    const native = scValToNative(value);
    display =
      typeof native === 'object'
        ? JSON.stringify(native, (_k, v) => (typeof v === 'bigint' ? String(v) : v))
        : String(native);
  } catch {
    display = 'Open raw XDR';
  }
  return { type, display: display?.slice(0, 4096) ?? type, xdr: value.toXdr('base64') };
}

export function decodeRows(key: string, raw: string, liveUntil: number): StorageRow[] {
  const ledgerKey = xdr.LedgerKey.fromXdr(key, 'base64');
  const entry = xdr.LedgerEntryData.fromXdr(raw, 'base64');
  check(ledgerKey.type === 'contractData' && entry.type === 'contractData', 'Expected contract data.');
  const { key: k, val, contract, durability } = entry.contractData;
  check(
    k.toXdr('base64') === ledgerKey.contractData.key.toXdr('base64') &&
      contract.toXdr('base64') === ledgerKey.contractData.contract.toXdr('base64') &&
      durability.name === ledgerKey.contractData.durability.name,
    'Worker returned a mismatched storage entry.',
  );
  const address = Address.fromScAddress(contract).toString();
  if (k.type === 'scvLedgerKeyContractInstance' && val.type === 'scvContractInstance') {
    return (val.instance.storage ?? []).map(({ key, val }) => ({
      contract: address,
      key: show(key),
      value: show(val),
      durability: 'instance',
      liveUntil,
    }));
  }
  return [
    {
      contract: address,
      key: show(k),
      value: show(val),
      durability: durability.name === 'temporary' ? 'temporary' : 'persistent',
      liveUntil,
    },
  ];
}

export async function storageRows(
  keys: { key: string; liveUntil: number }[],
  read: Read,
  contracts: string[],
) {
  const rows: StorageRow[] = [];
  let size = 0;
  for (let i = 0; i < keys.length; i += 12) {
    const batch = keys.slice(i, i + 12);
    const response = await read(batch.map((k) => k.key));
    for (const item of batch) {
      const entry = response.entries?.find((e) => e.key === item.key);
      if (!entry) continue;
      for (const row of decodeRows(item.key, entry.xdr, item.liveUntil)) {
        if (!contracts.includes(row.contract)) continue;
        size += Buffer.byteLength(JSON.stringify(row));
        check(
          size <= 3 * 1024 * 1024 && rows.length < 1000,
          'Storage view exceeds 3 MiB or 1,000 keys. Use a smaller test case.',
        );
        rows.push(row);
      }
    }
  }
  return rows;
}

export function encodeStorageInput(input: unknown) {
  const { type, text } = (input ?? {}) as { type: string; text: string };
  check(
    [
      'bool',
      'i32',
      'u32',
      'i64',
      'u64',
      'i128',
      'u128',
      'i256',
      'u256',
      'string',
      'symbol',
      'address',
    ].includes(type) &&
      typeof text === 'string' &&
      text.length <= 4096,
    'Choose a supported scalar type and value.',
  );
  if (type === 'bool') check(['true', 'false'].includes(text), 'Use true or false for a boolean.');
  return encode({ type, value: type === 'bool' ? text === 'true' : text }, type).toXdr('base64');
}

// Copy the original executable and storage order. Only an existing map member
// may be replaced or removed. Never expose a whole-instance write to the client.
export async function instanceEdit(request: StorageEdit, read: Read, sequence: number) {
  const key = new Contract(request.contract).getFootprint().toXdr('base64');
  const row = (await read([key])).entries?.find((e) => e.key === key);
  check(row, 'The contract instance is unavailable.');
  const data = xdr.LedgerEntryData.fromXdr(row.xdr, 'base64');
  check(
    data.type === 'contractData' &&
      data.contractData.key.type === 'scvLedgerKeyContractInstance' &&
      Address.fromScAddress(data.contractData.contract).toString() === request.contract,
    'Contract instance mismatch.',
  );
  const val = data.contractData.val;
  check(val.type === 'scvContractInstance' && val.instance.storage, 'No instance storage is available.');
  const storage = val.instance.storage;
  const i = storage.findIndex((e) => e.key.toXdr('base64') === request.keyXdr);
  check(i >= 0, 'Select an existing instance storage key.');
  const old = show(storage[i]!.val);
  if (request.valueXdr === null) storage.splice(i, 1);
  else {
    const replacement = xdr.ScVal.fromXdr(request.valueXdr, 'base64');
    check(replacement.type === storage[i]!.val.type, 'Keep the original instance value type.');
    check(request.valueXdr !== old.xdr, 'Enter a different instance value.');
    storage[i] = new xdr.ScMapEntry({ key: storage[i]!.key, val: replacement });
  }
  const entry = new xdr.LedgerEntry({ data, lastModifiedLedgerSeq: sequence, ext: xdr.LedgerEntryExt.v0() });
  return {
    key,
    entry: entry.toXdr('base64'),
    old: old.display,
    expected: data.toXdr('base64'),
    liveUntilLedgerSeq: row.liveUntilLedgerSeq,
  };
}
