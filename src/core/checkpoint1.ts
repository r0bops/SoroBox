import { ManualStop, type ManualSession } from './manual-stage1.js';
import { eventLog } from './stage1-logs.js';
import type { ManualInputs, StageLog } from './stage1-types.js';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { lookup } from 'node:dns/promises';
import { resolve } from 'node:path';
import { Contract, Keypair, Operation } from '@stellar/stellar-sdk';
import { dockerImageId, dockerOutput } from './docker.js';
import { assertCompatible, inspectArtifact } from './artifacts.js';
import { ArtifactCompatibilityError, WorkerStartupError } from './errors.js';
import { firstLine } from './process.js';
import { startHostReads } from '../backends/fork/host-reads.js';
import { DEFAULT_PUBLIC_RPC, PublicReadClient, TESTNET_PASSPHRASE } from './public-rpc.js';
import { ForkWorker } from '../backends/fork/worker.js';
import { PrivateSandbox } from '../backends/fork/private-sandbox.js';
import type { CheckpointEvent, CheckpointEventInput } from './checkpoint-events.js';

export const EXPECTED_NODE = '24.16.0';
export const EXPECTED_SDK = '17.5.0';
export const EXPECTED_FORK_VERSION = '0.9.5';
export const EXPECTED_PROTOCOL = 25;

interface Check {
  id: string;
  description: string;
  expected: unknown;
  observed: unknown;
  pass: boolean;
  evidence?: unknown;
}

export interface CheckpointReport {
  schemaVersion: 1;
  phaseIndex?: number;
  manual?: ManualInputs;
  logs?: StageLog[];
  checkpoint: 1;
  runId: string;
  command: string;
  startedAt: string;
  finishedAt: string;
  disposition: 'pass' | 'fail';
  error: string | null;
  actor: { label: string; publicKey: string };
  source: {
    node: string;
    npm: string;
    rustc: string;
    cargo: string;
    stellar: string;
    docker: string;
    stellarSdk: string;
  };
  pins: {
    forkUrl: string;
    forkRevision: string;
    forkVersion: string;
    forkBinary: string;
    forkBinarySha256: string;
    forkLockSha256: string;
    workerImage: string;
    workerImageId: string;
    relayImage: string;
    relayImageId: string;
  };
  fixture: {
    wasmPath: string;
    wasmSha256: string;
    wasmBytes: number;
    cargoLockSha256: string;
    protocol: number | null;
    incompatiblePath: string;
    incompatibleSha256: string;
    incompatibleProtocol: number | null;
  };
  workers: Record<string, unknown>;
  checks: Check[];
  receipts: Record<string, unknown>;
  limitations: string[];
}

interface CheckpointOptions {
  manual?: ManualSession;
  rootDir?: string;
  publicRpcUrl?: string;
  onEvent?: (event: CheckpointEvent) => void;
}

function jsonSafe(value: unknown): unknown {
  const encoded = JSON.stringify(value, (_key, item) =>
    typeof item === 'bigint' ? item.toString() : item,
  );
  return encoded === undefined ? null : JSON.parse(encoded);
}

function asBigInt(value: unknown): bigint {
  if (typeof value === 'bigint') return value;
  if (typeof value === 'number' || typeof value === 'string') return BigInt(value);
  throw new Error(`expected integer-like value, got ${JSON.stringify(value)}`);
}

function short(value: unknown): string {
  return typeof value === 'string' ? value : JSON.stringify(value);
}

export async function runCheckpoint1(options: CheckpointOptions = {}): Promise<CheckpointReport> {
  const root = options.rootDir ?? process.cwd();
  const startedAt = new Date().toISOString();
  const runId = `${startedAt.replace(/[-:.TZ]/g, '').slice(0, 14)}-${Math.random()
    .toString(36)
    .slice(2, 8)}`;
  const publicRpcUrl =
    options.publicRpcUrl ?? process.env.SOROBOX_PUBLIC_RPC ?? DEFAULT_PUBLIC_RPC;
  const transport = process.env.SOROBOX_RELAY_TRANSPORT ?? 'docker';
  if (transport !== 'docker' && transport !== 'host')
    throw Error('Expected SOROBOX_RELAY_TRANSPORT=docker or host');
  if (transport === 'host' && (process.platform !== 'linux' || publicRpcUrl !== DEFAULT_PUBLIC_RPC))
    throw Error('Host reads require Linux and the default Stellar testnet RPC');
  let hostReads: Awaited<ReturnType<typeof startHostReads>> | undefined;
  const artifactDir = resolve(root, 'artifacts/checkpoint1');
  const stateboxPath = resolve(artifactDir, 'sorobox_statebox.wasm');
  const incompatiblePath = resolve(artifactDir, 'sorobox_statebox_protocol28.wasm');
  const forkBinary = resolve(
    process.env.SOROBOX_FORK_BIN ?? `${root}/.cache/soroban-fork/target/debug/soroban-fork`,
  );
  const forkLock = resolve(root, 'ops/fork/Cargo.lock');
  const relayScript = resolve(root, 'dist/backends/fork/relay-server.js');
  const workerRpcScript = resolve(root, 'ops/worker-rpc.sh');
  const rawHttpScript = resolve(root, 'ops/raw-http.sh');
  const workerImage = process.env.SOROBOX_WORKER_IMAGE ?? 'postgres:16';
  const relayImage = process.env.SOROBOX_RELAY_IMAGE ?? 'node:24-alpine';
  const egressNetwork = process.env.SOROBOX_EGRESS_NETWORK ?? 'bridge';

  const manual = options.manual;
  const setValue = BigInt(manual?.inputs.setValue ?? 42);
  const addValue = BigInt(manual?.inputs.addValue ?? 8);
  const sum = setValue + addValue;
  const command = manual ? 'Stage 1 manual run' : 'npm run checkpoint1';
  const checks: Check[] = [];
  const workers: ForkWorker[] = [];
  const workerEvidence: Record<string, any> = {};
  const receipts: Record<string, unknown> = {};
  const limitations = [
    'Fork authorization mode is trusted: unsigned local envelopes are accepted. This is not verified signing.',
    'The pinned Fork reports Protocol 25; artifacts requiring a newer protocol are rejected before execution.',
    'Fork has no getEvents endpoint and its receipt metadata omits detailed ledger deltas; state is asserted through explicit contract reads.',
    'Docker container isolation and the read relay are exercised in this run; browser/UI origin controls are not part of Checkpoint 1.',
    'Public testnet is used read-only for the absence and receipt checks. No public transaction is submitted.',
  ];

  const logs: StageLog[] = [];
  const emit = (event: CheckpointEventInput): void => {
    const timed = { ...event, at: new Date().toISOString() } as CheckpointEvent;
    const line = eventLog(timed);
    if (line) logs.push(line);
    options.onEvent?.(timed);
  };
  const quiet = Boolean(options.onEvent);
  const log = (...args: unknown[]): void => {
    if (!quiet) console.log(...args);
  };
  let phaseIndex = 0;
  const phase = (index: number, total: number, label: string, detail?: string): void => {
    phaseIndex = index;
    emit({ type: 'phase', index, total, label, detail });
    log(`\n[${index}/${total}] ${label}${detail ? ` (${detail})` : ''}`);
  };
  emit({
    type: 'run-start',
    runId,
    startedAt,
    command,
  });

  const record = (
    id: string,
    description: string,
    expected: unknown,
    observed: unknown,
    pass: boolean,
    evidence?: unknown,
  ): boolean => {
    const safeExpected = jsonSafe(expected);
    const safeObserved = jsonSafe(observed);
    const safeEvidence = jsonSafe(evidence);
    checks.push({ id, description, expected: safeExpected, observed: safeObserved, pass, evidence: safeEvidence });
    emit({
      type: 'check',
      id,
      description,
      expected: safeExpected,
      observed: safeObserved,
      pass,
      evidence: safeEvidence,
    });
    log(`${pass ? 'PASS' : 'FAIL'} ${id} | expected=${short(safeExpected)} observed=${short(safeObserved)}`);
    return pass;
  };

  const must = (
    id: string,
    description: string,
    expected: unknown,
    observed: unknown,
    pass: boolean,
    evidence?: unknown,
  ): void => {
    if (!record(id, description, expected, observed, pass, evidence)) {
      throw new Error(`${id} failed: expected ${short(expected)}, observed ${short(observed)}`);
    }
  };

  const stopWorker = async (worker: ForkWorker, id: string) => {
    const teardown = await worker.stop();
    record(
      id,
      'worker teardown removes the worker container, relay and internal network',
      { workerRemoved: true, relayRemoved: true, networkRemoved: true, errors: [] },
      teardown,
      teardown.workerRemoved && teardown.relayRemoved && teardown.networkRemoved && teardown.errors.length === 0,
      teardown,
    );
    emit({ type: 'teardown', target: id, ...teardown });
    return teardown;
  };

  const publicClient = new PublicReadClient({ url: publicRpcUrl });
  const actor = Keypair.random();
  const salt = Buffer.alloc(32, 0x42);

  let fatal: Error | null = null;
  try {
    await manual?.wait(0);
    for (const required of [stateboxPath, incompatiblePath, forkBinary, forkLock, relayScript]) {
      if (!existsSync(required)) {
        throw new Error(
          `missing prerequisite ${required}; run "npm run setup" (or "npm run checkpoint1" from a clean checkout)`,
        );
      }
    }

    const versions = {
      node: process.version,
      npm: await firstLine('npm', ['--version']),
      rustc: await firstLine('rustc', ['--version']),
      cargo: await firstLine('cargo', ['--version']),
      stellar: await firstLine('stellar', ['--version']),
      docker: (await firstLine('docker', ['--version'])).replace(/^Docker version /, ''),
      stellarSdk: JSON.parse(
        readFileSync(resolve(root, 'node_modules/@stellar/stellar-sdk/package.json'), 'utf8'),
      ).version as string,
    };
    must('runtime.node', 'Node matches the tested pin', EXPECTED_NODE, versions.node.replace(/^v/, ''), versions.node === `v${EXPECTED_NODE}`);
    must('runtime.sdk', 'Stellar SDK matches the tested pin', EXPECTED_SDK, versions.stellarSdk, versions.stellarSdk === EXPECTED_SDK);

    const forkVersion = await firstLine(forkBinary, ['--version']);
    const forkBinarySha256 = createHash('sha256').update(readFileSync(forkBinary)).digest('hex');
    const forkLockSha256 = createHash('sha256').update(readFileSync(forkLock)).digest('hex');
    const workerImageId = await dockerImageId(workerImage);
    const relayImageId = await dockerImageId(relayImage);
    must(
      'runtime.fork',
      'pinned Fork server version',
      EXPECTED_FORK_VERSION,
      forkVersion,
      forkVersion.includes(EXPECTED_FORK_VERSION),
      { forkBinary, forkBinarySha256, forkLockSha256 },
    );

    const fixtureLockPath = resolve(root, 'contracts/Cargo.lock');
    const fixtureLockSha256 = existsSync(fixtureLockPath)
      ? createHash('sha256').update(readFileSync(fixtureLockPath)).digest('hex')
      : '';
    const statebox = inspectArtifact(stateboxPath);
    const incompatible = inspectArtifact(incompatiblePath);
    must(
      'fixture.protocol',
      'fixture declares the Protocol 25 ceiling',
      25,
      statebox.protocol,
      statebox.protocol === 25,
      { sha256: statebox.sha256, bytes: statebox.bytes, envMeta: statebox.envMetaRaw },
    );
    must(
      'fixture.incompatible_metadata',
      'negative fixture declares a newer protocol',
      28,
      incompatible.protocol,
      incompatible.protocol === 28,
      { sha256: incompatible.sha256, bytes: incompatible.bytes, envMeta: incompatible.envMetaRaw },
    );

    await manual?.wait(1);
    if (transport === 'host') {
      hostReads = await startHostReads();
      limitations.push('The read relays used the local host for HTTPS via a private Unix socket.');
    }
    const baseWorkerOptions = {
      readSocket: hostReads?.path,
      sessionId: runId,
      rootDir: root,
      forkBinary,
      workerImage,
      relayImage,
      relayScript,
      workerRpcScript,
      rawHttpScript,
      egressNetwork,
      upstreamUrl: publicRpcUrl,
      expectedNetworkPassphrase: TESTNET_PASSPHRASE,
      expectedProtocol: EXPECTED_PROTOCOL,
      startupTimeoutMs: 60_000,
      callTimeoutMs: 20_000,
    };

    phase(
      1, 8,
      hostReads ? 'starting two isolated workers with host-assisted testnet reads' : 'starting two isolated workers',
      runId,
    );
    const started = await Promise.allSettled([
      ForkWorker.start({ ...baseWorkerOptions, id: 'a' }),
      ForkWorker.start({ ...baseWorkerOptions, id: 'b' }),
    ]);
    for (const result of started) {
      if (result.status === 'fulfilled') workers.push(result.value);
    }
    if (started.some((result) => result.status === 'rejected')) {
      const rejected = started.find((result) => result.status === 'rejected');
      throw (rejected as PromiseRejectedResult).reason as Error;
    }
    const workerA = workers[0]!;
    const workerB = workers[1]!;

    const sandboxA = new PrivateSandbox(workerA, actor, workerA.network!.passphrase);
    const sandboxB = new PrivateSandbox(workerB, actor, workerB.network!.passphrase);

    await sandboxA.fund();
    await sandboxB.fund();

    const identityEvidence = (worker: ForkWorker) => ({
      workerId: worker.id,
      containerId: worker.containerId,
      relayContainerId: worker.relayContainerId,
      networkDockerId: worker.networkDockerId,
      network: worker.network,
      version: worker.version,
      latestLedger: worker.latestLedger,
      pinnedPorts: worker.rpcPort,
      publishedPorts: '',
    });
    workerEvidence.actor = { label: 'sandboxOperator', publicKey: actor.publicKey() };
    workerEvidence.a = identityEvidence(workerA);
    workerEvidence.b = identityEvidence(workerB);

    const emitWorker = (role: string, worker: ForkWorker): void => {
      emit({
        type: 'worker',
        role,
        containerId: worker.containerId,
        relayContainerId: worker.relayContainerId,
        networkDockerId: worker.networkDockerId,
        latestLedger: worker.latestLedger,
        protocolVersion: worker.version!.protocolVersion,
        version: worker.version!.version,
        passphrase: worker.network!.passphrase,
        publishedPorts: '',
      });
    };
    emitWorker('a', workerA);
    emitWorker('b', workerB);

    must(
      'worker.a.identity',
      'worker A reports testnet passphrase and Protocol 25',
      { passphrase: TESTNET_PASSPHRASE, protocol: EXPECTED_PROTOCOL },
      { passphrase: workerA.network!.passphrase, protocol: workerA.version!.protocolVersion },
      workerA.network!.passphrase === TESTNET_PASSPHRASE &&
        workerA.version!.protocolVersion === EXPECTED_PROTOCOL,
    );
    must(
      'worker.b.identity',
      'worker B reports testnet passphrase and Protocol 25',
      { passphrase: TESTNET_PASSPHRASE, protocol: EXPECTED_PROTOCOL },
      { passphrase: workerB.network!.passphrase, protocol: workerB.version!.protocolVersion },
      workerB.network!.passphrase === TESTNET_PASSPHRASE &&
        workerB.version!.protocolVersion === EXPECTED_PROTOCOL,
    );
    must(
      'worker.isolation_identity',
      'two workers have distinct runtime identities',
      { distinctContainers: true, distinctRelays: true, distinctNetworks: true },
      {
        distinctContainers: workerA.containerId !== workerB.containerId,
        distinctRelays: workerA.relayContainerId !== workerB.relayContainerId,
        distinctNetworks: workerA.networkDockerId !== workerB.networkDockerId,
      },
      workerA.containerId !== workerB.containerId &&
        workerA.relayContainerId !== workerB.relayContainerId &&
        workerA.networkDockerId !== workerB.networkDockerId,
    );
    must(
      'routing.no_host_exposed_ports',
      'worker and relay publish no host ports',
      { workerPorts: '', relayPorts: '' },
      { workerPorts: await workerA.ports(), relayPorts: await dockerOutput(['port', workerA.relayName], { allowFailure: true }) },
      (await workerA.ports()) === '' &&
        (await dockerOutput(['port', workerA.relayName], { allowFailure: true })) === '',
    );

    assertCompatible(statebox, workerA.version!.protocolVersion, `soroban-fork ${workerA.version!.version}`);
    const wasm = readFileSync(stateboxPath);

    await manual?.wait(2);
    phase(2, 8, 'uploading and deploying the fixture on both workers');
    const deployA = await sandboxA.deploy(wasm, salt);
    const deployB = await sandboxB.deploy(wasm, salt);
    must(
      'worker.a.deploy',
      'worker A uploads and deploys the fixture',
      { wasmSha256: statebox.sha256, contractId: deployA.contractId },
      {
        wasmSha256: deployA.wasmSha256,
        contractId: deployA.contractId,
        uploadReceipt: deployA.upload.hash,
        deployReceipt: deployA.deploy.hash,
        codeEntryFound: deployA.codeEntryFound,
        instanceEntryFound: deployA.instanceEntryFound,
      },
      deployA.wasmSha256 === statebox.sha256 && deployA.codeEntryFound && deployA.instanceEntryFound,
    );
    must(
      'worker.b.deploy',
      'worker B uploads and deploys the same fixture',
      { wasmSha256: statebox.sha256, contractId: deployA.contractId },
      {
        wasmSha256: deployB.wasmSha256,
        contractId: deployB.contractId,
        uploadReceipt: deployB.upload.hash,
        deployReceipt: deployB.deploy.hash,
        codeEntryFound: deployB.codeEntryFound,
        instanceEntryFound: deployB.instanceEntryFound,
      },
      deployB.wasmSha256 === statebox.sha256 &&
        deployB.contractId === deployA.contractId &&
        deployB.codeEntryFound &&
        deployB.instanceEntryFound,
    );
    const contractId = deployA.contractId;
    receipts.deployA = { upload: deployA.upload, deploy: deployA.deploy };
    receipts.deployB = { upload: deployB.upload, deploy: deployB.deploy };
    emit({ type: 'receipt', worker: 'A', action: 'upload', hash: deployA.upload.hash, ledger: deployA.upload.ledger });
    emit({ type: 'receipt', worker: 'A', action: 'deploy', hash: deployA.deploy.hash, ledger: deployA.deploy.ledger });
    emit({ type: 'receipt', worker: 'B', action: 'upload', hash: deployB.upload.hash, ledger: deployB.upload.ledger });
    emit({ type: 'receipt', worker: 'B', action: 'deploy', hash: deployB.deploy.hash, ledger: deployB.deploy.ledger });

    await manual?.wait(3);
    phase(3, 8, 'proving simulation does not mutate state');
    const initialA = await sandboxA.invokeRead(contractId, 'get');
    const initialAValue = asBigInt(initialA.native);
    emit({ type: 'state', worker: 'A', label: 'initial get()', value: initialAValue.toString(), contractId });
    must('state.a.initial', 'worker A fixture starts at 0', '0', initialAValue.toString(), initialAValue === 0n, initialA);

    const setOp = new Contract(contractId).call('set', sandboxA.u64(setValue));
    const simulatedSet = await sandboxA.simulate(setOp);
    const afterSimulation = await sandboxA.invokeRead(contractId, 'get');
    const afterSimulationValue = asBigInt(afterSimulation.native);
    emit({ type: 'state', worker: 'A', label: `after simulate set(${setValue})`, value: afterSimulationValue.toString() });
    must(
      'simulation.no_mutation',
      `simulating set(${setValue}) leaves the next read at 0`,
      '0',
      afterSimulationValue.toString(),
      afterSimulationValue === 0n,
      { simulation: simulatedSet, read: afterSimulation },
    );

    await manual?.wait(4);
    phase(4, 8, 'applying the write and proving the next call sees it');
    const setReceipt = await sandboxA.apply(setOp);
    const afterApply = await sandboxA.invokeRead(contractId, 'get');
    const afterApplyValue = asBigInt(afterApply.native);
    emit({ type: 'receipt', worker: 'A', action: `apply set(${setValue})`, hash: setReceipt.hash, ledger: setReceipt.ledger });
    emit({
      type: 'state',
      worker: 'A',
      label: `after apply set(${setValue})`,
      value: afterApplyValue.toString(),
      contractId,
      receipt: setReceipt.hash,
    });
    must(
      'apply.visible',
      `applying set(${setValue}) makes the next read return ${setValue}`,
      setValue.toString(),
      afterApplyValue.toString(),
      afterApplyValue === setValue,
      { receipt: setReceipt, read: afterApply },
    );
    receipts.set = setReceipt;

    const addResult = await sandboxA.invokeWrite(contractId, 'add', [sandboxA.u64(addValue)]);
    const addReturn = asBigInt(addResult.receipt.returnValue);
    const afterAdd = await sandboxA.invokeRead(contractId, 'get');
    const afterAddValue = asBigInt(afterAdd.native);
    emit({ type: 'state', worker: 'A', label: `add(${addValue}) return`, value: addReturn.toString(), receipt: addResult.receipt.hash });
    emit({
      type: 'receipt',
      worker: 'A',
      action: `apply add(${addValue})`,
      hash: addResult.receipt.hash,
      ledger: addResult.receipt.ledger,
    });
    emit({
      type: 'state',
      worker: 'A',
      label: `after apply add(${addValue})`,
      value: afterAddValue.toString(),
      contractId,
      receipt: addResult.receipt.hash,
    });
    must(
      'apply.sequential_state',
      `the next state-changing call observes the prior write (${setValue} + ${addValue} = ${sum})`,
      { addReturn: sum.toString(), nextRead: sum.toString() },
      { addReturn: addReturn.toString(), nextRead: afterAddValue.toString() },
      addReturn === sum && afterAddValue === sum,
      { simulation: addResult.simulation, receipt: addResult.receipt, read: afterAdd },
    );
    receipts.add = addResult.receipt;

    await manual?.wait(5);
    phase(5, 8, 'proving the second worker kept its original state');
    const bInitial = await sandboxB.invokeRead(contractId, 'get');
    const bInitialValue = asBigInt(bInitial.native);
    const aBeforeBRead = await sandboxA.invokeRead(contractId, 'get');
    const aBeforeBReadValue = asBigInt(aBeforeBRead.native);
    emit({ type: 'state', worker: 'A', label: 'after B read', value: aBeforeBReadValue.toString(), contractId });
    emit({ type: 'state', worker: 'B', label: 'after A writes', value: bInitialValue.toString(), contractId });
    must(
      'isolation.second_worker',
      `worker B still reads 0 while worker A reads ${sum}`,
      { workerA: sum.toString(), workerB: '0' },
      { workerA: aBeforeBReadValue.toString(), workerB: bInitialValue.toString() },
      bInitialValue === 0n && aBeforeBReadValue === sum,
      { workerARead: aBeforeBRead, workerBRead: bInitial },
    );

    await manual?.wait(6);
    phase(6, 8, 'resetting worker A and verifying initial state');
    const teardownA = await stopWorker(workerA, 'teardown.worker_a');
    workerEvidence.a.teardown = teardownA;
    if (teardownA.workerRemoved && teardownA.relayRemoved && teardownA.networkRemoved && !teardownA.errors.length)
      workers.splice(workers.indexOf(workerA), 1);

    const workerAReset = await ForkWorker.start({ ...baseWorkerOptions, id: 'a-reset' });
    workers.push(workerAReset);
    const sandboxAReset = new PrivateSandbox(workerAReset, actor, workerAReset.network!.passphrase);
    await sandboxAReset.fund();
    const deployReset = await sandboxAReset.deploy(wasm, salt);
    const resetValue = await sandboxAReset.invokeRead(deployReset.contractId, 'get');
    const resetBig = asBigInt(resetValue.native);
    const oldReceiptLookup = await workerAReset.call<{ status: string }>('getTransaction', {
      hash: setReceipt.hash,
    });
    must(
      'reset.initial_state',
      'a new worker with the same actor and salt redeploys the same fixture at state 0',
      { contractId, state: '0', oldReceipt: 'NOT_FOUND' },
      {
        contractId: deployReset.contractId,
        state: resetBig.toString(),
        oldReceipt: oldReceiptLookup.status,
        resetContainerId: workerAReset.containerId,
      },
      deployReset.contractId === contractId && resetBig === 0n && oldReceiptLookup.status === 'NOT_FOUND',
      { deploy: deployReset, read: resetValue, oldReceiptLookup },
    );
    workerEvidence.aReset = identityEvidence(workerAReset);
    receipts.resetDeploy = { upload: deployReset.upload, deploy: deployReset.deploy };
    emitWorker('a-reset', workerAReset);
    emit({ type: 'receipt', worker: 'A-reset', action: 'upload', hash: deployReset.upload.hash, ledger: deployReset.upload.ledger });
    emit({ type: 'receipt', worker: 'A-reset', action: 'deploy', hash: deployReset.deploy.hash, ledger: deployReset.deploy.ledger });
    emit({
      type: 'state',
      worker: 'A-reset',
      label: 'after reset',
      value: resetBig.toString(),
      contractId: deployReset.contractId,
    });

    await manual?.wait(7);
    phase(7, 8, 'incompatible artifact and egress containment');
    let compatibilityRejection: ArtifactCompatibilityError | null = null;
    try {
      assertCompatible(incompatible, workerAReset.version!.protocolVersion, `soroban-fork ${workerAReset.version!.version}`);
    } catch (error) {
      if (error instanceof ArtifactCompatibilityError) compatibilityRejection = error;
      else throw error;
    }
    must(
      'artifact.incompatible_rejected',
      'an artifact declaring Protocol 28 is rejected with a clear error before upload',
      {
        rejected: true,
        requiredProtocol: 28,
        backendProtocol: 25,
        messageIncludesRemediation: true,
      },
      compatibilityRejection
        ? {
            rejected: true,
            requiredProtocol: compatibilityRejection.requiredProtocol,
            backendProtocol: compatibilityRejection.backendProtocol,
            message: compatibilityRejection.message,
          }
        : { rejected: false },
      compatibilityRejection !== null &&
        compatibilityRejection.requiredProtocol === 28 &&
        compatibilityRejection.backendProtocol === 25 &&
        /Rebuild with soroban-sdk 25\.3\.2/.test(compatibilityRejection.message),
      compatibilityRejection
        ? { required: compatibilityRejection.requiredProtocol, backend: compatibilityRejection.backendProtocol }
        : null,
    );

    let hostRejection: unknown = null;
    try {
      const result = await sandboxAReset.apply(
        Operation.uploadContractWasm({ wasm: readFileSync(incompatiblePath) }),
      );
      hostRejection = { accepted: true, receipt: result.hash, note: 'upload accepted; execution was not attempted because app preflight blocked it' };
    } catch (error) {
      hostRejection = { accepted: false, message: (error as Error).message };
    }
    record(
      'artifact.worker_host_probe',
      'worker-level behavior for the incompatible artifact (additional evidence)',
      'clear rejection at the app boundary',
      hostRejection,
      compatibilityRejection !== null,
      hostRejection,
    );

    const directProbe = await workerAReset.directTcpProbe('1.1.1.1', 443);
    must(
      'egress.worker_direct_internet',
      'worker cannot open a direct TCP connection to the public internet',
      { reachable: false },
      directProbe,
      directProbe.reachable === false,
      directProbe,
    );

    let publicAddress = '';
    try {
      const addresses = await lookup(new URL(publicRpcUrl).hostname, { all: true });
      publicAddress = addresses.find((entry) => entry.family === 4)?.address ?? addresses[0]?.address ?? '';
    } catch {
      publicAddress = '';
    }
    if (publicAddress) {
      const rpcProbe = await workerAReset.directTcpProbe(publicAddress, 443);
      must(
        'egress.worker_direct_public_rpc',
        'worker cannot open a direct TCP connection to public Stellar RPC',
        { reachable: false, host: publicAddress, port: 443 },
        rpcProbe,
        rpcProbe.reachable === false,
        rpcProbe,
      );
    } else {
      record(
        'egress.worker_direct_public_rpc',
        'worker cannot open a direct TCP connection to public Stellar RPC',
        { reachable: false },
        { skipped: 'public RPC DNS lookup failed' },
        false,
      );
    }

    const deniedResponse = await workerAReset.relayPost(
      JSON.stringify({ jsonrpc: '2.0', id: 901, method: 'sendTransaction', params: { transaction: 'AAAA' } }),
    );
    const deniedJson = JSON.parse(deniedResponse.body) as {
      error?: { code: number; message: string };
    };
    must(
      'egress.relay_write_denied',
      'read relay rejects sendTransaction locally',
      { code: -32601, messageIncludes: 'SOROBOX_RELAY_METHOD_DENIED' },
      deniedJson,
      deniedJson.error?.code === -32601 &&
        /SOROBOX_RELAY_METHOD_DENIED/.test(deniedJson.error?.message ?? ''),
      deniedJson,
    );
    emit({
      type: 'relay',
      method: 'sendTransaction',
      decision: 'deny',
      forwarded: false,
      reason: deniedJson.error?.message ?? 'sendTransaction denied by local relay policy',
    });

    const batchResponse = await workerAReset.relayPost(
      JSON.stringify([
        { jsonrpc: '2.0', id: 902, method: 'getLatestLedger', params: {} },
        { jsonrpc: '2.0', id: 903, method: 'getNetwork', params: {} },
      ]),
    );
    const batchJson = JSON.parse(batchResponse.body) as {
      error?: { code: number; message: string };
    };
    must(
      'egress.relay_batch_denied',
      'read relay rejects JSON-RPC batches',
      { code: -32600, messageIncludes: 'SOROBOX_RELAY_BATCH_DENIED' },
      batchJson,
      batchJson.error?.code === -32600 &&
        /SOROBOX_RELAY_BATCH_DENIED/.test(batchJson.error?.message ?? ''),
      batchJson,
    );
    emit({
      type: 'relay',
      method: 'batch',
      decision: 'deny',
      forwarded: false,
      reason: batchJson.error?.message ?? 'JSON-RPC batch denied by local relay policy',
    });

    const auditPath = resolve(workerAReset.auditDir, 'relay.jsonl');
    const auditEvents = existsSync(auditPath)
      ? readFileSync(auditPath, 'utf8')
          .trim()
          .split('\n')
          .filter(Boolean)
          .map((line) => JSON.parse(line) as Record<string, unknown>)
      : [];
    const deniedAudit = auditEvents.filter((event) => event.method === 'sendTransaction');
    const allowedAudit = auditEvents.filter((event) => event.decision === 'allow');
    must(
      'egress.relay_audit',
      'relay audit shows denied writes were not forwarded and only reads were forwarded',
      {
        deniedWriteForwarded: false,
        allowedMethodsOnly: ['getNetwork', 'getLatestLedger', 'getLedgers', 'getLedgerEntries'],
      },
      {
        deniedWriteEvents: deniedAudit,
        allowedMethods: [...new Set(allowedAudit.map((event) => event.method))],
        upstream: deniedAudit[0]?.upstream ?? null,
      },
      deniedAudit.length > 0 &&
        deniedAudit.every((event) => event.forwarded === false && event.decision === 'deny') &&
        allowedAudit.every((event) =>
          ['getNetwork', 'getLatestLedger', 'getLedgers', 'getLedgerEntries'].includes(
            String(event.method),
          ),
        ),
      { auditPath, eventCount: auditEvents.length },
    );
    emit({
      type: 'relay-audit',
      allowedMethods: [...new Set(allowedAudit.map((event) => String(event.method)))],
      deniedWriteEvents: deniedAudit.length,
      deniedWriteForwarded: deniedAudit.some((event) => event.forwarded === true),
      upstream: typeof deniedAudit[0]?.upstream === 'string' ? deniedAudit[0].upstream : null,
    });

    const hostPortProbe = await fetch(`http://127.0.0.1:${workerAReset.rpcPort}/`, {
      signal: AbortSignal.timeout(1_000),
    })
      .then(() => true)
      .catch(() => false);
    must(
      'egress.worker_not_host_reachable',
      'worker RPC is not reachable from the host/browser loopback',
      { hostReachable: false, publishedPorts: '' },
      { hostReachable: hostPortProbe, publishedPorts: await workerAReset.ports() },
      hostPortProbe === false && (await workerAReset.ports()) === '',
    );

    const publicLatest = await publicClient.call<{ sequence: number; protocolVersion: number }>(
      'getLatestLedger',
    );
    const publicNetwork = await publicClient.call<{ passphrase: string }>('getNetwork');
    const footprint = new Contract(contractId).getFootprint().toXdr('base64');
    const publicEntries = await publicClient.call<{ entries?: unknown[] }>('getLedgerEntries', {
      keys: [footprint],
    });
    const publicReceipt = await publicClient.call<{ status: string }>('getTransaction', {
      hash: setReceipt.hash,
    });
    must(
      'routing.public_absence',
      'the private deployment and private apply receipt do not exist on public testnet',
      { publicContractEntries: 0, publicReceiptStatus: 'NOT_FOUND' },
      {
        publicNetworkPassphrase: publicNetwork.passphrase,
        publicLatestLedger: publicLatest.sequence,
        publicProtocol: publicLatest.protocolVersion,
        publicContractEntries: publicEntries.entries?.length ?? 0,
        publicReceiptStatus: publicReceipt.status,
      },
      (publicEntries.entries?.length ?? 0) === 0 && publicReceipt.status === 'NOT_FOUND',
      { footprint, publicReceipt, publicNetwork },
    );

    await manual?.wait(8);
    phase(8, 8, 'teardown and failed-startup cleanup');
    const teardownReset = await workerAReset.stop();
    workerEvidence.aReset.teardownAfterReset = teardownReset;
    emit({ type: 'teardown', target: 'worker_a_reset', ...teardownReset });
    workers.splice(workers.indexOf(workerAReset), 1);

    const teardownB = await stopWorker(workerB, 'teardown.worker_b');
    workerEvidence.b.teardown = teardownB;
    workers.splice(workers.indexOf(workerB), 1);

    const leftoverContainers = await dockerOutput([
      'ps',
      '-a',
      '--filter',
      `label=sorobox.session=${runId}`,
      '--format',
      '{{.Names}}',
    ]);
    const leftoverNetworks = await dockerOutput([
      'network',
      'ls',
      '--filter',
      `label=sorobox.session=${runId}`,
      '--format',
      '{{.Name}}',
    ]);
    must(
      'teardown.no_leftovers',
      'no SoroBox containers or networks remain after successful teardown',
      { containers: '', networks: '' },
      { containers: leftoverContainers, networks: leftoverNetworks },
      leftoverContainers === '' && leftoverNetworks === '',
      { containers: leftoverContainers, networks: leftoverNetworks },
    );

    let startupFailure: WorkerStartupError | null = null;
    try {
      await ForkWorker.start({
        ...baseWorkerOptions,
        id: 'bad-startup',
        workerUpstreamOverride: 'http://127.0.0.1:1',
        startupTimeoutMs: 15_000,
      });
    } catch (error) {
      if (error instanceof WorkerStartupError) startupFailure = error;
      else startupFailure = new WorkerStartupError((error as Error).message, 'bad-startup');
    }
    const badContainers = await dockerOutput([
      'ps',
      '-a',
      '--filter',
      'label=sorobox.worker=bad-startup',
      '--format',
      '{{.Names}}',
    ]);
    const badNetworks = await dockerOutput([
      'network',
      'ls',
      '--filter',
      'label=sorobox.worker=bad-startup',
      '--format',
      '{{.Name}}',
    ]);
    must(
      'teardown.failed_startup',
      'a worker that cannot start is cleaned up and its failure is reported',
      { failed: true, containers: '', networks: '' },
      {
        failed: startupFailure !== null,
        message: startupFailure?.message ?? null,
        containers: badContainers,
        networks: badNetworks,
      },
      startupFailure !== null && badContainers === '' && badNetworks === '',
      { detail: startupFailure?.detail ?? null },
    );
    emit({
      type: 'teardown',
      target: 'failed_startup',
      workerRemoved: badContainers === '',
      relayRemoved: badContainers === '',
      networkRemoved: badNetworks === '',
      errors: startupFailure ? [] : ['startup failure was not reported'],
    });

    const report: CheckpointReport = {
      schemaVersion: 1,
      phaseIndex,
      manual: manual?.inputs,
      logs,
      checkpoint: 1,
      runId,
      command,
      startedAt,
      finishedAt: new Date().toISOString(),
      disposition: checks.every((check) => check.pass) ? 'pass' : 'fail',
      error: null,
      actor: { label: 'sandboxOperator', publicKey: actor.publicKey() },
      source: versions,
      pins: {
        forkUrl: 'https://github.com/lobotomoe/soroban-fork.git',
        forkRevision: '4c42410df21711fb49d7b936e0017b35b3d933f0',
        forkVersion,
        forkBinary,
        forkBinarySha256,
        forkLockSha256,
        workerImage,
        workerImageId,
        relayImage,
        relayImageId,
      },
      fixture: {
        wasmPath: stateboxPath,
        wasmSha256: statebox.sha256,
        wasmBytes: statebox.bytes,
        cargoLockSha256: fixtureLockSha256,
        protocol: statebox.protocol,
        incompatiblePath,
        incompatibleSha256: incompatible.sha256,
        incompatibleProtocol: incompatible.protocol,
      },
      workers: workerEvidence,
      checks,
      receipts,
      limitations,
    };
    writeReport(report, artifactDir, quiet);
    return report;
  } catch (error) {
    if (error instanceof ManualStop) throw error;
    fatal = error as Error;
    const report: CheckpointReport = {
      schemaVersion: 1,
      phaseIndex,
      manual: manual?.inputs,
      logs,
      checkpoint: 1,
      runId,
      command,
      startedAt,
      finishedAt: new Date().toISOString(),
      disposition: 'fail',
      error: fatal.message,
      actor: { label: 'sandboxOperator', publicKey: actor.publicKey() },
      source: {
        node: process.version,
        npm: '',
        rustc: '',
        cargo: '',
        stellar: '',
        docker: '',
        stellarSdk: '',
      },
      pins: {
        forkUrl: 'https://github.com/lobotomoe/soroban-fork.git',
        forkRevision: '4c42410df21711fb49d7b936e0017b35b3d933f0',
        forkVersion: '',
        forkBinary,
        forkBinarySha256: '',
        forkLockSha256: '',
        workerImage,
        workerImageId: '',
        relayImage,
        relayImageId: '',
      },
      fixture: {
        wasmPath: stateboxPath,
        wasmSha256: '',
        wasmBytes: 0,
        cargoLockSha256: '',
        protocol: null,
        incompatiblePath,
        incompatibleSha256: '',
        incompatibleProtocol: null,
      },
      workers: workerEvidence,
      checks,
      receipts,
      limitations,
    };
    writeReport(report, artifactDir, quiet);
    throw error;
  } finally {
    let cleanupFailed = false;
    for (const worker of [...workers]) {
      try {
        const result = await worker.stop();
        if (manual) emit({ type: 'teardown', target: 'worker', ...result });
        if (!result.workerRemoved || !result.relayRemoved || !result.networkRemoved || result.errors.length)
          cleanupFailed = true;
      } catch {
        cleanupFailed = true;
        // Preserve the original failure; teardown evidence is recorded where possible.
      }
    }
    await hostReads?.close();
    if (manual && cleanupFailed && !fatal) throw Error('Manual worker cleanup incomplete');
    for (const name of ['bad-startup']) {
      const workerNames = await dockerOutput([
        'ps',
        '-a',
        '--filter',
        `label=sorobox.worker=${name}`,
        '--format',
        '{{.Names}}',
      ]).catch(() => '');
      if (workerNames) {
        console.error(`cleanup: residual containers for ${name}: ${workerNames}`);
      }
    }
  }
}

function writeReport(report: CheckpointReport, artifactDir: string, quiet = false): void {
  mkdirSync(artifactDir, { recursive: true });
  const json = JSON.stringify(jsonSafe(report), null, 2) + '\n';
  writeFileSync(resolve(artifactDir, 'report.json'), json);
  if (report.disposition === 'pass') writeFileSync(resolve(artifactDir, 'last-passed.json'), json);

  const rows = report.checks
    .map(
      (check) =>
        `| ${check.pass ? 'PASS' : 'FAIL'} | \`${check.id}\` | ${check.description} | ${escapeCell(
          short(check.expected),
        )} | ${escapeCell(short(check.observed))} |`,
    )
    .join('\n');
  const summary = `# SoroBox Checkpoint 1 run ${report.runId}

- Disposition: **${report.disposition.toUpperCase()}**
- Command: \`${report.command}\`
- Started: ${report.startedAt}
- Finished: ${report.finishedAt}
- Fixture SHA-256: \`${report.fixture.wasmSha256}\` (protocol ${report.fixture.protocol})
- Incompatible fixture SHA-256: \`${report.fixture.incompatibleSha256}\` (protocol ${report.fixture.incompatibleProtocol})
- Fork: ${report.pins.forkVersion} at \`${report.pins.forkRevision}\`
- Error: ${report.error ?? 'none'}

| Result | Check | Description | Expected | Observed |
| --- | --- | --- | --- | --- |
${rows}
`;
  writeFileSync(resolve(artifactDir, 'summary.md'), summary);
  if (!quiet) {
    console.log(`\nreport: ${resolve(artifactDir, 'report.json')}`);
    console.log(`summary: ${resolve(artifactDir, 'summary.md')}`);
  }
}

function escapeCell(value: string): string {
  return value.replace(/\|/g, '\\|').replace(/\n/g, ' ');
}
