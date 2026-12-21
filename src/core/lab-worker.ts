import {storageRows,instanceEdit} from './storage-view.js';
import { createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { storageDiff, type WriteSet } from './storage-diff.js';
import {
  PLAYGROUND_BACKEND_PROTOCOL,
  type PlaygroundArtifact,
  type PlaygroundFunction,
} from './playground-types.js';
import { resolve } from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { Address, Asset, Contract, Keypair, StrKey, xdr } from '@stellar/stellar-sdk';
import { ForkWorker } from '../backends/fork/worker.js';
import { PrivateSandbox } from '../backends/fork/private-sandbox.js';
import { startHostReads } from '../backends/fork/host-reads.js';
import { rebindFixtureActor } from './fixture-rebind.js';
import { startOfflineReads } from '../backends/fork/offline-relay.js';
import { capabilityMatrix, assertCompatible, checkRequirements } from './capabilities.js';
import type { FixtureManifestV1 } from './fixture.js';
import { describeOverride, storageLedgerKey, type OverrideRequest } from './overrides.js';
import { DEFAULT_PUBLIC_RPC, TESTNET_PASSPHRASE } from './public-rpc.js';
import { RpcError } from './errors.js';
import { DIGEST } from './example-catalog.js';
import { createAuthenticator, walletCredentials } from './wallet-auth.js';
import { hostTrace } from './host-trace.js';
import { authorizationMode } from './admission.js';
import { decodeEvidence } from './lab-debug.js';
import { reconcile } from './lab-recovery.js';
import { check, inputs, stroops, resultValueNode, typeContext } from './lab-values.js';
import { decodeTypedValue } from './typed-values.js';
import type { LedgerLifetimes, LabRun, Entry, Typed, Deployment, DeploymentPlan } from './lab-types.js';
import type { PlaygroundStore } from './playground-store.js';

function decodeResult(artifact: PlaygroundArtifact, fn: PlaygroundFunction, raw: string | null): Typed {
  const node = resultValueNode(fn);
  if (!raw) {
    if (node.kind === 'void') return { type: 'void', value: 'void' };
    throw new Error(`worker returned no value for ${fn.name} -> ${fn.outputs[0]?.type.display ?? 'void'}`);
  }
  const scval = xdr.ScVal.fromXdr(raw, 'base64');
  return decodeTypedValue(node, scval, typeContext(artifact), fn.name);
}

export interface LabWorkerOptions {
  height?: import('./history-worker.js').HistoricalHeight;
  offlineFixture?: FixtureManifestV1;
  candidateDigest?: string;
  signerKeys?: Map<string, Keypair>;
  capture?: boolean;
  captureFile?: string;
  restoring?: boolean;
}

export class LabWorker {
  private worker?: ForkWorker;
  private reads?: Awaited<ReturnType<typeof startHostReads>>;
  private readonly rebound = new Map<string, string>();
  private offline?: Awaited<ReturnType<typeof startOfflineReads>>;
  private authenticators = new Map<string, ReturnType<typeof createAuthenticator>>();
  private clients = new Map<string, PrivateSandbox>();
  private uploaded = new Map<
    string,
    { receipt: { hash: string; ledger: number | null; status: string }; wasmHash: Buffer }
  >();
  readonly options: LabWorkerOptions;
  constructor(
    private run: LabRun,
    private store: PlaygroundStore,
    options: LabWorkerOptions = {},
  ) {
    this.options = options;
  }

  get captureFile(): string | undefined {
    if (this.offline) return undefined;
    if (this.options.captureFile) return this.options.captureFile;
    return this.worker?.captureFile;
  }

  async start() {
    if (process.platform === 'win32')
      throw Error('Private workers need Linux. Export your project and reopen SoroBox (WSL2) with Docker integration enabled.');
    const env = process.env;
    const offline = this.options.offlineFixture;
    const captureFile = this.options.captureFile;
    const height = this.options.height;
    if (height) {
      this.offline = await startOfflineReads(this.run.id, height.index);
      this.run.stateMode = 'captured-observations';
      this.run.origin = {
        mode:'captured-observations',source:'Recorded testnet height · header checked, provider-attested entries',
        network:height.origin.network,ledger:height.header.sequence,historyHash:height.hash,headerHash:height.header.id,
        capturedAt:height.origin.observedAt,mixedLedger:false,liveSourceReachable:false,
      };
      this.run.transport = this.transportStats();
    } else if (offline) {
      check(
        offline.network.passphrase === TESTNET_PASSPHRASE,
        'Fixture network passphrase does not match this backend.',
      );
      check(
        offline.capture.protocol === PLAYGROUND_BACKEND_PROTOCOL,
        `Fixture requires Protocol ${offline.capture.protocol}, selected backend runs Protocol ${PLAYGROUND_BACKEND_PROTOCOL}.`,
      );
      this.offline = await startOfflineReads(this.run.id, offline);
      // A new private build has no public code entry in a baseline recording.
      // Mark only its exact local code key absent; every other miss stays fatal.
      const digest = this.options.candidateDigest;
      if (digest) {
        check(/^[a-f0-9]{64}$/.test(digest) &&
          this.run.setup.deployments?.some((dep) => dep.artifactId === 'art_' + digest && !dep.testnet),
          'The requested private code overlay must be a planned local build.');
        const key = xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({
          hash: Buffer.from(digest, 'hex'),
        })).toXdr('base64');
        if (!this.offline.index.entries.has(key)) {
          this.offline.index.entries.set(key, {
            value: null, conflict: false,
            provenance: { kind: 'synthetic', source: 'Private candidate code overlay',
              observedAt: offline.createdAt, network: offline.network.name, passphrase: offline.network.passphrase,
              ledger: offline.capture.initialClock.sequence },
          });
        }
      }
      this.run.stateMode = 'captured-observations';
      this.run.origin = {
        mode: 'captured-observations',
        source: digest ? 'Captured fixture with private code overlay · ' + digest : 'captured offline fixture',
        network: offline.network.name,
        fixtureId: offline.id,
        fixtureHash: offline.contentHash,
        ledger: offline.capture.sourceLedgerRange.max,
        capturedAt: offline.capture.finishedAt,
        mixedLedger: offline.capture.mixedLedger,
        liveSourceReachable: false,
      };
      this.run.transport = {
        mode: 'offline-fixture',
        upstreamAttempts: 0,
        matched: 0,
        misses: 0,
        denied: 0,
      };
    } else if (env.SOROBOX_RELAY_TRANSPORT === 'host') {
      check(
        process.platform === 'linux' &&
          (!env.SOROBOX_PUBLIC_RPC || env.SOROBOX_PUBLIC_RPC === DEFAULT_PUBLIC_RPC),
        'Host reads require Linux and default testnet.',
      );
      if (captureFile) mkdirSync(resolve(captureFile, '..'), { recursive: true, mode: 0o700 });
      this.reads = await startHostReads(this.run.id, {
        ...(captureFile ? { capturePath: captureFile } : {}),
        ...(this.run.setup.faults?.length ? { faultRules: this.run.setup.faults } : {}),
      });
    } else
      check(
        !env.SOROBOX_RELAY_TRANSPORT || env.SOROBOX_RELAY_TRANSPORT === 'docker',
        'Invalid relay transport.',
      );
    if (!offline && !this.run.stateMode) {
      this.run.stateMode = 'live-lazy-reads';
      this.run.origin = {
        mode: 'live-lazy-reads',
        source: 'live testnet read relay',
        network: 'Stellar testnet',
        ledger: null,
        liveSourceReachable: true,
      };
      this.run.transport = { mode: 'live-relay', upstreamAttempts: 0 };
    }
    check(
      !(offline && this.run.setup.faults?.length),
      'Relay faults apply to live private relay reads; captured offline fixtures have no upstream relay to fault.',
    );
    if (!offline && captureFile) mkdirSync(resolve(captureFile, '..'), { recursive: true, mode: 0o700 });
    // Callers may preserve a private identity only across sequential workers
    // in the same job. Public requests can never supply this in-memory map.
    const keyFor = (name: string) => {
      const keys = this.options.signerKeys;
      const key = keys?.get(name) ?? Keypair.random();
      keys?.set(name, key);
      return key;
    };
    const policy = this.run.setup.environment.signerPolicy;
    const weighted = new Map(policy?.cosigners.map(item => [item.name, keyFor('weighted:' + item.name)]));
    const signerPolicy = policy ? {
      sourceWeight: policy.sourceWeight,
      threshold: policy.threshold,
      cosigners: policy.cosigners.map(item => ({ public: weighted.get(item.name)!.publicKey(), weight: item.weight })),
    } : undefined;
    const cosigner = this.run.setup.environment.cosigned ? keyFor('cosigner') : undefined;
    check(!cosigner || this.run.setup.environment.signed, 'Two signatures require a signed worker.');
    const worker = (this.worker = await ForkWorker.start({
      cosigner: cosigner?.publicKey(),
      signerPolicy,
      exactHeight: !!height,
      playground: true,
      runRoot: resolve(this.store.dataDir, 'runs'),
      signed: this.run.setup.environment.signed,
      sessionId: this.run.id,
      id: 'private',
      rootDir: process.cwd(),
      readSocket: this.offline?.path ?? this.reads?.path,
      capture: Boolean(captureFile) && !offline,
      forkBinary: resolve(env.SOROBOX_PLAYGROUND_FORK_BIN ?? '.cache/fork30/target/debug/soroban-fork'),
      workerImage: env.SOROBOX_WORKER_IMAGE ?? 'postgres:16',
      relayImage: env.SOROBOX_RELAY_IMAGE ?? 'node:24-alpine',
      egressNetwork: env.SOROBOX_EGRESS_NETWORK ?? 'bridge',
      relayScript: resolve('dist/backends/fork/relay-server.js'),
      workerRpcScript: resolve('ops/worker-rpc.sh'),
      rawHttpScript: resolve('ops/raw-http.sh'),
      ...(this.run.setup.faults?.length ? { faultRules: this.run.setup.faults } : {}),
      upstreamUrl: DEFAULT_PUBLIC_RPC,
      expectedNetworkPassphrase: TESTNET_PASSPHRASE,
      expectedProtocol: PLAYGROUND_BACKEND_PROTOCOL,
      startupTimeoutMs: 60000,
      callTimeoutMs: 20000,
    }));
    check(!(await worker.ports()), 'Worker published a port.');
    this.run.worker = worker.containerId;
    this.run.protocol = worker.version!.protocolVersion;
    this.run.ledger = worker.latestLedger;
    this.run.backend = worker.version!.version;
    this.run.clock = { sequence: worker.latestLedger, timestamp: '0' };
    const features = await worker.call<{
      signed: boolean;
      version: number;
      capabilities?: unknown;
    }>('soroboxState', { action: 'features' });
    check(
      features &&
        typeof features.version === 'number' &&
        features.version >= 2 &&
        features.signed === !!this.run.setup.environment.signed,
      'Incorrect worker or authorization mode. Run npm run setup.',
    );
    const matrix = capabilityMatrix(features, {
      transport: this.offline ? 'offline-fixture' : 'live-relay',
      protocol: worker.version!.protocolVersion,
      networkPassphrase: worker.network!.passphrase,
      networkId: worker.network!.networkId,
      backendVersion: worker.version!.version,
    });
    check(matrix.authorization.multipleSigners === !!(cosigner || policy) &&
      matrix.authorization.thresholds === !!policy,
      'Incorrect worker signature policy. Rebuild with bash ops/setup-playground.sh.');
    this.run.capabilities = matrix;
    const required = [
      ...(this.run.scenario?.requiredCapabilities ?? []),
      ...(offline?.requiredCapabilities ?? []),
      ...(this.run.stateMode === 'captured-observations' ? ['state.captured-offline'] : []),
    ];
    const compatible = checkRequirements(matrix, required);
    check(
      compatible.supported,
      `Incompatible backend: ${compatible.reasons.join(' ')}`,
    );
    if (this.run.stateMode === 'restorable-checkpoint') {
      assertCompatible(matrix, ['state.restorable-checkpoint']);
    }
    this.run.authorizationMode = authorizationMode(this.run.setup.environment);
    const restoring = this.options.restoring === true;
    for (const actor of this.run.setup.environment.actors) {
      const key = features.signed ? keyFor('actor:' + actor.name) : Keypair.fromPublicKey(actor.address);
      if (features.signed && offline && this.options.signerKeys) {
        check(offline.actors.some(item => item.name === actor.name && item.address === key.publicKey()),
          'The frozen comparison does not contain the same temporary signer.');
      } else if (features.signed && offline && this.offline) {
        check(this.run.branch?.rebound, 'Signed replay requires explicit signer rebinding.');
        const mapped = rebindFixtureActor(offline, this.offline.index, actor.name, key.publicKey());
        for (const [original, fresh] of mapped) this.rebound.set(original, fresh);
      }
      actor.address = key.publicKey();
      if (height) {
        // Funding only touches synthetic actor accounts. Never replace a
        // captured account with a local balance or assume another key absent.
        const account = this.accountKey(actor.address);
        check(!height.index.entries.has(account), 'Recipe actor overlaps an archived account. Choose a fresh actor.');
        height.index.entries.set(account, {value:null,conflict:false,provenance:{...height.origin,kind:'synthetic'}});
      }
      const client = new PrivateSandbox(worker, key, worker.network!.passphrase, cosigner, weighted);
      // Restore imports the saved account balances, including signed actors
      // rebound to temporary keys. Initial funding would overwrite them.
      if (!restoring) await client.fund(stroops(actor.xlm));
      this.clients.set(actor.name, client);
    }
    try {
      const page = await worker.call<{
        ledgerCloseTime?: string;
        latestLedgerCloseTime?: string;
        ledgers?: Array<{ sequence?: number; ledgerCloseTime?: string }>;
      }>('getLedgers', {
        startLedger: Math.max(1, worker.latestLedger),
        pagination: { limit: 1 },
      });
      const current = page.ledgers?.[0];
      const timestamp = current?.ledgerCloseTime ?? page.ledgerCloseTime ?? page.latestLedgerCloseTime;
      if (typeof timestamp === 'string' && /^\d{1,20}$/.test(timestamp))
        this.run.clock = { sequence: Number(current?.sequence ?? worker.latestLedger), timestamp };
    } catch {
      // Clock metadata is optional; relative advances still report actual values.
    }
    if (height) check(this.run.clock?.sequence === height.header.sequence &&
      this.run.clock.timestamp === height.header.closeTime, 'Worker startup does not match the recorded ledger clock.');
  }

  async install(artifact: PlaygroundArtifact, actor: string) {
    const { bytes } = this.store.getArtifactWithBytes(artifact.id);
    const client = this.clients.get(actor);
    check(client, `Deployer ${actor} is not a funded actor.`);

    let upload = this.uploaded.get(artifact.sha256);
    if (!upload) {
      check(createHash('sha256').update(bytes).digest('hex') === artifact.sha256,
        'Local WASM digest changed. Import a verified artifact before deploying.');
      const uploaded = await client.uploadWasm(bytes).catch(async (error: unknown) => {
        // A matching archived code key is cached by the first failed upload.
        // Only a definitive rejection of this local upload can trigger a retry.
        if (!(error instanceof RpcError) || !/^private apply failed: .*Storage.*MissingValue/i.test(error.message) ||
            !this.run.capabilities?.ttl.restoration) throw error;
        const key = xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({
          hash: Buffer.from(artifact.sha256, 'hex'),
        })).toXdr('base64');
        const list = await this.lifetimes();
        const entry = list.entries.find(e => e.kind === 'code' && e.archived && e.key === key && !e.truncated);
        if (!entry) throw error;
        const target = Math.min(list.maxLiveUntil, list.sequence + 120959);
        const change = await this.applyOverride({
          kind: 'lifetime', entryId: entry.id, restore: true, liveUntilLedgerSeq: target,
        });
        const stored = (await this.readLedgerEntries([key])).entries?.find(e => e.key === key);
        const data = stored && xdr.LedgerEntryData.fromXdr(stored.xdr, 'base64');
        check(data?.type === 'contractCode' && Buffer.from(data.contractCode.code).equals(bytes),
          'Restored code did not match the selected WASM. Stop this worker and verify the source.');
        this.run.logs.push(new Date().toISOString() + ' · Restored matching archived WASM in private state · ' +
          artifact.sha256 + ' · last live ledger ' + change.before + ' → ' + change.after);
        return client.uploadWasm(bytes);
      });
      check(uploaded.wasmHash.toString('hex') === artifact.sha256, 'Uploaded WASM hash mismatch.');
      const receipt = {
        hash: uploaded.receipt.hash,
        ledger: uploaded.receipt.ledger,
        status: uploaded.receipt.status,
      };
      upload = { receipt, wasmHash: uploaded.wasmHash };
      this.uploaded.set(artifact.sha256, upload);
      this.run.uploads = { ...(this.run.uploads ?? {}), [artifact.sha256]: receipt };
    }
    return upload;
  }

  async deploy(
    plan: DeploymentPlan,
    artifact: PlaygroundArtifact,
    constructorArgs: Typed[],
  ): Promise<Deployment> {
    const client = this.clients.get(plan.deployer);
    check(client, 'Choose a funded deployer.');
    if (plan.testnet) {
      // Resolve the instance on the isolated worker. Ledger misses flow through
      // the read-only relay. Reject upgrades since the verified local import.
      const digest = await client.codeIdentity(plan.testnet);
      check(
        digest === artifact.sha256,
        'The testnet contract is unavailable or changed. Import it again before attaching.',
      );
      return {
        id: randomUUID(),
        alias: plan.alias,
        contract: plan.testnet,
        testnet: plan.testnet,
        artifactId: artifact.id,
        artifactSha256: artifact.sha256,
        verifiedCodeSha256: digest,
        deployer: plan.deployer,
        upload: '',
        deploy: '',
        ledger: this.run.ledger ?? null,
        history: [],
      };
    }
    const args = inputs(constructorArgs, artifact.constructor.inputs, artifact);
    // Only the opted-in private demo replaces its placeholder during deployment.
    if (artifact.sha256 === DIGEST.wallet07e && this.run.scenario?.steps.some(s => s.walletAuth?.alias === plan.alias)
      && constructorArgs[1]?.value === '00'.repeat(65) && constructorArgs[0]?.value === '0102') {
      const authenticator = createAuthenticator();
      this.authenticators.set(plan.alias, authenticator);
      args[1] = xdr.ScVal.scvBytes(authenticator.publicKey);
    }
    const upload = await this.install(artifact, plan.deployer);
    // Live and fresh replays use fresh salts so deployment addresses change.
    // Offline fixture replay reuses the recorded salt (and verifies the
    // expected address) so captured reads bind to the same contract instance.
    const recorded = this.options.offlineFixture?.contracts.find(
      (contract) => contract.alias === plan.alias && contract.salt,
    );
    const salt = recorded?.salt
      ? Buffer.from(recorded.salt, 'hex')
      : this.options.offlineFixture
        ? createHash('sha256')
            .update(
              `sorobox-offline-deployment-v1\0${this.run.scenario?.id ?? ''}\0${this.run.scenario?.version ?? 1}\0${plan.alias}\0${plan.deployer}`,
            )
            .digest()
        : randomBytes(32);
    const created = await client.createCustomContract(upload.wasmHash, salt, args);
    if (
      recorded?.contract &&
      created.contractId !== (this.rebound.get(recorded.contract) ?? recorded.contract)
    ) {
      throw new Error(
        `offline deployment address mismatch for ${plan.alias}: expected ${recorded.contract}, observed ${created.contractId}. Recapture or check the fixture salt.`,
      );
    }
    if (!created.instanceEntryFound)
      throw new Error('deployed contract instance was not verified on the worker');
    const codeIdentity = await client.codeIdentity(created.contractId);
    if (codeIdentity !== artifact.sha256) {
      throw new Error(
        `deployed code identity mismatch: expected ${artifact.sha256}, observed ${codeIdentity}`,
      );
    }
    return {
      id: randomUUID(),
      alias: plan.alias,
      contract: created.contractId,
      upload: upload.receipt.hash,
      deploy: created.receipt.hash,
      ledger: created.receipt.ledger,
      artifactId: artifact.id,
      artifactSha256: artifact.sha256,
      ...(codeIdentity ? { verifiedCodeSha256: codeIdentity } : {}),
      deployer: plan.deployer,
      salt: salt.toString('hex'),
      dependsOn: plan.dependsOn,
      uploadReceipt: upload.receipt,
      history: [],
    };
  }

  private target(artifact: PlaygroundArtifact, entry: Entry, args: Typed[]) {
    const alias = entry.deployment ?? this.run.deployments?.[0]?.alias ?? this.run.deployment?.alias;
    const deployments = this.run.deployments ?? (this.run.deployment ? [this.run.deployment] : []);
    const deployment = deployments.find((item) => item.alias === alias);
    check(deployment, `Deployment ${alias ?? ''} is not active.`);
    const client = this.clients.get(entry.step.actor);
    const fn = artifact.functions.find((f) => f.name === entry.step.fn);
    check(client && fn?.callable, 'Invalid call target.');
    const encodedArgs = inputs(args, fn.inputs, artifact);
    const op = new Contract(deployment.contract).call(fn.name, ...encodedArgs);
    entry.deployment = deployment.alias;
    entry.artifactSha256 = artifact.sha256;
    return { client, op, fn, deployment, encodedArgs };
  }

  async checkpoint(action: 'save' | 'delete' | 'restore', id: string) {
    check(this.worker, 'The worker is unavailable.');
    const reply = await this.worker.call<{ ok: boolean; sequence: number; timestamp: string }>(
      'soroboxState',
      { action, id },
    );
    check(reply.ok === true, 'Snapshot unavailable. Each worker supports four snapshots of up to 16 MiB.');
    return reply;
  }

  async exportCheckpoint(): Promise<{ checkpoint: unknown; sequence: number; timestamp: string }> {
    check(this.worker, 'The worker is unavailable.');
    const reply = await this.worker.call<{
      ok: boolean;
      checkpoint?: unknown;
      error?: string;
    }>('soroboxState', { action: 'export', id: '' });
    check(reply.ok === true && reply.checkpoint, reply.error ?? 'Checkpoint export unavailable.');
    const checkpoint = reply.checkpoint as Record<string, unknown>;
    const ledger = checkpoint?.ledger as Record<string, unknown> | undefined;
    return {
      checkpoint,
      sequence: Number(ledger?.sequenceNumber ?? this.run.ledger ?? 0),
      timestamp: String(ledger?.timestamp ?? '0'),
    };
  }

  async importCheckpoint(checkpoint: unknown, expected: { sequence: number; timestamp: string }) {
    check(this.worker, 'The worker is unavailable.');
    const reply = await this.worker.call<{
      ok: boolean;
      sequence?: number;
      timestamp?: string;
      error?: string;
    }>('soroboxState', { action: 'import', id: '', data: { checkpoint } });
    check(reply.ok === true, `Checkpoint import failed: ${reply.error ?? 'incompatible state'}`);
    check(
      Number(reply.sequence) === expected.sequence && String(reply.timestamp) === expected.timestamp,
      'Restored worker clock does not match the checkpoint.',
    );
    this.run.ledger = expected.sequence;
    this.run.clock = { sequence: expected.sequence, timestamp: expected.timestamp };
    return { sequence: expected.sequence, timestamp: expected.timestamp };
  }

  private async readLedgerEntries(keys: string[]) {
    check(this.worker, 'The worker is unavailable.');
    return this.worker.call<{ entries?: Array<{ key: string; xdr: string; liveUntilLedgerSeq?: number }> }>(
      'getLedgerEntries',
      { keys },
    );
  }

  private accountKey(address: string): string {
    const keypair = Keypair.fromPublicKey(address);
    return xdr.LedgerKey.account(
      new xdr.LedgerKeyAccount({ accountId: keypair.xdrAccountId() }),
    ).toXdr('base64');
  }

  private describeEntryData(xdrBase64?: string): string {
    if (!xdrBase64) return 'absent';
    const bytes = Buffer.from(xdrBase64, 'base64');
    const digest = createHash('sha256').update(bytes).digest('hex');
    try {
      const data = xdr.LedgerEntryData.fromXdr(bytes);
      if (data.type === 'contractData') {
        const scval = data.contractData.val;
        const value = scval.toXdr('base64');
        const summary = JSON.stringify(xdr.ScVal.fromXdr(Buffer.from(value, 'base64')));
        return (summary.length > 1500 ? summary.slice(0, 1500) + '…' : summary) + ` (sha256 ${digest.slice(0, 16)}…)`;
      }
      if (data.type === 'account') {
        return `account balance ${String(data.account.balance)} stroops (sha256 ${digest.slice(0, 16)}…)`;
      }
      return `${String(data.type)} (sha256 ${digest.slice(0, 16)}…)`;
    } catch {
      return `XDR sha256 ${digest}`;
    }
  }

  private accountBalanceStroops(xdrBase64?: string): string | null {
    if (!xdrBase64) return null;
    const data = xdr.LedgerEntryData.fromXdr(Buffer.from(xdrBase64, 'base64'));
    if (data.type !== 'account') return null;
    const balance = data.account.balance as unknown as { toString(): string; toBigInt?: () => bigint };
    return typeof balance?.toBigInt === 'function' ? balance.toBigInt().toString() : String(balance);
  }

  async actorBalances() {
    // Only inspect the worker's funded identities. RPC results may omit
    // absent keys or return them out of order, so never zip by position.
    const actors = this.run.setup.environment.actors;
    const keys = actors.map(({ address }) => this.accountKey(address));
    const { entries } = await this.readLedgerEntries(keys);
    const balances = new Map(entries?.map(({ key, xdr }) => [key, this.accountBalanceStroops(xdr)]));
    return actors.map(({ address }, i) => ({ address, stroops: balances.get(keys[i]!) ?? null }));
  }

  async assetBalances(asset: string | Extract<OverrideRequest, { kind: 'classic-credit' }>) {
    const actors = this.run.setup.environment.actors;
    const rows = [];
    if (typeof asset === 'string') {
      const client = this.clients.values().next().value;
      check(client && this.run.deployments?.some(d => d.contract === asset), 'Select a deployed token.');
      const symbol = (await client.invokeRead(asset, 'symbol', [])).native;
      const decimals = Number((await client.invokeRead(asset, 'decimals', [])).native);
      check(typeof symbol === 'string' && symbol.length <= 64 && Number.isInteger(decimals) &&
        decimals >= 0 && decimals <= 38, 'Unsupported token metadata. Read balance(address) directly.');
      for (const actor of actors) {
        const balance = (await client.invokeRead(asset, 'balance', [new Address(actor.address).toScVal()])).native;
        check(typeof balance === 'bigint', 'Expected a SEP-41 i128 balance.');
        rows.push({actor:actor.name, balance:String(balance), symbol, decimals});
      }
    } else {
      for (const actor of actors) {
        if (actor.name === asset.issuer) continue;
        const line = await this.creditLine({...asset, actor:actor.name, amountStroops:'0'});
        rows.push({actor:actor.name, symbol:asset.code, decimals:7, ...(line.balance === 'absent'
          ? { balance:null } : {balance:line.balance, limit:line.limit, authorized:line.authorized})});
      }
    }
    return rows;
  }

  async inspectStorage(contracts:string[]) {
    const {entries}=await this.lifetimes();
    const active=entries.filter(e=>!e.archived && e.kind!=='code');
    const keys=active.filter(e=>!e.truncated);
    return {storageRows:await storageRows(keys,k=>this.readLedgerEntries(k),contracts),omittedKeys:active.length-keys.length};
  }

  async lifetimes(): Promise<LedgerLifetimes> {
    check(this.worker && this.run.capabilities?.ttl.expiryEnforcement,
      'This worker reports metadata only. Rebuild with bash ops/setup-playground.sh.');
    const result = await this.worker.call<LedgerLifetimes & {ok: boolean; error?: string}>(
      'soroboxState', { action: 'lifetimes' });
    check(result.ok && result.sequence === this.run.clock?.sequence && Array.isArray(result.entries),
      result.error ?? 'The worker clock changed. Refresh the run.');
    return result;
  }

  private async creditLine(request: Extract<OverrideRequest, { kind: 'classic-credit' }>) {
    check(this.run.capabilities?.overrides.creditTrustline, 'Rebuild the worker to configure private credit lines.');
    const actors = this.run.setup.environment.actors;
    const account = actors.find(a => a.name === request.actor)!.address;
    const issuer = actors.find(a => a.name === request.issuer)!.address;
    const asset = new Asset(request.code, issuer);
    const key = xdr.LedgerKey.trustline(new xdr.LedgerKeyTrustLine({
      accountId: Keypair.fromPublicKey(account).xdrAccountId(), asset: asset.toTrustLineXdrObject(),
    })).toXdr('base64');
    const raw = (await this.readLedgerEntries([key])).entries?.find(e => e.key === key);
    if (!raw) return { account, issuer, balance: 'absent', limit:'9223372036854775807', authorized: true };
    const entry = xdr.LedgerEntryData.fromXdr(raw.xdr, 'base64');
    check(entry.type === 'trustline', 'Unexpected worker trustline entry.');
    const line = entry.trustLine;
    check(BigInt(request.amountStroops) <= BigInt(request.creditLimit ?? line.limit.toString()), 'Amount exceeds the trustline limit.');
    return { account, issuer, balance: line.balance.toString(), limit:line.limit.toString(), authorized: (line.flags & 1) === 1 };
  }

  // Optional display only. Do not let an estimate add reads to fixture capture,
  // offline/session replay, scenario steps, fault injections or initializers.
  private async previewRent(
    request: Extract<OverrideRequest, { kind: 'lifetime' }>,
    sequence: number,
    before: number,
    code: boolean,
  ) {
    if (!this.worker || this.run.stateMode !== 'live-lazy-reads' || !this.run.origin?.liveSourceReachable ||
        this.run.scenario || this.offline || this.options.capture || this.options.captureFile ||
        this.options.restoring || this.run.setup.faults?.length)
      return 'Rent estimate unavailable for this session.';
    const quote = await this.worker.call<{
      ok: boolean; sequence: number; before: number; after: number; sizeBytes: number; rentStroops: string;
    }>('soroboxState', {
      action: 'previewRent', id: request.entryId, data: { liveUntil: request.liveUntilLedgerSeq },
    }).catch(() => undefined);
    if (!quote?.ok || quote.sequence !== sequence || quote.before !== before ||
        quote.after !== request.liveUntilLedgerSeq || !Number.isSafeInteger(quote.sizeBytes) ||
        quote.sizeBytes <= 0 || typeof quote.rentStroops !== 'string' || !/^\d{1,19}$/.test(quote.rentStroops))
      return 'Rent estimate unavailable. Check the worker build and testnet configuration reads.';
    return 'Estimated rent for ' + quote.sizeBytes + ' bytes · ' + quote.rentStroops +
      ' stroops using current testnet rates. ' +
      (code ? 'Includes WASM memory cost. ' : '') +
      (request.restore ? 'Restoration rent starts at the current ledger. ' : '') +
      'Includes the TTL write. Excludes other fees. No charge.';
  }

  async previewOverride(request: OverrideRequest, interactive = false): Promise<{ oldValue: string; ttl: number | null; detail: string }> {
    check(this.worker, 'The worker is unavailable.');
    const description = describeOverride(request);
    if (request.kind === 'classic-credit') {
      const {balance,limit,authorized} = await this.creditLine(request);
      const next = request.authorized ?? authorized;
      return {oldValue:balance,ttl:null,detail:(balance === 'absent' ? 'Create trustline' :
        'Previous limit ' + limit + ' stroops · ' + (authorized ? 'authorized' : 'restricted')) +
        ' → limit ' + (request.creditLimit ?? limit) + ' stroops · ' + (next ? 'authorized' : 'restricted')};
    }
    if (request.kind === 'lifetime') {
      const list = await this.lifetimes();
      const entry = list.entries.find(e => e.id === request.entryId);
      check(entry && request.restore === entry.archived, 'Refresh the lifetime list before changing this entry.');
      check(request.liveUntilLedgerSeq >= list.sequence && request.liveUntilLedgerSeq > entry.liveUntil &&
        request.liveUntilLedgerSeq <= list.maxLiveUntil, 'Choose a later last live ledger within the worker limit.');
      const detail = interactive
        ? await this.previewRent(request, list.sequence, entry.liveUntil, entry.kind === 'code')
        : entry.kind + ' · ' + description.target;
      return { oldValue: String(entry.liveUntil), ttl: entry.liveUntil, detail };
    }
    if (request.kind === 'contract-storage') {
      if (request.durability==='instance') {
        const edit=await instanceEdit(request,k=>this.readLedgerEntries(k),this.run.clock!.sequence);
        return {oldValue:edit.old,ttl:edit.liveUntilLedgerSeq??null,detail:'Private instance data · executable preserved'};
      }
      const key = storageLedgerKey(request.contract, request.keyXdr, request.durability);
      const entries = await this.readLedgerEntries([key]);
      const entry = entries.entries?.[0];
      return {
        oldValue: this.describeEntryData(entry?.xdr),
        ttl: entry?.liveUntilLedgerSeq ?? null,
        detail: `${description.target} · ${description.units} · ${description.durability}`,
      };
    }
    if (request.kind === 'native-xlm') {
      const actor = this.run.setup.environment.actors.find((item) => item.name === request.actor);
      check(actor, 'Actor is not active in this run.');
      const entries = await this.readLedgerEntries([this.accountKey(actor.address)]);
      const raw = entries.entries?.[0];
      const balance = this.accountBalanceStroops(raw?.xdr);
      return {
        oldValue: balance ?? '0',
        ttl: null,
        detail: `${description.target} · proposed ${description.proposed} · old ${balance ?? '0'} stroops`,
      };
    }
    const client = this.clients.values().next().value;
    check(client, 'Worker is not active.');
    const contract = this.run.deployments?.find((item) => item.contract === request.contract);
    check(contract, 'Token must be a deployed contract in this run.');
    let native: unknown;
    try {
      const invocation = await client.invokeRead(request.contract, 'balance', [
        new Address(request.address).toScVal(),
      ]);
      native = invocation.native;
    } catch (error) {
      check(
        false,
        `Unsupported token layout: balance(address) did not simulate on ${request.contract}. ${(error as Error).message}`,
      );
    }
    const oldValue =
      typeof native === 'bigint' || typeof native === 'number' || typeof native === 'string'
        ? String(native)
        : JSON.stringify(native);
    return {
      oldValue,
      ttl: null,
      detail: `${description.target} · proposed ${description.proposed} (old ${oldValue})`,
    };
  }

  async applyOverride(request: OverrideRequest): Promise<{ before: string; after: string }> {
    check(this.worker, 'The worker is unavailable.');
    if (request.kind === 'classic-credit') {
      const {account, issuer, balance,limit,authorized} = await this.creditLine(request);
      const result = await this.worker.call<{ok: boolean}>('fork_setBalance', {
        account, amount: request.amountStroops, asset: { code: request.code, issuer },
        creditLimit:request.creditLimit, authorized:request.authorized,
      });
      const after = await this.creditLine(request);
      check(result.ok && after.balance === request.amountStroops && after.limit === (request.creditLimit ?? limit)
        && after.authorized === (request.authorized ?? authorized), 'Trustline readback failed verification.');
      return {before: balance, after:after.balance};
    }
    if (request.kind === 'lifetime') {
      const result = await this.worker.call<{ok:boolean; error?:string; before: number; after: number}>('soroboxState', {
        action: request.restore ? 'restoreEntry' : 'extendEntry', id: request.entryId,
        data: {liveUntil: request.liveUntilLedgerSeq},
      });
      check(result.ok && result.after === request.liveUntilLedgerSeq, result.error ?? 'Lifetime change failed.');
      return {before: String(result.before), after: String(result.after)};
    }
    if (request.kind === 'contract-storage') {
      if (request.durability==='instance') {
        const {key,entry,expected,old,liveUntilLedgerSeq}=await instanceEdit(request,k=>this.readLedgerEntries(k),this.run.clock!.sequence);
        const ttl = liveUntilLedgerSeq ?? (await this.lifetimes()).entries.find(r=>r.key===key)?.liveUntil;
        check(ttl!==undefined,'Cannot prove the lifetime of this instance.');
        const reply=await this.worker.call<{ok:boolean}>('fork_setLedgerEntry',{key,entry,liveUntilLedgerSeq:ttl});
        const stored=(await this.readLedgerEntries([key])).entries?.[0];
        check(reply.ok && stored?.xdr===expected,'The instance edit failed readback verification.');
        return {before:old,after:request.valueXdr??'absent'};
      }
      const key = storageLedgerKey(request.contract, request.keyXdr, request.durability);
      const before = this.describeEntryData((await this.readLedgerEntries([key])).entries?.[0]?.xdr);
      if (request.valueXdr === null) {
        const reply = await this.worker.call<{ ok: boolean; error?: string }>('soroboxState', {
          action: 'deleteEntry',
          data: { key },
        });
        check(reply.ok === true, `Storage deletion failed: ${reply.error ?? 'unknown error'}`);
      } else {
        const reply = await this.worker.call<{ ok?: boolean; latestLedger?: number }>('fork_setStorage', {
          contract: request.contract,
          key: request.keyXdr,
          value: request.valueXdr,
          durability: request.durability,
          ...(request.liveUntilLedgerSeq !== undefined
            ? { liveUntilLedgerSeq: request.liveUntilLedgerSeq }
            : {}),
        });
        check(reply && reply.ok !== false, 'Storage override was rejected by the worker.');
      }
      const after = this.describeEntryData((await this.readLedgerEntries([key])).entries?.[0]?.xdr);
      if (request.valueXdr === null) check(after === 'absent', 'Storage deletion was not reflected by the worker.');
      else check(after !== 'absent' && after !== before, 'Storage override did not change the target entry.');
      return { before, after };
    }
    if (request.kind === 'native-xlm') {
      const actor = this.run.setup.environment.actors.find((item) => item.name === request.actor);
      check(actor, 'Actor is not active in this run.');
      const key = this.accountKey(actor.address);
      const before = this.accountBalanceStroops((await this.readLedgerEntries([key])).entries?.[0]?.xdr) ?? '0';
      const reply = await this.worker.call<{ ok?: boolean; latestLedger?: number }>('fork_setBalance', {
        account: actor.address,
        amount: request.amountStroops,
      });
      check(reply && reply.ok !== false, 'Native balance override was rejected by the worker.');
      const after = this.accountBalanceStroops((await this.readLedgerEntries([key])).entries?.[0]?.xdr);
      check(after === request.amountStroops, 'Native balance override did not reach the proposed amount.');
      return { before, after: after! };
    }
    const client = this.clients.values().next().value;
    check(client, 'Worker is not active.');
    const readBalance = async () => {
      const invocation = await client.invokeRead(request.contract, 'balance', [
        new Address(request.address).toScVal(),
      ]);
      return typeof invocation.native === 'bigint'
        ? invocation.native.toString()
        : String(invocation.native);
    };
    const before = await readBalance();
    const reply = await this.worker.call<{ ok?: boolean; latestLedger?: number }>('fork_setBalance', {
      account: request.address,
      amount: request.amount,
      asset: { contract: request.contract },
    });
    check(reply && reply.ok !== false, 'Token balance override was rejected by the token adapter.');
    const after = await readBalance();
    check(after === request.amount, 'Token balance override did not reach the proposed amount.');
    return { before, after };
  }

  async codeIdentity(alias?: string): Promise<string | null> {
    const deployment = alias
      ? (this.run.deployments ?? []).find((item) => item.alias === alias)
      : this.run.deployments?.[0];
    check(deployment, 'Deployment not found.');
    return this.verifyAddressCode(deployment.contract);
  }

  transportStats() {
    try {
      const faults = this.reads?.faults?.();
      if (faults) this.run.faults = faults;
    } catch {
      /* fault evidence is optional */
    }
    if (this.offline) {
      const stats = this.offline.stats();
      this.run.transport = {
        mode: 'offline-fixture',
        upstreamAttempts: 0,
        matched: stats.matched,
        misses: stats.misses,
        denied: stats.denied,
        ...(stats.lastMiss ? { lastMiss: stats.lastMiss } : {}),
      };
      return this.run.transport;
    }
    return this.run.transport ?? { mode: 'live-relay' as const, upstreamAttempts: 0 };
  }

  restoreUploads() {
    this.uploaded.clear();
    for (const [digest, receipt] of Object.entries(this.run.uploads ?? {}))
      this.uploaded.set(digest, { receipt, wasmHash: Buffer.from(digest, 'hex') });
  }

  async advance(ledgers: number, seconds: number) {
    check(this.worker, 'The worker is unavailable.');
    const reply = await this.worker.call<{ newSequence: number; newCloseTime: string }>('fork_closeLedgers', {
      ledgers,
      timestampAdvanceSeconds: seconds,
    });
    check(
      Number.isSafeInteger(reply.newSequence) && /^\d{1,20}$/.test(reply.newCloseTime),
      'Unexpected worker ledger response. Refresh the session.',
    );
    return { sequence: reply.newSequence, timestamp: reply.newCloseTime };
  }

  // Keep credentials in memory only, bound to the one-use simulated operation.
  private scoped?: { key: string; signed: xdr.Operation };

  private credentialKey(entry: Entry, op: xdr.Operation) {
    return JSON.stringify([entry.step.actor, entry.step.authActors, entry.step.walletAuth, op.toXdr('base64')]);
  }

  async simulate(artifact: PlaygroundArtifact, entry: Entry, args: Typed[]) {
    const { client, op, fn, deployment } = this.target(artifact, entry, args);
    this.scoped = undefined;
    const policy = this.run.setup.environment.signerPolicy;
    if (policy) {
      const selected = entry.step.signers ?? policy.cosigners.map(c => c.name);
      const total = entry.step.omitSignature ? 0 : policy.sourceWeight +
        policy.cosigners.reduce((sum, c) => sum + (selected.includes(c.name) ? c.weight : 0), 0);
      entry.evidence = { ...entry.evidence, signerWeight: { selected, total, threshold: policy.threshold } };
    }
    if (entry.step.authActors?.length || entry.step.walletAuth) {
      check(this.run.capabilities?.authorization.addressCredentials, 'Rebuild the worker to enable address credentials.');
      const key = (name: string) => {
        const actor = this.clients.get(name);
        check(actor, 'Only active private actors can authorize this invocation.');
        return actor.keypair;
      };
      const keys = (entry.step.authActors ?? []).map(key);
      const spec = entry.step.walletAuth;
      let wallet;
      if (spec) {
        check(this.run.capabilities?.authorization.customWalletCredentials, 'Rebuild the worker to enable wallet credentials.');
        const target = this.run.deployments?.find(d => d.alias === spec.alias);
        check(target, 'Wallet deployment missing.');
        wallet = walletCredentials(target, (spec.delegates ?? []).map(key), this.authenticators.get(spec.alias), spec.wrongChallenge);
      }
      this.scoped = { key: this.credentialKey(entry, op), signed: await client.authorize(op, keys, wallet) };
    }
    // Decoded previews have a display budget. Retain order-sensitive
    // evidence for the complete stream, including rejected simulations.
    const recordEvents = (events: string[] | undefined) => {
      if (Array.isArray(events)) entry.evidence = {
        ...entry.evidence, eventStreamSha256: createHash('sha256').update(JSON.stringify(events)).digest('hex'),
      };
    };
    const inv = await client.simulate(this.scoped?.signed ?? op, entry.step.omitSignature, entry.step.signers).catch((error: unknown) => {
      if (
        error instanceof RpcError &&
        error.data &&
        typeof error.data === 'object' &&
        'events' in error.data &&
        Array.isArray(error.data.events)
      ) {
        recordEvents(error.data.events);
        entry.debug = decodeEvidence({ events: error.data.events });
      }
      throw error;
    });
    recordEvents(inv.eventList);
    entry.debug = decodeEvidence({
      result: inv.xdr,
      events: inv.eventList,
      auth: inv.authList,
      transactionData: inv.transactionData,
    });
    const result = decodeResult(artifact, fn, inv.xdr);
    entry.simulation = {
      fee: inv.minResourceFee,
      ledger: inv.latestLedger,
      auth: inv.authEntries,
      diagnostics: null,
      events: inv.events,

      ...(inv.costCpuInsns || inv.costMemBytes
        ? {
            resources: {
              ...(inv.costCpuInsns ? { cpuInsns: inv.costCpuInsns } : {}),
              ...(inv.costMemBytes ? { memBytes: inv.costMemBytes } : {}),
            },
          }
        : {}),
      result,
    };
    entry.result = result;
    entry.evidence = {
      ...(entry.evidence ?? {}),
      backend: this.run.backend,
      protocol: this.run.protocol,
      target: deployment.alias,
      trace: 'unavailable',
      traceReason: 'No complete host call and return sequence was observed for this simulation.',
    };
    const frames = hostTrace(inv.eventList, entry.step.id);
    if (frames.length) {
      entry.evidence.trace = 'provided';
      entry.evidence.frames = frames;
      delete entry.evidence.traceReason;
    }
  }

  async apply(artifact: PlaygroundArtifact, entry: Entry, args: Typed[]) {
    const { client, op, fn, deployment } = this.target(artifact, entry, args);
    const scoped = this.scoped;
    this.scoped = undefined;
    if (entry.step.authActors?.length || entry.step.walletAuth)
      check(scoped?.key === this.credentialKey(entry, op), 'Credential preview changed. Simulate again.');
    const receipt = await client.apply(entry.step.authActors?.length || entry.step.walletAuth ? scoped!.signed : op, entry.step.signers);
    entry.debug = [
      ...(entry.debug ?? []),
      ...decodeEvidence({ transactionResult: receipt.resultXdr, meta: receipt.resultMetaXdr }),
    ];
    entry.receipt = {
      hash: receipt.hash,
      status: receipt.status,
      ledger: receipt.ledger,
      createdAt: receipt.createdAt,
      appliedChanges: receipt.appliedChanges,
      resultXdrPresent: receipt.resultXdrPresent,
      resultMetaXdrPresent: receipt.resultMetaXdrPresent,
    };
    // The receipt is authoritative even if fetching additional evidence fails.
    try {
      entry.storage = storageDiff(await this.worker!.call<WriteSet>('soroboxState', { action: 'changes' }));
    } catch {
      this.run.logs.push('Storage evidence unavailable for ' + receipt.hash);
    }

    entry.evidence = {
      ...(entry.evidence ?? {}),
      backend: this.run.backend,
      protocol: this.run.protocol,
      target: deployment.alias,
      // Keep simulation evidence separate from the receipt's write set.
      ...(entry.evidence?.frames?.length ? { notes: ['Call frames reflect the private simulation.'] } : {}),
    };
    // Verify active code identity after every write. This detects self-upgrades
    // without special-casing any function name.
    delete deployment.verifiedCodeSha256;
    const codeIdentity = await client.codeIdentity(deployment.contract);
    check(codeIdentity, 'Code identity unavailable after write.');
    entry.codeIdentity = codeIdentity;
    deployment.verifiedCodeSha256 = codeIdentity;
    if (codeIdentity !== deployment.artifactSha256) {
      const nextArtifactId = `art_${codeIdentity}`;
      const previous = deployment.artifactSha256 ?? '';
      deployment.history = [
        ...(deployment.history ?? []),
        {
          artifactSha256: previous,
          contract: deployment.contract,
          replacedAt: new Date().toISOString(),
          receipt: receipt.hash,
          refreshedArtifactId: nextArtifactId,
        },
      ];
      // An unknown digest must never resolve to the old contract interface.
      deployment.artifactSha256 = codeIdentity;
      deployment.currentArtifactId = nextArtifactId;
    }
    entry.result = decodeResult(artifact, fn, receipt.returnXdr);
  }

  async verifyAddressCode(contract: string): Promise<string | null> {
    check(/^C[A-Z0-9]{55}$/.test(contract), 'Enter a valid contract address.');
    const actor = this.run.setup.environment.actors[0]?.name ?? '';
    const client = this.clients.get(actor);
    check(client, 'Worker is not active.');
    return client.codeIdentity(contract);
  }

  async verifyCodeIdentity(
    alias: string,
  ): Promise<{ contract: string; expected: string; observed: string | null; matches: boolean }> {
    const deployment = (this.run.deployments ?? [this.run.deployment]).find((item) => item?.alias === alias);
    check(deployment, `Deployment ${alias} is not active.`);
    const client = this.clients.get(this.run.setup.environment.actors[0]?.name ?? '');
    check(client && this.worker, 'Worker is not active.');
    delete deployment.verifiedCodeSha256;
    const observed = await client.codeIdentity(deployment.contract);
    const expected = deployment.artifactSha256 ?? '';
    if (observed) deployment.verifiedCodeSha256 = observed;
    return { contract: deployment.contract, expected, observed, matches: observed === expected };
  }

  async stop() {
    try {
      const result = await this.worker?.stop();
      if (
        !result ||
        result.errors.length ||
        !result.networkRemoved ||
        !result.workerRemoved ||
        !result.relayRemoved
      )
        await reconcile(this.run.id);
    } finally {
      await this.reads?.close();
      await this.offline?.close();
      this.offline = undefined;
      this.clients.clear();
      this.uploaded.clear();
    }
  }
}
