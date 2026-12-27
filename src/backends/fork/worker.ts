import { hostname } from 'node:os';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { WorkerStartupError, RpcError } from '../../core/errors.js';
import {
  docker,
  dockerContainerId,
  dockerExists,
  dockerInspectJson,
  dockerLogs,
  dockerPorts,
  sleep,
} from '../../core/docker.js';
import { decodeJsonRpc, parseHttpResponse, type ParsedHttpResponse } from '../../core/jsonrpc.js';

// The Compose supervisor and its sibling workers share a named volume.
// Never map an arbitrary file from the supervisor onto the Docker host.
export function daemonPath(path: string): string {
  const root = process.env.SOROBOX_VOLUME_ROOT;
  const absolute = resolve(path);
  if (!root) return absolute;
  if (absolute.startsWith('/runtime/')) return resolve(root, absolute.slice('/runtime/'.length));
  for (const file of ['ops/worker-rpc.sh', 'ops/raw-http.sh', 'dist/backends/fork/relay-server.js',
    '.cache/fork30/target/debug/soroban-fork', '.cache/soroban-fork/target/debug/soroban-fork']) {
    if (absolute === resolve(file)) return resolve(root, 'bin', file);
  }
  throw Error('Worker bind source is outside the Compose runtime.');
}

export interface ForkWorkerOptions {
  sessionId: string;
  playground?: boolean;
  runRoot?: string;
  signed?: boolean;
  cosigner?: string;
  signerPolicy?: { sourceWeight: number; threshold: number; cosigners: { public: string; weight: number }[] };
  exactHeight?: boolean;
  id: string;
  rootDir: string;
  forkBinary: string;
  workerImage: string;
  relayImage: string;
  relayScript: string;
  workerRpcScript: string;
  rawHttpScript: string;
  /** Optional existing Docker network. Only the relay may use it. */
  egressNetwork?: string;
  readSocket?: string;
  upstreamUrl: string;
  expectedNetworkPassphrase: string;
  expectedProtocol: number;
  startupTimeoutMs: number;
  callTimeoutMs: number;
  /** Test-only: point the worker at an unreachable upstream to prove startup cleanup. */
  workerUpstreamOverride?: string;
  /** Append validated upstream reads to the run's capture file (Docker relay mode). */
  capture?: boolean;
  /** Bounded deterministic private relay fault rules for this worker only. */
  faultRules?: unknown;
}

export interface WorkerNetworkIdentity {
  passphrase: string;
  protocolVersion: number;
  networkId: string;
}

export interface WorkerVersionInfo {
  version: string;
  commitHash: string;
  protocolVersion: number;
  captiveCoreVersion: string;
}

export interface TeardownEvidence {
  workerRemoved: boolean;
  relayRemoved: boolean;
  networkRemoved: boolean;
  errors: string[];
}

export class ForkWorker {
  readonly sessionId: string;
  readonly id: string;
  readonly workerName: string;
  readonly relayName: string;
  readonly networkName: string;
  private readonly managedEgress?: string;
  readonly auditDir: string;
  readonly runDir: string;
  readonly rpcPort = 19358;
  readonly relayPort = 8787;
  readonly captureFile: string;

  containerId = '';
  relayContainerId = '';
  networkDockerId = '';
  network: WorkerNetworkIdentity | null = null;
  version: WorkerVersionInfo | null = null;
  latestLedger = 0;
  startedAt = '';
  teardown: TeardownEvidence | null = null;
  private nextRequestId = 1;
  private stopped = false;

  private constructor(private readonly options: ForkWorkerOptions) {
    this.sessionId = options.sessionId;
    this.id = options.id;
    const slug = `${options.sessionId}-${options.id}`
      .toLowerCase()
      .replace(/[^a-z0-9_.-]/g, '-')
      .slice(0, 48);
    this.workerName = `sorobox-worker-${slug}`;
    this.relayName = `sorobox-relay-${slug}`;
    this.networkName = `sorobox-net-${slug}`;
    if (!options.readSocket && !options.egressNetwork) this.managedEgress = `sorobox-egress-${slug}`;
    this.runDir = resolve(
      options.rootDir,
      options.runRoot ?? (options.playground ? 'artifacts/playground/runs' : 'artifacts/checkpoint1/runs'),
      options.sessionId,
    );
    this.auditDir = resolve(this.runDir, `worker-${options.id}`);
    mkdirSync(this.auditDir, { recursive: true, mode: 0o775 });
    this.captureFile = resolve(this.auditDir, 'capture.jsonl');
  }

  static async start(options: ForkWorkerOptions): Promise<ForkWorker> {
    const worker = new ForkWorker(options);
    try {
      await worker.bootstrap();
      return worker;
    } catch (error) {
      const logs = await worker.logs().catch(() => undefined);
      await worker.stop();
      const timeout = !options.readSocket && logs?.includes('"cause":"UND_ERR_CONNECT_TIMEOUT"');
      const reason = timeout
        ? 'Docker read relay timed out connecting to the RPC. Check Docker networking and VPN settings.' +
          (options.egressNetwork ? ' Unset SOROBOX_EGRESS_NETWORK to use the managed bridge.' : '')
        : (error as Error).message;
      throw new WorkerStartupError(
        `worker ${options.id} failed to start: ${reason}`,
        options.id,
        { cause: (error as Error).message, logs },
      );
    }
  }

  private labels(): string[] {
    return [
      '--label',
      'sorobox.managed=true',
      '--label',
      `sorobox.owner=${hostname()}/${process.pid}`,
      '--label',
      `sorobox.checkout=${resolve('.')}`,
      '--label',
      `sorobox.session=${this.sessionId}`,
      '--label',
      `sorobox.worker=${this.id}`,
      '--label',
      this.options.playground ? 'sorobox.checkpoint=2' : 'sorobox.checkpoint=1',
    ];
  }

  private async bootstrap(): Promise<void> {
    this.startedAt = new Date().toISOString();
    const { readSocket, upstreamUrl } = this.options;
    const destination = readSocket
      ? [
          '--mount',
          `type=bind,src=${daemonPath(readSocket)},dst=/opt/rpc.sock,readonly`,
          '-e',
          'SOROBOX_READ_SOCKET=/opt/rpc.sock',
        ]
      : ['-e', 'SOROBOX_UPSTREAM=' + upstreamUrl];

    await docker(['network', 'create', '--internal', ...this.labels(), this.networkName]);

    await docker([
      'run',
      '-d',
      '--name',
      this.relayName,
      ...this.labels(),
      '--network',
      this.networkName,
      '--user',
      '1000:1000',
      '--read-only',
      '--tmpfs',
      '/tmp:rw,noexec,nosuid,size=16m',
      '--cap-drop',
      'ALL',
      '--security-opt',
      'no-new-privileges',
      '--pids-limit',
      '32',
      '--memory',
      '128m',
      '--memory-swap',
      '128m',
      '--cpus',
      '0.5',
      '-v',
      `${daemonPath(this.options.relayScript)}:/opt/relay-server.js:ro`,
      '-v',
      `${daemonPath(this.auditDir)}:/audit:rw`,
      '-e',
      `SOROBOX_RELAY_PORT=${this.relayPort}`,
      ...destination,
      ...(this.options.capture && !readSocket
        ? ['-e', 'SOROBOX_RELAY_CAPTURE=/audit/capture.jsonl']
        : []),
      ...(Array.isArray(this.options.faultRules) && this.options.faultRules.length
        ? ['-e', 'SOROBOX_RELAY_FAULT_RULES=' + JSON.stringify(this.options.faultRules)]
        : []),
      '-e',
      'SOROBOX_AUDIT=/audit/relay.jsonl',
      '--entrypoint',
      'node',
      this.options.relayImage,
      '/opt/relay-server.js',
    ]);

    if (this.managedEgress) {
      // A 1500-byte bridge can stall TLS over VPNs that drop large packets.
      // Limit MTU only on the relay's outbound link, never on a shared bridge.
      await docker([
        'network', 'create', '--driver', 'bridge',
        '--opt', 'com.docker.network.driver.mtu=1280',
        ...this.labels(), this.managedEgress,
      ]);
    }
    const egress = this.managedEgress ?? this.options.egressNetwork;
    if (!readSocket && egress) await docker(['network', 'connect', egress, this.relayName]);
    await this.waitForRelay();

    const workerUpstream =
      this.options.workerUpstreamOverride ?? `http://${this.relayName}:${this.relayPort}`;

    await docker([
      'run',
      '-d',
      '--name',
      this.workerName,
      ...this.labels(),
      '--network',
      this.networkName,
      '--user',
      '65534:65534',
      '--read-only',
      '--tmpfs',
      '/tmp:rw,nosuid,nodev,size=32m',
      '--cap-drop',
      'ALL',
      '--security-opt',
      'no-new-privileges',
      '--pids-limit',
      '64',
      '--memory',
      '512m',
      '--memory-swap',
      '512m',
      '--cpus',
      '1',
      '--stop-timeout',
      '5',
      '-v',
      `${daemonPath(this.options.forkBinary)}:/opt/soroban-fork:ro`,
      '-v',
      `${daemonPath(this.options.workerRpcScript)}:/opt/worker-rpc.sh:ro`,
      '-v',
      `${daemonPath(this.options.rawHttpScript)}:/opt/raw-http.sh:ro`,
      '-e',
      'RUST_LOG=soroban_fork=info',
      ...(this.options.signed ? ['-e', 'SOROBOX_SIGNED=1'] : []),
      ...(this.options.signerPolicy ? ['-e', 'SOROBOX_SIGNER_POLICY=' + JSON.stringify(this.options.signerPolicy)] : []),
      ...(this.options.cosigner ? ['-e', 'SOROBOX_COSIGNER=' + this.options.cosigner] : []),
      ...(this.options.exactHeight ? ['-e', 'SOROBOX_EXACT_HEIGHT=1'] : []),
      '--entrypoint',
      '/opt/soroban-fork',
      this.options.workerImage,
      'serve',
      '--rpc',
      workerUpstream,
      '--listen',
      `127.0.0.1:${this.rpcPort}`,
      '--accounts',
      '0',
    ]);

    this.containerId = await dockerContainerId(this.workerName);
    this.relayContainerId = await dockerContainerId(this.relayName);
    this.networkDockerId = (
      await docker(['network', 'inspect', this.networkName, '--format', '{{.Id}}'])
    ).stdout.trim();

    await this.waitForWorker();
    const network = await this.call<WorkerNetworkIdentity>('getNetwork');
    const version = await this.call<WorkerVersionInfo>('getVersionInfo');
    const ledger = await this.call<{ sequence: number; protocolVersion: number }>('getLatestLedger');

    if (network.passphrase !== this.options.expectedNetworkPassphrase) {
      throw new Error(
        `worker network passphrase mismatch: expected ${this.options.expectedNetworkPassphrase}, got ${network.passphrase}`,
      );
    }
    if (version.protocolVersion !== this.options.expectedProtocol) {
      throw new Error(
        `worker effective protocol mismatch: expected ${this.options.expectedProtocol}, got ${version.protocolVersion}`,
      );
    }
    if (network.protocolVersion !== version.protocolVersion) {
      throw new Error(
        `worker protocol disagreement: getNetwork=${network.protocolVersion}, getVersionInfo=${version.protocolVersion}`,
      );
    }

    this.network = network;
    this.version = version;
    this.latestLedger = ledger.sequence;
  }

  private async waitForRelay(): Promise<void> {
    const deadline = Date.now() + this.options.startupTimeoutMs;
    const script =
      "fetch('http://127.0.0.1:8787/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))";
    while (Date.now() < deadline) {
      const result = await docker(['exec', this.relayName, 'node', '-e', script], {
        allowFailure: true,
        timeoutMs: 5_000,
      });
      if (result.exitCode === 0) return;
      await sleep(200);
    }
    throw new Error('read relay did not become healthy within startup timeout');
  }

  private async waitForWorker(): Promise<void> {
    const deadline = Date.now() + this.options.startupTimeoutMs;
    let lastError = 'no attempt made';
    while (Date.now() < deadline) {
      const running = await docker(['inspect', this.workerName, '--format', '{{.State.Running}}'], {
        allowFailure: true,
        timeoutMs: 5_000,
      });
      if (running.exitCode !== 0 || running.stdout.trim() !== 'true') {
        lastError = 'worker container exited during startup';
        break;
      }
      try {
        const health = await this.call<{ status: string }>('getHealth', {}, { timeoutMs: 5_000 });
        if (health.status === 'healthy') return;
        lastError = `unexpected health response: ${JSON.stringify(health)}`;
      } catch (error) {
        lastError = (error as Error).message;
      }
      await sleep(250);
    }
    throw new Error(`worker did not become healthy: ${lastError}`);
  }

  async call<T = unknown>(
    method: string,
    params: Record<string, unknown> = {},
    options: { timeoutMs?: number } = {},
  ): Promise<T> {
    if (this.stopped) throw new Error(`worker ${this.id} is stopped`);
    const payload = JSON.stringify({
      jsonrpc: '2.0',
      id: this.nextRequestId++,
      method,
      params,
    });
    const result = await docker(
      ['exec', '-i', '-e', `RPC_PORT=${this.rpcPort}`, this.workerName, '/bin/bash', '/opt/worker-rpc.sh'],
      {
        input: payload,
        timeoutMs: options.timeoutMs ?? this.options.callTimeoutMs,
        maxOutputBytes: 32 * 1024 * 1024,
      },
    );
    return this.decodeWorkerResponse<T>(result.stdout);
  }

  private decodeWorkerResponse<T>(raw: string): T {
    const parsed = parseHttpResponse(raw);
    if (parsed.status !== 200) {
      throw new RpcError(`worker HTTP ${parsed.status}: ${parsed.body.slice(0, 400)}`, undefined, {
        status: parsed.status,
        body: parsed.body,
      });
    }
    try {
      return decodeJsonRpc<T>(parsed.body);
    } catch (error) {
      if (error instanceof RpcError) throw error;
      throw new RpcError(
        `worker returned invalid JSON: ${(error as Error).message}`,
        undefined,
        parsed.body.slice(0, 400),
      );
    }
  }

  /** Fixed-destination raw HTTP request from inside the worker network namespace. */
  async rawPost(host: string, port: number, body: string): Promise<ParsedHttpResponse> {
    if (!/^[a-zA-Z0-9_.-]+$/.test(host) || !Number.isInteger(port)) {
      throw new Error('invalid raw HTTP target');
    }
    const result = await docker(
      [
        'exec',
        '-i',
        '-e',
        `TARGET_HOST=${host}`,
        '-e',
        `TARGET_PORT=${port}`,
        this.workerName,
        '/bin/bash',
        '/opt/raw-http.sh',
      ],
      { input: body, timeoutMs: this.options.callTimeoutMs },
    );
    return parseHttpResponse(result.stdout);
  }

  async relayPost(body: string): Promise<ParsedHttpResponse> {
    return this.rawPost(this.relayName, this.relayPort, body);
  }

  async directTcpProbe(
    host: string,
    port: number,
  ): Promise<{
    reachable: boolean;
    exitCode: number | null;
    stderr: string;
  }> {
    if (!/^[0-9a-fA-F.:]+$/.test(host) || !Number.isInteger(port)) {
      throw new Error('invalid direct TCP target');
    }
    const command = `timeout 3 bash -c 'exec 3<>/dev/tcp/${host}/${port}'`;
    const result = await docker(['exec', this.workerName, '/bin/bash', '-c', command], {
      allowFailure: true,
      timeoutMs: 10_000,
    });
    return {
      reachable: result.exitCode === 0,
      exitCode: result.exitCode,
      stderr: result.stderr.trim(),
    };
  }

  async ports(): Promise<string> {
    return dockerPorts(this.workerName);
  }

  async logs(tail = 80): Promise<string> {
    const worker = await dockerLogs(this.workerName, tail).catch(() => '');
    const relay = await dockerLogs(this.relayName, tail).catch(() => '');
    return [`--- worker ${this.workerName} ---`, worker, `--- relay ${this.relayName} ---`, relay].join('\n');
  }

  async stop(): Promise<TeardownEvidence> {
    if (this.teardown) return this.teardown;
    const errors: string[] = [];
    for (const [kind, name] of [
      ['container', this.workerName],
      ['container', this.relayName],
      ['network', this.networkName],
      ['network', this.managedEgress],
    ] as const) {
      if (!name) continue;
      try {
        const resource = await dockerInspectJson(kind, name);
        if (!resource) continue;
        const config = (kind === 'container' ? resource.Config : resource) as {
          Labels?: Record<string, string>;
        };
        const labels = config?.Labels;
        const id = resource.Id;
        if (
          labels?.['sorobox.managed'] !== 'true' ||
          labels['sorobox.session'] !== this.sessionId ||
          labels['sorobox.worker'] !== this.id ||
          labels['sorobox.checkpoint'] !== (this.options.playground ? '2' : '1') ||
          typeof id !== 'string' ||
          !/^[a-f0-9]{64}$/.test(id)
        ) {
          errors.push(`Refused to remove unowned ${kind} ${name}`);
          continue;
        }
        await docker(kind === 'container' ? ['rm', '-f', id] : ['network', 'rm', id], { timeoutMs: 20_000 });
      } catch {
        errors.push(`Could not verify or remove ${kind} ${name}`);
      }
    }

    const workerRemoved = !(await dockerExists('container', this.workerName));
    const relayRemoved = !(await dockerExists('container', this.relayName));
    const networkRemoved = !(await dockerExists('network', this.networkName)) &&
      (!this.managedEgress || !(await dockerExists('network', this.managedEgress)));
    this.stopped = true;
    this.teardown = { workerRemoved, relayRemoved, networkRemoved, errors };
    return this.teardown;
  }
}
