import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import {
  CONNECTED_ARCHIVE_REQUIREMENTS,
  LocalArchiveProvider,
  createConnectedArchiveProvider,
  materializeArchiveBase,
  parseArchiveBundle,
  sealArchiveBundle,
  type ArchiveLedger,
} from './archive.js';
import { TESTNET_PASSPHRASE } from './public-rpc.js';
import { canonicalJson } from './fixture.js';

const sha = (value: Buffer | string) => createHash('sha256').update(value).digest('hex');
const networkId = sha(TESTNET_PASSPHRASE);
const wasmBytes = Buffer.from('0061736d01000000', 'hex');
const wasmSha = sha(wasmBytes);
const presentEntry = Buffer.from('AAAA', 'base64').toString('base64');

function headerHash(ledger: Omit<ArchiveLedger, 'hash' | 'entries' | 'wasm'>) {
  return sha(
    canonicalJson({
      sequence: ledger.sequence,
      previousHash: ledger.previousHash,
      closeTime: ledger.closeTime,
      protocol: ledger.protocol,
      networkPassphrase: ledger.networkPassphrase,
      networkId: ledger.networkId,
    }),
  );
}

function makeArchive() {
  const h100 = '1'.repeat(64);
  const baseHeader = {
    previousHash: '0'.repeat(64),
    closeTime: '1700000000',
    protocol: 30,
    networkPassphrase: TESTNET_PASSPHRASE,
    networkId,
  };
  const ledger100 = {
    sequence: 100,
    ...baseHeader,
    hash: headerHash({ sequence: 100, ...baseHeader }),
    entries: [
      { key: 'contract:instance', state: 'present' as const, entry: presentEntry },
      { key: 'contract:absent', state: 'proven-absent' as const, reason: 'Complete ledger range: key absent at ledger 100.' },
      { key: 'contract:unavailable', state: 'unavailable' as const, reason: 'Provider did not include this key.' },
      { key: 'contract:unsupported', state: 'unsupported' as const, reason: 'Unsupported ledger key layout.' },
    ],
    wasm: [{ sha256: wasmSha, bytes: wasmBytes.toString('base64'), majorVersion: 1 }],
  };
  const header101 = {
    previousHash: ledger100.hash,
    closeTime: '1700000005',
    protocol: 30,
    networkPassphrase: TESTNET_PASSPHRASE,
    networkId,
  };
  const ledger101 = {
    sequence: 101,
    ...header101,
    hash: headerHash({ sequence: 101, ...header101 }),
    entries: [{ key: 'contract:instance', state: 'present' as const, entry: presentEntry }],
  };
  void h100;
  return sealArchiveBundle({
    network: { name: 'Stellar testnet', passphrase: TESTNET_PASSPHRASE, networkId, rpcUrl: 'https://soroban-testnet.stellar.org' },
    trustedAnchor: { ledger: 100, hash: ledger100.hash, source: 'local validated fixture anchor' },
    coverage: 'complete-ledger-range',
    source: {
      provider: 'sorobox local archive fixture',
      license: 'Apache-2.0',
      redistribution: 'local-fixture-only',
      verifiedAt: new Date().toISOString(),
      note: 'Synthetic local fixture for archive adapter verification; not a real archival provider.',
    },
    ledgers: [ledger100, ledger101],
  });
}

test('verified archive validates anchor continuity and materializes a read-only base without live fallback', async () => {
  const bundle = makeArchive();
  const parsed = parseArchiveBundle(JSON.parse(JSON.stringify(bundle)));
  assert.equal(parsed.continuity, 'verified-from-anchor');
  const provider = new LocalArchiveProvider(parsed);
  const resolved = provider.resolvedRange({ fromLedger: 100, toLedger: 101 });
  assert.equal(resolved.covered, true);
  assert.equal(resolved.protocol, 30);
  assert.ok(resolved.independentlyValidated.some((item) => item.startsWith('anchors:100:')));
  assert.ok(resolved.providerAttested.some((item) => item.startsWith('entry:100:')));
  const preflight = await provider.preflight({ fromLedger: 100, toLedger: 101 });
  assert.equal(preflight.ok, true);
  assert.equal(preflight.verificationLevel, 'hash-chain-validated-archive');
  // Out-of-range requests are rejected.
  assert.equal((await provider.preflight({ fromLedger: 99, toLedger: 101 })).ok, false);
  assert.equal(provider.resolvedRange({ fromLedger: 101, toLedger: 102 }).covered, false);
  assert.throws(() => materializeArchiveBase(provider, { fromLedger: 99, toLedger: 100 }), /outside/i);
  // Header and entry classifications remain distinct.
  const header = await provider.header(101);
  assert.equal(header.sequence, 101);
  assert.equal(header.protocol, 30);
  const entries = await provider.readEntries(100, [
    'contract:instance',
    'contract:absent',
    'contract:unavailable',
    'contract:unsupported',
    'contract:missing',
  ]);
  assert.deepEqual(entries.map((item) => item.state), ['present', 'proven-absent', 'unavailable', 'unsupported', 'unavailable']);
  assert.equal(entries[0]?.entry, presentEntry);
  assert.equal(entries[0]?.independence, 'provider-attested');
  // Missing key evidence is not silently treated as absent.
  assert.match(entries[4]?.reason ?? '', /No present or proven-absent record/);
  const wasm = await provider.readWasm(100, wasmSha);
  assert.equal(wasm.state, 'present');
  assert.equal(sha(wasm.bytes!), wasmSha);
  assert.equal((await provider.readWasm(101, wasmSha)).state, 'unavailable');
  const ttl = await provider.ttl(100, 'contract:instance');
  assert.equal(ttl.enforceable, false);
  assert.equal(ttl.liveUntilLedgerSeq, null);
  const base = materializeArchiveBase(provider, { fromLedger: 100, toLedger: 101 });
  assert.equal(base.mode, 'verified-historical-state');
  assert.equal(base.sourceLedger, 101);
  assert.equal(base.liveFallback, false);
  assert.equal(base.readOnly, true);
  assert.equal(base.ttlEnforceable, false);
  assert.equal(base.provenance.redistribution, 'local-fixture-only');
  assert.equal(base.ledgers.length, 2);
});

test('archive rejects corruption, gaps, mixed networks, missing evidence and future versions', () => {
  const bundle = makeArchive();
  const raw = JSON.parse(JSON.stringify(bundle)) as ReturnType<typeof makeArchive>;
  // Corrupt header hash.
  const badHeader = structuredClone(raw);
  badHeader.ledgers[0]!.hash = 'f'.repeat(64);
  assert.throws(() => parseArchiveBundle(badHeader), /header hash/i);
  // Gap in ledger sequence.
  const gap = structuredClone(raw);
  gap.ledgers[1]!.sequence = 105;
  const gapHeader = {
    sequence: 105,
    previousHash: gap.ledgers[1]!.previousHash,
    closeTime: gap.ledgers[1]!.closeTime,
    protocol: gap.ledgers[1]!.protocol,
    networkPassphrase: gap.ledgers[1]!.networkPassphrase,
    networkId: gap.ledgers[1]!.networkId,
  };
  gap.ledgers[1]!.hash = headerHash(gapHeader);
  assert.throws(() => parseArchiveBundle(gap), /gap/i);
  // Broken previous-hash chain.
  const chain = structuredClone(raw);
  chain.ledgers[1]!.previousHash = 'e'.repeat(64);
  assert.throws(() => parseArchiveBundle(chain), /header hash|chain|continuity/i);
  // Mixed network.
  const mixed = structuredClone(raw);
  mixed.ledgers[1]!.networkPassphrase = 'Public Global Stellar Network ; September 2015';
  assert.throws(() => parseArchiveBundle(mixed), /network/i);
  // Anchor mismatch.
  const anchor = structuredClone(raw);
  anchor.trustedAnchor.hash = 'd'.repeat(64);
  assert.throws(() => parseArchiveBundle(anchor), /anchor/i);
  // Present marker needs bounded entry evidence.
  const noEvidence = structuredClone(raw) as unknown as { ledgers: Array<{ entries: Array<Record<string, unknown>> }> };
  noEvidence.ledgers[0]!.entries[0] = { key: 'contract:instance', state: 'present' };
  assert.throws(() => parseArchiveBundle(noEvidence), /evidence/i);
  // Proven absence needs a reason/proof.
  const noProof = structuredClone(raw) as unknown as { ledgers: Array<{ entries: Array<Record<string, unknown>> }> };
  noProof.ledgers[0]!.entries[1] = { key: 'contract:absent', state: 'proven-absent' };
  assert.throws(() => parseArchiveBundle(noProof), /absence|proof|reason/i);
  // WASM digest mismatch.
  const badWasm = structuredClone(raw) as unknown as { ledgers: Array<{ wasm: Array<{ bytes: string }> }> };
  badWasm.ledgers[0]!.wasm[0]!.bytes = Buffer.from('0061736d01000001', 'hex').toString('base64');
  assert.throws(() => parseArchiveBundle(badWasm), /WASM|digest/i);
  // Content hash mismatch.
  const content = structuredClone(raw) as { contentHash: string };
  content.contentHash = '0'.repeat(64);
  assert.throws(() => parseArchiveBundle(content), /content hash/i);
  // Secret keys are forbidden.
  const secret = structuredClone(raw) as unknown as { source: { note: string } };
  secret.source.note = 'S' + 'A'.repeat(55);
  assert.throws(() => parseArchiveBundle(secret), /secret/i);
  // Future versions.
  assert.throws(() => parseArchiveBundle({ ...raw, version: 9 }), /newer than supported/i);
});

test('connected archival provider stays disabled with the exact outstanding requirement', async () => {
  const provider = createConnectedArchiveProvider();
  assert.equal(provider.describe().available, false);
  assert.equal(CONNECTED_ARCHIVE_REQUIREMENTS.available, false);
  assert.match(CONNECTED_ARCHIVE_REQUIREMENTS.reason, /No connected archival provider/i);
  assert.ok(CONNECTED_ARCHIVE_REQUIREMENTS.requirements.some((item) => /trusted anchor/i.test(item)));
  await assert.rejects(
    provider.preflight({ fromLedger: 1, toLedger: 2 }),
    (error: Error & { code?: string }) => error.code === 'ARCHIVAL_PROVIDER_UNAVAILABLE',
  );
  await assert.rejects(provider.header(1), /archival provider/i);
  await assert.rejects(provider.readEntries(1, ['k']), /archival provider/i);
  await assert.rejects(provider.readWasm(1, 'a'.repeat(64)), /archival provider/i);
  assert.throws(() => provider.resolvedRange({ fromLedger: 1, toLedger: 2 }), /archival provider/i);
});
