import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { basename } from 'node:path';
import { ArtifactCompatibilityError } from './errors.js';

export const MAX_ARTIFACT_BYTES = 1024 * 1024;

export interface ArtifactInfo {
  path: string;
  fileName: string;
  sha256: string;
  bytes: number;
  protocol: number | null;
  preRelease: number | null;
  envMetaRaw: string;
}

export function inspectArtifact(path: string): ArtifactInfo {
  const stat = statSync(path);
  if (stat.size > MAX_ARTIFACT_BYTES) {
    throw new Error(`artifact exceeds ${MAX_ARTIFACT_BYTES} byte limit: ${stat.size}`);
  }
  const wasm = readFileSync(path);
  if (wasm.length < 8 || wasm.readUInt32BE(0) !== 0x0061736d) {
    throw new Error(`artifact is not a WASM module: ${path}`);
  }
  const sha256 = createHash('sha256').update(wasm).digest('hex');

  let envMetaRaw = '';
  try {
    envMetaRaw = execFileSync(
      'stellar',
      ['contract', 'info', 'env-meta', '--wasm', path, '--output', 'json'],
      { encoding: 'utf8', timeout: 20_000, maxBuffer: 1024 * 1024 },
    ).trim();
  } catch (error) {
    throw new Error(
      `could not read Soroban env-meta from ${basename(path)}: ${(error as Error).message}`,
    );
  }

  let entries: Array<Record<string, unknown>> = [];
  try {
    entries = JSON.parse(envMetaRaw) as Array<Record<string, unknown>>;
  } catch {
    throw new Error(`stellar returned invalid env-meta JSON for ${basename(path)}`);
  }
  const entry = entries[0]?.sc_env_meta_kind_interface_version as
    | { protocol?: number; pre_release?: number }
    | undefined;
  if (!entry || typeof entry.protocol !== 'number') {
    throw new Error(
      `artifact ${basename(path)} has no Soroban interface-version metadata; refusing to execute it`,
    );
  }

  return {
    path,
    fileName: basename(path),
    sha256,
    bytes: wasm.length,
    protocol: entry.protocol,
    preRelease: entry.pre_release ?? 0,
    envMetaRaw,
  };
}

export function assertCompatible(
  artifact: ArtifactInfo,
  backendProtocol: number,
  backendLabel: string,
): void {
  if (artifact.protocol === null) {
    throw new ArtifactCompatibilityError(
      `Artifact ${artifact.fileName} has no declared Soroban protocol.`,
      0,
      backendProtocol,
      artifact.sha256,
    );
  }
  if (artifact.protocol > backendProtocol) {
    throw new ArtifactCompatibilityError(
      `Artifact ${artifact.fileName} requires Soroban protocol ${artifact.protocol}, ` +
        `but ${backendLabel} supports protocol ${backendProtocol}. ` +
        `Upload rejected before execution. Rebuild with soroban-sdk 25.3.2 for this backend, ` +
        `or select a separately qualified newer backend.`,
      artifact.protocol,
      backendProtocol,
      artifact.sha256,
    );
  }
}
