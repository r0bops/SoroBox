// Roadmap CLI commands: init, build, test, compare (versions), report, bundle.
// Machine output goes to stdout or the requested file; diagnostics go to stderr.
// Exit codes: 0 success, 1 assertion/policy failure, 2 invalid config/args,
// 3 missing capability/infrastructure/inconclusive evidence, 130 interruption.

import { createHash, randomUUID } from 'node:crypto';
import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { PlaygroundError } from '../core/playground-errors.js';
import { PlaygroundService } from '../core/playground-service.js';
import { Lab } from '../core/lab.js';
import { parseProject, PROJECT_LIMIT, type ProjectFile } from '../core/project-file.js';
import {
  MANIFEST_FILE,
  initManifest,
  parseManifest,
  readManifestFile,
  resolveManifestPath,
  validateManifest,
  validateRelativeRepoPath,
  type SoroboxManifestV1,
} from '../core/manifest.js';
import {
  parseSuiteJson,
  type SuiteDefinition,
  type SuiteJob,
} from '../core/suite.js';
import {
  attachPolicy,
  parseMachineReport,
  renderTextReport,
  reportFromJob,
  serializeJUnit,
  type MachineReportCase,
  type MachineReportV1,
  type ReportVerdict,
} from '../core/reports.js';
import { evaluateRegressionPolicy, type PolicyEvaluation } from '../core/policy.js';
import { deploymentPlans, defaultDeploymentAlias } from '../core/lab-values.js';
import type { LabRun, Scenario, Setup } from '../core/lab-types.js';
import { parseFixture, type FixtureManifestV1 } from '../core/fixture.js';
import {
  FolderGrantStore,
  discoverCargoWorkspace,
  planBuildRegistration,
  readGrantedSource,
  reviewGrantConfiguration,
  startRustBuild,
} from '../core/rust-project.js';
import {
  createDebugBundle,
  parseDebugBundle,
  previewDebugBundle,
  type DebugBundleMode,
} from '../core/debug-bundle.js';
import { summarizeRun } from './run.js';

export class CliError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly exitCode: number,
    readonly next?: string,
  ) {
    super(message);
    this.name = 'CliError';
  }
}

const INVALID_CODES = new Set([
  'INVALID_INPUT',
  'INVALID_PATH',
  'INVALID_MANIFEST',
  'INVALID_MANIFEST_PATH',
  'MANIFEST_NOT_FOUND',
  'MANIFEST_EXISTS',
  'UNSUPPORTED_MANIFEST_VERSION',
  'INVALID_SUITE',
  'INVALID_CASE_SELECTION',
  'UNSUPPORTED_SUITE_VERSION',
  'INVALID_REPORT',
  'UNSUPPORTED_REPORT_VERSION',
  'INVALID_POLICY',
  'INVALID_BUNDLE',
  'BUNDLE_HASH_MISMATCH',
  'UNSUPPORTED_BUNDLE_VERSION',
  'MISSING_PINNED_FILE',
  'DIGEST_MISMATCH',
  'UNTRUSTED_PROJECT',
  'CONFIGURATION_CHANGED',
  'GRANT_NOT_FOUND',
  'UNSAFE_ISOLATION',
  'AMBIGUOUS_VERSION_ALIAS',
  'MISSING_SCENARIO_PIN',
  'SCENARIO_REVISION_MISMATCH',
  'INVALID_CARGO_MANIFEST',
  'CONTRACT_NOT_FOUND',
  'BAD_REQUEST',
  'PATH_ESCAPE',
]);

const INFRA_CODES = new Set([
  'UNSUPPORTED_CAPABILITY',
  'MISSING_DEPENDENCY',
  'MISSING_TOOLCHAIN',
  'MISSING_DEPENDENCIES',
  'NETWORK_PREPARATION_REQUIRES_APPROVAL',
  'BUILD_TIMEOUT',
  'CARGO_START_FAILED',
  'SUITE_TIMEOUT',
  'WORKER_STARTUP_FAILED',
  'CONFLICT',
  'EVIDENCE_ONLY_BUNDLE',
  'SIGNER_REBIND_REQUIRED',
  'INCOMPATIBLE',
]);

export function exitCodeForError(error: unknown): number {
  if (error instanceof CliError) return error.exitCode;
  if (error instanceof PlaygroundError) {
    if (error.code === 'BUILD_CANCELLED') return 130;
    if (INVALID_CODES.has(error.code)) return 2;
    if (INFRA_CODES.has(error.code)) return 3;
    if (error.code === 'ASSERTION_FAILED' || error.code === 'BUILD_FAILED' || error.code === 'INVALID_ARTIFACT') return 1;
    return 3;
  }
  return 3;
}

export function errorPayload(error: unknown) {
  const err = error as Error & { code?: string; recovery?: string; next?: string; details?: unknown };
  return {
    state: 'error',
    error: {
      code: error instanceof PlaygroundError || error instanceof CliError ? error.code : (err.code ?? 'CLI_ERROR'),
      message: err.message ?? 'Unknown error',
      next:
        error instanceof PlaygroundError
          ? error.recovery
          : error instanceof CliError
            ? (error.next ?? 'Review the command and inputs.')
            : (err.next ?? 'Inspect the diagnostics on stderr and retry.'),
      ...(err.details ? { details: err.details } : {}),
    },
  };
}

function sha256(data: Buffer | string): string {
  return createHash('sha256').update(data).digest('hex');
}

interface ParsedArgs {
  positionals: string[];
  values: Record<string, string>;
  lists: Record<string, string[]>;
  flags: Set<string>;
}

export function parseCommandArgs(
  args: string[],
  specs: { value?: string[]; repeatable?: string[]; bool?: string[] },
): ParsedArgs {
  const valueFlags = new Set([...(specs.value ?? []), ...(specs.repeatable ?? [])]);
  const repeatable = new Set(specs.repeatable ?? []);
  const boolFlags = new Set(specs.bool ?? []);
  const parsed: ParsedArgs = { positionals: [], values: {}, lists: {}, flags: new Set() };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (!arg.startsWith('--')) {
      parsed.positionals.push(arg);
      continue;
    }
    let name = arg.slice(2);
    let inline: string | undefined;
    const eq = name.indexOf('=');
    if (eq >= 0) {
      inline = name.slice(eq + 1);
      name = name.slice(0, eq);
    }
    if (boolFlags.has(name)) {
      if (inline !== undefined) throw new CliError('INVALID_ARGUMENT', `--${name} does not take a value.`, 2);
      parsed.flags.add(name);
      continue;
    }
    if (!valueFlags.has(name)) throw new CliError('INVALID_ARGUMENT', `Unknown flag --${name}.`, 2);
    const value = inline ?? args[++i];
    if (value === undefined || (inline === undefined && value.startsWith('--')))
      throw new CliError('INVALID_ARGUMENT', `--${name} requires a value.`, 2);
    if (repeatable.has(name)) (parsed.lists[name] ??= []).push(value);
    else parsed.values[name] = value;
  }
  return parsed;
}

async function readBoundedText(path: string, limit = PROJECT_LIMIT): Promise<string> {
  const info = lstatSync(path);
  if (!info.isFile() || info.isSymbolicLink()) throw new CliError('INVALID_INPUT', `${path} is not a regular file.`, 2);
  if (info.size > limit) throw new CliError('BUNDLE_TOO_LARGE', `${path} exceeds the ${limit}-byte limit.`, 2);
  return readFile(path, 'utf8');
}

export async function writeOutputFile(path: string, text: string, mode = 0o600): Promise<void> {
  const destination = resolve(path);
  await mkdir(dirname(destination), { recursive: true });
  const temp = destination + '.tmp-' + randomUUID();
  await writeFile(temp, text, { encoding: 'utf8', mode, flag: 'wx' });
  await rename(temp, destination);
}

export function findManifestRoot(start: string): string {
  let current = resolve(start);
  for (let depth = 0; depth < 12; depth++) {
    if (existsSync(join(current, MANIFEST_FILE))) return current;
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return resolve(start);
}

function defaultDataDir(): string {
  return process.env.SOROBOX_DATA_DIR || join(homedir(), '.local', 'state', 'sorobox');
}

function trustStorePath(): string {
  return process.env.SOROBOX_TRUST_STORE || join(homedir(), '.local', 'state', 'sorobox', 'rust-grants.json');
}

async function withCliLab<T>(
  dataOption: string | undefined,
  fn: (ctx: { lab: Lab; service: PlaygroundService; dir: string }) => Promise<T>,
): Promise<T> {
  const persistent = Boolean(dataOption);
  const dir = dataOption ? resolve(dataOption) : await mkdtemp(join(tmpdir(), 'sorobox-cli-'));
  if (persistent) await mkdir(dir, { recursive: true, mode: 0o700 });
  const service = new PlaygroundService({ dataDir: dir, tempRoot: join(dir, 'tmp') });
  try {
    const lab = new Lab(service.store, undefined, false, (bytes, fileName) => service.saveArtifact(bytes, fileName));
    try {
      return await fn({ lab, service, dir });
    } finally {
      await lab.close();
    }
  } finally {
    service.close();
    if (!persistent) await rm(dir, { recursive: true, force: true });
  }
}

function printDiagnostic(line: string) {
  process.stderr.write(line.endsWith('\n') ? line : line + '\n');
}

// --- init ---
export async function runInitCommand(args: string[]): Promise<number> {
  const parsed = parseCommandArgs(args, { value: ['root', 'name'], bool: ['help'] });
  if (parsed.flags.has('help')) {
    printDiagnostic('Usage: sorobox init [--root <dir>] [--name <name>]');
    return 0;
  }
  const root = resolve(parsed.values.root ?? process.cwd());
  const result = initManifest(root, { name: parsed.values.name });
  printDiagnostic(`Created ${result.path}. Pin artifacts and suites in a reviewed change before running CI.`);
  process.stdout.write(JSON.stringify({ path: result.path, manifest: result.manifest }, null, 2) + '\n');
  return 0;
}

// --- build ---
export async function runBuildCommand(args: string[]): Promise<number> {
  const parsed = parseCommandArgs(args, {
    value: ['root', 'contract', 'data', 'target-dir', 'out', 'trust-store', 'approve', 'cargo', 'timeout-ms'],
    bool: ['json', 'register', 'help', 'review'],
  });
  if (parsed.flags.has('help')) {
    printDiagnostic(
      'Usage: sorobox build --contract <name> [--root <dir>] [--data <dir>] [--out <file>] [--approve <config-digest>] [--register] [--json]',
    );
    return 0;
  }
  const root = resolve(parsed.values.root ?? process.cwd());
  const { manifest } = readManifestFile(root);
  const validation = validateManifest(root, manifest);
  if (!validation.valid)
    throw new CliError('INVALID_MANIFEST', validation.errors.map((item) => item.message).join(' '), 2);
  const contractName =
    parsed.values.contract ??
    Object.entries(manifest.contracts).find(([, entry]) => entry.crate)?.[0] ??
    undefined;
  if (!contractName) throw new CliError('INVALID_ARGUMENT', 'Pass --contract <name> to choose a manifest contract.', 2);
  const contract = manifest.contracts[contractName];
  if (!contract)
    throw new CliError('CONTRACT_NOT_FOUND', `Contract "${contractName}" is not declared in sorobox.json.`, 2);
  const discovery = discoverCargoWorkspace(root);
  const review = reviewGrantConfiguration(discovery);
  const crateName = contract.crate ?? contractName;
  if (!discovery.candidates.some((crate) => crate.name === crateName))
    throw new CliError(
      'CONTRACT_NOT_FOUND',
      `Crate "${crateName}" is not a discovered cdylib candidate in this workspace. Candidates: ${discovery.candidates.map((item) => item.name).join(', ') || 'none'}.`,
      2,
    );
  const store = new FolderGrantStore(parsed.values['trust-store'] ?? trustStorePath());
  const grant = store.grantFolder(discovery.canonicalRoot, contractName);
  if (parsed.values.approve !== undefined) {
    if (parsed.values.approve !== discovery.configurationDigest)
      throw new CliError(
        'CONFIGURATION_CHANGED',
        `Reviewed configuration digest does not match the workspace. Current digest: ${discovery.configurationDigest}.`,
        2,
        'Review the configuration files and approve the current digest.',
      );
    store.approve(grant.id, parsed.values.approve);
  }
  const trust = store.trustState(grant.id);
  if (parsed.flags.has('review') || !trust.trusted) {
    const reviewBody = {
      state: trust.trusted ? 'trusted' : 'untrusted',
      code: trust.trusted ? 'TRUSTED' : 'UNTRUSTED_PROJECT',
      grant: trust.grant,
      review,
      message: trust.trusted
        ? `Workspace trusted at configuration ${discovery.configurationDigest}.`
        : `Workspace is not trusted for builds: ${trust.reasons.join(' ')} Review files and run again with --approve ${discovery.configurationDigest}.`,
      next: trust.trusted ? undefined : `Review: ${review.files.map((file) => file.relativePath).join(', ')}. Building executes build scripts and procedural macros as local code.`,
    };
    if (parsed.flags.has('json')) process.stdout.write(JSON.stringify(reviewBody, null, 2) + '\n');
    else {
      process.stdout.write(reviewBody.message + '\n');
      if (reviewBody.next) process.stdout.write(reviewBody.next + '\n');
    }
    return trust.trusted ? 0 : 2;
  }
  const dataDir = resolve(parsed.values.data ?? defaultDataDir());
  const targetDir = resolve(parsed.values['target-dir'] ?? join(dataDir, 'cargo-target'));
  const controller = startRustBuild({
    grant: trust.grant!,
    discovery,
    contract: crateName,
    targetDir,
    ...(parsed.values.cargo ? { cargoBin: parsed.values.cargo } : {}),
    ...(parsed.values['timeout-ms'] ? { timeoutMs: Number(parsed.values['timeout-ms']) } : {}),
  });
  const interrupt = () => {
    controller.cancel();
    process.exitCode = 130;
  };
  process.once('SIGINT', interrupt);
  process.once('SIGTERM', interrupt);
  let result;
  try {
    result = await controller.result;
  } finally {
    process.off('SIGINT', interrupt);
    process.off('SIGTERM', interrupt);
  }
  for (const diagnostic of result.diagnostics) {
    const location = diagnostic.file
      ? `${diagnostic.file}${diagnostic.line !== undefined ? `:${diagnostic.line}${diagnostic.column !== undefined ? `:${diagnostic.column}` : ''}` : ''} · `
      : '';
    printDiagnostic(`${diagnostic.level.toUpperCase()} ${location}${diagnostic.message}`);
  }
  if (!result.ok) {
    const exitCode =
      result.cancelled ? 130 : result.errorCode === 'MISSING_TOOLCHAIN' || result.errorCode === 'MISSING_DEPENDENCIES' || result.errorCode === 'BUILD_TIMEOUT' ? 3 : 1;
    const payload = {
      state: result.cancelled ? 'cancelled' : 'failed',
      code: result.errorCode ?? 'BUILD_FAILED',
      error: result.error,
      diagnostics: result.diagnostics,
      durationMs: result.durationMs,
    };
    process.stdout.write(JSON.stringify(payload, null, 2) + '\n');
    printDiagnostic(`SOROBOX BUILD FAILED: ${result.error}`);
    return exitCode;
  }
  const statePath = join(dataDir, 'rust-build-state.json');
  const stateKey = `${discovery.canonicalRoot}::${crateName}`;
  const buildState = (() => {
    try {
      const parsed = JSON.parse(readFileSync(statePath, 'utf8')) as unknown;
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, string>)
        : {};
    } catch {
      return {} as Record<string, string>;
    }
  })();
  let previousSha = (() => {
    try {
      const versions = Object.values(contract.versions);
      const current = contract.current ? contract.versions[contract.current] : versions[0];
      return current?.artifact.sha256 ?? null;
    } catch {
      return null;
    }
  })();
  if (!previousSha && typeof buildState[stateKey] === 'string') previousSha = buildState[stateKey]!;
  const plan = planBuildRegistration({ discovery, contract: crateName, result, previousSha256: previousSha });
  if (parsed.flags.has('register') || parsed.values.data) {
    try {
      await mkdir(dirname(statePath), { recursive: true, mode: 0o700 });
      const tempState = statePath + '.tmp-' + process.pid;
      await writeFile(tempState, JSON.stringify({ ...buildState, [stateKey]: result.wasm!.sha256 }, null, 2), { mode: 0o600 });
      await rename(tempState, statePath);
    } catch {
      /* local build dedupe state is best-effort */
    }
  }
  if (parsed.values.out) {
    if (!result.wasm) throw new CliError('BUILD_FAILED', 'No WASM output was produced.', 1);
    await writeOutputFile(parsed.values.out, result.wasm.bytes.toString('base64'));
    await writeFile(parsed.values.out, result.wasm.bytes, { mode: 0o644 });
  }
  let registration: unknown;
  if (parsed.flags.has('register') && result.wasm) {
    const workspaceDir = join(dataDir, 'workspace');
    registration = await withCliLab(workspaceDir, async ({ lab, service }) => {
      const saved = await service.saveArtifact(result.wasm!.bytes, result.wasm!.fileName);
      const before = (await lab.command({ action: 'listVersions', requestId: randomUUID() })) as {
        contracts?: Array<{ id: string; name: string; currentVersionId: string | null; versions: Array<{ id: string; artifactPin: { sha256: string } }> }>;
      };
      const existing = before.contracts?.find((item) => item.name === contractName);
      const current = existing?.versions.find((version) => version.id === existing.currentVersionId);
      const registered = (await lab.command({
        action: 'registerVersion',
        requestId: randomUUID(),
        ...(existing ? { contractId: existing.id, expectedRevision: undefined } : { contractName }),
        artifactId: saved.artifact.id,
        label: `rust-${saved.artifact.sha256.slice(0, 8)}`,
        provenance: {
          kind: 'rust-build',
          source: `cargo build --locked --release --target wasm32v1-none --package ${crateName}`,
        },
      })) as {
        created?: boolean;
        contract?: { id: string };
        version?: { id: string; artifactPin: { sha256: string } };
      };
      let abiReview: unknown;
      if (existing && current && registered.version && current.artifactPin.sha256 !== registered.version.artifactPin.sha256 && current.id !== registered.version.id) {
        try {
          abiReview = await lab.command({
            action: 'compareAbi',
            requestId: randomUUID(),
            versionA: current.id,
            versionB: registered.version.id,
          });
        } catch (error) {
          abiReview = { error: error instanceof Error ? error.message : 'ABI comparison failed.' };
        }
      }
      return {
        created: registered.created === true,
        contractId: registered.contract?.id ?? existing?.id,
        versionId: registered.version?.id,
        sha256: saved.artifact.sha256,
        previousCurrentSha256: current?.artifactPin.sha256 ?? null,
        changed: (current?.artifactPin.sha256 ?? null) !== saved.artifact.sha256,
        currentPointerUnchanged: existing ? existing.currentVersionId === current?.id : false,
        abiReview,
      };
    });
  }
  const payload = {
    state: 'ok',
    ...plan,
    wasm: result.wasm
      ? {
          fileName: result.wasm.fileName,
          sha256: result.wasm.sha256,
          bytes: result.wasm.bytes.length,
          ...(parsed.values.out ? { path: resolve(parsed.values.out) } : {}),
        }
      : undefined,
    durationMs: result.durationMs,
    ...(registration ? { registration } : {}),
  };
  if (parsed.flags.has('json')) process.stdout.write(JSON.stringify(payload, null, 2) + '\n');
  else {
    process.stdout.write(
      `Build succeeded · ${crateName} · ${result.wasm!.sha256} (${result.wasm!.bytes.length} bytes)${plan.changed ? ' · changed' : ' · unchanged'}\n`,
    );
  }
  return 0;
}

// --- test / compare versions ---
interface ScenarioSource {
  scenario: Scenario;
  project: ProjectFile;
}

function loadScenarioForPin(
  root: string,
  manifest: SoroboxManifestV1,
  pin: { id: string; revision: number },
  override?: { contract: string; version: string; alias?: string; sha256: string; fileName: string; bytes: Buffer },
): ScenarioSource {
  const declared = manifest.scenarios.find((item) => item.id === pin.id);
  if (!declared)
    throw new CliError(
      'MISSING_SCENARIO_PIN',
      `Suite references scenario ${pin.id}, which is not pinned in sorobox.json scenarios.`,
      2,
      'Add the scenario project file and its SHA-256 to the manifest.',
    );
  const absolute = resolveManifestPath(root, declared.path);
  if (!existsSync(absolute)) throw new CliError('MISSING_PINNED_FILE', `Pinned scenario file ${declared.path} is missing.`, 2);
  const text = requireFsText(absolute);
  if (sha256(text) !== declared.sha256)
    throw new CliError('DIGEST_MISMATCH', `Pinned scenario file ${declared.path} does not match its manifest digest.`, 2);
  if (Buffer.byteLength(text) > PROJECT_LIMIT) throw new CliError('INVALID_INPUT', 'Scenario project exceeds 32 MiB.', 2);
  const project = parseProject(text);
  const source = [...(project.playground?.scenarios ?? []), ...(project.playground?.registry?.scenarioRevisions ?? [])].find((item) => item.id === pin.id && item.version === pin.revision);
  if (!source)
    throw new CliError(
      'SCENARIO_REVISION_MISMATCH',
      `Pinned scenario ${pin.id}@${pin.revision} was not found in ${declared.path}.`,
      2,
      'Save the exact scenario revision and repin the file digest in the manifest.',
    );
  const scenario = structuredClone(source);
  if (!override) return { scenario, project };
  const plans = deploymentPlans(scenario.setup);
  const contractVersions = manifest.contracts[override.contract]?.versions ?? {};
  const contractArtifactIds = new Set(Object.values(contractVersions).map((version) => 'art_' + version.artifact.sha256));
  let targetAlias: string | undefined;
  if (override.alias) {
    if (!plans.some((plan) => plan.alias === override.alias))
      throw new CliError('CONTRACT_NOT_FOUND', `Deployment alias "${override.alias}" is not in scenario ${scenario.name}.`, 2);
    targetAlias = override.alias;
  } else {
    const matching = plans.filter(
      (plan) => contractArtifactIds.has(plan.artifactId) || plan.artifactId === 'art_' + override.sha256,
    );
    if (matching.length === 1) targetAlias = matching[0]!.alias;
    else if (plans.length === 1) targetAlias = plans[0]!.alias;
  }
  if (!targetAlias)
    throw new CliError(
      'AMBIGUOUS_VERSION_ALIAS',
      `Scenario ${scenario.name} has multiple deployments and no unique target for contract ${override.contract}. Pass --alias <alias>.`,
      2,
    );
  const nextPlans = plans.map((plan) =>
    plan.alias === targetAlias
      ? { ...plan, artifactId: 'art_' + override.sha256, file: override.fileName }
      : plan,
  );
  const primary = nextPlans.find((plan) => plan.alias === defaultDeploymentAlias(scenario.setup)) ?? nextPlans[0]!;
  const setup: Setup = {
    ...scenario.setup,
    deployments: nextPlans,
    artifactId: primary.artifactId,
    file: primary.file,
    deployer: primary.deployer,
    constructorArgs: primary.constructorArgs,
  };
  return { scenario: { ...scenario, setup }, project };
}

function requireFsText(path: string): string {
  const info = lstatSync(path);
  if (!info.isFile() || info.isSymbolicLink())
    throw new CliError('INVALID_INPUT', `${path} is not a regular file.`, 2);
  if (info.size > PROJECT_LIMIT) throw new CliError('INVALID_INPUT', 'File exceeds 32 MiB.', 2);
  // Synchronous read avoids racing between validation and parsing for small pinned files.
  return readFileSync(path, 'utf8');
}

async function loadSuiteForRun(
  root: string,
  manifest: SoroboxManifestV1,
  suiteRef: string,
): Promise<SuiteDefinition> {
  const pinned = manifest.suites.find((item) => item.id === suiteRef);
  let path: string;
  let expectedDigest: string | undefined;
  if (pinned) {
    path = resolveManifestPath(root, pinned.path);
    expectedDigest = pinned.sha256;
  } else {
    const safe = validateRelativeRepoPath(suiteRef, 'suite path');
    path = resolveManifestPath(root, safe);
  }
  if (!existsSync(path)) throw new CliError('MISSING_PINNED_FILE', `Suite file ${suiteRef} was not found.`, 2);
  const info = lstatSync(path);
  if (!info.isFile() || info.isSymbolicLink()) throw new CliError('INVALID_INPUT', 'Suite path must be a regular file.', 2);
  if (info.size > 1024 * 1024) throw new CliError('INVALID_SUITE', 'Suite file exceeds 1 MiB.', 2);
  const text = await readFile(path, 'utf8');
  if (expectedDigest && sha256(text) !== expectedDigest)
    throw new CliError('DIGEST_MISMATCH', `Suite file ${pinned!.path} does not match its manifest digest.`, 2);
  const suite = parseSuiteJson(text);
  if (pinned?.revision !== undefined && pinned.revision !== suite.revision)
    throw new CliError('INVALID_SUITE', `Suite revision ${suite.revision} does not match manifest pin ${pinned.revision}.`, 2);
  return suite;
}

async function saveProjectArtifacts(service: PlaygroundService, project: ProjectFile) {
  const pg = project.playground;
  if (!pg) return;
  for (const contract of pg.contracts) {
    const bytes = Buffer.from(contract.wasm, 'base64');
    if (bytes.toString('base64') !== contract.wasm || sha256(bytes) !== contract.sha256)
      throw new CliError('INVALID_ARTIFACT', `Project artifact ${contract.fileName} failed digest verification.`, 2);
    try {
      const existing = service.store.getArtifact('art_' + contract.sha256);
      if (existing.storedBytesVerified) continue;
    } catch {
      /* save below */
    }
    const saved = await service.saveArtifact(bytes, contract.fileName);
    if (saved.artifact.sha256 !== contract.sha256)
      throw new CliError('INVALID_ARTIFACT', `Artifact ${contract.fileName} digest changed during inspection.`, 2);
  }
}

async function executeSuite(input: {
  root: string;
  manifest: SoroboxManifestV1;
  suite: SuiteDefinition;
  cases?: string[];
  override?: { contract: string; version: string; alias?: string; sha256: string; fileName: string; bytes: Buffer };
}): Promise<{ report: MachineReportV1; job: SuiteJob; suite: SuiteDefinition }> {
  const { root, manifest, suite, override } = input;
  const sourceMode = manifest.backend.offline ? 'offline' : 'live';
  const scenarioSources = new Map<string, ScenarioSource>();
  for (const entry of suite.entries) {
    const key = entry.scenario.id + '@' + entry.scenario.revision;
    if (scenarioSources.has(key)) continue;
    scenarioSources.set(key, loadScenarioForPin(root, manifest, entry.scenario, override));
  }
  return withCliLab(undefined, async ({ lab, service }) => {
    for (const source of scenarioSources.values()) await saveProjectArtifacts(service, source.project);
    if (override) {
      const saved = await service.saveArtifact(override.bytes, override.fileName);
      if (saved.artifact.sha256 !== override.sha256)
        throw new CliError('INVALID_ARTIFACT', `Override artifact digest mismatch for version ${override.version}.`, 2);
    }
    const environments = new Map<string, Scenario['setup']['environment']>();
    const scenarios: Scenario[] = [];
    for (const source of scenarioSources.values()) {
      const env = source.scenario.setup.environment;
      const existing = environments.get(env.id);
      if (existing && JSON.stringify(existing) !== JSON.stringify(env))
        throw new CliError('CONFLICT', `Environment ${env.id} differs between pinned scenarios.`, 2);
      environments.set(env.id, structuredClone(env));
      scenarios.push(source.scenario);
    }
    lab.restoreConfigs({
      contracts: [],
      environments: [...environments.values()],
      scenarios: scenarios.filter((s) => !scenarios.some((other) => other.id === s.id && other.version > s.version)),
      registry: {
        contracts: [], versions: [],
        scenarioRevisions: scenarios.filter((s) => scenarios.some((other) => other.id === s.id && other.version > s.version)),
      },
      reports: [],
    });
    if (sourceMode === 'offline') {
      for (const pin of manifest.fixtures) {
        const text = requireFsText(resolveManifestPath(root, pin.path));
        if (sha256(text) !== pin.sha256) throw new CliError('DIGEST_MISMATCH', 'Fixture changed: ' + pin.path, 2);
        const fixture = parseFixture(JSON.parse(text));
        if (fixture.id !== pin.id) throw new CliError('INVALID_MANIFEST', 'Fixture ID differs from pin: ' + pin.path, 2);
        lab.saveFixture(fixture);
      }
    }
    const savedSuite = lab.saveSuite(suite);
    const started = lab.startSuiteJob({
      backend: manifest.backend,
      source: sourceMode,
      suiteId: savedSuite.suite.id,
      revision: savedSuite.suite.revision,
      ...(input.cases?.length ? { cases: input.cases } : {}),
      requestId: randomUUID(),
    });
    const job = await lab.waitForSuiteJob(started.job.id);
    const runs = new Map<string, LabRun>();
    for (const item of job.cases)
      if (item.runId) {
        try {
          runs.set(item.runId, lab.report(item.runId));
        } catch {
          /* missing run evidence is surfaced by policy as incomplete */
        }
      }
    const report = reportFromJob({ job, suite: savedSuite.suite, runs, suiteHash: savedSuite.hash });
    return { report, job, suite: savedSuite.suite };
  });
}

function reportExitCode(report: MachineReportV1, policy?: PolicyEvaluation): number {
  if (policy?.verdict === 'fail') return 1;
  if (policy?.verdict === 'unevaluable') return 3;
  if (report.verdict === 'passed') return 0;
  if (report.verdict === 'failed') return 1;
  if (report.verdict === 'cancelled') return 130;
  return 3;
}

function formatReport(report: MachineReportV1, format: string | undefined): string {
  const chosen = format ?? 'text';
  if (chosen === 'json') return JSON.stringify(report, null, 2) + '\n';
  if (chosen === 'junit') return serializeJUnit(report);
  if (chosen === 'text') return renderTextReport(report);
  throw new CliError('INVALID_ARGUMENT', `Unsupported report format "${chosen}".`, 2, 'Use text, json or junit.');
}

export async function runTestCommand(args: string[]): Promise<number> {
  const parsed = parseCommandArgs(args, {
    value: ['root', 'suite', 'format', 'out', 'baseline', 'data'],
    repeatable: ['case'],
    bool: ['offline', 'help'],
  });
  if (parsed.flags.has('help')) {
    printDiagnostic(
      'Usage: sorobox test [--offline] [--suite <id|path>] [--case <key>] [--root <dir>] [--baseline <report.json>] [--format text|json|junit] [--out <file>]',
    );
    return 0;
  }
  const start = resolve(parsed.values.root ?? process.cwd());
  const root = findManifestRoot(start);
  const { manifest } = readManifestFile(root);
  if (parsed.flags.has('offline')) manifest.backend.offline = true;
  const validation = validateManifest(root, manifest);
  if (!validation.valid) {
    for (const error of validation.errors) printDiagnostic(`MANIFEST ${error.code}: ${error.message}`);
    throw new CliError('INVALID_MANIFEST', validation.errors[0]!.message, 2, validation.errors[0]!.next);
  }
  for (const warning of validation.warnings) printDiagnostic(`MANIFEST WARNING: ${warning}`);
  const suiteRef =
    parsed.values.suite ??
    (manifest.suites.length === 1 ? manifest.suites[0]!.id : undefined);
  if (!suiteRef)
    throw new CliError('INVALID_ARGUMENT', 'Pass --suite <id|path> (the manifest pins no single suite).', 2);
  const suite = await loadSuiteForRun(root, manifest, suiteRef);
  const cases = parsed.lists.case ?? [];
  if (cases.length) {
    for (const key of cases) {
      const candidate = await (async () => {
        // Selection is validated inside Lab; preflight here reports a clear error.
        return suite.entries.some((entry) => entry.cases.some((row) => row.id === key || `${entry.id}/${row.id}` === key));
      })();
      if (!candidate) throw new CliError('INVALID_CASE_SELECTION', `Case "${key}" does not exist in suite ${suite.id}@${suite.revision}.`, 2);
    }
  }
  const { report } = await executeSuite({ root, manifest, suite, ...(cases.length ? { cases } : {}) });
  let finalReport = report;
  let policy: PolicyEvaluation | undefined;
  if (parsed.values.baseline) {
    const baseline = parseMachineReport(await readBoundedText(resolve(parsed.values.baseline)));
    policy = evaluateRegressionPolicy(baseline, report, manifest.policy);
    finalReport = attachPolicy(report, policy);
  }
  const output = formatReport(finalReport, parsed.values.format);
  if (parsed.values.out) {
    await writeOutputFile(parsed.values.out, output);
    printDiagnostic(`Wrote ${parsed.values.format ?? 'text'} report to ${parsed.values.out} (${finalReport.verdict}${policy ? `, policy ${policy.verdict}` : ''})`);
  } else process.stdout.write(output);
  for (const reason of finalReport.skippedReasons.slice(0, 20)) printDiagnostic(`SKIP: ${reason}`);
  if (policy) for (const item of policy.violations) printDiagnostic(`POLICY ${item.rule}: ${item.message}`);
  if (policy) for (const item of policy.unevaluable) printDiagnostic(`UNEVALUABLE ${item.rule}: ${item.reason}`);
  return reportExitCode(finalReport, policy);
}

export async function runCompareCommand(args: string[]): Promise<number> {
  if (!args.some((arg) => arg.startsWith('--'))) {
    const [a, b] = args;
    if (!a || !b)
      throw new CliError('INVALID_ARGUMENT', 'Usage: sorobox compare <baseline-report.json> <candidate-report.json> or sorobox compare --contract <name> --versions <a> <b> --suite <id>.', 2);
    const baseline = JSON.parse(await readBoundedText(resolve(a)));
    if (baseline?.format === 'sorobox-report') {
      const candidate = parseMachineReport(await readBoundedText(resolve(b)));
      const policy = evaluateRegressionPolicy(parseMachineReport(baseline), candidate);
      process.stdout.write(JSON.stringify(policy, null, 2) + '\n');
      return reportExitCode(candidate, policy);
    }
    const { compareReportFiles } = await import('./run.js');
    const result = await compareReportFiles(a, b);
    process.stdout.write(JSON.stringify(result, null, 2) + '\n');
    return result.summary.matched ? 0 : 1;
  }
  // Support the documented `--versions v1 v2` form as well as repeated flags.
  const normalizedArgs: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (
      arg === '--versions' &&
      args[i + 1] !== undefined &&
      !args[i + 1]!.startsWith('--') &&
      args[i + 2] !== undefined &&
      !args[i + 2]!.startsWith('--')
    ) {
      normalizedArgs.push('--versions', args[i + 1]!, '--versions', args[i + 2]!);
      i += 2;
      continue;
    }
    normalizedArgs.push(arg);
  }
  const parsed = parseCommandArgs(normalizedArgs, {
    value: ['root', 'contract', 'versions', 'suite', 'alias', 'format', 'out', 'policy'],
    repeatable: ['versions', 'case'],
    bool: ['offline', 'help'],
  });
  if (parsed.flags.has('help')) {
    printDiagnostic('Usage: sorobox compare [--offline] --contract <name> --versions <a> <b> --suite <id|path> [--alias <alias>] [--format json|text] [--out <file>]');
    return 0;
  }
  const start = resolve(parsed.values.root ?? process.cwd());
  const root = findManifestRoot(start);
  const { manifest } = readManifestFile(root);
  if (parsed.flags.has('offline')) manifest.backend.offline = true;
  const validation = validateManifest(root, manifest);
  if (!validation.valid)
    throw new CliError('INVALID_MANIFEST', validation.errors[0]!.message, 2, validation.errors[0]!.next);
  const contractName = parsed.values.contract;
  if (!contractName) throw new CliError('INVALID_ARGUMENT', 'Pass --contract <name>.', 2);
  const contract = manifest.contracts[contractName];
  if (!contract) throw new CliError('CONTRACT_NOT_FOUND', `Contract "${contractName}" is not declared in sorobox.json.`, 2);
  const versions = parsed.lists.versions ?? [];
  if (versions.length !== 2)
    throw new CliError('INVALID_ARGUMENT', 'Pass --versions <baseline> <candidate> (two exact pinned labels).', 2);
  const [labelA, labelB] = versions as [string, string];
  const versionA = contract.versions[labelA];
  const versionB = contract.versions[labelB];
  if (!versionA || !versionB)
    throw new CliError('CONTRACT_NOT_FOUND', `Choose pinned versions of ${contractName}: available ${Object.keys(contract.versions).join(', ') || 'none'}.`, 2);
  const suiteRef = parsed.values.suite ?? (manifest.suites.length === 1 ? manifest.suites[0]!.id : undefined);
  if (!suiteRef) throw new CliError('INVALID_ARGUMENT', 'Pass --suite <id|path>.', 2);
  const suite = await loadSuiteForRun(root, manifest, suiteRef);
  const loadVersion = async (label: string) => {
    const version = contract.versions[label]!;
    const absolute = resolveManifestPath(root, version.artifact.path);
    const bytes = await readFile(absolute);
    if (sha256(bytes) !== version.artifact.sha256)
      throw new CliError('DIGEST_MISMATCH', `Artifact for ${contractName}@${label} does not match its manifest digest.`, 2);
    return {
      contract: contractName,
      version: label,
      ...(parsed.values.alias ? { alias: parsed.values.alias } : {}),
      sha256: version.artifact.sha256,
      fileName: basename(version.artifact.path),
      bytes,
    };
  };
  const overrideA = await loadVersion(labelA);
  const overrideB = await loadVersion(labelB);
  const cases = parsed.lists.case ?? [];
  const [baselineRun, candidateRun] = [
    await executeSuite({ root, manifest, suite, ...(cases.length ? { cases } : {}), override: overrideA }),
    await executeSuite({ root, manifest, suite, ...(cases.length ? { cases } : {}), override: overrideB }),
  ];
  const policy = evaluateRegressionPolicy(baselineRun.report, candidateRun.report, manifest.policy, {
    versionComparison: true,
  });
  const report = parseMachineReport({
    ...attachPolicy(candidateRun.report, policy),
    comparison: {
      baselineReportId: baselineRun.report.id,
      matched: policy.verdict === 'pass',
      controlled: policy.verdict !== 'unevaluable' && policy.violations.every((item) => item.rule !== 'incomparable'),
      summary: policy.summary,
    },
  });
  const compareOutput = formatReport(report, parsed.values.format);
  if (parsed.values.out) {
    await writeOutputFile(parsed.values.out, compareOutput);
    printDiagnostic(
      `Wrote ${parsed.values.format ?? 'text'} comparison report to ${parsed.values.out} (${report.verdict}, policy ${policy.verdict})`,
    );
  } else process.stdout.write(compareOutput);
  for (const item of policy.violations) printDiagnostic(`POLICY ${item.rule}: ${item.message}`);
  for (const item of policy.unevaluable) printDiagnostic(`UNEVALUABLE ${item.rule}: ${item.reason}`);
  return reportExitCode(report, policy);
}

// --- report conversion ---
export async function runReportCommand(args: string[]): Promise<number> {
  const parsed = parseCommandArgs(args, {
    value: ['format', 'out'],
    bool: ['help'],
  });
  if (parsed.flags.has('help')) {
    printDiagnostic('Usage: sorobox report <result.json> --format junit|json|text [--out <file>]');
    return 0;
  }
  const input = parsed.positionals[0];
  if (!input) throw new CliError('INVALID_ARGUMENT', 'Pass a SoroBox JSON report.', 2);
  const format = parsed.values.format ?? 'junit';
  const report = parseMachineReport(await readBoundedText(resolve(input)));
  const output = formatReport(report, format);
  if (parsed.values.out) {
    await writeOutputFile(parsed.values.out, output);
    printDiagnostic(`Converted ${input} (${report.verdict}) to ${format} at ${parsed.values.out}; input verdict retained.`);
  } else process.stdout.write(output);
  return 0;
}

// --- bundle commands ---
export async function runBundleCommand(args: string[]): Promise<number> {
  const sub = args[0];
  if (!sub || sub === '--help' || sub === 'help') {
    printDiagnostic(
      'Usage: sorobox bundle preview <bundle.json> | sorobox bundle export --run <run-or-report.json> --project <project.sorobox.json> --out <bundle.json> [--fixture <fixture.json>] [--mode replayable|derived|evidence-only] [--name <name>] | sorobox bundle replay <bundle.json> [--data <dir>] [--rebind-signers]',
    );
    return sub ? 0 : 2;
  }
  if (sub === 'preview') {
    const parsed = parseCommandArgs(args.slice(1), { value: ['format'], bool: ['help'] });
    const file = parsed.positionals[0];
    if (!file) throw new CliError('INVALID_ARGUMENT', 'Pass a debug bundle file.', 2);
    const bundle = parseDebugBundle(JSON.parse(await readBoundedText(resolve(file))));
    const preview = previewDebugBundle(bundle);
    if (parsed.values.format === 'text') {
      process.stdout.write(
        `Bundle ${preview.id} · ${preview.mode} · ${preview.name}\n` +
          `Artifacts: ${preview.artifacts.length} · Records: ${preview.recordCount} · Replayable: ${preview.replayable}\n` +
          preview.warnings.map((warning) => `Warning: ${warning}`).join('\n') +
          (preview.warnings.length ? '\n' : ''),
      );
    } else process.stdout.write(JSON.stringify(preview, null, 2) + '\n');
    return 0;
  }
  if (sub === 'export') {
    const parsed = parseCommandArgs(args.slice(1), {
      value: ['run', 'project', 'fixture', 'mode', 'name', 'out', 'case'],
      bool: ['help'],
    });
    if (!parsed.values.run || !parsed.values.project || !parsed.values.out)
      throw new CliError('INVALID_ARGUMENT', 'bundle export needs --run, --project and --out.', 2);
    const project = parseProject(await readBoundedText(resolve(parsed.values.project)));
    const pg = project.playground;
    if (!pg) throw new CliError('INVALID_PROJECT', 'Project has no private playground data.', 2);
    const rawRun = JSON.parse(await readBoundedText(resolve(parsed.values.run)));
    let run: LabRun;
    if (rawRun?.format === 'sorobox-report') {
      const report = parseMachineReport(rawRun);
      const chosen = parsed.values.case
        ? report.cases.find((item) => item.key === parsed.values.case)
        : report.cases.find((item) => item.report) ?? report.cases[0];
      if (!chosen?.report) throw new CliError('INVALID_REPORT', 'Selected report case has no embedded run evidence.', 2);
      run = chosen.report;
    } else {
      run = (rawRun?.run ?? rawRun) as LabRun;
    }
    if (!run || typeof run !== 'object' || !Array.isArray(run.entries) || !run.setup?.environment)
      throw new CliError('INVALID_REPORT', 'Run JSON is not a SoroBox report.', 2);
    const scenario = run.scenario;
    if (scenario && ![...pg.scenarios, ...(pg.registry?.scenarioRevisions ?? [])].some(
      (item) => item.id === scenario.id && item.version === scenario.version))
      throw new CliError('INVALID_REPORT', 'Project does not contain the recorded scenario revision.', 2);
    const fixture: FixtureManifestV1 | undefined = parsed.values.fixture
      ? parseFixture(JSON.parse(await readBoundedText(resolve(parsed.values.fixture))))
      : undefined;
    const shas = new Set<string>(fixture?.artifacts.map((item) => item.sha256));
    for (const id of run.setup.installations ?? []) shas.add(id.slice(4));
    for (const plan of deploymentPlans(run.setup)) shas.add(plan.artifactId.slice(4));
    for (const dep of [run.deployment, ...(run.deployments ?? [])]) {
      const sha = dep?.verifiedCodeSha256 ?? dep?.artifactSha256;
      if (sha) shas.add(sha);
    }
    const artifacts = [...shas]
      .map((sha) => pg.contracts.find((item) => item.sha256 === sha))
      .filter((item): item is NonNullable<typeof item> => Boolean(item))
      .map((item) => ({
        fileName: item.fileName,
        sha256: item.sha256,
        bytes: Buffer.from(item.wasm, 'base64'),
        requiredProtocol: 30,
      }));
    const bundle = createDebugBundle({
      name: parsed.values.name ?? `${run.name} · selected failure`,
      mode: (parsed.values.mode ?? (fixture ? 'replayable' : 'evidence-only')) as DebugBundleMode,
      run,
      ...(scenario ? { scenario } : {}),
      ...(fixture ? { fixture } : {}),
      artifacts,
      signed: !!run.setup.environment.signed,
      ...(run.protocol !== undefined ? { protocol: run.protocol } : {}),
      ...(run.authorizationMode ? { authorizationMode: run.authorizationMode } : {}),
      ...(fixture ? { capabilities: ['state.captured-offline'] } : {}),
    });
    await writeOutputFile(parsed.values.out, JSON.stringify(bundle, null, 2) + '\n');
    process.stdout.write(JSON.stringify({ path: resolve(parsed.values.out), preview: previewDebugBundle(bundle) }, null, 2) + '\n');
    return 0;
  }
  if (sub === 'replay') {
    const parsed = parseCommandArgs(args.slice(1), {
      value: ['data', 'out', 'format'],
      bool: ['rebind-signers', 'help'],
    });
    const file = parsed.positionals[0];
    if (!file) throw new CliError('INVALID_ARGUMENT', 'Pass a debug bundle file.', 2);
    const raw = JSON.parse(await readBoundedText(resolve(file)));
    const bundle = parseDebugBundle(raw);
    const result = await withCliLab(parsed.values.data, async ({ lab }) => {
      await lab.importDebugBundle(bundle);
      const replayed = await lab.replayDebugBundle(bundle.manifest.id, {
        rebindSigners: parsed.flags.has('rebind-signers'),
      });
      return {
        bundleId: bundle.manifest.id,
        mode: bundle.manifest.mode,
        replay: replayed.replay,
        run: summarizeRun(replayed.run),
        cleanup: replayed.run.cleanup,
        transport: replayed.run.transport ?? null,
      };
    });
    const output = JSON.stringify(result, null, 2) + '\n';
    if (parsed.values.out) {
      await writeOutputFile(parsed.values.out, output);
      printDiagnostic(`Wrote bundle replay result to ${parsed.values.out}`);
    } else process.stdout.write(output);
    return result.replay.matchedExpected && result.cleanup === 'Complete' ? 0 : 1;
  }
  throw new CliError('INVALID_ARGUMENT', `Unknown bundle subcommand "${sub}".`, 2);
}

export function roadmapHelp(): string {
  return `SoroBox CLI

New workflow commands:
  sorobox prove <failed-testnet-hash> --wasm <fixed.wasm> --out <regression.json>
      Capture testnet reads and compare both versions privately. Never submits a public call.
  sorobox run <regression.json> --offline
      Verify the exported comparison with two disposable workers. Use --check for validation only.
  sorobox fixture inspect <regression.json>
      Inspect the recorded transaction identity, budgets and expected changes without Docker.
  sorobox testnet deploy --wasm <fixed.wasm> --source-env SOROBOX_TESTNET_SECRET [--fixture <regression.json>]
      Verify privately by default. Only --submit deploys a new contract to testnet. Disabled in CI.
  sorobox init [--root <dir>] [--name <name>]
      Create sorobox.json without overwriting existing files.
  sorobox build --contract <name> [--root <dir>] [--data <dir>] [--out <file>]
                [--approve <configuration-digest>] [--register] [--json]
      Build a trusted Cargo crate with a fixed argument vector in an isolated
      target directory. Without --approve, prints the reviewed configuration
      digest and exits 2; any manifest, lockfile or toolchain change requires
      a fresh approval. --register pins a new version only when bytes change
      and never moves current/baseline pointers automatically.
  sorobox standalone <contract.wasm> <function> [i32:N|xdr:BASE64 ...] [--apply]
      Deploy a zero-argument constructor on an isolated Quickstart ledger, simulate,
      and optionally apply before removing the container. Requires the pinned image.
  sorobox history compare-archive <reference.json> <ledger> <contract>
      Compare all recorded keys with a pinned archive at one ledger.
  sorobox test [--offline] [--suite <id|path>] [--case <key>] [--root <dir>]
               [--baseline <report.json>] [--format text|json|junit] [--out <file>]
      Run a pinned suite through the private engine and apply the manifest
      regression policy when --baseline is supplied. Offline execution requires
      a matching fixture for each selected case. Set backend.offline to false
      explicitly to permit live testnet reads.
  sorobox compare [--offline] --contract <name> --versions <baseline> <candidate>
                  --suite <id|path> [--alias <alias>] [--format json|text]
      Run the same suite against two pinned contract versions from clean
      private states and evaluate the regression policy.
  sorobox compare <baseline-report.json> <candidate-report.json>
      Preserve the two-file report comparison interface.
  sorobox report <result.json> --format junit|json|text [--out <file>]
      Convert a machine report; conversion succeeds and retains the verdict.
  sorobox bundle preview <bundle.json>
  sorobox bundle export --run <run-or-report.json> --project <project.sorobox.json>
                        --out <bundle.json> [--fixture <fixture.json>]
                        [--mode replayable|derived|evidence-only] [--name <name>]
  sorobox bundle replay <bundle.json> [--data <dir>] [--rebind-signers]
      Import a validated debug bundle as a copy and replay it offline with
      upstream reads denied.

Exit codes (new workflow commands):
  0   complete success (or successful report conversion)
  1   assertion, case or policy failure
  2   invalid configuration, manifest, argument or untrusted build workspace
  3   missing capability, infrastructure failure or inconclusive evidence
  130 interrupted or cancelled build/replay

Older commands are preserved: checkpoint1, checkpoint1:live, cleanup, backup,
run, capture, fixture, history, compare (two files). Run "sorobox help" for
this summary. Diagnostics always go to stderr; machine output goes to stdout
or the requested --out file.`;
}
