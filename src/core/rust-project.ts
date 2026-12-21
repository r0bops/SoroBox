// Trusted local Rust/Soroban project integration shared by the desktop shell,
// browser UI and CLI. Discovery is read-only; build scripts and procedural
// macros execute arbitrary local code, so every build requires an explicit,
// reviewed folder grant bound to the exact configuration digest.

import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { PlaygroundError } from './playground-errors.js';

export const RUST_BUILD_LIMITS = {
  manifestBytes: 1024 * 1024,
  sourceBytes: 4 * 1024 * 1024,
  wasmBytes: 1024 * 1024,
  crates: 64,
  membersScanned: 2000,
  diagnostics: 500,
  diagnosticText: 2000,
  logBytes: 512 * 1024,
  timeoutMs: 10 * 60 * 1000,
  cancelGraceMs: 3000,
  grants: 32,
  configFiles: 256,
  debounceMs: 350,
  ignoredDirectories: ['target', '.git', 'node_modules', '.soroban', 'dist', '.cache'],
} as const;

export interface CargoCrate {
  name: string;
  manifestPath: string;
  relativeDir: string;
  packageName: string;
  version?: string;
  license?: string;
  crateTypes: string[];
  cdylib: boolean;
  soroban: boolean;
  hasConstructor?: boolean;
}

export interface CargoWorkspaceDiscovery {
  canonicalRoot: string;
  manifestPath: string;
  relativeManifest: string;
  lockfilePresent: boolean;
  workspace: boolean;
  members: CargoCrate[];
  candidates: CargoCrate[];
  toolchain?: { file: string; channel?: string };
  configurationDigest: string;
  configurationFiles: Array<{ relativePath: string; sha256: string; bytes: number }>;
  warnings: string[];
}

export interface FolderGrant {
  id: string;
  label: string;
  canonicalRoot: string;
  grantedAt: string;
  trustedAt?: string;
  reviewedConfigDigest?: string;
  reviewedFiles?: string[];
  revokedAt?: string;
}

export interface RustDiagnostic {
  level: 'error' | 'warning' | 'note' | 'help' | 'info';
  message: string;
  code?: string;
  file?: string;
  line?: number;
  column?: number;
  rendered?: string;
}

export interface RustBuildResult {
  ok: boolean;
  cancelled: boolean;
  timedOut: boolean;
  exitCode: number | null;
  crate: string;
  argv: string[];
  durationMs: number;
  diagnostics: RustDiagnostic[];
  diagnosticCount: number;
  logTail: string;
  wasm?: { path: string; fileName: string; sha256: string; bytes: Buffer };
  error?: string;
  errorCode?: string;
}

function rustError(code: string, message: string, next: string, status = 422): never {
  throw new PlaygroundError(code, status, message, next);
}

function sha256(data: Buffer | string): string {
  return createHash('sha256').update(data).digest('hex');
}

function safeText(text: string, max = 2000): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, ' ').slice(0, max);
}

/** Resolve a relative path inside a canonical root, rejecting escapes and symlink tricks. */
export function resolveContainedPath(root: string, candidate: string): string {
  if (typeof candidate !== 'string' || !candidate.trim() || candidate.length > 512 || candidate.includes('\0'))
    rustError('INVALID_PATH', 'Path is empty, too long or contains control characters.', 'Choose a path inside the granted folder.');
  if (isAbsolute(candidate) || /^[a-zA-Z]:/.test(candidate) || /^[a-z][a-z0-9+.-]*:/i.test(candidate))
    rustError('PATH_ESCAPE', 'Absolute paths, URLs and drive-qualified paths are not accepted inside a folder grant.', 'Use a relative path inside the granted folder.');
  const normalized = candidate.replace(/\\/g, '/');
  if (normalized.split('/').some((part) => part === '..'))
    rustError('PATH_ESCAPE', 'Path traversal outside the granted folder is blocked.', 'Use a relative path inside the granted folder.');
  const base = realpathSync(root);
  let full = resolve(base, normalized);
  const rel = relative(base, full);
  if (rel.startsWith('..') || isAbsolute(rel))
    rustError('PATH_ESCAPE', 'Path resolves outside the granted folder.', 'Choose a file inside the granted folder.');
  try {
    full = realpathSync(full);
  } catch {
    /* Missing files are reported by callers; containment still checked lexically. */
  }
  const finalRel = relative(base, full);
  if (finalRel.startsWith('..') || isAbsolute(finalRel))
    rustError('PATH_ESCAPE', 'Symlink resolves outside the granted folder.', 'Replace the symlink or choose a contained file.');
  if (lstatSync(resolve(base, normalized), { throwIfNoEntry: false })?.isSymbolicLink()) {
    // A symlink that resolves inside the grant is allowed only if its target stays inside;
    // any escape was caught above by the realpath check.
  }
  return full;
}

function insideRoot(root: string, candidate: string): boolean {
  const rel = relative(root, candidate);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

function stripTomlComments(text: string): string {
  return text
    .split(/\r?\n/)
    .map((line) => {
      let inString = false;
      let out = '';
      for (let i = 0; i < line.length; i++) {
        const ch = line[i]!;
        if (ch === '"' && line[i - 1] !== '\\') inString = !inString;
        if (ch === '#' && !inString) break;
        out += ch;
      }
      return out;
    })
    .join('\n');
}

function arrayFromManifest(text: string, key: string): string[] {
  const match = new RegExp(`${key}\\s*=\\s*\\[([\\s\\S]*?)\\]`).exec(text);
  if (!match) return [];
  return [...match[1]!.matchAll(/["']([^"']+)["']/g)].map((item) => item[1]!);
}

function parseCrateManifest(text: string, manifestAbs: string, root: string, workspaceManifestText: string): CargoCrate {
  const clean = stripTomlComments(text);
  const packageSection = /\[package\]([\s\S]*?)(?=\n\[|$)/.exec(clean)?.[1] ?? '';
  const libSection = /\[lib\]([\s\S]*?)(?=\n\[|$)/.exec(clean)?.[1] ?? '';
  const depSection = /\[dependencies\]([\s\S]*?)(?=\n\[|$)/.exec(clean)?.[1] ?? '';
  const name = /^\s*name\s*=\s*["']([^"']+)["']/m.exec(packageSection)?.[1]?.trim();
  if (!name || !/^[A-Za-z0-9_-]{1,64}$/.test(name))
    rustError('INVALID_CARGO_MANIFEST', `Crate manifest ${relative(root, manifestAbs)} has no valid package name.`, 'Fix the Cargo manifest.');
  const version = /^\s*version\s*=\s*["']([^"']+)["']/m.exec(packageSection)?.[1]?.slice(0, 32);
  const license = /^\s*license\s*=\s*["']([^"']+)["']/m.exec(packageSection)?.[1]?.slice(0, 64);
  const crateTypes = arrayFromManifest(libSection, 'crate-type');
  const deps = new Set<string>();
  for (const line of depSection.split('\n')) {
    const dep = /^\s*([A-Za-z0-9_-]+)(?:\.[A-Za-z0-9_-]+)?\s*=/.exec(line)?.[1];
    if (dep) deps.add(dep);
  }
  const workspaceDeps = /\[workspace\.dependencies\]([\s\S]*?)(?=\n\[|$)/.exec(stripTomlComments(workspaceManifestText))?.[1] ?? '';
  const workspaceHasSdk = /^\s*soroban-sdk\s*=/m.test(workspaceDeps);
  const soroban =
    [...deps].some((dep) => dep === 'soroban-sdk' || dep.startsWith('soroban-sdk')) ||
    (/soroban-sdk\.workspace\s*=\s*true/.test(depSection) && workspaceHasSdk) ||
    [...deps].some((dep) => dep === 'soroban-sdk');
  const relativeDir = relative(root, dirname(manifestAbs)) || '.';
  return {
    name,
    manifestPath: manifestAbs,
    relativeDir,
    packageName: name,
    ...(version ? { version } : {}),
    ...(license ? { license } : {}),
    crateTypes,
    cdylib: crateTypes.includes('cdylib'),
    soroban,
  };
}

function expandMemberPattern(root: string, pattern: string): string[] {
  const parts = pattern.replace(/\\/g, '/').split('/');
  const results: string[] = [];
  const scan = (dir: string, index: number, depth: number) => {
    if (results.length > RUST_BUILD_LIMITS.membersScanned - 1) return;
    if (depth > 8) return;
    if (index >= parts.length) {
      results.push(dir);
      return;
    }
    const part = parts[index]!;
    if (part === '*' || part === '**') {
      const entries = readdirSync(dir, { withFileTypes: true }).slice(0, RUST_BUILD_LIMITS.membersScanned);
      for (const entry of entries) {
        if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
        if ((RUST_BUILD_LIMITS.ignoredDirectories as readonly string[]).includes(entry.name)) continue;
        const child = resolve(dir, entry.name);
        if (!insideRoot(root, child)) continue;
        if (part === '*') scan(child, index + 1, depth + 1);
        else {
          scan(child, index, depth + 1);
          scan(child, index + 1, depth + 1);
        }
      }
      return;
    }
    const next = resolve(dir, part);
    if (!insideRoot(root, next)) return;
    if (existsSync(next) && lstatSync(next).isDirectory()) scan(next, index + 1, depth + 1);
  };
  scan(root, 0, 0);
  return results;
}

export function discoverCargoWorkspace(rootInput: string): CargoWorkspaceDiscovery {
  if (typeof rootInput !== 'string' || !rootInput.trim())
    rustError('INVALID_PATH', 'Choose a Cargo workspace folder.', 'Select a local folder containing Cargo.toml.');
  let canonicalRoot: string;
  try {
    canonicalRoot = realpathSync(rootInput);
  } catch {
    rustError('MISSING_DEPENDENCY', 'Workspace folder does not exist.', 'Choose an existing local Cargo workspace.');
  }
  const rootStat = statSync(canonicalRoot);
  if (!rootStat.isDirectory())
    rustError('INVALID_PATH', 'Selected path is not a directory.', 'Choose a local Cargo workspace folder.');
  const manifestPath = resolve(canonicalRoot, 'Cargo.toml');
  if (!existsSync(manifestPath))
    rustError('INVALID_CARGO_MANIFEST', 'Cargo.toml was not found in the selected folder.', 'Choose the workspace root containing Cargo.toml.');
  const manifestStat = lstatSync(manifestPath);
  if (!manifestStat.isFile() || manifestStat.isSymbolicLink())
    rustError('INVALID_CARGO_MANIFEST', 'Cargo.toml must be a regular file inside the grant.', 'Choose the actual workspace manifest.');
  if (manifestStat.size > RUST_BUILD_LIMITS.manifestBytes)
    rustError('INVALID_CARGO_MANIFEST', 'Cargo.toml exceeds the 1 MiB manifest limit.', 'Reduce manifest size.');
  const manifestText = readFileSync(manifestPath, 'utf8');
  const workspace = /\[workspace\]/.test(stripTomlComments(manifestText));
  const warnings: string[] = [];
  const memberPaths: string[] = [];
  if (workspace) {
    const members = arrayFromManifest(stripTomlComments(manifestText), 'members');
    if (!members.length) warnings.push('Workspace has no members declared.');
    for (const pattern of members.slice(0, RUST_BUILD_LIMITS.crates)) {
      if (isAbsolute(pattern) || pattern.split('/').includes('..')) {
        warnings.push(`Ignored unsafe workspace member pattern "${pattern}".`);
        continue;
      }
      if (pattern.includes('*')) {
        memberPaths.push(...expandMemberPattern(canonicalRoot, pattern));
      } else {
        const candidate = resolveContainedPath(canonicalRoot, pattern);
        if (existsSync(candidate)) memberPaths.push(candidate);
        else warnings.push(`Workspace member ${pattern} is missing.`);
      }
    }
    if (members.length > RUST_BUILD_LIMITS.crates) warnings.push('Workspace member limit reached; extra members were not scanned.');
  } else if (/\[package\]/.test(stripTomlComments(manifestText))) {
    memberPaths.push(canonicalRoot);
  } else warnings.push('Cargo.toml has neither [workspace] nor [package].');
  const lockPath = resolve(canonicalRoot, 'Cargo.lock');
  const lockfilePresent = existsSync(lockPath) && lstatSync(lockPath).isFile();
  const crates: CargoCrate[] = [];
  const seen = new Set<string>();
  for (const dir of memberPaths.slice(0, RUST_BUILD_LIMITS.crates)) {
    const crateManifest = resolve(dir, 'Cargo.toml');
    if (!existsSync(crateManifest) || lstatSync(crateManifest).isSymbolicLink()) continue;
    if (!insideRoot(canonicalRoot, realpathSync(crateManifest))) continue;
    try {
      const parsed = parseCrateManifest(
        readFileSync(crateManifest, 'utf8'),
        realpathSync(crateManifest),
        canonicalRoot,
        manifestText,
      );
      if (seen.has(parsed.name)) {
        warnings.push(`Duplicate crate name ${parsed.name} skipped.`);
        continue;
      }
      seen.add(parsed.name);
      crates.push(parsed);
    } catch (error) {
      warnings.push((error as Error).message);
    }
  }
  const candidates = crates.filter((crate) => crate.cdylib);
  if (!candidates.length) warnings.push('No cdylib crate was discovered in this workspace.');
  if (candidates.length) warnings.push('Build scripts and procedural macros in this workspace execute local code on your machine when built.');
  if (candidates.length && !candidates.some((crate) => crate.soroban))
    warnings.push('No crate declares soroban-sdk; this is a plain Rust cdylib workspace.');
  let toolchain: CargoWorkspaceDiscovery['toolchain'];
  for (const file of ['rust-toolchain.toml', 'rust-toolchain']) {
    const path = resolve(canonicalRoot, file);
    if (!existsSync(path) || lstatSync(path).isSymbolicLink()) continue;
    const text = readFileSync(path, 'utf8').slice(0, 4096);
    const channel = /channel\s*=\s*["']([^"']+)["']/.exec(text)?.[1] ?? text.match(/^\s*([0-9][^\s#]*)/m)?.[1];
    toolchain = { file, ...(channel ? { channel: channel.slice(0, 40) } : {}) };
    break;
  }
  // Configuration digest covers manifests, lockfile and toolchain pin. Any change
  // invalidates prior trust until reviewed again.
  const configPaths: string[] = ['Cargo.toml'];
  if (lockfilePresent) configPaths.push('Cargo.lock');
  if (toolchain) configPaths.push(toolchain.file);
  for (const crate of crates.slice(0, RUST_BUILD_LIMITS.crates)) {
    const rel = relative(canonicalRoot, crate.manifestPath).replace(/\\/g, '/');
    if (!configPaths.includes(rel)) configPaths.push(rel);
  }
  const configurationFiles: CargoWorkspaceDiscovery['configurationFiles'] = [];
  for (const rel of configPaths.slice(0, RUST_BUILD_LIMITS.configFiles)) {
    const absolute = resolveContainedPath(canonicalRoot, rel);
    if (!existsSync(absolute)) continue;
    const bytes = readFileSync(absolute);
    configurationFiles.push({ relativePath: rel, sha256: sha256(bytes), bytes: bytes.length });
  }
  configurationFiles.sort((a, b) => (a.relativePath < b.relativePath ? -1 : 1));
  const configurationDigest = sha256(
    configurationFiles.map((item) => `${item.relativePath}:${item.sha256}`).join('\n'),
  );
  return {
    canonicalRoot,
    manifestPath,
    relativeManifest: 'Cargo.toml',
    lockfilePresent,
    workspace,
    members: crates,
    candidates,
    ...(toolchain ? { toolchain } : {}),
    configurationDigest,
    configurationFiles,
    warnings,
  };
}

export function reviewGrantConfiguration(discovery: CargoWorkspaceDiscovery) {
  return {
    canonicalRoot: discovery.canonicalRoot,
    configurationDigest: discovery.configurationDigest,
    files: discovery.configurationFiles,
    warnings: discovery.warnings,
    requiresExplicitTrust: true as const,
    executesLocalCode: discovery.candidates.some((crate) => crate.soroban) || discovery.candidates.length > 0,
    explanation:
      'Building a Cargo crate runs build scripts and procedural macros as local code. Trust is bound to this exact folder and configuration digest; any manifest, lockfile or toolchain change revokes it until reviewed again.',
    candidates: discovery.candidates.map((crate) => ({
      name: crate.name,
      relativeDir: crate.relativeDir,
      soroban: crate.soroban,
      cdylib: crate.cdylib,
      version: crate.version,
      license: crate.license,
    })),
  };
}

/** Small, atomic, per-user store for folder grants. Never exported in projects. */
export class FolderGrantStore {
  constructor(private readonly path: string) {}
  private read(): FolderGrant[] {
    if (!existsSync(this.path)) return [];
    try {
      const raw = JSON.parse(readFileSync(this.path, 'utf8')) as unknown;
      if (!Array.isArray(raw)) return [];
      return raw
        .filter((item) => item && typeof item === 'object')
        .slice(0, RUST_BUILD_LIMITS.grants)
        .map((item) => item as FolderGrant);
    } catch {
      return [];
    }
  }
  private write(grants: FolderGrant[]) {
    mkdirSync(dirname(this.path), { recursive: true, mode: 0o700 });
    const temp = this.path + '.tmp-' + process.pid;
    writeFileSync(temp, JSON.stringify(grants.slice(0, RUST_BUILD_LIMITS.grants), null, 2), { mode: 0o600 });
    renameSync(temp, this.path);
  }
  list(): FolderGrant[] {
    return this.read();
  }
  get(id: string): FolderGrant | undefined {
    return this.read().find((grant) => grant.id === id);
  }
  grantFolder(rootInput: string, labelInput?: string, idInput?: string): FolderGrant {
    let canonicalRoot: string;
    try {
      canonicalRoot = realpathSync(rootInput);
    } catch {
      rustError('MISSING_DEPENDENCY', 'Folder does not exist.', 'Choose an existing local folder.');
    }
    const id = idInput ?? 'grant-' + sha256(canonicalRoot).slice(0, 16);
    if (!statSync(canonicalRoot).isDirectory())
      rustError('INVALID_PATH', 'Grant target must be a directory.', 'Choose a local Cargo workspace folder.');
    const grants = this.read();
    if (grants.length >= RUST_BUILD_LIMITS.grants && !grants.some((item) => item.id === id))
      rustError('QUOTA_EXCEEDED', 'Too many granted folders. Forget one before granting another.', 'Forget an unused folder grant.');
    const existing = grants.find((item) => item.id === id);
    const label = safeText((labelInput || canonicalRoot.split(sep).pop() || 'Cargo workspace').trim(), 80);
    const grant: FolderGrant = existing
      ? { ...existing, canonicalRoot, label }
      : { id, label, canonicalRoot, grantedAt: new Date().toISOString() };
    const next = [...grants.filter((item) => item.id !== id), grant];
    this.write(next);
    return grant;
  }
  approve(id: string, reviewedConfigDigest: string): FolderGrant {
    if (typeof reviewedConfigDigest !== 'string' || !/^[a-f0-9]{64}$/.test(reviewedConfigDigest))
      rustError('INVALID_INPUT', 'Reviewed configuration digest is required.', 'Review the workspace configuration first.');
    const grants = this.read();
    const grant = grants.find((item) => item.id === id);
    if (!grant) rustError('GRANT_NOT_FOUND', 'Folder grant not found.', 'Grant the folder again.');
    const discovery = discoverCargoWorkspace(grant.canonicalRoot);
    if (discovery.configurationDigest !== reviewedConfigDigest)
      rustError('CONFIGURATION_CHANGED', 'Workspace configuration changed after review. Review the new digest before trusting it.', 'Run discovery again, review the files and approve the current digest.');
    const updated: FolderGrant = {
      ...grant,
      trustedAt: new Date().toISOString(),
      reviewedConfigDigest,
      reviewedFiles: discovery.configurationFiles.map((file) => `${file.relativePath}:${file.sha256}`),
    };
    delete updated.revokedAt;
    this.write(grants.map((item) => (item.id === id ? updated : item)));
    return updated;
  }
  revoke(id: string): FolderGrant {
    const grants = this.read();
    const grant = grants.find((item) => item.id === id);
    if (!grant) rustError('GRANT_NOT_FOUND', 'Folder grant not found.', 'Refresh the grants list.');
    const updated = { ...grant, revokedAt: new Date().toISOString() };
    delete updated.trustedAt;
    delete updated.reviewedConfigDigest;
    delete updated.reviewedFiles;
    this.write(grants.map((item) => (item.id === id ? updated : item)));
    return updated;
  }
  forget(id: string): { removed: boolean } {
    const grants = this.read();
    const next = grants.filter((item) => item.id !== id);
    if (next.length === grants.length) return { removed: false };
    this.write(next);
    return { removed: true };
  }
  /** Returns trust state recomputed against the current workspace files. */
  trustState(id: string): {
    grant?: FolderGrant;
    trusted: boolean;
    reasons: string[];
    discovery?: CargoWorkspaceDiscovery;
  } {
    const grant = this.get(id);
    if (!grant) return { trusted: false, reasons: ['Folder grant not found.'] };
    try {
      const discovery = discoverCargoWorkspace(grant.canonicalRoot);
      const reasons: string[] = [];
      if (grant.revokedAt) reasons.push('Grant was revoked.');
      if (!grant.trustedAt || !grant.reviewedConfigDigest) reasons.push('Folder has not been trusted for builds.');
      else if (grant.reviewedConfigDigest !== discovery.configurationDigest)
        reasons.push('Workspace configuration changed since trust was granted.');
      return { grant, trusted: reasons.length === 0, reasons, discovery };
    } catch (error) {
      return {
        grant,
        trusted: false,
        reasons: [error instanceof Error ? error.message : 'Workspace cannot be discovered.'],
      };
    }
  }
}

export function readGrantedSource(grant: FolderGrant, relativePath: string): { relativePath: string; path: string; text: string } {
  const discovery = discoverCargoWorkspace(grant.canonicalRoot);
  const absolute = resolveContainedPath(discovery.canonicalRoot, relativePath);
  const stat = lstatSync(absolute, { throwIfNoEntry: false });
  if (!stat || !stat.isFile())
    rustError('PATH_ESCAPE', 'File was not found inside the granted folder.', 'Choose a source or manifest file inside the grant.');
  if (stat.size > RUST_BUILD_LIMITS.sourceBytes)
    rustError('BUNDLE_TOO_LARGE', 'Source file exceeds 4 MiB.', 'Open smaller files.');
  const text = readFileSync(absolute, 'utf8');
  return { relativePath: relative(discovery.canonicalRoot, absolute).replace(/\\/g, '/'), path: absolute, text };
}

function sanitizedBuildEnv(env: NodeJS.ProcessEnv, targetDir: string, offline: boolean): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {};
  const allow = ['PATH', 'HOME', 'CARGO_HOME', 'RUSTUP_HOME', 'TMPDIR', 'TEMP', 'TMP', 'LANG', 'LC_ALL', 'SYSTEMROOT', 'USERPROFILE', 'LOCALAPPDATA', 'APPDATA'];
  for (const key of allow) if (env[key] !== undefined) out[key] = env[key];
  out.CARGO_TARGET_DIR = targetDir;
  out.CARGO_NET_OFFLINE = offline ? 'true' : 'false';
  out.CARGO_TERM_COLOR = 'never';
  out.CARGO_INCREMENTAL = '0';
  out.RUSTUP_AUTO_INSTALL = '0';
  out.CARGO_BUILD_JOBS = '2';
  return out;
}

function killTree(pid: number | undefined, signal: NodeJS.Signals): void {
  if (!pid) return;
  try {
    if (process.platform === 'win32') {
      const killer = spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
      killer.unref();
    } else {
      process.kill(-pid, signal);
    }
  } catch {
    try {
      process.kill(pid, signal);
    } catch {
      /* already gone */
    }
  }
}

export function parseCargoDiagnostics(
  lines: string[],
  root: string,
  crate: string,
): { diagnostics: RustDiagnostic[]; artifacts: string[]; nonJson: string[] } {
  const diagnostics: RustDiagnostic[] = [];
  const artifacts: string[] = [];
  const nonJson: string[] = [];
  let seen = 0;
  const addDiagnostic = (item: RustDiagnostic) => {
    seen++;
    if (diagnostics.length < RUST_BUILD_LIMITS.diagnostics) diagnostics.push(item);
  };
  for (const line of lines) {
    if (!line.trim()) continue;
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(line) as Record<string, unknown>;
    } catch {
      if (nonJson.length < 200) nonJson.push(safeText(line, 500));
      continue;
    }
    if (parsed.reason === 'compiler-artifact' && Array.isArray(parsed.filenames)) {
      for (const file of parsed.filenames) {
        if (typeof file === 'string' && file.toLowerCase().endsWith('.wasm')) artifacts.push(file);
      }
      continue;
    }
    if (parsed.reason !== 'compiler-message') continue;
    const message = parsed.message as Record<string, unknown> | undefined;
    if (!message || typeof message.message !== 'string') continue;
    const spans = Array.isArray(message.spans) ? (message.spans as Array<Record<string, unknown>>) : [];
    const primary = spans.find((span) => span.is_primary === true) ?? spans[0];
    let file: string | undefined;
    let lineNumber: number | undefined;
    let column: number | undefined;
    if (primary && typeof primary.file_name === 'string') {
      const raw = primary.file_name;
      try {
        const contained = resolveContainedPath(root, raw);
        file = relative(root, contained).replace(/\\/g, '/');
        lineNumber = typeof primary.line_start === 'number' ? primary.line_start : undefined;
        column = typeof primary.column_start === 'number' ? primary.column_start : undefined;
      } catch {
        file = undefined; // Never reveal paths outside the grant.
      }
    }
    addDiagnostic({
      level: (['error', 'warning', 'note', 'help'].includes(String(message.level)) ? message.level : 'info') as RustDiagnostic['level'],
      message: safeText(message.message.split(root).join('.'), 1000),
      ...(message.code && typeof (message.code as { code?: unknown }).code === 'string'
        ? { code: safeText(String((message.code as { code?: string }).code), 64) }
        : {}),
      ...(file ? { file } : {}),
      ...(lineNumber !== undefined ? { line: lineNumber } : {}),
      ...(column !== undefined ? { column } : {}),
      ...(typeof message.rendered === 'string'
        ? { rendered: safeText(message.rendered.split(root).join('.'), RUST_BUILD_LIMITS.diagnosticText) }
        : {}),
    });
  }
  void crate;
  return { diagnostics, artifacts, nonJson };
}

export interface RustBuildController {
  result: Promise<RustBuildResult>;
  cancel(): void;
}

export function startRustBuild(input: {
  grant: FolderGrant;
  discovery: CargoWorkspaceDiscovery;
  contract: string;
  targetDir: string;
  timeoutMs?: number;
  cargoBin?: string;
  env?: NodeJS.ProcessEnv;
  offline?: boolean;
  allowNetwork?: boolean;
}): RustBuildController {
  const { grant, discovery } = input;
  if (!grant.trustedAt || !grant.reviewedConfigDigest)
    rustError('UNTRUSTED_PROJECT', 'This folder is not trusted for builds. Review the workspace and grant explicit trust first.', 'Review the configuration digest and approve trust before building.');
  if (grant.reviewedConfigDigest !== discovery.configurationDigest)
    rustError('CONFIGURATION_CHANGED', 'Workspace configuration changed after trust was reviewed.', 'Re-run discovery, review the new digest and approve trust again.');
  let canonical: string;
  try {
    canonical = realpathSync(discovery.canonicalRoot);
  } catch {
    rustError('MISSING_DEPENDENCY', 'Granted workspace no longer exists.', 'Re-grant the folder.');
  }
  if (canonical !== realpathSync(grant.canonicalRoot))
    rustError('GRANT_MISMATCH', 'Discovery does not match the trusted folder.', 'Re-run discovery for the granted folder.');
  const crate = discovery.candidates.find((item) => item.name === input.contract);
  if (!crate)
    rustError('CONTRACT_NOT_FOUND', `Crate "${input.contract}" is not a discovered cdylib candidate.`, 'Map the logical contract to a discovered Cargo crate.');
  const targetDir = resolve(input.targetDir);
  if (insideRoot(discovery.canonicalRoot, targetDir))
    rustError('UNSAFE_ISOLATION', 'Build output directory must be outside the source tree.', 'Choose an isolated writable output/cache directory.');
  mkdirSync(targetDir, { recursive: true, mode: 0o700 });
  if (input.allowNetwork === true)
    rustError('NETWORK_PREPARATION_REQUIRES_APPROVAL', 'Dependency preparation with network access is a separate reviewed step.', 'Run prepareRustDependencies with explicit approval instead of the normal build.');
  const cargoBin = input.cargoBin ?? 'cargo';
  // Keep the recorded argument vector free of absolute local paths while the
  // process runs with the canonical workspace root as cwd.
  const manifestArg = relative(discovery.canonicalRoot, crate.manifestPath).replace(/\\/g, '/');
  const argv = [
    'build',
    '--locked',
    '--release',
    '--target',
    'wasm32v1-none',
    '--manifest-path',
    manifestArg || 'Cargo.toml',
    '--package',
    crate.name,
    '--message-format=json',
  ];
  const env = sanitizedBuildEnv(input.env ?? process.env, targetDir, input.offline !== false);
  const started = Date.now();
  let cancelled = false;
  let timedOut = false;
  let child: ReturnType<typeof spawn> | undefined;
  let cancelTimer: NodeJS.Timeout | undefined;
  const stdoutChunks: string[] = [];
  let stdoutBytes = 0;
  let logTail = '';
  const result = new Promise<RustBuildResult>((resolvePromise) => {
    let settled = false;
    const finish = (resultValue: RustBuildResult) => {
      if (settled) return;
      settled = true;
      if (cancelTimer) clearTimeout(cancelTimer);
      resolvePromise(resultValue);
    };
    try {
      child = spawn(cargoBin, argv, {
        cwd: discovery.canonicalRoot,
        env,
        shell: false,
        windowsHide: true,
        detached: process.platform !== 'win32',
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (error) {
      finish({
        ok: false,
        cancelled: false,
        timedOut: false,
        exitCode: null,
        crate: crate.name,
        argv,
        durationMs: 0,
        diagnostics: [],
        diagnosticCount: 0,
        logTail: '',
        error: `Could not start Cargo: ${(error as Error).message}`,
        errorCode: 'CARGO_START_FAILED',
      });
      return;
    }
    const timeout = setTimeout(() => {
      timedOut = true;
      killTree(child?.pid, 'SIGTERM');
      setTimeout(() => killTree(child?.pid, 'SIGKILL'), RUST_BUILD_LIMITS.cancelGraceMs).unref();
    }, Math.min(input.timeoutMs ?? RUST_BUILD_LIMITS.timeoutMs, RUST_BUILD_LIMITS.timeoutMs));
    timeout.unref();
    const onStderr = (chunk: Buffer) => {
      logTail = (logTail + chunk.toString('utf8').split(discovery.canonicalRoot).join('.')).slice(-4000);
    };
    child.stdout?.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      logTail = (logTail + text.split(discovery.canonicalRoot).join('.')).slice(-4000);
      if (stdoutBytes < RUST_BUILD_LIMITS.logBytes) {
        stdoutBytes += chunk.length;
        stdoutChunks.push(text.slice(0, Math.max(0, RUST_BUILD_LIMITS.logBytes - (stdoutBytes - chunk.length))));
      }
    });
    child.stderr?.on('data', onStderr);
    child.on('error', (error) => {
      clearTimeout(timeout);
      finish({
        ok: false,
        cancelled: false,
        timedOut: false,
        exitCode: null,
        crate: crate.name,
        argv,
        durationMs: Date.now() - started,
        diagnostics: [],
        diagnosticCount: 0,
        logTail: '',
        error:
          (error as NodeJS.ErrnoException).code === 'ENOENT'
            ? 'Cargo was not found on PATH. Install the pinned Rust toolchain or repair the desktop toolchain.'
            : `Cargo failed to start: ${error.message}`,
        errorCode: (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'MISSING_TOOLCHAIN' : 'CARGO_START_FAILED',
      });
    });
    child.on('close', (code) => {
      clearTimeout(timeout);
      const lines = stdoutChunks.join('').split(/\r?\n/);
      const { diagnostics, artifacts, nonJson } = parseCargoDiagnostics(lines, discovery.canonicalRoot, crate.name);
      const hiddenStderr = safeText(logTail, 2000);
      const base: RustBuildResult = {
        ok: false,
        cancelled,
        timedOut,
        exitCode: code,
        crate: crate.name,
        argv,
        durationMs: Date.now() - started,
        diagnostics,
        diagnosticCount: diagnostics.length,
        logTail: hiddenStderr,
      };
      if (cancelled) {
        finish({ ...base, error: 'Build cancelled; the source tree and last good WASM are unchanged.', errorCode: 'BUILD_CANCELLED' });
        return;
      }
      if (timedOut) {
        finish({ ...base, error: 'Build exceeded the bounded time limit and was stopped.', errorCode: 'BUILD_TIMEOUT' });
        return;
      }
      if (code !== 0) {
        const hasError = diagnostics.some((item) => item.level === 'error');
        let error = hasError
          ? 'Cargo build failed. Review the diagnostics for the first error.'
          : hiddenStderr || nonJson[0] || `Cargo exited with code ${code}.`;
        let errorCode = 'BUILD_FAILED';
        if (/toolchain .* is not installed|no such command|target.*wasm32v1-none.*not installed|can't find crate for `core`/i.test(hiddenStderr + ' ' + diagnostics.map((d) => d.message).join(' '))) {
          error = 'The pinned Rust toolchain or wasm32v1-none target is not installed. Install the pinned toolchain inside the granted environment.';
          errorCode = 'MISSING_TOOLCHAIN';
        } else if (/offline|failed to download|no matching package|network/i.test(hiddenStderr + ' ' + diagnostics.map((d) => d.message).join(' '))) {
          error = 'Dependencies are missing from the offline cache. Run a separately reviewed dependency preparation step.';
          errorCode = 'MISSING_DEPENDENCIES';
        }
        finish({ ...base, error, errorCode });
        return;
      }
      // Locate the freshly built wasm inside the isolated target directory only.
      const releaseDir = resolve(targetDir, 'wasm32v1-none', 'release');
      const expectedName = `${crate.name.replace(/-/g, '_')}.wasm`;
      const candidates = [
        resolve(releaseDir, expectedName),
        ...artifacts
          .map((artifact) => resolve(artifact))
          .filter((artifact) => insideRoot(releaseDir, artifact) && artifact.toLowerCase().endsWith('.wasm')),
      ].filter((path, index, all) => all.indexOf(path) === index);
      const found = candidates.find((path) => existsSync(path) && lstatSync(path).isFile() && !lstatSync(path).isSymbolicLink());
      if (!found) {
        finish({ ...base, error: 'Cargo succeeded but no .wasm artifact was produced in the isolated target directory.', errorCode: 'WASM_NOT_FOUND' });
        return;
      }
      const bytes = readFileSync(found);
      if (bytes.length < 8 || bytes.length > RUST_BUILD_LIMITS.wasmBytes || bytes.subarray(0, 4).toString('hex') !== '0061736d') {
        finish({ ...base, error: 'Produced artifact failed WASM magic or the 1 MiB size limit.', errorCode: 'INVALID_ARTIFACT' });
        return;
      }
      finish({
        ...base,
        ok: true,
        wasm: {
          path: found,
          fileName: `${crate.name}.wasm`,
          sha256: sha256(bytes),
          bytes,
        },
      });
    });
  });
  return {
    result,
    cancel() {
      if (cancelled) return;
      cancelled = true;
      killTree(child?.pid, 'SIGTERM');
      cancelTimer = setTimeout(() => killTree(child?.pid, 'SIGKILL'), RUST_BUILD_LIMITS.cancelGraceMs);
      cancelTimer.unref();
    },
  };
}

/** Separate, explicit dependency preparation. Network access is denied unless approved. */
export async function prepareRustDependencies(input: {
  grant: FolderGrant;
  discovery: CargoWorkspaceDiscovery;
  allowNetwork: boolean;
  cargoBin?: string;
  env?: NodeJS.ProcessEnv;
}): Promise<{ ok: boolean; exitCode: number | null; logTail: string }> {
  if (input.allowNetwork !== true)
    rustError('NETWORK_PREPARATION_REQUIRES_APPROVAL', 'Dependency preparation requires a separate explicit network approval.', 'Review dependencies and enable the dedicated preparation step.');
  const { grant, discovery } = input;
  if (!grant.trustedAt || grant.reviewedConfigDigest !== discovery.configurationDigest)
    rustError('UNTRUSTED_PROJECT', 'Trust this exact workspace configuration before preparing dependencies.', 'Review and approve the workspace configuration first.');
  const env = sanitizedBuildEnv(input.env ?? process.env, resolve(discovery.canonicalRoot, '..', '.sorobox-cargo-cache'), false);
  env.CARGO_NET_OFFLINE = 'false';
  return new Promise((resolvePromise, reject) => {
    const child = spawn(input.cargoBin ?? 'cargo', ['fetch', '--locked', '--manifest-path', discovery.manifestPath], {
      cwd: discovery.canonicalRoot,
      env,
      shell: false,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let tail = '';
    child.stdout?.on('data', (chunk: Buffer) => {
      tail = (tail + chunk.toString('utf8')).slice(-4000);
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      tail = (tail + chunk.toString('utf8')).slice(-4000);
    });
    child.on('error', (error) => reject(new PlaygroundError('CARGO_START_FAILED', 422, `Could not start Cargo: ${error.message}`, 'Install the pinned Rust toolchain.')));
    child.on('close', (code) => resolvePromise({ ok: code === 0, exitCode: code, logTail: safeText(tail, 2000) }));
  });
}

export function planBuildRegistration(input: {
  discovery: CargoWorkspaceDiscovery;
  contract: string;
  result: RustBuildResult;
  previousSha256?: string | null;
}) {
  if (!input.result.ok || !input.result.wasm)
    return {
      buildOk: false,
      changed: false,
      register: false,
      error: input.result.error ?? 'Build did not produce a verified artifact.',
      errorCode: input.result.errorCode ?? 'BUILD_FAILED',
      diagnostics: input.result.diagnostics,
    };
  const { wasm } = input.result;
  const digest = sha256(wasm.bytes);
  const changed = digest !== (input.previousSha256 ?? null);
  return {
    buildOk: true,
    changed,
    register: changed,
    sha256: digest,
    fileName: wasm.fileName,
    bytes: wasm.bytes.length,
    requiredProtocol: 30,
    crate: input.result.crate,
    configurationDigest: input.discovery.configurationDigest,
    diagnostics: input.result.diagnostics,
    ...(changed ? { note: 'A new version is offered for review; the current and baseline pointers are not moved automatically.' } : { note: 'Rebuilt bytes match the existing artifact; no new version is needed.' }),
  };
}

// --- Opt-in watch queue: debounce, one build at a time, one coalesced rerun ---
export interface WatchBuildOutcome {
  generation: number;
  ok: boolean;
  sha256?: string;
  changed?: boolean;
  diagnostics?: RustDiagnostic[];
  error?: string;
  cancelled?: boolean;
}

export function isIgnoredWorkspacePath(relativePath: string): boolean {
  const normalized = relativePath.replace(/\\/g, '/').replace(/^\.\//, '');
  if (!normalized) return true;
  const parts = normalized.split('/');
  if (parts.some((part) => (RUST_BUILD_LIMITS.ignoredDirectories as readonly string[]).includes(part))) return true;
  if (normalized.endsWith('.wasm') && normalized.startsWith('target/')) return true;
  if (parts[parts.length - 1]?.endsWith('.swp') || parts[parts.length - 1]?.endsWith('~')) return true;
  return false;
}

export class WorkspaceBuildWatcher {
  private timer: NodeJS.Timeout | undefined;
  private pending = false;
  private running = false;
  private generation = 0;
  private stopped = false;
  private currentCancel: (() => void) | undefined;
  private activeRun: Promise<void> | undefined;
  private lastOutcome?: { outcome: WatchBuildOutcome; latest: boolean };
  private buildCount = 0;
  constructor(
    private readonly options: {
      debounceMs?: number;
      run: (generation: number) => Promise<WatchBuildOutcome>;
      cancelCurrent?: () => void;
      onSettled?: (outcome: WatchBuildOutcome, info: { latest: boolean }) => void;
      onSuccessfulBuild?: (outcome: WatchBuildOutcome) => Promise<void> | void;
      onFailure?: (outcome: WatchBuildOutcome) => void;
    },
  ) {}
  notify(relativePath: string): boolean {
    if (this.stopped) return false;
    if (isIgnoredWorkspacePath(relativePath)) return false;
    this.generation++;
    if (this.running) {
      this.pending = true;
      return true;
    }
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.tick();
    }, this.options.debounceMs ?? RUST_BUILD_LIMITS.debounceMs);
    this.timer.unref?.();
    return true;
  }
  get runningBuild(): boolean {
    return this.running;
  }
  get builds(): number {
    return this.buildCount;
  }
  get last(): { outcome: WatchBuildOutcome; latest: boolean } | undefined {
    return this.lastOutcome;
  }
  private async tick(): Promise<void> {
    if (this.stopped || this.running) return;
    this.running = true;
    this.pending = false;
    const generation = this.generation;
    this.buildCount++;
    try {
      const started = this.options.run(generation);
      this.currentCancel = () => this.options.cancelCurrent?.();
      const outcome = await started;
      const latest = generation === this.generation && !this.stopped;
      this.lastOutcome = { outcome, latest };
      if (latest) {
        if (!outcome.cancelled) {
          if (outcome.ok) await this.options.onSuccessfulBuild?.(outcome);
          else this.options.onFailure?.(outcome);
          this.options.onSettled?.(outcome, { latest: true });
        }
      } else {
        // Stale completion: suppression is deliberate. A pending rerun covers newer edits.
        this.options.onSettled?.({ ...outcome, error: outcome.error }, { latest: false });
      }
    } catch (error) {
      const outcome: WatchBuildOutcome = {
        generation,
        ok: false,
        error: error instanceof Error ? error.message : 'Watcher build failed.',
      };
      const latest = generation === this.generation && !this.stopped;
      this.lastOutcome = { outcome, latest };
      if (latest) {
        this.options.onFailure?.(outcome);
        this.options.onSettled?.(outcome, { latest: true });
      }
    } finally {
      this.currentCancel = undefined;
      this.running = false;
      if (this.pending && !this.stopped) {
        this.pending = false;
        if (this.timer) clearTimeout(this.timer);
        this.timer = setTimeout(() => {
          this.timer = undefined;
          void this.tick();
        }, this.options.debounceMs ?? RUST_BUILD_LIMITS.debounceMs);
        this.timer.unref?.();
      }
    }
  }
  cancelRunning(): void {
    this.currentCancel?.();
  }
  async idle(): Promise<void> {
    for (let i = 0; i < 2000; i++) {
      if (!this.running && !this.timer && !this.pending) return;
      await new Promise((resolveWait) => setTimeout(resolveWait, 5));
    }
  }
  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    this.currentCancel?.();
  }
}

export interface WorkspaceSnapshot {
  files: Map<string, { size: number; mtimeMs: number }>;
  truncated: boolean;
}

/** Bounded polling snapshot used by the opt-in watcher; ignores build output. */
export function snapshotWorkspace(root: string, maxFiles = 2000): WorkspaceSnapshot {
  const base = realpathSync(root);
  const files = new Map<string, { size: number; mtimeMs: number }>();
  let truncated = false;
  const walk = (dir: string, depth: number) => {
    if (files.size >= maxFiles) {
      truncated = true;
      return;
    }
    if (depth > 12) return;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (files.size >= maxFiles) {
        truncated = true;
        return;
      }
      const rel = relative(base, join(dir, entry.name)).replace(/\\/g, '/');
      if (isIgnoredWorkspacePath(rel)) continue;
      if (entry.isSymbolicLink()) continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if ((RUST_BUILD_LIMITS.ignoredDirectories as readonly string[]).includes(entry.name)) continue;
        walk(full, depth + 1);
      } else if (entry.isFile()) {
        try {
          const info = statSync(full);
          files.set(rel, { size: info.size, mtimeMs: info.mtimeMs });
        } catch {
          /* ignore races */
        }
      }
    }
  };
  walk(base, 0);
  return { files, truncated };
}

export function diffSnapshots(previous: WorkspaceSnapshot, next: WorkspaceSnapshot): string[] {
  const changed: string[] = [];
  for (const [path, info] of next.files) {
    const old = previous.files.get(path);
    if (!old || old.size !== info.size || old.mtimeMs !== info.mtimeMs) changed.push(path);
  }
  for (const path of previous.files.keys()) if (!next.files.has(path)) changed.push(path);
  return changed;
}

/** Poll a granted workspace and call onChange with changed relative paths. */
export function watchWorkspace(
  root: string,
  options: { intervalMs?: number; maxFiles?: number; onChange: (paths: string[], discovery: CargoWorkspaceDiscovery) => void; onError?: (error: Error) => void },
): { stop(): void; pollNow(): void } {
  let stopped = false;
  let previous = snapshotWorkspace(root, options.maxFiles);
  let lastConfigDigest: string | undefined;
  const poll = () => {
    if (stopped) return;
    try {
      const next = snapshotWorkspace(root, options.maxFiles);
      const changed = diffSnapshots(previous, next);
      previous = next;
      if (!changed.length) return;
      const discovery = discoverCargoWorkspace(root);
      const configChanged = discovery.configurationDigest !== lastConfigDigest && changed.some((path) => /Cargo\.(toml|lock)$|rust-toolchain/.test(path));
      if (configChanged) lastConfigDigest = discovery.configurationDigest;
      else if (lastConfigDigest === undefined) lastConfigDigest = discovery.configurationDigest;
      options.onChange(changed, discovery);
    } catch (error) {
      options.onError?.(error instanceof Error ? error : Error('Workspace watch failed.'));
    }
  };
  const timer = setInterval(poll, options.intervalMs ?? 800);
  timer.unref?.();
  return {
    stop() {
      stopped = true;
      clearInterval(timer);
    },
    pollNow: poll,
  };
}
