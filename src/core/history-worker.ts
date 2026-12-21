import { Contract, StrKey, xdr } from '@stellar/stellar-sdk';
import { canonicalHash, sha256Hex, type OfflineIndex, type FixtureProvenance } from './fixture.js';
import { parseHistoryDataset, sealHistoryDataset, type HistoryLedgerRecord } from './history.js';
import { DEFAULT_PUBLIC_RPC, PublicReadClient, TESTNET_PASSPHRASE } from './public-rpc.js';
import { PLAYGROUND_BACKEND_PROTOCOL } from './playground-types.js';
import { check } from './lab-values.js';
import { executable } from './testnet-import.js';

const networkId = sha256Hex(Buffer.from(TESTNET_PASSPHRASE));
type Batch = {
  latestLedger: number;
  entries?: { key: string; xdr: string; liveUntilLedgerSeq?: number; lastModifiedLedgerSeq: number }[];
};
type Header = { hash: string; sequence: number; ledgerCloseTime: string; headerXdr: string };

function codeKey(digest: string) {
  return xdr.LedgerKey.contractCode(
    new xdr.LedgerKeyContractCode({ hash: Buffer.from(digest, 'hex') }),
  ).toXdr('base64');
}

// Fetch state only at the head. The second batch pins all requested keys to a
// single RPC observation. Never label a latest-state response with an older height.
export async function captureHeight(
  contract: string,
  extraKeys: string[] = [],
  reader: Pick<PublicReadClient, 'call'> = new PublicReadClient({ url: DEFAULT_PUBLIC_RPC }),
) {
  check(
    typeof contract === 'string' && StrKey.isValidContract(contract),
    'Enter a testnet contract address.',
  );
  check(Array.isArray(extraKeys) && extraKeys.length <= 64, 'Capture up to 64 dependency keys.');
  for (const key of extraKeys) {
    check(
      typeof key === 'string' &&
        key.length <= 4096 &&
        xdr.LedgerKey.fromXdr(key, 'base64').toXdr('base64') === key,
      'Use canonical ledger key XDR.',
    );
  }
  const instance = new Contract(contract).getFootprint().toXdr('base64');
  const digest = executable(
    await reader.call<Batch>('getLedgerEntries', { keys: [instance] }),
    instance,
    contract,
  );
  // The host reads these six network settings to estimate invocation fees.
  const settings = [
    xdr.ConfigSettingId.configSettingContractComputeV0,
    xdr.ConfigSettingId.configSettingContractLedgerCostV0,
    xdr.ConfigSettingId.configSettingContractLedgerCostExtV0,
    xdr.ConfigSettingId.configSettingContractHistoricalDataV0,
    xdr.ConfigSettingId.configSettingContractEventsV0,
    xdr.ConfigSettingId.configSettingContractBandwidthV0,
  ].map((configSettingId) =>
    xdr.LedgerKey.configSetting(new xdr.LedgerKeyConfigSetting({ configSettingId })).toXdr('base64'),
  );
  const keys = [...new Set([instance, codeKey(digest), ...settings, ...extraKeys])];
  const batch = await reader.call<Batch>('getLedgerEntries', { keys });
  check(Array.isArray(batch.entries) && batch.entries.every(row => keys.includes(row.key) && !!row.xdr) &&
    new Set(batch.entries.map(row => row.key)).size === batch.entries.length,
    'Unexpected or ambiguous testnet ledger rows.');
  const sequence = batch.latestLedger;
  check(
    Number.isSafeInteger(sequence) && sequence > 0 && executable(batch, instance, contract) === digest,
    'The instance changed. Capture again.',
  );
  const { ledgers } = await reader.call<{ ledgers: Header[] }>('getLedgers', {
    startLedger: sequence,
    pagination: { limit: 1 },
  });
  const header = ledgers[0];
  check(header && header.sequence === sequence, 'The RPC did not return the requested header.');
  const record = xdr.LedgerHeaderHistoryEntry.fromXdr(header.headerXdr, 'base64');
  check(record.toXdr('base64') === header.headerXdr && Buffer.from(record.hash.value).toString('hex') === header.hash,
    'The testnet header hash is inconsistent.');
  const protocol = record.header.ledgerVersion;
  const dataset = sealHistoryDataset({
    network: {
      name: 'Stellar testnet',
      networkId,
      passphrase: TESTNET_PASSPHRASE,
      rpcUrl: DEFAULT_PUBLIC_RPC,
    },
    continuity: 'contiguous',
    ledgers: [
      {
        header: {
          sequence,
          protocol,
          id: header.hash,
          closeTime: header.ledgerCloseTime,
          networkId,
          networkPassphrase: TESTNET_PASSPHRASE,
          headerXdr: record.header.toXdr('base64'),
        },
        provenance: {
          contract,
          source: DEFAULT_PUBLIC_RPC,
          method: 'getLedgerEntries + getLedgers',
          observedAt: new Date().toISOString(),
        },
        entries: keys.map((key) => {
          const entry = batch.entries?.find((e) => e.key === key);
          return {
            key,
            entry: entry?.xdr ?? null,
            ...(entry
              ? {
                  lastModifiedLedgerSeq: entry.lastModifiedLedgerSeq,
                  ...(entry.liveUntilLedgerSeq === undefined
                    ? {}
                    : { liveUntilLedgerSeq: entry.liveUntilLedgerSeq }),
                }
              : {}),
          };
        }),
      },
    ],
  });
  prepareHeight(dataset, sequence, contract);
  return dataset;
}

// A header digest authenticates the bytes against the recorded ID only. Entry
// inclusion is provider-attested. No connected history service is consulted.
export function prepareHeight(raw: unknown, sequence: number, contract: string) {
  const dataset = parseHistoryDataset(raw);
  check(
    dataset.network.passphrase === TESTNET_PASSPHRASE && dataset.network.networkId === networkId,
    'Expected a Stellar testnet dataset.',
  );
  check(
    typeof contract === 'string' && StrKey.isValidContract(contract),
    'Choose an archived Stellar contract address.',
  );
  const selected = dataset.ledgers.find((l) => l.header.sequence === sequence);
  check(selected, 'This height is absent. Choose a recorded ledger.');
  const { header, entries, provenance } = selected;
  check(
    header.protocol === PLAYGROUND_BACKEND_PROTOCOL,
    'Historical protocol does not match the private worker.',
  );
  check(
    header.headerXdr,
    'Execution requires a recorded ledger header XDR. Older datasets remain inspectable.',
  );
  const h = xdr.LedgerHeader.fromXdr(header.headerXdr, 'base64');
  check(
    h.ledgerSeq === sequence &&
      h.ledgerVersion === header.protocol &&
      h.scpValue.closeTime.toString() === header.closeTime &&
      h.toXdr('base64') === header.headerXdr &&
      sha256Hex(Buffer.from(h.toXdr())) === header.id,
    'The ledger header disagrees with the pinned hash, sequence, protocol or close time.',
  );
  const rows = entries.flatMap(({ key, entry }) => (entry ? [{ key, xdr: entry }] : []));
  const instance = new Contract(contract).getFootprint().toXdr('base64');
  const digest = executable({ latestLedger: sequence, entries: rows }, instance, contract);
  const code = rows.find((r) => r.key === codeKey(digest));
  check(code, 'Archive lacks the WASM referenced by this instance.');
  const data = xdr.LedgerEntryData.fromXdr(code.xdr, 'base64');
  check(
    data.type === 'contractCode' && sha256Hex(Buffer.from(data.contractCode.code)) === digest,
    'Archived WASM digest mismatch.',
  );
  const origin: FixtureProvenance = {
    kind: 'original',
    ledger: sequence,
    network: dataset.network.name,
    passphrase: dataset.network.passphrase,
    protocol: header.protocol,
    source: provenance.source,
    observedAt: provenance.observedAt,
  };
  const index: OfflineIndex = {
    ledger: sequence,
    protocol: header.protocol,
    networkId,
    networkPassphrase: TESTNET_PASSPHRASE,
    issues: [],
    entries: new Map(),
    rpc: new Map(),
  };
  const rpc = (name: string, params: object, result: object) =>
    index.rpc.set(name, new Map([[canonicalHash(params), result]]));
  rpc('getNetwork', {}, { protocolVersion: header.protocol, passphrase: TESTNET_PASSPHRASE });
  rpc('getLatestLedger', {}, { sequence, id: header.id, protocolVersion: header.protocol });
  rpc(
    'getLedgers',
    { startLedger: sequence, pagination: { limit: 1 } },
    { ledgers: [{ sequence, ledgerCloseTime: header.closeTime }] },
  );
  for (const row of entries) {
    validateEntry(row);
    if (row.entry !== null) {
      const type = xdr.LedgerKey.fromXdr(row.key, 'base64').type;
      check(row.lastModifiedLedgerSeq !== undefined && row.lastModifiedLedgerSeq > 0, 'History lacks a last modification ledger.');
      check((type !== 'contractCode' && type !== 'contractData') || row.liveUntilLedgerSeq !== undefined,
        'History lacks contract lifetime metadata.');
    }
    const { key, entry, liveUntilLedgerSeq, lastModifiedLedgerSeq } = row;
    check(
      (lastModifiedLedgerSeq === undefined || lastModifiedLedgerSeq <= sequence) &&
        (liveUntilLedgerSeq === undefined || liveUntilLedgerSeq >= sequence),
      'An entry is outside the recorded ledger.',
    );
    index.entries.set(key, {
      conflict: false,
      provenance: origin,
      value:
        entry === null
          ? null
          : { key, xdr: entry, lastModifiedLedgerSeq, liveUntilLedgerSeq },
    });
  }
  return {
    dataset,
    index,
    origin,
    contract,
    bytes: Buffer.from(data.contractCode.code),
    digest,
    header,
    hash: dataset.contentHash,
  };
}

function validateEntry({ key, entry }: HistoryLedgerRecord['entries'][number]) {
  const k = xdr.LedgerKey.fromXdr(key, 'base64');
  check(k.toXdr('base64') === key, 'Invalid archived ledger key.');
  if (entry === null) return;
  const e = xdr.LedgerEntryData.fromXdr(entry, 'base64');
  check(e.toXdr('base64') === entry, 'Invalid archived ledger entry.');
  if (
    k.type === 'contractCode' &&
    e.type === 'contractCode' &&
    k.contractCode.hash.toXdr('base64') === e.contractCode.hash.toXdr('base64') &&
    sha256Hex(Buffer.from(e.contractCode.code)) === Buffer.from(k.contractCode.hash.value).toString('hex')
  )
    return;
  if (
    k.type === 'contractData' &&
    e.type === 'contractData' &&
    k.contractData.contract.toXdr('base64') === e.contractData.contract.toXdr('base64') &&
    k.contractData.key.toXdr('base64') === e.contractData.key.toXdr('base64') &&
    k.contractData.durability === e.contractData.durability
  )
    return;
  if (
    k.type === 'configSetting' &&
    e.type === 'configSetting' &&
    k.configSetting.configSettingId.name === e.configSetting.type
  )
    return;
  if (
    k.type === 'account' &&
    e.type === 'account' &&
    k.account.accountId.toXdr('base64') === e.account.accountId.toXdr('base64')
  )
    return;
  if (
    k.type === 'trustline' &&
    e.type === 'trustline' &&
    k.trustLine.accountId.toXdr('base64') === e.trustLine.accountId.toXdr('base64') &&
    k.trustLine.asset.toXdr('base64') === e.trustLine.asset.toXdr('base64')
  )
    return;
  check(false, 'Mismatched or unsupported archival ledger entry.');
}
export type HistoricalHeight = ReturnType<typeof prepareHeight>;
