import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Keypair, nativeToScVal } from '@stellar/stellar-sdk';
import { ForkWorker } from '../backends/fork/worker.js';
import { PrivateSandbox } from '../backends/fork/private-sandbox.js';
import { startOfflineReads } from '../backends/fork/offline-relay.js';
import { DEFAULT_PUBLIC_RPC, TESTNET_PASSPHRASE } from './public-rpc.js';
import {
  buildOfflineIndex,
  canonicalHash,
  captureObservations,
  sha256Hex,
  type RecordedReads,
} from './fixture.js';
import { decodeInvocation, importFailedTx } from './tx-import.js';
import { readTestnetCode } from './testnet-import.js';
import { PLAYGROUND_BACKEND_PROTOCOL as protocol, PLAYGROUND_MAX_BYTES } from './playground-types.js';
import { captureRecent } from './history-connected.js';
import { prepareHeight } from './history-worker.js';
import type { HistoryDataset } from './history.js';
import { storageDiff, type WriteSet } from './storage-diff.js';

type Invocation = ReturnType<typeof decodeInvocation>;
type Input = {
  format: 'sorobox-regression';
  version: 1;
  tx: Invocation;
  origin: { kind: 'private'; salt: string } | { kind: 'testnet'; ledger: number; history?: HistoryDataset };
  reads: RecordedReads;
  original: string;
  fixed: string;
};
type Simulation = {
  error?: string;
  cost?: { cpuInsns: string; memBytes: string };
  results?: { xdr?: string }[];
};
type Send = { status: string; hash: string; errorMessage?: string; appliedChanges: number };
export type Regression = Input & {
  result: Awaited<ReturnType<typeof compareVersions>>;
  digest: string;
};

const network = {
  name: 'Stellar testnet',
  passphrase: TESTNET_PASSPHRASE,
  networkId: sha256Hex(TESTNET_PASSPHRASE),
  rpcUrl: DEFAULT_PUBLIC_RPC,
};

async function isolated<T>(
  reads: RecordedReads | undefined,
  run: (worker: ForkWorker) => Promise<T>,
  height?: ReturnType<typeof prepareHeight>,
) {
  const sessionId = 'lab-' + randomBytes(16).toString('hex');
  const root = await mkdtemp(join(tmpdir(), 'orbit-'));
  let relay: Awaited<ReturnType<typeof startOfflineReads>> | undefined;
  let worker: ForkWorker | undefined;
  try {
    if (reads) {
      const index = height?.index ?? buildOfflineIndex(reads);
      if (
        index.issues.length ||
        index.networkPassphrase !== network.passphrase ||
        index.protocol !== protocol
      )
        throw Error('Conflicting or incompatible recorded reads. Capture again.');
      relay = await startOfflineReads(sessionId, index);
    }
    const env = process.env;
    worker = await ForkWorker.start({
      sessionId,
      id: 'private',
      playground: true,
      rootDir: process.cwd(),
      runRoot: root,
      readSocket: relay?.path,
      capture: !reads,
      exactHeight: !!height,
      forkBinary: resolve(env.SOROBOX_PLAYGROUND_FORK_BIN ?? '.cache/fork30/target/debug/soroban-fork'),
      workerImage: env.SOROBOX_WORKER_IMAGE ?? 'postgres:16',
      relayImage: env.SOROBOX_RELAY_IMAGE ?? 'node:24-alpine',
      egressNetwork: env.SOROBOX_EGRESS_NETWORK,
      relayScript: resolve('dist/backends/fork/relay-server.js'),
      workerRpcScript: resolve('ops/worker-rpc.sh'),
      rawHttpScript: resolve('ops/raw-http.sh'),
      upstreamUrl: DEFAULT_PUBLIC_RPC,
      expectedNetworkPassphrase: network.passphrase,
      expectedProtocol: protocol,
      startupTimeoutMs: 60000,
      callTimeoutMs: 20000,
    });
    const output = await run(worker);
    const stats = relay?.stats();
    if (stats && (stats.misses || stats.denied || stats.upstreamAttempts || !stats.matched))
      throw Error(
        'Offline comparison incomplete. Missing or denied reads cannot count as a contract failure.',
      );
    return output;
  } finally {
    try {
      const stopped = await worker?.stop();
      if (
        stopped &&
        (stopped.errors.length ||
          !stopped.workerRemoved ||
          !stopped.relayRemoved ||
          !stopped.networkRemoved)
      )
        throw Error('Comparison worker cleanup incomplete. Run npm run cleanup.');
    } finally {
      await relay?.close();
      await rm(root, { recursive: true, force: true });
    }
  }
}

function wasmDigest(value: string) {
  const bytes = Buffer.from(value, 'base64');
  if (
    bytes.length > PLAYGROUND_MAX_BYTES ||
    bytes.toString('base64') !== value ||
    !bytes.subarray(0, 8).equals(Buffer.from('0061736d01000000', 'hex'))
  )
    throw Error('Expected a WebAssembly module up to 1 MiB.');
  return sha256Hex(bytes);
}

async function execute(worker: ForkWorker, tx: Invocation) {
  // This send is exclusively against the disposable Fork RPC. PublicReadClient
  // does not accept sendTransaction. Neither path asks for a secret key.
  const params = { transaction: tx.envelope };
  const sim = await worker.call<Simulation>('simulateTransaction', params);
  const applied = await worker.call<Send>('sendTransaction', params);
  if (applied.hash !== tx.hash || applied.status !== (sim.error ? 'ERROR' : 'SUCCESS'))
    throw Error('Private execution diverged from simulation or returned a different transaction hash.');
  const storage =
    applied.status === 'SUCCESS'
      ? storageDiff(await worker.call<WriteSet>('soroboxState', { action: 'changes' }))
      : [];
  return {
    status: sim.error ? 'FAIL' : 'PASS',
    error: sim.error ?? null,
    cpu: sim.cost?.cpuInsns ?? null,
    memory: sim.cost?.memBytes ?? null,
    returnXdr: sim.results?.[0]?.xdr ?? null,
    writes: applied.appliedChanges,
    storage,
  };
}

async function replay(input: Input, side: 'original' | 'fixed') {
  const { tx, origin, reads } = input;
  const height =
    origin.kind === 'testnet' && origin.history
      ? prepareHeight(origin.history, origin.ledger - 1, tx.contract)
      : undefined;
  return isolated(
    reads,
    async (worker) => {
      const client = new PrivateSandbox(worker, Keypair.fromPublicKey(tx.source), network.passphrase);
      if (origin.kind === 'private') {
        // Recreate the recorded deposit constructor and address on both sides.
        await client.fund();
        const created = await client.deploy(
          Buffer.from(input.fixed, 'base64'),
          Buffer.from(origin.salt, 'hex'),
          [nativeToScVal(100n, { type: 'i128' })],
        );
        if (created.contractId !== tx.contract) throw Error('Private contract address mismatch.');
      } else if ((await client.codeIdentity(tx.contract)) !== wasmDigest(input.original)) {
        throw Error('Captured executable changed. Capture the transaction again.');
      }
      // Replace only the executable. The instance address and its storage remain intact.
      await worker.call('fork_etch', { contract: tx.contract, wasm: input[side] });
      if ((await client.codeIdentity(tx.contract)) !== wasmDigest(input[side]))
        throw Error('WASM identity mismatch.');
      const balances = async () =>
        origin.kind === 'private'
          ? {
              account: String((await client.invokeRead(tx.contract, 'account_balance')).native),
              vault: String((await client.invokeRead(tx.contract, 'vault_balance')).native),
            }
          : null;
      const before = await balances();
      const receipt = await execute(worker, tx);
      return {
        ...receipt,
        before,
        after: await balances(),
        ledger: worker.latestLedger,
        sha256: wasmDigest(input[side]),
      };
    },
    height,
  );
}

export async function compareVersions(input: Input, runner = replay) {
  if (
    input.format !== 'sorobox-regression' ||
    input.version !== 1 ||
    !['private', 'testnet'].includes(input.origin.kind) ||
    canonicalHash(decodeInvocation(input.tx.hash, input.tx.envelope)) !== canonicalHash(input.tx)
  )
    throw Error('Invalid regression or transaction identity.');
  if (wasmDigest(input.original) === wasmDigest(input.fixed)) throw Error('Select two distinct WASMs.');
  const original = await runner(input, 'original');
  const fixed = await runner(input, 'fixed');
  if (
    original.ledger !== fixed.ledger ||
    original.status !== 'FAIL' ||
    !original.error ||
    original.writes !== 0 ||
    fixed.status !== 'PASS' ||
    fixed.error
  )
    throw Error(
      'Regression not proven. Expected the original call to fail without writes and the candidate to pass.',
    );
  if (
    input.origin.kind === 'private' &&
    (!/Contract, #3/.test(original.error) ||
      original.before?.account !== '100' ||
      original.before.vault !== '0' ||
      canonicalHash(original.before) !== canonicalHash(original.after) ||
      canonicalHash(original.before) !== canonicalHash(fixed.before) ||
      fixed.after?.account !== '0' ||
      fixed.after.vault !== '100')
  )
    throw Error('Deposit error or balance assertions did not match.');
  return { original, fixed };
}

export async function makeRegression(input: Input): Promise<Regression> {
  const payload = { ...input, result: await compareVersions(input) };
  return { ...payload, digest: canonicalHash(payload) };
}

export async function verifyRegression(bundle: Regression) {
  const { digest, ...payload } = bundle;
  if (canonicalHash(payload) !== digest) throw Error('Regression bundle digest mismatch.');
  const result = await compareVersions(payload);
  if (canonicalHash(result) !== canonicalHash(payload.result))
    throw Error('Replay differs from the exported evidence.');
  return result;
}

export async function reproduceFailedTx(hash: unknown, fixed: Buffer) {
  const { ledger, ...tx } = await importFailedTx(hash);
  const code = await readTestnetCode(tx.contract);
  if (wasmDigest(fixed.toString('base64')) === code.digest) throw Error('Select two distinct WASMs.');
  const prior = ledger - 1;
  const recent = prior > 0 && code.ledger >= prior && code.ledger - prior <= 32;
  const reads = await isolated(undefined, async (worker) => {
    const result = await execute(worker, tx);
    if (!recent && result.status !== 'FAIL')
      throw Error('This transaction no longer fails with the current testnet state.');
    const log = await readFile(worker.captureFile, 'utf8');
    const { observations, failedRequests, min, max } = captureObservations({
      network,
      protocol,
      captureLog: log,
    });
    for (const row of observations) {
      if (row.kind === 'rpc' && row.method === 'getLedgers') {
        const page = row.result as { ledgers: { metadataXdr?: string }[] };
        for (const header of page.ledgers) delete header.metadataXdr;
      }
    }
    return {
      network,
      observations,
      failedRequests,
      capture: { protocol, sourceLedgerRange: { min, max } },
    };
  });
  // For a recent failure, reconstruct the previous closed ledger or stop if
  // the read set cannot be proven. Never describe a live read as historical.
  let history: HistoryDataset | undefined;
  if (recent) {
    const keys = reads.observations.flatMap((row) => (row.kind === 'entry' ? [row.key] : []));
    history = await captureRecent(tx.contract, [...new Set(keys)], prior);
  }
  const original = history ? prepareHeight(history, prior, tx.contract).bytes : code.bytes;
  return makeRegression({
    format: 'sorobox-regression',
    version: 1,
    tx,
    origin: { kind: 'testnet', ledger, history },
    original: original.toString('base64'),
    fixed: fixed.toString('base64'),
    reads,
  });
}
