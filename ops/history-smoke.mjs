#!/usr/bin/env node
// Local verified historical dataset: changed key at two ledger heights, offline.
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { xdr } from '@stellar/stellar-sdk';
import { LocalHistoryProvider, sealHistoryDataset } from '../dist/core/history.js';
import { spawnSync } from 'node:child_process';

const PASS = 'Test SDF Network ; September 2015';
const NET_ID = 'b'.repeat(64);
const key = xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: Buffer.alloc(32, 1) })).toXdr('base64');
const oldXdr = xdr.LedgerEntryData.contractCode(new xdr.ContractCodeEntry({ ext: xdr.ContractCodeEntryExt.v0(), hash: Buffer.alloc(32, 1), code: Buffer.from('old') })).toXdr('base64');
const newXdr = xdr.LedgerEntryData.contractCode(new xdr.ContractCodeEntry({ ext: xdr.ContractCodeEntryExt.v0(), hash: Buffer.alloc(32, 1), code: Buffer.from('new') })).toXdr('base64');
const network = { name: 'Stellar testnet', passphrase: PASS, networkId: NET_ID, rpcUrl: 'https://soroban-testnet.stellar.org' };
const ledger = (sequence, closeTime, entry) => ({
  header: { sequence, id: 'local-' + sequence, closeTime, protocol: 30, networkPassphrase: PASS, networkId: NET_ID },
  entries: [{ key, entry }],
  provenance: { source: 'local-qualification-dataset', observedAt: new Date(Number(closeTime) * 1000).toISOString(), method: 'local-fixture' },
});
const dataset = sealHistoryDataset({
  network,
  continuity: 'contiguous',
  ledgers: [ledger(100, '1797000000', oldXdr), ledger(101, '1797000005', newXdr)],
});
const dir = mkdtempSync(join(tmpdir(), 'sorobox-history-smoke-'));
try {
  const file = join(dir, 'history.json');
  writeFileSync(file, JSON.stringify(dataset, null, 2));
  const provider = new LocalHistoryProvider(JSON.parse(JSON.stringify(dataset)));
  const preflight = await provider.preflight({ fromLedger: 100, toLedger: 101 });
  const before = await provider.entries(100, [key]);
  const after = await provider.entries(101, [key]);
  const missingHeight = await provider.preflight({ fromLedger: 99, toLedger: 101 });
  const cli = spawnSync(process.execPath, [resolve('dist/cli/main.js'), 'history', 'inspect', file, '--from', '100', '--to', '101'], { encoding: 'utf8' });
  if (cli.status !== 0) throw Error('history CLI inspect failed: ' + cli.stderr + cli.stdout);
  const cliJson = JSON.parse(cli.stdout);
  const summary = {
    format: 'sorobox-history-smoke',
    version: 1,
    provider: 'local-history-dataset',
    verificationLevel: provider.verificationLevel,
    networkMode: 'offline (no upstream access)',
    connectedProvider: cliJson.connected,
    contentHash: dataset.contentHash,
    preflight,
    unavailableRangeRejected: missingHeight.ok === false,
    key,
    ledger100Entry: before[0].entry,
    ledger101Entry: after[0].entry,
    changed: before[0].entry !== after[0].entry,
    cliHistoryInspectExit: cli.status,
    mixedHeightFixtureRejection: 'verified by unit tests and assertSingleLedgerHistory (MIXED_HEIGHT_INPUT)',
  };
  if (!summary.changed || missingHeight.ok) throw Error('history smoke invariant failed');
  mkdirSync('artifacts/repro', { recursive: true });
  const path = resolve('artifacts/repro', 'history-' + new Date().toISOString().replace(/[:.]/g, '-') + '.json');
  writeFileSync(path, JSON.stringify({ evidence: path, ...summary }, null, 2));
  console.log(JSON.stringify({ evidence: path, ...summary }, null, 2));
} finally {
  rmSync(dir, { recursive: true, force: true });
}
