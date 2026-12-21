import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { summarizeReadiness, type ReadinessCheck, type ReadinessSummary } from './onboarding.js';
import { DEFAULT_PUBLIC_RPC } from './public-rpc.js';

export interface ReadinessProbeOptions {
  rootDir?: string;
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  probeCommands?: boolean;
}

function commandAvailable(command: string, args: string[], env: NodeJS.ProcessEnv): { ok: boolean; detail: string } {
  try {
    const result = spawnSync(command, args, {
      encoding: 'utf8',
      timeout: 4000,
      env: { PATH: env.PATH, HOME: env.HOME, LANG: 'C.UTF-8', NO_COLOR: '1' },
      windowsHide: true,
    });
    if (result.error) return { ok: false, detail: result.error.message };
    if (result.status !== 0)
      return { ok: false, detail: (result.stderr || result.stdout || `exit ${result.status}`).trim().slice(0, 200) };
    return { ok: true, detail: (result.stdout || '').trim().split('\n')[0]?.slice(0, 120) ?? 'available' };
  } catch (error) {
    return { ok: false, detail: error instanceof Error ? error.message : 'not available' };
  }
}

/** Server-side readiness check. Never installs or changes host state. */
export function checkReadiness(options: ReadinessProbeOptions = {}): ReadinessSummary & {
  network: { rpcUrl: string; name: string };
  platform: string;
} {
  const root = options.rootDir ?? process.cwd();
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const forkBinary = resolve(
    root,
    env.SOROBOX_PLAYGROUND_FORK_BIN ?? '.cache/fork30/target/debug/soroban-fork',
  );
  const checks: ReadinessCheck[] = [];
  checks.push({
    id: 'api',
    label: 'Local API',
    ready: true,
    required: true,
    detail: 'Loopback API is responding.',
  });
  const workerPresent = platform !== 'win32' && existsSync(forkBinary);
  checks.push({
    id: 'worker',
    label: 'Pinned private worker binary',
    ready: workerPresent,
    required: true,
    detail: workerPresent
      ? `Found ${forkBinary}`
      : platform === 'win32' ? 'Private workers require a Linux backend in WSL2.'
        : 'Pinned Fork 0.9.5 worker binary is missing from this checkout.',
    repair: {
      linux: 'Run npm run setup to build the pinned Soroban Fork worker.',
      macos: 'Run npm run setup inside the supported Linux environment or use Docker.',
      windows: 'Use WSL2 with the pinned Linux worker or run npm run setup in the supported Linux environment.',
    },
  });
  const stellarBin = env.SOROBOX_STELLAR_BIN ?? 'stellar';
  const stellar = options.probeCommands === false
    ? { ok: true, detail: 'Probe skipped' }
    : commandAvailable(stellarBin, ['--version'], env);
  checks.push({
    id: 'tool',
    label: 'Stellar CLI',
    ready: stellar.ok,
    required: true,
    detail: stellar.ok
      ? `Stellar CLI: ${stellar.detail}`
      : `Stellar CLI unavailable (${stellar.detail}).`,
    repair: {
      linux: 'Install Stellar CLI 26.1.0 and ensure `stellar` is on PATH.',
      macos: 'Install Stellar CLI 26.1.0 and ensure `stellar` is on PATH.',
      windows: 'Install Stellar CLI 26.1.0 inside WSL2 and ensure `stellar` is on PATH.',
    },
  });
  const docker = options.probeCommands === false
    ? { ok: true, detail: 'Probe skipped' }
    : commandAvailable('docker', ['version', '--format', '{{.Server.Version}}'], env);
  checks.push({
    id: 'docker',
    label: 'Docker engine',
    ready: docker.ok,
    required: true,
    detail: docker.ok ? `Docker server ${docker.detail}` : `Docker unavailable (${docker.detail}).`,
    repair: {
      linux: 'Start the Docker engine and confirm your user can run `docker version`.',
      macos: 'Start Docker Desktop and confirm `docker version` succeeds.',
      windows: 'Start Docker Desktop with WSL2 integration and confirm `docker version` works inside the distro.',
    },
  });
  return {
    ...summarizeReadiness(checks),
    network: { rpcUrl: DEFAULT_PUBLIC_RPC, name: 'Stellar testnet' },
    platform,
  };
}
