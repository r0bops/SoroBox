import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PlaygroundError } from './playground-errors.js';
import { normalizeContractSpec, type NormalizedContractSpec } from './playground-spec.js';
import {
  PLAYGROUND_BACKEND_PROTOCOL,
  PLAYGROUND_MAX_BYTES,
  type PlaygroundCompatibility,
} from './playground-types.js';

const activeTempDirs = new Set<string>();
let exitHookInstalled = false;

function installExitHook(): void {
  if (exitHookInstalled) return;
  exitHookInstalled = true;
  process.once('exit', () => {
    for (const directory of activeTempDirs) {
      try {
        rmSync(directory, { recursive: true, force: true });
      } catch {
        // Best effort on process exit; request paths clean up in finally.
      }
    }
    activeTempDirs.clear();
  });
}

export interface InspectOptions {
  stellarBin?: string;
  tempRoot?: string;
  timeoutMs?: number;
  maxBuffer?: number;
  backendCeiling?: number;
  allowInspectionOnly?: boolean;
}

export interface WasmInspection {
  sha256: string;
  sizeBytes: number;
  requiredProtocol: number;
  preRelease: number;
  backendCeiling: number;
  compatibility: PlaygroundCompatibility;
  spec: NormalizedContractSpec;
  inspectionOnly?: boolean;
}

interface ExecError extends Error {
  code?: string | number;
  killed?: boolean;
  signal?: string;
  stderr?: string;
}

function invalid(message: string): PlaygroundError {
  return new PlaygroundError(
    'INVALID_ARTIFACT',
    422,
    message,
    'Upload a valid compiled Soroban WASM contract with Protocol 25 metadata and interface spec.',
  );
}

function runCommand(
  bin: string,
  args: string[],
  timeoutMs: number,
  maxBuffer: number,
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(
      bin,
      args,
      { encoding: 'utf8', timeout: timeoutMs, killSignal: 'SIGKILL', maxBuffer, windowsHide: true,
        env: { PATH: process.env.PATH, HOME: process.env.HOME, LANG: 'C.UTF-8', NO_COLOR: '1' } },
      (error, stdout, stderr) => {
        if (error) {
          const failure = error as ExecError;
          failure.stderr = stderr;
          reject(failure);
          return;
        }
        resolve({ stdout, stderr });
      },
    );
  });
}

function mapCommandError(error: unknown, stage: 'env-meta' | 'interface'): PlaygroundError {
  if (error instanceof PlaygroundError) return error;
  const failure = error as ExecError;
  const code = typeof failure.code === 'string' ? failure.code : '';
  const stderr = failure.stderr ?? '';
  if (code === 'ENOENT') {
    return new PlaygroundError(
      'PLAYGROUND_UNAVAILABLE',
      503,
      'The local Stellar CLI is not available on the server.',
      'Install Stellar CLI 26.1.0 on the server, then restart the playground and retry.',
    );
  }
  if (failure.killed || code === 'ETIMEDOUT' || /timed out/i.test(failure.message)) {
    return new PlaygroundError(
      'INVALID_ARTIFACT',
      422,
      'Contract inspection timed out before completing.',
      'Use a smaller valid compiled WASM and retry.',
    );
  }
  if (code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' || code === 'ENOBUFS') {
    return invalid('Contract metadata or interface output was too large to inspect.');
  }
  if (/no meta present/i.test(stderr)) {
    return invalid('Contract is missing Soroban interface version metadata.');
  }
  if (/no interface present/i.test(stderr)) {
    return invalid('Contract is missing a Soroban interface spec.');
  }
  if (/magic header|bad magic|unexpected end|failed to parse|invalid wasm/i.test(stderr)) {
    return invalid('File is not a valid compiled WASM contract.');
  }
  return invalid(
    stage === 'env-meta'
      ? 'Contract Soroban interface version metadata is malformed or could not be inspected.'
      : 'Contract Soroban interface spec is malformed or could not be inspected.',
  );
}

function parseEnvMeta(raw: string): { protocol: number; preRelease: number } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw invalid('Contract Soroban interface version metadata is malformed.');
  }
  if (!Array.isArray(parsed)) throw invalid('Contract Soroban interface version metadata is malformed.');
  const versions: Array<{ protocol: number; preRelease: number }> = [];
  for (const entry of parsed) {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
      throw invalid('Contract Soroban interface version metadata is malformed.');
    }
    const value = (entry as Record<string, unknown>).sc_env_meta_kind_interface_version;
    if (value === undefined) continue;
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      throw invalid('Contract Soroban interface version metadata is malformed.');
    }
    const { protocol, pre_release } = value as Record<string, unknown>;
    if (
      typeof protocol !== 'number' ||
      !Number.isInteger(protocol) ||
      protocol < 0 ||
      protocol > 0xffffffff ||
      (pre_release !== undefined &&
        (typeof pre_release !== 'number' || !Number.isInteger(pre_release) || pre_release < 0))
    ) {
      throw invalid('Contract Soroban interface version metadata is malformed.');
    }
    versions.push({ protocol, preRelease: pre_release ?? 0 });
  }
  if (versions.length === 0) throw invalid('Contract is missing Soroban interface version metadata.');
  if (
    versions.some(
      (entry) =>
        entry.protocol !== versions[0]!.protocol || entry.preRelease !== versions[0]!.preRelease,
    )
  ) {
    throw invalid('Contract has conflicting Soroban interface version metadata.');
  }
  return versions[0]!;
}

// Node exposes WebAssembly without the DOM lib. Validate without instantiating.
export function validModule(bytes: Buffer) {
  const { WebAssembly } = globalThis as unknown as { WebAssembly: { validate(data: Buffer): boolean } };
  return WebAssembly.validate(bytes);
}

export async function inspectWasmBytes(
  bytes: Buffer,
  options: InspectOptions = {},
): Promise<WasmInspection> {
  if (bytes.length === 0) throw invalid('Contract file is empty.');
  if (bytes.length > PLAYGROUND_MAX_BYTES) {
    throw new PlaygroundError(
      'ARTIFACT_TOO_LARGE',
      413,
      `The artifact exceeds the ${PLAYGROUND_MAX_BYTES}-byte (1 MiB) limit.`,
      'Compile a smaller contract or reduce the uploaded WASM to 1 MiB or less.',
      { maxBytes: PLAYGROUND_MAX_BYTES, receivedBytes: bytes.length },
    );
  }

  if (!validModule(bytes)) throw invalid('File is not a valid compiled WASM module.');
  installExitHook();
  const stellarBin = options.stellarBin ?? process.env.SOROBOX_STELLAR_BIN ?? 'stellar';
  const tempRoot = options.tempRoot ?? process.env.SOROBOX_PLAYGROUND_TMP ?? tmpdir();
  const timeoutMs = options.timeoutMs ?? 10_000;
  const maxBuffer = options.maxBuffer ?? 2 * 1024 * 1024;
  const backendCeiling = options.backendCeiling ?? PLAYGROUND_BACKEND_PROTOCOL;
  const sha256 = createHash('sha256').update(bytes).digest('hex');

  await mkdir(tempRoot, { recursive: true });
  const directory = await mkdtemp(join(tempRoot, 'sorobox-playground-'));
  activeTempDirs.add(directory);
  const wasmPath = join(directory, 'artifact.wasm');
  try {
    await writeFile(wasmPath, bytes, { mode: 0o600 });

    let envMetaStdout = '';
    try {
      envMetaStdout = (
        await runCommand(
          stellarBin,
          ['contract', 'info', 'env-meta', '--wasm', wasmPath, '--output', 'json'],
          timeoutMs,
          maxBuffer,
        )
      ).stdout;
    } catch (error) {
      throw mapCommandError(error, 'env-meta');
    }
    const metadata = parseEnvMeta(envMetaStdout);

    const inspectionOnly = metadata.protocol > backendCeiling;
    if (inspectionOnly && !options.allowInspectionOnly) {
      throw new PlaygroundError(
        'UNSUPPORTED_PROTOCOL',
        422,
        `Contract requires Soroban Protocol ${metadata.protocol}, but this playground supports Protocol ${backendCeiling}.`,
        `Rebuild with soroban-sdk 25.3.2 for Protocol ${backendCeiling}, or use a separately qualified newer backend.`,
        { requiredProtocol: metadata.protocol, backendProtocol: backendCeiling },
      );
    }

    let interfaceStdout = '';
    try {
      interfaceStdout = (
        await runCommand(
          stellarBin,
          ['contract', 'info', 'interface', '--wasm', wasmPath, '--output', 'json'],
          timeoutMs,
          maxBuffer,
        )
      ).stdout;
    } catch (error) {
      throw mapCommandError(error, 'interface');
    }

    let rawInterface: unknown;
    try {
      rawInterface = JSON.parse(interfaceStdout);
    } catch {
      throw invalid('Contract Soroban interface spec is malformed.');
    }
    const spec = normalizeContractSpec(rawInterface, { requiredProtocol: metadata.protocol });

    return {
      sha256,
      sizeBytes: bytes.length,
      requiredProtocol: metadata.protocol,
      preRelease: metadata.preRelease,
      backendCeiling,
      compatibility: inspectionOnly ? 'inspection_only' : 'compatible',
      spec,
      ...(inspectionOnly ? { inspectionOnly: true } : {}),
    };
  } finally {
    activeTempDirs.delete(directory);
    await rm(directory, { recursive: true, force: true });
  }
}
