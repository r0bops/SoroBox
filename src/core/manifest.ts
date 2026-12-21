import type { ManifestBudgetRule, ManifestPolicy } from './policy-types.js';
// Repository-local SoroBox manifest (`sorobox.json`). All paths are reviewed
// relative paths inside the repository with pinned SHA-256 digests. Local
// grants, credentials and generated outputs are never accepted here.

import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { PlaygroundError } from './playground-errors.js';

export const MANIFEST_FILE = 'sorobox.json';
export const MANIFEST_FORMAT = 'sorobox-manifest' as const;
export const MANIFEST_VERSION = 1 as const;
export const MANIFEST_LIMIT = 256 * 1024;

export interface ManifestPin {
  path: string;
  sha256: string;
}

export interface ManifestVersion {
  label: string;
  artifact: ManifestPin;
}

export interface ManifestContract {
  name: string;
  crate?: string;
  current?: string;
  baseline?: string;
  versions: Record<string, ManifestVersion>;
}

export interface ManifestScenario {
  id: string;
  path: string;
  sha256: string;
  revision?: number;
}

export interface ManifestSuite {
  id: string;
  path: string;
  sha256: string;
  revision?: number;
}

export interface ManifestFixture {
  id: string;
  path: string;
  sha256: string;
}

export type { ManifestBudgetRule, ManifestPolicy } from './policy-types.js';

export interface ManifestBackend {
  profile?: string;
  protocol?: number;
  offline?: boolean;
  authorizationMode?: string;
}

export interface SoroboxManifestV1 {
  format: typeof MANIFEST_FORMAT;
  version: typeof MANIFEST_VERSION;
  name: string;
  contracts: Record<string, ManifestContract>;
  scenarios: ManifestScenario[];
  suites: ManifestSuite[];
  fixtures: ManifestFixture[];
  backend: ManifestBackend;
  policy: ManifestPolicy;
}

function manifestError(code: string, message: string, next: string, details?: Record<string, unknown>): never {
  throw new PlaygroundError(code, 422, message, next, details);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function bounded(value: unknown, depth = 0, nodes = { count: 0 }): void {
  if (++nodes.count > 20_000) manifestError('INVALID_MANIFEST', 'Manifest exceeds the object limit.', 'Trim the manifest.');
  if (depth > 24) manifestError('INVALID_MANIFEST', 'Manifest exceeds the nesting limit.', 'Trim the manifest.');
  if (Array.isArray(value)) for (const item of value) bounded(item, depth + 1, nodes);
  else if (isRecord(value))
    for (const [key, item] of Object.entries(value)) {
      if (key === '__proto__' || key === 'prototype' || key === 'constructor')
        manifestError('INVALID_MANIFEST', 'Manifest contains a forbidden key.', 'Remove the key and review the manifest.');
      bounded(item, depth + 1, nodes);
    }
}

function text(value: unknown, label: string, max = 128): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max || /[\x00-\x1f\x7f]/.test(value))
    manifestError('INVALID_MANIFEST', `${label} must be a non-empty string up to ${max} characters.`, 'Fix the manifest field.');
  return value.trim();
}

/** Reviewed repository-relative path: no absolute paths, traversal, URLs or backslashes. */
export function validateRelativeRepoPath(value: unknown, label: string): string {
  const raw = text(value, label, 240);
  if (/\\/.test(raw) || raw.startsWith('/') || /^[A-Za-z]:/.test(raw) || /^[a-z][a-z0-9+.-]*:/i.test(raw))
    manifestError('INVALID_MANIFEST_PATH', `${label} must be a repository-relative forward-slash path.`, 'Use a path like contracts/wasm/vault.wasm.');
  if (raw.split('/').some((part) => part === '' || part === '.' || part === '..'))
    manifestError('INVALID_MANIFEST_PATH', `${label} contains an empty or traversal segment.`, 'Use a normalized relative path inside the repository.');
  if (/^(\.sorobox|artifacts\/playground|node_modules|\.git)(\/|$)/.test(raw))
    manifestError('INVALID_MANIFEST_PATH', `${label} points at a local or generated location.`, 'Keep local grants, credentials and generated outputs outside version control.');
  return raw;
}

function pin(value: unknown, label: string): ManifestPin {
  if (!isRecord(value)) manifestError('INVALID_MANIFEST', `${label} needs { path, sha256 }.`, 'Pin the relative path and digest.');
  return {
    path: validateRelativeRepoPath(value.path, `${label}.path`),
    sha256: (() => {
      if (typeof value.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(value.sha256))
        manifestError('INVALID_MANIFEST', `${label}.sha256 must be a lowercase SHA-256 digest.`, 'Record the exact reviewed file digest.');
      return value.sha256;
    })(),
  };
}

export function parseManifest(raw: unknown): SoroboxManifestV1 {
  if (typeof raw === 'string') {
    if (Buffer.byteLength(raw) > MANIFEST_LIMIT)
      manifestError('INVALID_MANIFEST', 'Manifest exceeds 256 KiB.', 'Trim sorobox.json.');
    try {
      raw = JSON.parse(raw);
    } catch {
      manifestError('INVALID_MANIFEST', 'Manifest is not valid JSON.', 'Fix sorobox.json and retry.');
    }
  }
  if (!isRecord(raw)) manifestError('INVALID_MANIFEST', 'Manifest must be an object.', 'Use format sorobox-manifest version 1.');
  bounded(raw);
  if (raw.format !== MANIFEST_FORMAT || raw.version !== MANIFEST_VERSION) {
    if (typeof raw.version === 'number' && raw.version > MANIFEST_VERSION)
      manifestError('UNSUPPORTED_MANIFEST_VERSION', `Manifest version ${raw.version} is newer than supported version ${MANIFEST_VERSION}.`, 'Upgrade SoroBox or request a compatible manifest.');
    manifestError('INVALID_MANIFEST', 'Unsupported manifest format or version.', 'Use format sorobox-manifest version 1.');
  }
  if (!isRecord(raw.contracts)) manifestError('INVALID_MANIFEST', 'contracts must be an object.', 'Declare named contracts.');
  const contracts: Record<string, ManifestContract> = {};
  for (const [key, value] of Object.entries(raw.contracts)) {
    const name = text(key, 'contract name', 64);
    if (!/^[a-zA-Z0-9_-]+$/.test(name)) manifestError('INVALID_MANIFEST', `Contract name "${key}" is invalid.`, 'Use letters, digits, hyphens or underscores.');
    if (!isRecord(value) || !isRecord(value.versions))
      manifestError('INVALID_MANIFEST', `Contract ${name} needs a versions map.`, 'Pin at least one version.');
    const versions: Record<string, ManifestVersion> = {};
    for (const [versionLabel, version] of Object.entries(value.versions)) {
      const label = text(versionLabel, `contract ${name} version label`, 40);
      if (!isRecord(version)) manifestError('INVALID_MANIFEST', `Version ${label} of ${name} is invalid.`, 'Provide { label, artifact }.');
      versions[label] = {
        label: text(version.label ?? label, `contract ${name} version label`, 40),
        artifact: pin(version.artifact, `contracts.${name}.versions.${label}.artifact`),
      };
    }
    if (!Object.keys(versions).length && typeof value.crate !== 'string')
      manifestError('INVALID_MANIFEST', `Contract ${name} must pin at least one version or map to a Cargo crate.`, 'Add an artifact pin or a crate name for trusted local builds.');
    const current = value.current === undefined ? undefined : text(value.current, `${name}.current`, 40);
    const baseline = value.baseline === undefined ? undefined : text(value.baseline, `${name}.baseline`, 40);
    if (current && !versions[current])
      manifestError('INVALID_MANIFEST', `Contract ${name} current points at an unknown version ${current}.`, 'Fix the pointer or pin the version.');
    if (baseline && !versions[baseline])
      manifestError('INVALID_MANIFEST', `Contract ${name} baseline points at an unknown version ${baseline}.`, 'Fix the pointer or pin the version.');
    contracts[name] = {
      name,
      ...(typeof value.crate === 'string' ? { crate: text(value.crate, `${name}.crate`, 64) } : {}),
      ...(current ? { current } : {}),
      ...(baseline ? { baseline } : {}),
      versions,
    };
  }
  const list = <T>(
    rawList: unknown,
    label: string,
    parse: (item: Record<string, unknown>, index: number) => T,
    max = 128,
  ): T[] => {
    if (rawList === undefined) return [];
    if (!Array.isArray(rawList) || rawList.length > max)
      manifestError('INVALID_MANIFEST', `${label} must be an array of at most ${max} entries.`, `Fix ${label}.`);
    return rawList.map((item, index) => {
      if (!isRecord(item)) manifestError('INVALID_MANIFEST', `${label}[${index}] must be an object.`, `Fix ${label}.`);
      return parse(item, index);
    });
  };
  const scenarios = list(raw.scenarios, 'scenarios', (item, index) => ({
    id: text(item.id, `scenarios[${index}].id`, 64),
    path: validateRelativeRepoPath(item.path, `scenarios[${index}].path`),
    sha256: (() => {
      if (typeof item.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(item.sha256))
        manifestError('INVALID_MANIFEST', `scenarios[${index}].sha256 must be a SHA-256 digest.`, 'Pin the reviewed scenario file.');
      return item.sha256;
    })(),
    ...(item.revision !== undefined ? { revision: positiveInt(item.revision, `scenarios[${index}].revision`) } : {}),
  }));
  const suites = list(raw.suites, 'suites', (item, index) => ({
    id: text(item.id, `suites[${index}].id`, 64),
    path: validateRelativeRepoPath(item.path, `suites[${index}].path`),
    sha256: (() => {
      if (typeof item.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(item.sha256))
        manifestError('INVALID_MANIFEST', `suites[${index}].sha256 must be a SHA-256 digest.`, 'Pin the reviewed suite file.');
      return item.sha256;
    })(),
    ...(item.revision !== undefined ? { revision: positiveInt(item.revision, `suites[${index}].revision`) } : {}),
  }));
  const fixtures = list(raw.fixtures, 'fixtures', (item, index) => ({
    id: text(item.id, `fixtures[${index}].id`, 64),
    path: validateRelativeRepoPath(item.path, `fixtures[${index}].path`),
    sha256: (() => {
      if (typeof item.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(item.sha256))
        manifestError('INVALID_MANIFEST', `fixtures[${index}].sha256 must be a SHA-256 digest.`, 'Pin the approved fixture file.');
      return item.sha256;
    })(),
  }));
  const backendRaw = raw.backend === undefined ? {} : raw.backend;
  if (!isRecord(backendRaw)) manifestError('INVALID_MANIFEST', 'backend must be an object.', 'Review backend requirements.');
  if ((backendRaw.offline !== undefined && typeof backendRaw.offline !== 'boolean') ||
      (backendRaw.profile !== undefined && typeof backendRaw.profile !== 'string') ||
      (backendRaw.authorizationMode !== undefined && typeof backendRaw.authorizationMode !== 'string'))
    manifestError('INVALID_MANIFEST', 'Invalid backend profile, offline flag or authorization mode.', 'Use a boolean offline flag and string profile and authorization mode.');
  const backend: ManifestBackend = {
    ...(typeof backendRaw.profile === 'string' ? { profile: text(backendRaw.profile, 'backend.profile', 64) } : {}),
    ...(backendRaw.protocol !== undefined ? { protocol: positiveInt(backendRaw.protocol, 'backend.protocol') } : {}),
    ...(typeof backendRaw.offline === 'boolean' ? { offline: backendRaw.offline } : {}),
    ...(typeof backendRaw.authorizationMode === 'string'
      ? { authorizationMode: text(backendRaw.authorizationMode, 'backend.authorizationMode', 64) }
      : {}),
  };
  const policy = parseManifestPolicy(raw.policy);
  if (JSON.stringify(raw).match(/S[A-Z2-7]{55}/))
    manifestError('INVALID_MANIFEST', 'Remove secret keys from sorobox.json.', 'Never store credentials or seeds in a manifest.');
  return {
    format: MANIFEST_FORMAT,
    version: MANIFEST_VERSION,
    name: text(raw.name ?? 'sorobox-project', 'name', 80),
    contracts,
    scenarios,
    suites,
    fixtures,
    backend: { offline: backend.offline ?? true, ...backend },
    policy,
  };
}

function positiveInt(value: unknown, label: string): number {
  if (!Number.isSafeInteger(value) || (value as number) < 1)
    manifestError('INVALID_MANIFEST', `${label} must be a positive integer.`, 'Use a positive integer.');
  return value as number;
}

const BUDGET_UNITS: Record<string, string> = {
  fee: 'stroops',
  cpuInsns: 'instructions',
  memBytes: 'bytes',
};

export function parseManifestPolicy(raw: unknown): ManifestPolicy {
  if (raw === undefined) return { version: 1 };
  if (!isRecord(raw) || (raw.version !== undefined && raw.version !== 1))
    manifestError('INVALID_POLICY', 'Policy must be version 1.', 'Fix the policy block.');
  const bool = (key: string) => {
    if (raw[key] === undefined) return undefined;
    if (typeof raw[key] !== 'boolean')
      manifestError('INVALID_POLICY', `policy.${key} must be boolean`, 'Use true or false.');
    return raw[key] as boolean;
  };
  const policy: ManifestPolicy = {
    version: 1,
    ...(bool('failOnNewFailures') !== undefined ? { failOnNewFailures: bool('failOnNewFailures') } : {}),
    ...(bool('allowChangedAssertions') !== undefined ? { allowChangedAssertions: bool('allowChangedAssertions') } : {}),
    ...(bool('allowChangedOutputs') !== undefined ? { allowChangedOutputs: bool('allowChangedOutputs') } : {}),
    ...(bool('allowStorageChanges') !== undefined ? { allowStorageChanges: bool('allowStorageChanges') } : {}),
    ...(bool('allowAuthChanges') !== undefined ? { allowAuthChanges: bool('allowAuthChanges') } : {}),
  };
  if (raw.budgets !== undefined) {
    if (!isRecord(raw.budgets)) manifestError('INVALID_POLICY', 'policy.budgets must be an object.', 'Fix the budgets block.');
    const budgets: NonNullable<ManifestPolicy['budgets']> = {};
    for (const metric of ['fee', 'cpuInsns', 'memBytes'] as const) {
      const rule = raw.budgets[metric];
      if (rule === undefined) continue;
      if (!isRecord(rule)) manifestError('INVALID_POLICY', `Budget ${metric} must be an object.`, 'Use { absolute?, percent?, unit }.');
      let absolute: string | undefined;
      let percent: string | undefined;
      if (rule.absolute !== undefined) {
        if (typeof rule.absolute !== 'string' || !/^\d+$/.test(rule.absolute) || rule.absolute.length > 40)
          manifestError('INVALID_POLICY', `Budget ${metric}.absolute must be a non-negative integer string.`, 'Use an explicit base-unit budget such as "500".');
        absolute = rule.absolute;
      }
      if (rule.percent !== undefined) {
        if (typeof rule.percent !== 'string' || !/^\d+(\.\d{1,6})?$/.test(rule.percent) || rule.percent.length > 24)
          manifestError('INVALID_POLICY', `Budget ${metric}.percent must be a non-negative decimal string.`, 'Use an explicit percentage such as "5" or "2.5".');
        percent = rule.percent;
      }
      if (absolute === undefined && percent === undefined)
        manifestError('INVALID_POLICY', `Budget ${metric} needs an absolute or percent limit.`, 'Provide at least one explicit limit.');
      const expectedUnit = BUDGET_UNITS[metric]!;
      const unit = rule.unit === undefined ? expectedUnit : text(rule.unit, `${metric}.unit`, 32);
      if (unit !== expectedUnit)
        manifestError('INVALID_POLICY', `Budget ${metric} must use explicit unit "${expectedUnit}", received "${unit}".`, 'Use the metric unit; unit conversions are not implicit.');
      budgets[metric] = { ...(absolute !== undefined ? { absolute } : {}), ...(percent !== undefined ? { percent } : {}), unit };
    }
    policy.budgets = budgets;
  }
  return policy;
}

/** Resolve a manifest path inside repoRoot, rejecting escapes and symlinks outside. */
export function resolveManifestPath(repoRoot: string, relativePath: string): string {
  const root = realpathSync(repoRoot);
  const normalized = validateRelativeRepoPath(relativePath, 'manifest path');
  const full = resolve(root, normalized);
  const rel = relative(root, full);
  if (rel.startsWith('..') || isAbsolute(rel))
    manifestError('MANIFEST_PATH_ESCAPE', `${relativePath} resolves outside the repository.`, 'Keep manifest paths inside the reviewed repository.');
  if (existsSync(full)) {
    const real = realpathSync(full);
    const realRel = relative(root, real);
    if (realRel.startsWith('..') || isAbsolute(realRel))
      manifestError('MANIFEST_PATH_ESCAPE', `${relativePath} is a symlink that leaves the repository.`, 'Remove the symlink or pin a contained file.');
    return real;
  }
  return full;
}

export function readManifestFile(repoRoot: string, file = MANIFEST_FILE): { path: string; manifest: SoroboxManifestV1 } {
  const absolute = resolveManifestPath(repoRoot, file);
  if (!existsSync(absolute)) manifestError('MANIFEST_NOT_FOUND', `${file} was not found in this repository.`, 'Run `sorobox init` or choose the repository root.');
  if (!lstatSync(absolute).isFile())
    manifestError('INVALID_MANIFEST', `${file} is not a regular file.`, 'Replace it with a regular manifest file.');
  const content = readFileSync(absolute, 'utf8');
  return { path: absolute, manifest: parseManifest(content) };
}

function fileDigest(path: string): string | undefined {
  try {
    return createHash('sha256').update(readFileSync(path)).digest('hex');
  } catch {
    return undefined;
  }
}

export interface ManifestValidationResult {
  valid: boolean;
  errors: Array<{ code: string; path?: string; message: string; next: string }>;
  warnings: string[];
  checkedFiles: number;
}

/** Verify every referenced path exists inside the repository and matches its pinned digest. */
export function validateManifest(repoRoot: string, manifest: SoroboxManifestV1): ManifestValidationResult {
  const errors: ManifestValidationResult['errors'] = [];
  const warnings: string[] = [];
  let checkedFiles = 0;
  const pins: Array<{ kind: string; id: string; pin: ManifestPin }> = [];
  for (const contract of Object.values(manifest.contracts)) {
    if (!contract.current && Object.keys(contract.versions).length)
      warnings.push(`Contract ${contract.name} has no current version pointer.`);
    if (contract.crate && !Object.keys(contract.versions).length)
      warnings.push(`Contract ${contract.name} maps to crate ${contract.crate} and has no pinned artifact version yet.`);
    for (const [label, version] of Object.entries(contract.versions))
      pins.push({ kind: 'contract', id: `${contract.name}@${label}`, pin: version.artifact });
  }
  for (const scenario of manifest.scenarios)
    pins.push({ kind: 'scenario', id: scenario.id, pin: { path: scenario.path, sha256: scenario.sha256 } });
  for (const suite of manifest.suites)
    pins.push({ kind: 'suite', id: suite.id, pin: { path: suite.path, sha256: suite.sha256 } });
  for (const fixture of manifest.fixtures)
    pins.push({ kind: 'fixture', id: fixture.id, pin: { path: fixture.path, sha256: fixture.sha256 } });
  for (const item of pins) {
    try {
      const absolute = resolveManifestPath(repoRoot, item.pin.path);
      checkedFiles++;
      if (!existsSync(absolute)) {
        errors.push({
          code: 'MISSING_PINNED_FILE',
          path: item.pin.path,
          message: `${item.kind} ${item.id} references ${item.pin.path}, which does not exist in this repository.`,
          next: 'Restore the pinned file or update the manifest in a reviewed change.',
        });
        continue;
      }
      if (!lstatSync(absolute).isFile()) {
        errors.push({
          code: 'INVALID_PINNED_FILE',
          path: item.pin.path,
          message: `${item.kind} ${item.id} references a non-file path ${item.pin.path}.`,
          next: 'Pin a regular file.',
        });
        continue;
      }
      const digest = fileDigest(absolute);
      if (digest !== item.pin.sha256) {
        errors.push({
          code: 'DIGEST_MISMATCH',
          path: item.pin.path,
          message: `${item.kind} ${item.id} digest mismatch for ${item.pin.path} (expected ${item.pin.sha256.slice(0, 12)}…, observed ${(digest ?? 'unreadable').slice(0, 12)}…).`,
          next: 'Review the file change and update the manifest digest deliberately.',
        });
      }
    } catch (error) {
      errors.push({
        code: 'MANIFEST_PATH_ESCAPE',
        path: item.pin.path,
        message: error instanceof Error ? error.message : 'Pinned path could not be resolved.',
        next: 'Keep pinned paths inside the repository.',
      });
    }
  }
  if (manifest.backend.offline !== true)
    warnings.push('Live testnet reads are enabled. Use --offline to require captured inputs.');
  return { valid: errors.length === 0, errors, warnings, checkedFiles };
}

export function initManifest(
  repoRoot: string,
  options: { name?: string; force?: boolean } = {},
): { path: string; manifest: SoroboxManifestV1; written: boolean } {
  const root = resolve(repoRoot);
  if (!existsSync(root) || !lstatSync(root).isDirectory())
    manifestError('MISSING_DEPENDENCY', 'Repository root does not exist.', 'Choose an existing repository directory.');
  mkdirSync(root, { recursive: true });
  const target = join(root, MANIFEST_FILE);
  if (lstatSync(target, { throwIfNoEntry: false })?.isSymbolicLink())
    manifestError('INVALID_MANIFEST_PATH', 'Refusing to overwrite a symlinked manifest.', 'Replace the symlink with a regular file.');
  if (existsSync(target) && options.force !== true)
    manifestError('MANIFEST_EXISTS', 'sorobox.json already exists; init never overwrites files.', 'Review and edit the existing manifest or pass an explicit reviewed replacement.');
  const manifest: SoroboxManifestV1 = {
    format: MANIFEST_FORMAT,
    version: MANIFEST_VERSION,
    name: (options.name && /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,63}$/.test(options.name) ? options.name : 'sorobox-project') as string,
    contracts: {},
    scenarios: [],
    suites: [],
    fixtures: [],
    backend: { offline: true, protocol: 30 },
    policy: { version: 1, failOnNewFailures: true },
  };
  const temp = target + '.tmp-' + process.pid;
  writeFileSync(temp, JSON.stringify(manifest, null, 2) + '\n', { mode: 0o644, flag: 'wx' });
  renameSync(temp, target);
  return { path: target, manifest, written: true };
}
