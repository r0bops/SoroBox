import { RegressionError, rpcFailure } from './regression-errors.js';
import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Keypair, nativeToScVal } from '@stellar/stellar-sdk';
import { ForkWorker } from '../backends/fork/worker.js';
import { PrivateSandbox } from '../backends/fork/private-sandbox.js';
import { startHostReads } from '../backends/fork/host-reads.js';
import { startOfflineReads } from '../backends/fork/offline-relay.js';
import { DEFAULT_PUBLIC_RPC, TESTNET_PASSPHRASE } from './public-rpc.js';
import {
  buildOfflineIndex,
  boundedTree,
  validateObservations,
  FIXTURE_MAX_BYTES,
  canonicalHash,
  captureObservations,
  sha256Hex,
  type RecordedReads,
} from './fixture.js';
import { assertInvocationFailure, decodeInvocation, importFailedTx } from './tx-import.js';
import { readTestnetCode } from './testnet-import.js';
import { PLAYGROUND_BACKEND_PROTOCOL as protocol, PLAYGROUND_MAX_BYTES } from './playground-types.js';
import { captureRecent } from './history-connected.js';
import { prepareHeight } from './history-worker.js';
import type { HistoryDataset } from './history.js';
import { decodeEvidence } from './lab-debug.js';
import { storageDiff, type WriteSet } from './storage-diff.js';

type Invocation = ReturnType<typeof decodeInvocation>;
type Input = {
  format: 'sorobox-regression';
  version: 1;
  tx: Invocation;
  origin:
    | { kind: 'private'; salt: string }
    | { kind: 'testnet'; ledger: number; resultXdr: string; history?: HistoryDataset };
  reads: RecordedReads;
  captureEvents?: true;
  original: string;
  fixed: string;
};
type Simulation = {
  events?: string[];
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
  reads: RecordedReads | 'capture',
  run: (worker: ForkWorker, capturePath: string) => Promise<T>,
  height?: ReturnType<typeof prepareHeight>,
) {
  const sessionId = 'lab-' + randomBytes(16).toString('hex');
  const root = await mkdtemp(join(tmpdir(), 'orbit-'));
  let relay: Awaited<ReturnType<typeof startOfflineReads>> | undefined;
  let host: Awaited<ReturnType<typeof startHostReads>> | undefined;
  let worker: ForkWorker | undefined;
  try {
    if (reads !== 'capture') {
      const index = height?.index ?? buildOfflineIndex(reads);
      if (
        index.issues.length ||
        index.networkPassphrase !== network.passphrase ||
        index.protocol !== protocol
      )
        throw new RegressionError('Conflicting or incompatible recorded reads. Capture again.');
      relay = await startOfflineReads(sessionId, index);
    }
    const env = process.env;
    const hostLog = join(root, 'host-capture.jsonl');
    if (reads === 'capture' && env.SOROBOX_RELAY_TRANSPORT === 'host')
      host = await startHostReads(sessionId, { capturePath: hostLog });
    worker = await ForkWorker.start({
      sessionId,
      id: 'private',
      playground: true,
      rootDir: process.cwd(),
      runRoot: root,
      readSocket: relay?.path ?? host?.path,
      capture: reads === 'capture',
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
    const output = await run(worker, host ? hostLog : worker.captureFile);
    const stats = relay?.stats();
    if (stats && (stats.misses || stats.denied || stats.upstreamAttempts || !stats.matched))
      throw new RegressionError(
        'Offline comparison incomplete. Missing or denied reads cannot count as a contract failure.',
      );
    return output;
  } finally {
    try {
      const stopped = await worker?.stop();
      if (
        stopped &&
        (stopped.errors.length || !stopped.workerRemoved || !stopped.relayRemoved || !stopped.networkRemoved)
      )
        throw new RegressionError('Comparison worker cleanup incomplete. Run npm run cleanup.');
    } finally {
      await (relay ?? host)?.close();
      await rm(root, { recursive: true, force: true });
    }
  }
}

function wasmDigest(value: string) {
  if (typeof value !== 'string') throw new RegressionError('Missing WASM module in fixture.');
  const bytes = Buffer.from(value, 'base64');
  if (
    bytes.length > PLAYGROUND_MAX_BYTES ||
    bytes.toString('base64') !== value ||
    !bytes.subarray(0, 8).equals(Buffer.from('0061736d01000000', 'hex'))
  )
    throw new RegressionError('Expected a WebAssembly module up to 1 MiB.');
  return sha256Hex(bytes);
}

async function replaceWasm(worker: ForkWorker, contract: string, wasm: string, side: 'original' | 'fixed') {
  try {
    await worker.call('fork_etch', { contract, wasm });
  } catch (cause) {
    throw new RegressionError(
      'Could not install the ' + side + ' WASM. Check the module, protocol and contract instance.',
      { cause },
    );
  }
}

async function execute(worker: ForkWorker, tx: Invocation, captureEvents = false) {
  // This send is exclusively against the disposable Fork RPC. PublicReadClient
  // does not accept sendTransaction. Neither path asks for a secret key.
  const params = { transaction: tx.envelope };
  const sim = await worker.call<Simulation>('simulateTransaction', params);
  const applied = await worker.call<Send>('sendTransaction', params);
  if (applied.hash !== tx.hash || applied.status !== (sim.error ? 'ERROR' : 'SUCCESS'))
    throw new RegressionError(
      'Private execution diverged from simulation or returned a different transaction hash.',
    );
  const storage =
    applied.status === 'SUCCESS'
      ? storageDiff(await worker.call<WriteSet>('soroboxState', { action: 'changes' }))
      : [];
  return {
    ...(captureEvents && sim.events?.length ? { events: decodeEvidence({ events: sim.events }) } : {}),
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
        if (created.contractId !== tx.contract)
          throw new RegressionError('Private contract address mismatch.');
      } else if ((await client.codeIdentity(tx.contract)) !== wasmDigest(input.original)) {
        throw new RegressionError('Captured executable changed. Capture the transaction again.');
      }
      // Replace only the executable. The instance address and its storage remain intact.
      await replaceWasm(worker, tx.contract, input[side], side);
      if ((await client.codeIdentity(tx.contract)) !== wasmDigest(input[side]))
        throw new RegressionError('WASM identity mismatch.');
      const balances = async () =>
        origin.kind === 'private'
          ? {
              account: String((await client.invokeRead(tx.contract, 'account_balance')).native),
              vault: String((await client.invokeRead(tx.contract, 'vault_balance')).native),
            }
          : null;
      const before = await balances();
      const receipt = await execute(worker, tx, input.captureEvents);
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

function validateInput(input: Input) {
  if (
    input.format !== 'sorobox-regression' ||
    input.version !== 1 ||
    (input.captureEvents !== undefined && input.captureEvents !== true) ||
    !['private', 'testnet'].includes(input.origin?.kind) ||
    !input.tx ||
    canonicalHash(decodeInvocation(input.tx.hash, input.tx.envelope)) !== canonicalHash(input.tx)
  )
    throw new RegressionError('Invalid regression or transaction identity.');
  if (wasmDigest(input.original) === wasmDigest(input.fixed))
    throw new RegressionError('Select two distinct WASMs.');
  const { origin, reads } = input;
  if (origin.kind === 'private') {
    if (!/^[0-9a-f]{64}$/.test(origin.salt) || input.tx.fn !== 'deposit')
      throw new RegressionError('Invalid private deployment or deposit invocation.');
  } else if (!Number.isSafeInteger(origin.ledger) || origin.ledger <= 0 || origin.ledger > 0xffffffff) {
    throw new RegressionError('Invalid testnet ledger.');
  }
  if (origin.kind === 'testnet') assertInvocationFailure(origin.resultXdr);
  // Missing evidence must never silently switch an offline rerun to live reads.
  const range = reads?.capture?.sourceLedgerRange;
  if (
    !range ||
    !Number.isSafeInteger(range.min) ||
    !Number.isSafeInteger(range.max) ||
    range.min < 1 ||
    range.min > range.max ||
    range.max > 0xffffffff ||
    reads.capture.protocol !== protocol ||
    reads.network?.passphrase !== network.passphrase ||
    reads.network.networkId !== network.networkId ||
    !Array.isArray(reads.failedRequests) ||
    reads.failedRequests.length
  )
    throw new RegressionError('Missing or incompatible captured reads. Capture again.');
  const ledgers = validateObservations(reads);
  const index = buildOfflineIndex(reads);
  if (
    !ledgers.size ||
    Math.min(...ledgers) !== range.min ||
    Math.max(...ledgers) !== range.max ||
    index.issues.length ||
    index.protocol !== protocol ||
    index.networkId !== network.networkId ||
    !index.rpc.has('getLatestLedger') ||
    !index.rpc.has('getNetwork') ||
    [...index.rpc.get('getNetwork')!.values()].some(
      (v) => (v as { passphrase?: string }).passphrase !== network.passphrase,
    )
  )
    throw new RegressionError('Conflicting or incomplete captured reads. Capture again.');
  if (origin.kind === 'testnet' && origin.history) {
    const captured = prepareHeight(origin.history, origin.ledger - 1, input.tx.contract);
    if (sha256Hex(captured.bytes) !== wasmDigest(input.original))
      throw new RegressionError('Historical WASM mismatch.');
  }
}

type Side = Awaited<ReturnType<typeof replay>>;

function assertOutcome(input: Input, original: Side, fixed: Side) {
  if (fixed?.status === 'FAIL' && typeof fixed.error === 'string') {
    const reason = fixed.error.match(/Error\([A-Za-z]{1,24}, (?:[A-Za-z]{1,32}|#\d{1,10})\)/)?.[0];
    throw new RegressionError(
      'Regression not proven. Candidate WASM failed' +
        (reason ? ' with ' + reason : '') +
        '. Check the function, arguments and contract state.',
    );
  }
  if (
    !original ||
    !fixed ||
    !Number.isSafeInteger(original.ledger) ||
    original.ledger <= 0 ||
    original.ledger !== fixed.ledger ||
    original.status !== 'FAIL' ||
    typeof original.error !== 'string' ||
    !original.error ||
    original.writes !== 0 ||
    fixed.status !== 'PASS' ||
    fixed.error !== null
  )
    throw new RegressionError(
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
    throw new RegressionError('Deposit error or balance assertions did not match.');
  for (const [side, run] of [
    ['original', original],
    ['fixed', fixed],
  ] as const) {
    if (
      run.sha256 !== wasmDigest(input[side]) ||
      !Array.isArray(run.storage) ||
      !Number.isSafeInteger(run.writes) ||
      run.writes < 0 ||
      ![run.cpu, run.memory].every((v) => v === null || (typeof v === 'string' && /^\d{1,30}$/.test(v)))
    )
      throw new RegressionError('Regression result does not match the supplied WASM or budget.');
  }
}

export async function compareVersions(input: Input, runner = replay) {
  validateInput(input);
  const original = await runner(input, 'original');
  const fixed = await runner(input, 'fixed');
  assertOutcome(input, original, fixed);
  return { original, fixed };
}

export async function makeRegression(input: Input): Promise<Regression> {
  // Ledger-close metadata can contain unrelated transactions and signatures.
  // History reconstruction uses it upstream, but both replay paths only need
  // the headers and captured entries. Compare exactly what we will export.
  if (input.origin.kind === 'testnet') {
    input = structuredClone(input);
    for (const row of input.reads.observations) {
      if (row.kind !== 'rpc') continue;
      if (row.method === 'getLatestLedger') delete (row.result as { metadataXdr?: string }).metadataXdr;
      if (row.method === 'getLedgers') {
        const page = row.result as { ledgers: { metadataXdr?: string }[] };
        for (const header of page.ledgers) delete header.metadataXdr;
      }
    }
  }
  const payload = { ...input, result: await compareVersions(input) };
  const bundle = { ...payload, digest: canonicalHash(payload) };
  if (Buffer.byteLength(JSON.stringify(bundle)) > FIXTURE_MAX_BYTES)
    throw new RegressionError('Regression exceeds the 32 MiB export limit.');
  return bundle;
}

export function parseRegression(raw: unknown): Regression {
  boundedTree(raw, 'Regression');
  if (!raw || typeof raw !== 'object' || Array.isArray(raw))
    throw new RegressionError('Expected a regression fixture.');
  const { digest, ...payload } = raw as Regression;
  if (canonicalHash(payload) !== digest) throw new RegressionError('Regression bundle digest mismatch.');
  validateInput(payload);
  if (!payload.result) throw new RegressionError('Missing recorded regression results.');
  assertOutcome(payload, payload.result.original, payload.result.fixed);
  return raw as Regression;
}

export async function verifyRegression(raw: unknown) {
  const payload = parseRegression(raw);
  const result = await compareVersions(payload);
  if (canonicalHash(result) !== canonicalHash(payload.result))
    throw new RegressionError('Replay differs from the exported evidence.');
  return result;
}

export async function reproduceFailedTx(hash: unknown, fixed: Buffer) {
  const { ledger, resultXdr, ...tx } = await importFailedTx(hash);
  const code = await readTestnetCode(tx.contract);
  const candidate = fixed.toString('base64');
  const digest = wasmDigest(candidate);
  const prior = ledger - 1;
  const recent = prior > 0 && code.ledger >= prior && code.ledger - prior <= 32;
  if (!recent && digest === code.digest) throw new RegressionError('Select two distinct WASMs.');
  const reads = await isolated('capture', async (worker, capturePath) => {
    // Discover both read sets without committing either call. A fix can
    // legitimately reach storage the failed original never read.
    const params = { transaction: tx.envelope };
    const result = await worker.call<Simulation>('simulateTransaction', params);
    if (!recent && !result.error)
      throw new RegressionError('This transaction no longer fails with the current testnet state.');
    await replaceWasm(worker, tx.contract, candidate, 'fixed');
    await worker.call('simulateTransaction', params);
    const log = await readFile(capturePath, 'utf8');
    const { observations, failedRequests, min, max } = captureObservations({
      network,
      protocol,
      captureLog: log,
    });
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
    try {
      history = await captureRecent(tx.contract, [...new Set(keys)], prior);
    } catch (cause) {
      throw new RegressionError(
        rpcFailure(cause, false) ??
          'Cannot reconstruct the previous ledger. Check the recent history window and available ledger entries.',
        { cause },
      );
    }
  }
  const original = history ? prepareHeight(history, prior, tx.contract).bytes : code.bytes;
  return makeRegression({
    format: 'sorobox-regression',
    version: 1,
    tx,
    origin: { kind: 'testnet', ledger, resultXdr, history },
    captureEvents: true,
    original: original.toString('base64'),
    fixed: candidate,
    reads,
  });
}
