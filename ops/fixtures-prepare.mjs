// CLI-only fixture preparation for the Stage 3 compatibility corpus.
// Never imported by the browser or production playground code.
import { createHash } from 'node:crypto';
import { createWriteStream, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { execFileSync } from 'node:child_process';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const ROOT = resolve(process.cwd());
const MANIFEST = join(ROOT, 'docs/stage-3/fixtures.json');
export const MAX_DOWNLOAD_BYTES = 2 * 1024 * 1024;
const MAX_REDIRECTS = 6;
const MAX_DOWNLOAD_SECONDS = 60;
const ALLOWED_BUILD = new Map([['bash ops/setup-fixture.sh', true]]);

export function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function safeInside(root, candidate) {
  const full = resolve(root, candidate);
  const rel = relative(root, full);
  if (rel.startsWith('..') || isAbsolute(rel)) throw new Error(`path escapes repository root: ${candidate}`);
  return full;
}

function safeManifestPath(root, relPath) {
  if (typeof relPath !== 'string' || !relPath || relPath.includes('\0') || isAbsolute(relPath)) {
    throw new Error(`invalid manifest path: ${String(relPath)}`);
  }
  const full = safeInside(root, relPath);
  if (!full.startsWith(resolve(root, 'artifacts') + sep)) {
    throw new Error(`manifest path must stay under artifacts/: ${relPath}`);
  }
  return full;
}

function fileDigest(path) {
  const stat = lstatSync(path);
  if (stat.isSymbolicLink()) throw new Error(`refusing symlink fixture path: ${path}`);
  if (!stat.isFile()) throw new Error(`fixture path is not a regular file: ${path}`);
  return { digest: sha256(readFileSync(path)), size: stat.size };
}

function allFiles(root) {
  const out = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === '.git' || entry.name === 'node_modules') continue;
      const full = join(dir, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) out.push(full);
    }
  };
  const artifacts = join(root, 'artifacts');
  if (existsSync(artifacts)) walk(artifacts);
  return out;
}

function validateSource(id, source) {
  if (!source || typeof source !== 'object' || Array.isArray(source)) throw new Error(`${id}: missing source`);
  if (Object.keys(source).length !== 1) throw new Error(`${id}: source must have exactly one strategy`);
  if ('build' in source) {
    if (typeof source.build !== 'string' || !ALLOWED_BUILD.has(source.build)) {
      throw new Error(`${id}: build source is not an allowlisted command`);
    }
    return source.build;
  }
  if ('download' in source) {
    if (typeof source.download !== 'string') throw new Error(`${id}: download source must be a URL string`);
    const url = new URL(source.download);
    if (url.protocol !== 'https:') throw new Error(`${id}: download must use HTTPS`);
    return source.download;
  }
  throw new Error(`${id}: unknown source strategy`);
}

async function downloadPinned(url, expectedSha, destination) {
  let current = url;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), MAX_DOWNLOAD_SECONDS * 1000);
    try {
      const response = await fetch(current, { redirect: 'manual', signal: controller.signal });
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        if (!location) throw new Error(`redirect ${response.status} without location`);
        const next = new URL(location, current);
        if (next.protocol !== 'https:') throw new Error(`refusing non-HTTPS redirect: ${next.href}`);
        current = next.href;
        continue;
      }
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const declared = Number(response.headers.get('content-length') ?? '0');
      if (Number.isFinite(declared) && declared > MAX_DOWNLOAD_BYTES) throw new Error('download exceeds 2 MiB limit');
      if (!response.body) throw new Error('download has no response body');
      mkdirSync(dirname(destination), { recursive: true });
      const temp = `${destination}.download-${process.pid}-${Date.now()}.tmp`;
      let total = 0;
      const transform = new TransformStream({
        transform(chunk, controller) {
          total += chunk.byteLength;
          if (total > MAX_DOWNLOAD_BYTES) {
            controller.error(new Error('download exceeds 2 MiB limit'));
            return;
          }
          controller.enqueue(chunk);
        },
      });
      const nodeStream = Readable.fromWeb(response.body.pipeThrough(transform));
      await pipeline(nodeStream, createWriteStream(temp, { mode: 0o600 }));
      const bytes = readFileSync(temp);
      const digest = sha256(bytes);
      if (digest !== expectedSha) {
        rmSync(temp, { force: true });
        throw new Error(`digest mismatch: expected ${expectedSha}, got ${digest}`);
      }
      if (existsSync(destination)) {
        rmSync(temp, { force: true });
        const existing = fileDigest(destination);
        if (existing.digest !== expectedSha) throw new Error('refusing to clobber mismatched destination');
        return { size: bytes.length };
      }
      renameSync(temp, destination);
      return { size: bytes.length };
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error('too many redirects');
}

export async function prepareFixtures(options = {}) {
  const root = resolve(options.root ?? ROOT);
  const manifest = JSON.parse(readFileSync(join(root, 'docs/stage-3/fixtures.json'), 'utf8'));
  const download = options.download === true;
  const build = options.build !== false;
  const fixtures = [];
  const seen = new Set();
  const duplicateIndex = new Map();
  for (const file of allFiles(root)) {
    try {
      const size = statSync(file).size;
      if (size > MAX_DOWNLOAD_BYTES) continue;
      const digest = sha256(readFileSync(file));
      const list = duplicateIndex.get(digest) ?? [];
      list.push(relative(root, file));
      duplicateIndex.set(digest, list);
    } catch {}
  }

  const missingBuild = manifest.fixtures.filter(
    (item) =>
      item.source?.build &&
      (!existsSync(safeManifestPath(root, item.path)) ||
        fileDigest(safeManifestPath(root, item.path)).digest !== item.sha256),
  );
  if (build && missingBuild.length) {
    const commands = [...new Set(missingBuild.map((item) => validateSource(item.id, item.source)))];
    for (const command of commands) {
      const [bin, ...args] = command.split(' ');
      try {
        execFileSync(bin, args, { cwd: root, stdio: 'pipe', timeout: 180000 });
      } catch (error) {
        fixtures.push({
          id: '__build__',
          status: 'build_failed',
          reason: `${command}: ${error instanceof Error ? error.message : String(error)}`,
        });
      }
    }
  }

  for (const item of manifest.fixtures) {
    if (!/^[A-Za-z0-9_-]+$/.test(item.id) || seen.has(item.id)) throw new Error(`invalid or duplicate fixture id: ${item.id}`);
    seen.add(item.id);
    if (!/^[a-f0-9]{64}$/.test(item.sha256)) throw new Error(`${item.id}: invalid sha256 in manifest`);
    validateSource(item.id, item.source);
    const destination = safeManifestPath(root, item.path);
    const report = {
      id: item.id,
      path: item.path,
      sha256: item.sha256,
      requiredProtocol: item.requiredProtocol,
      status: 'missing',
      duplicates: duplicateIndex.get(item.sha256) ?? [],
      copies: 0,
    };
    try {
      if (existsSync(destination)) {
        const found = fileDigest(destination);
        if (found.digest === item.sha256) {
          report.status = 'existing';
          report.size = found.size;
        } else {
          report.status = 'mismatch';
          report.observedSha256 = found.digest;
          report.reason = 'existing file does not match pinned digest; left unchanged';
        }
      } else {
        const candidates = (duplicateIndex.get(item.sha256) ?? []).filter(
          (candidate) => resolve(root, candidate) !== destination,
        );
        if (candidates.length) {
          const source = resolve(root, candidates[0]);
          mkdirSync(dirname(destination), { recursive: true });
          // Copy bytes atomically; never hard-link outside the fixture tree.
          const bytes = readFileSync(source);
          if (sha256(bytes) !== item.sha256) throw new Error('duplicate candidate changed while copying');
          const temp = `${destination}.copy-${process.pid}-${Date.now()}.tmp`;
          writeFileSync(temp, bytes, { mode: 0o600 });
          renameSync(temp, destination);
          const real = realpathSync(destination);
          if (!real.startsWith(resolve(root) + sep)) {
            rmSync(destination, { force: true });
            throw new Error('destination resolved outside repository');
          }
          report.status = 'copied_duplicate';
          report.size = bytes.length;
          report.copiedFrom = candidates[0];
        } else if (item.source?.download && download) {
          await downloadPinned(item.source.download, item.sha256, destination);
          report.status = 'downloaded';
          report.size = statSync(destination).size;
        } else {
          report.reason = item.source?.download ? 'missing; re-run fixtures:compatibility to download' : 'missing build output';
        }
      }
    } catch (error) {
      report.status = report.status === 'existing' ? 'mismatch' : report.status === 'missing' ? 'error' : report.status;
      report.reason = error instanceof Error ? error.message : String(error);
    }
    report.copies = report.duplicates.length;
    fixtures.push(report);
  }

  const dependencyReport = [];
  const depsPath = join(root, 'docs/stage-3/dependencies.json');
  if (existsSync(depsPath)) {
    const depsDoc = JSON.parse(readFileSync(depsPath, 'utf8'));
    for (const item of depsDoc.dependencies ?? []) {
      if (!/^[A-Za-z0-9_-]+$/.test(item.id) || seen.has('dep:' + item.id)) throw new Error(`invalid or duplicate dependency id: ${item.id}`);
      seen.add('dep:' + item.id);
      if (!/^[a-f0-9]{64}$/.test(item.sha256)) throw new Error(`${item.id}: invalid dependency sha256`);
      validateSource(item.id, item.source);
      const destination = safeManifestPath(root, item.path);
      const report = { id: item.id, path: item.path, sha256: item.sha256, requiredProtocol: item.requiredProtocol, status: 'missing', duplicates: duplicateIndex.get(item.sha256) ?? [] };
      try {
        if (existsSync(destination)) {
          const found = fileDigest(destination);
          if (found.digest === item.sha256) { report.status = 'existing'; report.size = found.size; }
          else { report.status = 'mismatch'; report.observedSha256 = found.digest; report.reason = 'existing dependency does not match pinned digest; left unchanged'; }
        } else if (item.source?.download && download) {
          await downloadPinned(item.source.download, item.sha256, destination);
          report.status = 'downloaded';
          report.size = statSync(destination).size;
        } else {
          report.reason = item.source?.download ? 'missing; re-run fixtures:compatibility to download' : 'missing dependency';
        }
      } catch (error) {
        report.status = 'error';
        report.reason = error instanceof Error ? error.message : String(error);
      }
      dependencyReport.push(report);
    }
  }
  const expectedDigests = new Set([...manifest.fixtures.map((item) => item.sha256), ...dependencyReport.map((item) => item.sha256)]);
  const manifestDigests = expectedDigests;
  const extra = [];
  for (const [digest, files] of duplicateIndex) {
    if (manifestDigests.has(digest)) continue;
    extra.push({ sha256: digest, files });
  }
  const counts = {
    manifest: manifest.fixtures.length,
    existing: fixtures.filter((f) => f.status === 'existing').length,
    prepared: fixtures.filter((f) => ['downloaded', 'copied_duplicate'].includes(f.status)).length,
    missing: fixtures.filter((f) => f.status === 'missing').length,
    mismatch: fixtures.filter((f) => f.status === 'mismatch').length,
    errors: fixtures.filter((f) => !['existing', 'downloaded', 'copied_duplicate', 'missing', 'mismatch'].includes(f.status)).length,
    duplicateFiles: fixtures.reduce((sum, f) => sum + Math.max(0, (f.duplicates?.length ?? 0) - (f.status === 'existing' ? 1 : 0)), 0),
    extraDigests: extra.length,
    dependencies: dependencyReport.length,
    dependencyProblems: dependencyReport.filter((item) => !['existing', 'downloaded'].includes(item.status)).length,
  };
  return { schemaVersion: 1, generatedAt: new Date().toISOString(), root, download, counts, fixtures, dependencies: dependencyReport, extra };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const options = {
    download: !args.includes('--offline'),
    build: !args.includes('--no-build'),
  };
  const report = await prepareFixtures(options);
  const outDir = join(ROOT, 'artifacts/compatibility');
  mkdirSync(outDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const out = join(outDir, `prepare-${stamp}.json`);
  writeFileSync(out, JSON.stringify(report, null, 2) + '\n');
  console.log(`Fixture preparation · ${report.counts.existing} existing · ${report.counts.prepared} prepared · ${report.counts.missing} missing · ${report.counts.mismatch} mismatched · ${report.counts.errors} errors · ${report.counts.dependencies} dependency artifacts`);
  for (const item of report.dependencies ?? []) if (item.status !== 'existing') console.log(`dependency ${item.id} ${item.status}: ${item.path}${item.reason ? ' · ' + item.reason : ''}`);
  console.log(`Report: ${relative(ROOT, out)}`);
  for (const item of report.fixtures) {
    if (item.status !== 'existing') console.log(`${item.id} ${item.status}: ${item.path}${item.reason ? ' · ' + item.reason : ''}`);
  }
  if (report.counts.missing || report.counts.mismatch || report.counts.errors || report.counts.dependencyProblems) process.exitCode = 1;
}
