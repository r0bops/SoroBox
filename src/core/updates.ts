import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createHash, generateKeyPairSync, sign as cryptoSign, verify as cryptoVerify } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { PlaygroundError } from './playground-errors.js';

export const UPDATE_FORMAT = 'sorobox-update' as const;
export const UPDATE_VERSION = 1 as const;

export interface UpdateManifest {
  format: typeof UPDATE_FORMAT;
  version: typeof UPDATE_VERSION;
  channel: 'beta' | 'stable';
  releaseVersion: string;
  platform: 'linux' | 'win32';
  arch: 'x64' | 'arm64';
  artifact: { fileName: string; size: number; sha256: string };
  backend: { minimumVersion: string; maxProtocol: number; supportedNode: string };
  publishedAt: string;
  notes: string;
  signature: { algorithm: 'ed25519'; keyId: string; signature: string };
}

export interface TrustedUpdateKey {
  keyId: string;
  publicKeyPem: string;
  testRoot?: boolean;
}

export interface UpdateVerifyOptions {
  trustedKeys: Record<string, string>;
  currentVersion: string;
  currentBackendVersion?: string;
  supportedProtocol?: number;
  currentPlatform: NodeJS.Platform | string;
  currentArch: string;
  channel: 'beta' | 'stable';
  /** Isolated tests may opt into keys whose ID starts with test-. Production rejects them. */
  allowTestTrustRoots?: boolean;
}

export interface VerifiedUpdate {
  manifest: UpdateManifest;
  canonicalPayload: string;
  keyId: string;
}

function fail(code: string, message: string, next: string): never {
  throw new PlaygroundError(code, 422, message, next);
}

function sha256(bytes: Buffer | string) {
  return createHash('sha256').update(bytes).digest('hex');
}

export function canonicalUpdatePayload(manifest: Omit<UpdateManifest, 'signature'> | UpdateManifest): string {
  const source = manifest as Record<string, unknown>;
  const body = { ...source };
  delete body.signature;
  const stable = (value: unknown): string => {
    if (value === null || typeof value !== 'object') return JSON.stringify(value);
    if (Array.isArray(value)) return '[' + value.map(stable).join(',') + ']';
    return (
      '{' +
      Object.entries(value as Record<string, unknown>)
        .filter(([, item]) => item !== undefined)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([key, item]) => JSON.stringify(key) + ':' + stable(item))
        .join(',') +
      '}'
    );
  };
  return stable(body);
}

function parseSemver(value: unknown, label: string): [number, number, number] {
  if (typeof value !== 'string') fail('INVALID_UPDATE', `${label} must be a semantic version.`, 'Rebuild the update metadata.');
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(value);
  if (!match) fail('INVALID_UPDATE', `${label} must be MAJOR.MINOR.PATCH without suffixes.`, 'Use a canonical semantic version.');
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}
function compareSemver(a: [number, number, number], b: [number, number, number]) {
  for (let index = 0; index < 3; index++) if (a[index] !== b[index]) return a[index]! - b[index]!;
  return 0;
}

export function generateDisposableSigningKey(keyId = 'test-release-key') {
  if (!keyId.startsWith('test-'))
    fail('TEST_KEY_REQUIRED', 'Disposable keys are for isolated tests only and must use a test- key ID.', 'Generate production keys outside the repository and protect them separately.');
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  return {
    keyId,
    publicKeyPem: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  };
}

export function signUpdateManifest(
  manifest: Omit<UpdateManifest, 'signature'>,
  privateKeyPem: string,
  keyId: string,
): UpdateManifest {
  if (!keyId || keyId.length > 64 || !/^[a-zA-Z0-9._-]+$/.test(keyId))
    fail('INVALID_SIGNING_KEY', 'Signing key ID is invalid.', 'Use a bounded key identifier registered in the trust store.');
  const payload = canonicalUpdatePayload(manifest);
  const signature = cryptoSign(null, Buffer.from(payload), privateKeyPem).toString('base64');
  return { ...manifest, signature: { algorithm: 'ed25519', keyId, signature } };
}

export function verifyUpdateManifest(raw: unknown, options: UpdateVerifyOptions): VerifiedUpdate {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw))
    fail('INVALID_UPDATE', 'Update metadata must be a JSON object.', 'Fetch published signed metadata from the configured channel.');
  const manifest = raw as UpdateManifest;
  if (manifest.format !== UPDATE_FORMAT || manifest.version !== UPDATE_VERSION)
    fail('UNSUPPORTED_UPDATE_FORMAT', 'Unsupported update metadata format or version.', 'Use a SoroBox update manifest version 1.');
  if (!manifest.signature || manifest.signature.algorithm !== 'ed25519')
    fail('UNSIGNED_UPDATE', 'Update metadata is unsigned or uses an unsupported algorithm.', 'Reject unsigned builds and publish only signed metadata.');
  const keyId = manifest.signature.keyId;
  if (!keyId || keyId.length > 64 || !/^[a-zA-Z0-9._-]+$/.test(keyId))
    fail('INVALID_UPDATE', 'Signing key ID is invalid.', 'Reject metadata with unknown key IDs.');
  if (keyId.startsWith('test-') && options.allowTestTrustRoots !== true)
    fail('TEST_TRUST_ROOT_REJECTED', 'Production builds reject disposable test trust roots.', 'Sign release metadata with the production release key through the approved pipeline.');
  const publicKey = options.trustedKeys[keyId];
  if (!publicKey)
    fail('UNTRUSTED_SIGNING_KEY', `Update signing key "${keyId}" is not in the trusted key set.`, 'Keep only approved publisher keys in the release trust store.');
  const payload = canonicalUpdatePayload(manifest);
  let verified = false;
  try {
    verified = cryptoVerify(null, Buffer.from(payload), publicKey, Buffer.from(manifest.signature.signature, 'base64'));
  } catch {
    verified = false;
  }
  if (!verified)
    fail('TAMPERED_UPDATE', 'Update metadata signature verification failed.', 'Reject tampered metadata and report the publisher key.');
  if (manifest.channel !== 'beta' && manifest.channel !== 'stable')
    fail('INVALID_UPDATE', 'Update channel must be beta or stable.', 'Use the selected release channel.');
  if (manifest.channel !== options.channel)
    fail(
      'WRONG_CHANNEL',
      `Update is on the ${manifest.channel} channel but the installation is on ${options.channel}.`,
      'Switch channels explicitly before accepting metadata from another channel.',
    );
  if (manifest.platform !== options.currentPlatform || manifest.arch !== options.currentArch)
    fail(
      'WRONG_PLATFORM',
      `Update targets ${manifest.platform}/${manifest.arch}; this installation is ${String(options.currentPlatform)}/${options.currentArch}.`,
      'Download the artifact matching this platform and architecture.',
    );
  const current = parseSemver(options.currentVersion, 'Current version');
  const next = parseSemver(manifest.releaseVersion, 'Update version');
  if (compareSemver(next, current) <= 0)
    fail(
      'STALE_UPDATE',
      `Update version ${manifest.releaseVersion} is not newer than installed ${options.currentVersion}.`,
      'Reject stale metadata and refresh the channel index.',
    );
  if (!manifest.artifact || typeof manifest.artifact.fileName !== 'string' || !manifest.artifact.fileName ||
      /[/\\]|\.\./.test(manifest.artifact.fileName) || manifest.artifact.fileName.length > 160)
    fail('INVALID_UPDATE', 'Update artifact file name is unsafe or missing.', 'Publish a bounded file name without directories.');
  if (!/^[a-f0-9]{64}$/.test(manifest.artifact.sha256) || !Number.isSafeInteger(manifest.artifact.size) || manifest.artifact.size <= 0 || manifest.artifact.size > 512 * 1024 * 1024)
    fail('INVALID_UPDATE', 'Update artifact digest or size is invalid.', 'Restamp the release artifact and metadata.');
  if (!manifest.backend || !manifest.backend.minimumVersion || !Number.isSafeInteger(manifest.backend.maxProtocol))
    fail('INVALID_UPDATE', 'Update backend compatibility metadata is incomplete.', 'Include minimum backend version and maximum host protocol.');
  if (options.currentBackendVersion) {
    const min = parseSemver(manifest.backend.minimumVersion, 'Minimum backend version');
    const have = parseSemver(options.currentBackendVersion, 'Backend version');
    if (compareSemver(have, min) < 0)
      fail(
        'INCOMPATIBLE_BACKEND',
        `Update requires backend ${manifest.backend.minimumVersion}; installed backend is ${options.currentBackendVersion}.`,
        'Upgrade the matching backend package before activating the renderer update.',
      );
  }
  if (options.supportedProtocol !== undefined && manifest.backend.maxProtocol < options.supportedProtocol)
    fail(
      'INCOMPATIBLE_PROTOCOL',
      `Update supports protocol ${manifest.backend.maxProtocol}; installed backend uses protocol ${options.supportedProtocol}.`,
      'Use an update compatible with the installed backend protocol.',
    );
  parseSemver(manifest.releaseVersion, 'releaseVersion');
  return { manifest, canonicalPayload: payload, keyId };
}

export function verifyUpdateArtifact(manifest: UpdateManifest, bytes: Buffer) {
  if (bytes.length !== manifest.artifact.size)
    fail('ARTIFACT_SIZE_MISMATCH', `Update artifact size ${bytes.length} does not match manifest size ${manifest.artifact.size}.`, 'Reject the download and retry from the configured channel.');
  if (sha256(bytes) !== manifest.artifact.sha256)
    fail('ARTIFACT_DIGEST_MISMATCH', 'Update artifact digest does not match the signed manifest.', 'Reject the tampered artifact; never install it.');
  return true;
}

export function stageSignedUpdate(input: {
  metadata: unknown;
  artifactBytes: Buffer;
  stagingDirectory: string;
  options: UpdateVerifyOptions;
}) {
  const verified = verifyUpdateManifest(input.metadata, input.options);
  verifyUpdateArtifact(verified.manifest, input.artifactBytes);
  const staging = resolve(input.stagingDirectory);
  mkdirSync(staging, { recursive: true, mode: 0o700 });
  const artifactPath = join(staging, 'artifact.bin');
  const metadataPath = join(staging, 'update.json');
  const pendingArtifact = artifactPath + '.pending';
  writeFileSync(pendingArtifact, input.artifactBytes, { mode: 0o600 });
  renameSync(pendingArtifact, artifactPath);
  writeFileSync(
    metadataPath + '.pending',
    JSON.stringify({ manifest: verified.manifest, stagedAt: new Date().toISOString() }, null, 2),
    { mode: 0o600 },
  );
  renameSync(metadataPath + '.pending', metadataPath);
  return {
    stagingDirectory: staging,
    manifest: verified.manifest,
    state: 'staged' as const,
    installed: false,
    note: 'Staged only. Activation requires a separate explicit opt-in action and retains a rollback copy.',
  };
}

export function activateStagedUpdate(input: {
  stagingDirectory: string;
  installDirectory: string;
  stateFile: string;
  options: UpdateVerifyOptions;
}) {
  const staging = resolve(input.stagingDirectory);
  const metadataPath = join(staging, 'update.json');
  if (!existsSync(metadataPath)) fail('UPDATE_NOT_STAGED', 'No staged update metadata was found.', 'Stage and verify a signed update first.');
  const staged = JSON.parse(readFileSync(metadataPath, 'utf8')) as { manifest: UpdateManifest };
  const verified = verifyUpdateManifest(staged.manifest, input.options);
  const artifact = readFileSync(join(staging, 'artifact.bin'));
  verifyUpdateArtifact(verified.manifest, artifact);
  const install = resolve(input.installDirectory);
  mkdirSync(install, { recursive: true, mode: 0o700 });
  const backupDirectory = install + '.rollback-' + Date.now();
  let moved = false;
  if (existsSync(install)) {
    if (lstatSync(install).isSymbolicLink()) fail('INVALID_INSTALL', 'Install directory must not be a symlink.', 'Use a regular owned app directory.');
    renameSync(install, backupDirectory);
    moved = true;
  }
  try {
    mkdirSync(install, { recursive: true, mode: 0o700 });
    copyFileSync(join(staging, 'artifact.bin'), join(install, 'package.bin'));
    writeFileSync(join(install, 'version.json'), JSON.stringify({ version: verified.manifest.releaseVersion, channel: verified.manifest.channel, sha256: verified.manifest.artifact.sha256 }, null, 2), { mode: 0o600 });
    const previousState = existsSync(input.stateFile) ? JSON.parse(readFileSync(input.stateFile, 'utf8')) : {};
    writeFileSync(
      input.stateFile,
      JSON.stringify(
        {
          ...previousState,
          currentVersion: verified.manifest.releaseVersion,
          channel: verified.manifest.channel,
          previous: moved ? { directory: backupDirectory, version: previousState.currentVersion ?? null, at: new Date().toISOString() } : previousState.previous,
        },
        null,
        2,
      ),
      { mode: 0o600 },
    );
    return { activated: true, version: verified.manifest.releaseVersion, backupDirectory: moved ? backupDirectory : null };
  } catch (error) {
    rmSync(install, { recursive: true, force: true });
    if (moved && existsSync(backupDirectory)) renameSync(backupDirectory, install);
    throw error;
  }
}

export function rollbackActivatedUpdate(input: { installDirectory: string; stateFile: string }) {
  if (!existsSync(input.stateFile)) fail('NO_ROLLBACK', 'No update state file exists.', 'Rollback requires a previous activated version.');
  const state = JSON.parse(readFileSync(input.stateFile, 'utf8')) as {
    currentVersion?: string;
    previous?: { directory: string; version?: string | null; at?: string };
  };
  const previous = state.previous;
  if (!previous || !existsSync(previous.directory))
    fail('NO_ROLLBACK', 'No authorized previous version is retained for rollback.', 'Reinstall a signed compatible version explicitly.');
  // Validate the retained backup metadata if present before swapping it back.
  const backupFiles = existsSync(join(previous.directory, 'package.bin'));
  if (!backupFiles)
    fail('CORRUPT_ROLLBACK', 'Previous version backup is incomplete.', 'Keep the current install and restore from a validated data backup.');
  const install = resolve(input.installDirectory);
  const failed = install + '.failed-' + Date.now();
  if (existsSync(install)) renameSync(install, failed);
  try {
    renameSync(previous.directory, install);
  } catch (error) {
    if (existsSync(failed)) renameSync(failed, install);
    throw error;
  }
  rmSync(failed, { recursive: true, force: true });
  writeFileSync(
    input.stateFile,
    JSON.stringify(
      {
        currentVersion: previous.version ?? null,
        previous: null,
        rolledBackAt: new Date().toISOString(),
        rolledBackFrom: state.currentVersion ?? null,
      },
      null,
      2,
    ),
    { mode: 0o600 },
  );
  return { rolledBack: true, version: previous.version ?? null };
}

export function buildReleaseMetadata(input: {
  releaseVersion: string;
  channel: 'beta' | 'stable';
  platform: 'linux' | 'win32';
  arch: 'x64' | 'arm64';
  artifactPath: string;
  backendVersion: string;
  maxProtocol: number;
  notes: string;
}) {
  const artifact = readFileSync(input.artifactPath);
  const manifest: Omit<UpdateManifest, 'signature'> = {
    format: UPDATE_FORMAT,
    version: UPDATE_VERSION,
    channel: input.channel,
    releaseVersion: input.releaseVersion,
    platform: input.platform,
    arch: input.arch,
    artifact: {
      fileName: input.artifactPath.split(/[/\\]/).pop()!,
      size: artifact.length,
      sha256: sha256(artifact),
    },
    backend: {
      minimumVersion: input.backendVersion,
      maxProtocol: input.maxProtocol,
      supportedNode: '24.16.x',
    },
    publishedAt: new Date().toISOString(),
    notes: input.notes.slice(0, 4000),
  };
  return manifest;
}
