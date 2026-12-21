import { xdr } from '@stellar/stellar-sdk';
import { sha256Hex } from './fixture.js';
import {
  HISTORY_LIMITS,
  sealHistoryDataset,
  type HistoryDataset,
  type HistoryLedgerRecord,
} from './history.js';
import { captureHeight, prepareHeight } from './history-worker.js';
import { check } from './lab-values.js';
import { PublicReadClient, DEFAULT_PUBLIC_RPC, TESTNET_PASSPHRASE } from './public-rpc.js';

const windowSize = 32;
type Row = HistoryLedgerRecord['entries'][number];
type Reader = Pick<PublicReadClient, 'call'>;
type Ledger = {
  sequence: number;
  hash: string;
  headerXdr: string;
  ledgerCloseTime: string;
  metadataXdr: string;
};
const reader = () => new PublicReadClient({ url: DEFAULT_PUBLIC_RPC });
function height(sequence: number) {
  check(
    Number.isSafeInteger(sequence) && sequence > 0 && sequence <= 0xffffffff,
    'Choose a positive ledger sequence.',
  );
}

export async function recentWindow(client: Reader = reader()) {
  const { sequence } = await client.call<{ sequence: number }>('getLatestLedger');
  height(sequence);
  return { latest: sequence, earliest: Math.max(1, sequence - windowSize) };
}

function* groups(meta: xdr.LedgerCloseMetaV2) {
  for (const tx of meta.txProcessing) yield tx.feeProcessing;
  for (const tx of meta.txProcessing) {
    const apply = tx.txApplyProcessing;
    if (apply.type === 'operations') {
      for (const op of apply.operations) yield op.changes;
    } else {
      const body = apply.value;
      yield 'txChanges' in body ? body.txChanges : body.txChangesBefore;
      for (const op of body.operations) yield op.changes;
      if ('txChangesAfter' in body) yield body.txChangesAfter;
    }
    yield tx.postTxApplyFeeProcessing;
  }
  for (const upgrade of meta.upgradesProcessing) yield upgrade.changes;
}

function keyFor(data: xdr.LedgerEntryData) {
  switch (data.type) {
    case 'contractData':
      return xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData(data.contractData));
    case 'contractCode':
      return xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode(data.contractCode));
    case 'ttl':
      return xdr.LedgerKey.ttl(new xdr.LedgerKeyTtl(data.ttl));
    case 'account':
      return xdr.LedgerKey.account(new xdr.LedgerKeyAccount(data.account));
    case 'trustline':
      return xdr.LedgerKey.trustline(new xdr.LedgerKeyTrustLine(data.trustLine));
    default:
      return undefined;
  }
}

// Reverse only matched STATE -> UPDATED pairs. A creation, deletion, archival,
// restoration or missing pre-image gives no safe live value for this path.
export function reverseChanges(meta: xdr.LedgerCloseMetaV2, rows: Map<string, Row>) {
  const sequence = meta.ledgerHeader.header.ledgerSeq;
  for (const key of meta.evictedKeys)
    check(!rows.has(key.toXdr('base64')), 'A selected key was evicted. Choose a pinned archive.');
  for (const changes of Array.from(groups(meta)).reverse()) {
    const after = new Map<string, xdr.LedgerEntry>();
    for (let i = changes.length - 1; i >= 0; i--) {
      const change = changes[i]!;
      const key = change.type === 'ledgerEntryRemoved' ? change.removed : keyFor(change.value.data);
      if (!key) continue;
      const id = key.toXdr('base64');
      const row = rows.get(id);
      if (!row) continue;
      if (change.type === 'ledgerEntryUpdated') {
        check(!after.has(id), 'Ambiguous ledger update history.');
        after.set(id, change.updated);
      } else if (change.type === 'ledgerEntryState') {
        const updated = after.get(id);
        const before = change.state;
        check(
          updated && updated.lastModifiedLedgerSeq === sequence && before.lastModifiedLedgerSeq <= sequence,
          'Missing or inconsistent ledger update.',
        );
        if (key.type === 'ttl') {
          check(
            updated.data.type === 'ttl' &&
              before.data.type === 'ttl' &&
              updated.data.ttl.liveUntilLedgerSeq === row.liveUntilLedgerSeq,
            'Inconsistent contract lifetime history.',
          );
          row.liveUntilLedgerSeq = before.data.ttl.liveUntilLedgerSeq;
        } else {
          check(
            updated.data.toXdr('base64') === row.entry && row.lastModifiedLedgerSeq === sequence,
            'Inconsistent entry change history.',
          );
          row.entry = before.data.toXdr('base64');
          row.lastModifiedLedgerSeq = before.lastModifiedLedgerSeq;
        }
        after.delete(id);
      } else check(false, 'The key was created, removed or restored. Choose a pinned archive.');
    }
    check(!after.size, 'A changed key has no recorded prior state.');
  }
}

export async function captureRecent(
  contract: string,
  keys: string[] | undefined,
  sequence: number,
  client: Reader = reader(),
) {
  height(sequence);
  const head = await captureHeight(contract, keys, client);
  const base = head.ledgers[0]!;
  const start = base.header.sequence;
  check(
    sequence <= start && sequence >= start - windowSize,
    'Choose a height within 32 ledgers of the current head (' + start + ').',
  );
  const rows = new Map<string, Row>();
  for (const row of base.entries) {
    check(
      row.entry !== null,
      'Cannot prove a missing key existed at the requested ledger. Use a pinned archive.',
    );
    rows.set(row.key, row);
    if (row.liveUntilLedgerSeq !== undefined) {
      const keyHash = Buffer.from(sha256Hex(Buffer.from(row.key, 'base64')), 'hex');
      rows.set(xdr.LedgerKey.ttl(new xdr.LedgerKeyTtl({ keyHash })).toXdr('base64'), row);
    }
  }
  let expected = base.header.id;
  let later = BigInt(base.header.closeTime) + 1n;
  const deadline = Date.now() + 60_000;
  for (let n = start; n >= sequence; n--) {
    check(Date.now() <= deadline, 'History retrieval exceeded one minute. Select a more recent height.');
    const { ledgers } = await client.call<{ ledgers: Ledger[] }>('getLedgers', {
      startLedger: n,
      pagination: { limit: 1 },
    });
    const item = ledgers[0];
    check(
      item && item.sequence === n && item.hash === expected && ledgers.length === 1,
      'A testnet ledger is missing or disconnected.',
    );
    const record = xdr.LedgerHeaderHistoryEntry.fromXdr(item.headerXdr, 'base64');
    const h = record.header;
    const close = h.scpValue.closeTime;
    check(
      h.ledgerSeq === n &&
        h.ledgerVersion === base.header.protocol &&
        close.toString() === item.ledgerCloseTime &&
        close < later &&
        record.toXdr('base64') === item.headerXdr &&
        sha256Hex(Buffer.from(h.toXdr())) === expected &&
        Buffer.from(record.hash.value).toString('hex') === expected,
      'Ledger header chain does not match.',
    );
    if (n === sequence) {
      const result = sealHistoryDataset({
        network: head.network,
        continuity: 'contiguous',
        ledgers: [
          {
            header: {
              ...base.header,
              sequence,
              closeTime: item.ledgerCloseTime,
              id: expected,
              headerXdr: h.toXdr('base64'),
            },
            entries: base.entries,
            provenance: {
              ...base.provenance,
              method: 'getLedgerEntries at ' + start + ' + getLedgers reverse changes to ' + sequence,
            },
          },
        ],
      });
      prepareHeight(result, sequence, contract);
      return result;
    }
    const meta = xdr.LedgerCloseMeta.fromXdr(item.metadataXdr, 'base64');
    check(
      meta.type === 'v2' &&
        meta.v2.ledgerHeader.toXdr('base64') === item.headerXdr &&
        meta.toXdr('base64') === item.metadataXdr,
      'Missing or mismatched ledger close metadata.',
    );
    reverseChanges(meta.v2, rows);
    for (const row of base.entries) {
      check(
        row.lastModifiedLedgerSeq! < n &&
          (row.liveUntilLedgerSeq === undefined || row.liveUntilLedgerSeq >= n - 1),
        'Cannot establish a live prior value at this ledger. Use a pinned archive.',
      );
    }
    expected = Buffer.from(h.previousLedgerHash.value).toString('hex');
    later = close;
  }
  throw Error('Missing requested ledger.');
}

type Pin = { sequence: number; id: string; sha256: string };
type Options = { url?: string; sha256?: string; request?: typeof fetch };
function settings() {
  return {
    url: process.env.SOROBOX_HISTORY_MANIFEST_URL,
    sha256: process.env.SOROBOX_HISTORY_MANIFEST_SHA256,
  };
}
const digest = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
async function readPinned(url: URL, pin: string, max: number, request: typeof fetch): Promise<unknown> {
  const response = await request(url, {
    method: 'GET',
    redirect: 'error',
    credentials: 'omit',
    signal: AbortSignal.timeout(15_000),
  });
  check(response.ok && response.body, 'Pinned archive file is unavailable.');
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    check(size <= max, 'Pinned archive file exceeds the size limit.');
    chunks.push(chunk);
  }
  const bytes = Buffer.concat(chunks);
  check(sha256Hex(bytes) === pin, 'Archive file digest does not match its pin.');
  return JSON.parse(bytes.toString('utf8'));
}

// Neither the browser nor the manifest supplies a data URL. Every slice lives
// beside the operator-pinned HTTPS index, named by its unsigned ledger number.
export async function archiveIndex(options: Options = settings()) {
  check(
    options.url && digest(options.sha256),
    'The server needs SOROBOX_HISTORY_MANIFEST_URL and SOROBOX_HISTORY_MANIFEST_SHA256 to use a pinned archive.',
  );
  const url = new URL(options.url);
  check(
    url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash,
    'Use an HTTPS history manifest without credentials or query parameters.',
  );
  const manifest = (await readPinned(url, options.sha256, 1024 * 1024, options.request ?? fetch)) as {
    format: string;
    version: number;
    networkId: string;
    ledgers: Pin[];
  };
  check(
    manifest?.format === 'sorobox-history-index' &&
      manifest.version === 1 &&
      manifest.networkId === sha256Hex(TESTNET_PASSPHRASE) &&
      Array.isArray(manifest.ledgers) &&
      manifest.ledgers.length > 0 &&
      manifest.ledgers.length <= 4096,
    'Invalid testnet archive index.',
  );
  const seen = new Set<number>();
  const ledgers = manifest.ledgers.map((pin) => {
    height(pin.sequence);
    check(
      !seen.has(pin.sequence) && digest(pin.id) && digest(pin.sha256),
      'Invalid or duplicate pinned ledger.',
    );
    seen.add(pin.sequence);
    return { sequence: pin.sequence, id: pin.id, sha256: pin.sha256 };
  });
  return ledgers.sort((a, b) => b.sequence - a.sequence);
}

export async function loadArchive(
  sequence: number,
  contract: string,
  options: Options = settings(),
): Promise<HistoryDataset> {
  height(sequence);
  const pins = await archiveIndex(options);
  const pin = pins.find((l) => l.sequence === sequence);
  check(pin, 'The selected height is absent from the pinned archive.');
  const url = new URL(sequence + '.json', options.url);
  const raw = await readPinned(url, pin.sha256, HISTORY_LIMITS.bytes, options.request ?? fetch);
  const selected = prepareHeight(raw, sequence, contract);
  check(selected.header.id === pin.id, 'The header hash disagrees with the pinned archive.');
  const dataset = raw as HistoryDataset;
  check(dataset.ledgers.length === 1, 'Archive files must contain exactly one height.');
  return dataset;
}

// Compare the complete supplied key set, including observed absences. This
// attests agreement at one height, never completeness of the entire archive.
export async function compareArchive(reference: unknown, sequence: number, contract: string, options?: Options) {
  const trusted = prepareHeight(reference, sequence, contract);
  const archive = await loadArchive(sequence, contract, options);
  const candidate = prepareHeight(archive, sequence, contract);
  check(candidate.header.id === trusted.header.id && candidate.header.closeTime === trusted.header.closeTime &&
    candidate.header.protocol === trusted.header.protocol, 'Archive header differs from the independent reference.');
  const expected = trusted.dataset.ledgers.find(row => row.header.sequence === sequence)!.entries;
  const observed = new Map(archive.ledgers[0]!.entries.map(e => [e.key,e]));
  const differences = expected.filter(row => {
    const item = observed.get(row.key);
    return !item || item.entry !== row.entry || item.lastModifiedLedgerSeq !== row.lastModifiedLedgerSeq ||
      item.liveUntilLedgerSeq !== row.liveUntilLedgerSeq;
  }).map(row => sha256Hex(row.key));
  return {
    ok: differences.length === 0, sequence, contract, header: trusted.header.id,
    referenceHash: trusted.hash, archiveHash: candidate.hash, checkedKeys: expected.length,
    additionalKeys: [...observed.keys()].filter(k => !trusted.index.entries.has(k)).length,
    differingKeyHashes: differences, scope: 'Supplied keys at one ledger. Entries are provider-attested.',
  };
}
