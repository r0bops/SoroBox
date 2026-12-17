import { PLAYGROUND_BACKEND_PROTOCOL } from './playground-types.js';
import { resolve, join } from 'node:path';
import { tmpdir } from 'node:os';
import { unlink, rmdir } from 'node:fs/promises';
import { randomBytes, randomUUID } from 'node:crypto';
import { Contract, Keypair } from '@stellar/stellar-sdk';
import { ForkWorker } from '../backends/fork/worker.js';
import { PrivateSandbox } from '../backends/fork/private-sandbox.js';
import { startHostReads } from '../backends/fork/host-reads.js';
import { DEFAULT_PUBLIC_RPC, TESTNET_PASSPHRASE } from './public-rpc.js';
import { dockerOutput } from './docker.js';
import { check, decode, inputs, stroops, verifySetup } from './lab-values.js';
import type { LabRun, Entry, Typed } from './lab-types.js';
import type { PlaygroundArtifact } from './playground-types.js';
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

export class LabWorker {
  private worker?: ForkWorker;
  private reads?: Awaited<ReturnType<typeof startHostReads>>;
  private clients = new Map<string, PrivateSandbox>();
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
  async deploy() {
    const setup = this.run.setup;
    const { artifact, bytes } = this.store.getArtifactWithBytes(setup.artifactId);
    const args = verifySetup(artifact, setup);
    const deployed = await this.clients.get(setup.deployer)!.deploy(bytes, randomBytes(32), args);
    check(deployed.wasmSha256 === artifact.sha256, 'Unexpected deployment digest.');
    this.run.deployment = {
      id: randomUUID(),
      contract: deployed.contractId,
      upload: deployed.upload.hash,
      deploy: deployed.deploy.hash,
      ledger: deployed.deploy.ledger,
    };
  }
  private call(artifact: PlaygroundArtifact, entry: Entry, args: Typed[]) {
    const client = this.clients.get(entry.step.actor);
    const fn = artifact.functions.find((f) => f.name === entry.step.fn);
    check(client && fn?.callable && this.run.deployment, 'Invalid call target.');
    return {
      client,
      op: new Contract(this.run.deployment.contract).call(fn.name, ...inputs(args, fn.inputs)),
      type: fn.outputs[0]?.type.display ?? 'void',
    };
  }
  async simulate(artifact: PlaygroundArtifact, entry: Entry, args: Typed[]) {
    const { client, op, type } = this.call(artifact, entry, args);
    const val = await client.simulate(op);
    const result = decode(val.xdr, type);
    entry.simulation = {
      fee: val.minResourceFee,
      ledger: val.latestLedger,
      auth: val.authEntries,
      diagnostics: val.events,
      result,
    };
    entry.result = result;
  }
  async apply(artifact: PlaygroundArtifact, entry: Entry, args: Typed[]) {
    const { client, op, type } = this.call(artifact, entry, args);
    const receipt = await client.apply(op);
    entry.receipt = { hash: receipt.hash, status: receipt.status, ledger: receipt.ledger };
    entry.result = decode(receipt.returnXdr, type);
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
    }
  }
}
