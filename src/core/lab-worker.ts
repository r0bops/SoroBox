import {
  PLAYGROUND_BACKEND_PROTOCOL,
  type PlaygroundArtifact,
  type PlaygroundFunction,
} from './playground-types.js';
import { resolve, join } from 'node:path';
import { tmpdir } from 'node:os';
import { unlink, rmdir } from 'node:fs/promises';
import { randomBytes, randomUUID } from 'node:crypto';
import { Contract, Keypair, xdr } from '@stellar/stellar-sdk';
import { ForkWorker } from '../backends/fork/worker.js';
import { PrivateSandbox } from '../backends/fork/private-sandbox.js';
import { startHostReads } from '../backends/fork/host-reads.js';
import { DEFAULT_PUBLIC_RPC, TESTNET_PASSPHRASE } from './public-rpc.js';
import { dockerOutput } from './docker.js';
import { check, inputs, stroops, resultValueNode, typeContext } from './lab-values.js';
import { decodeTypedValue } from './typed-values.js';
import type { LabRun, Entry, Typed, Deployment, DeploymentPlan } from './lab-types.js';
import type { PlaygroundStore } from './playground-store.js';

// Recovery is scoped to an exact persisted playground runtime, never to all Docker workers.
export async function reconcile(id: string) {
  check(/^lab-[a-f0-9]{32}$/.test(id), 'Invalid runtime ID.');
  const filters = [
    '--filter',
    'label=sorobox.checkpoint=2',
    '--filter',
    'label=sorobox.managed=true',
    '--filter',
    'label=sorobox.session=' + id,
  ];
  for (const network of [false, true]) {
    const rows = await dockerOutput([
      ...(network ? ['network', 'ls'] : ['ps', '-a']),
      ...filters,
      '-q',
      '--no-trunc',
    ]);
    for (const resource of rows.split(/\s+/).filter(Boolean)) {
      check(/^[0-9a-f]{64}$/.test(resource), 'Unexpected Docker ID.');
      await dockerOutput(network ? ['network', 'rm', resource] : ['rm', '-f', resource]);
    }
  }
  const dir = join(tmpdir(), 'sorobox-reads-' + id);
  for (const clean of [() => unlink(join(dir, 'rpc.sock')), () => rmdir(dir)]) {
    try {
      await clean();
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
    }
  }
}

function decodeResult(artifact: PlaygroundArtifact, fn: PlaygroundFunction, raw: string | null): Typed {
  const node = resultValueNode(fn);
  if (!raw) {
    if (node.kind === 'void') return { type: 'void', value: 'void' };
    throw new Error(`worker returned no value for ${fn.name} -> ${fn.outputs[0]?.type.display ?? 'void'}`);
  }
  const scval = xdr.ScVal.fromXdr(raw, 'base64');
  return decodeTypedValue(node, scval, typeContext(artifact), fn.name);
}

export class LabWorker {
  private worker?: ForkWorker;
  private reads?: Awaited<ReturnType<typeof startHostReads>>;
  private clients = new Map<string, PrivateSandbox>();
  private uploaded = new Map<
    string,
    { receipt: { hash: string; ledger: number | null; status: string }; wasmHash: Buffer }
  >();
  constructor(
    private run: LabRun,
    private store: PlaygroundStore,
  ) {}

  async start() {
    const env = process.env;
    if (env.SOROBOX_RELAY_TRANSPORT === 'host') {
      check(
        process.platform === 'linux' &&
          (!env.SOROBOX_PUBLIC_RPC || env.SOROBOX_PUBLIC_RPC === DEFAULT_PUBLIC_RPC),
        'Host reads require Linux and default testnet.',
      );
      this.reads = await startHostReads(this.run.id);
    } else
      check(
        !env.SOROBOX_RELAY_TRANSPORT || env.SOROBOX_RELAY_TRANSPORT === 'docker',
        'Invalid relay transport.',
      );
    const worker = (this.worker = await ForkWorker.start({
      playground: true,
      sessionId: this.run.id,
      id: 'private',
      rootDir: process.cwd(),
      readSocket: this.reads?.path,
      forkBinary: resolve(env.SOROBOX_FORK_BIN ?? '.cache/soroban-fork/target/debug/soroban-fork'),
      workerImage: env.SOROBOX_WORKER_IMAGE ?? 'postgres:16',
      relayImage: env.SOROBOX_RELAY_IMAGE ?? 'node:24-alpine',
      egressNetwork: env.SOROBOX_EGRESS_NETWORK ?? 'bridge',
      relayScript: resolve('dist/backends/fork/relay-server.js'),
      workerRpcScript: resolve('ops/worker-rpc.sh'),
      rawHttpScript: resolve('ops/raw-http.sh'),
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
    this.run.authorizationMode = 'trusted-local';
    for (const actor of this.run.setup.environment.actors) {
      const client = new PrivateSandbox(
        worker,
        Keypair.fromPublicKey(actor.address),
        worker.network!.passphrase,
      );
      await client.fund(stroops(actor.xlm));
      this.clients.set(actor.name, client);
    }
  }

  async install(artifact: PlaygroundArtifact, actor: string) {
    const { bytes } = this.store.getArtifactWithBytes(artifact.id);
    const client = this.clients.get(actor);
    check(client, `Deployer ${actor} is not a funded actor.`);

    let upload = this.uploaded.get(artifact.sha256);
    if (!upload) {
      const uploaded = await client.uploadWasm(bytes);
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
    const args = inputs(constructorArgs, artifact.constructor.inputs, artifact);
    const upload = await this.install(artifact, plan.deployer);
    const created = await client.createCustomContract(upload.wasmHash, randomBytes(32), args);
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

  async simulate(artifact: PlaygroundArtifact, entry: Entry, args: Typed[]) {
    const { client, op, fn, deployment } = this.target(artifact, entry, args);
    const inv = await client.simulate(op);
    const result = decodeResult(artifact, fn, inv.xdr);
    entry.simulation = {
      fee: inv.minResourceFee,
      ledger: inv.latestLedger,
      auth: inv.authEntries,
      diagnostics: null,
      events: inv.events,
      ...(inv.authList ? { authEntries: inv.authList } : {}),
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
    };
  }

  async apply(artifact: PlaygroundArtifact, entry: Entry, args: Typed[]) {
    const { client, op, fn, deployment } = this.target(artifact, entry, args);
    const receipt = await client.apply(op);
    entry.receipt = {
      hash: receipt.hash,
      status: receipt.status,
      ledger: receipt.ledger,
      createdAt: receipt.createdAt,
      appliedChanges: receipt.appliedChanges,
      resultXdrPresent: receipt.resultXdrPresent,
      resultMetaXdrPresent: receipt.resultMetaXdrPresent,
    };

    entry.evidence = {
      ...(entry.evidence ?? {}),
      backend: this.run.backend,
      protocol: this.run.protocol,
      target: deployment.alias,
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
      this.clients.clear();
      this.uploaded.clear();
    }
  }
}
