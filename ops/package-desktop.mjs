#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';

const args = process.argv.slice(2);
const flag = (name) => {
  const index = args.indexOf('--' + name);
  return index >= 0 ? args[index + 1] : undefined;
};
const platform = flag('platform') ?? 'linux';
const channel = flag('channel') ?? 'beta';
const outRoot = resolve(flag('out') ?? 'artifacts/desktop');
const repo = resolve('.');
const pkg = JSON.parse(readFileSync(join(repo, 'package.json'), 'utf8'));
const desktopPkg = JSON.parse(readFileSync(join(repo, 'desktop', 'package.json'), 'utf8'));
const version = pkg.version;
const arch = process.arch;

if (!['linux', 'win32'].includes(platform)) throw Error('Supported package platforms are linux and win32.');
if (!['beta', 'stable'].includes(channel)) throw Error('Channel must be beta or stable.');
if (!existsSync(join(repo, 'dist', 'cli', 'main.js')) || !existsSync(join(repo, 'dist', 'web', 'index.html')))
  throw Error('Run npm run build before packaging.');

function sha256(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}
function copyIfExists(from, to) {
  if (!existsSync(join(repo, from))) return false;
  cpSync(join(repo, from), join(to, from), { recursive: true });
  return true;
}
function git(argsList) {
  try {
    return execFileSync('git', argsList, { encoding: 'utf8', cwd: repo }).trim();
  } catch {
    return null;
  }
}

if (platform === 'win32') {
  const zip = process.env.SOROBOX_ELECTRON_WIN32_ZIP;
  if (!zip || !existsSync(zip))
    throw Error(
      'Windows packaging requires SOROBOX_ELECTRON_WIN32_ZIP pointing to a digest-verified Windows Electron distribution zip and a Windows runner for native validation. Native Windows packaging is blocked in this environment.',
    );
  const expected = process.env.SOROBOX_ELECTRON_WIN32_SHA256;
  if (!expected || sha256(zip) !== expected)
    throw Error('Provide SOROBOX_ELECTRON_WIN32_SHA256 matching the pinned Windows Electron zip before packaging.');
}

const name = `SoroBox-${version}-${platform}-${arch}`;
const finalDir = join(outRoot, name);
if (existsSync(finalDir)) rmSync(finalDir, { recursive: true, force: true });
mkdirSync(finalDir, { recursive: true });

const appDir = join(finalDir, 'app');
mkdirSync(appDir, { recursive: true });
for (const file of ['main.cjs', 'preload.cjs', 'backend.cjs', 'server.mjs', 'diagnostics.cjs', 'wsl.cjs', 'ipc.cjs', 'package.json'])
  cpSync(join(repo, 'desktop', file), join(appDir, 'desktop', file));
cpSync(join(repo, 'dist'), join(appDir, 'dist'), { recursive: true });
for (const file of ['routes.ts', 'docs-content.ts']) cpSync(join(repo, 'web', file), join(appDir, 'web', file));
writeFileSync(
  join(appDir, 'package.json'),
  JSON.stringify(
    {
      name: 'sorobox-desktop-app',
      version,
      private: true,
      type: 'module',
      main: 'desktop/main.cjs',
    },
    null,
    2,
  ),
);
cpSync(join(repo, 'LICENSE'), join(appDir, 'LICENSE'));
if (existsSync(join(repo, 'web', 'public', 'licenses')))
  cpSync(join(repo, 'web', 'public', 'licenses'), join(appDir, 'web', 'public', 'licenses'), { recursive: true });
mkdirSync(join(appDir, 'ops'), { recursive: true });
for (const file of ['worker-rpc.sh', 'raw-http.sh']) cpSync(join(repo, 'ops', file), join(appDir, 'ops', file));
cpSync(join(repo, 'ops', 'fork30'), join(appDir, 'ops', 'fork30'), { recursive: true });
if (existsSync(join(repo, 'collections'))) cpSync(join(repo, 'collections'), join(appDir, 'collections'), { recursive: true });
if (existsSync(join(repo, 'contracts', 'reflector-btc-usd.json')))
  cpSync(join(repo, 'contracts', 'reflector-btc-usd.json'), join(appDir, 'contracts', 'reflector-btc-usd.json'));
if (existsSync(join(repo, 'contracts', 'wasm'))) cpSync(join(repo, 'contracts', 'wasm'), join(appDir, 'contracts', 'wasm'), { recursive: true });
const pinnedArtifacts = [
  'artifacts/testing-rounds/04-Soroswap-token/04a-RUN-core-soroban-token-contract_v0.0.6.wasm',
  'artifacts/dependencies/blend-comet-v2.0.0.wasm',
];
for (const rel of pinnedArtifacts) {
  if (existsSync(join(repo, rel))) {
    mkdirSync(join(appDir, rel, '..'), { recursive: true });
    cpSync(join(repo, rel), join(appDir, rel));
  }
}
// Include only the resolved production dependency tree needed by the backend.
const productionPackages = [];
try {
  const lines = execFileSync('npm', ['ls', '--omit=dev', '--parseable', '--all'], {
    cwd: repo,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  })
    .trim()
    .split('\n')
    .filter(Boolean);
  for (const absolute of lines) {
    if (resolve(absolute) === repo) continue;
    const rel = absolute.slice(repo.length + 1);
    if (!rel.startsWith('node_modules' + '/') || rel.includes('/.bin/')) continue;
    const destination = join(appDir, rel);
    mkdirSync(join(destination, '..'), { recursive: true });
    cpSync(absolute, destination, { recursive: true });
    productionPackages.push(rel.slice('node_modules/'.length));
  }
} catch (error) {
  throw Error('Could not resolve production node_modules for packaging: ' + error.message);
}

const forkBinaryCandidates = [
  process.env.SOROBOX_PLAYGROUND_FORK_BIN,
  '.cache/fork30/target/debug/soroban-fork',
].filter(Boolean);
const forkSource = forkBinaryCandidates.find((candidate) => existsSync(resolve(repo, candidate)));
let workerIncluded = false;
if (forkSource) {
  const destination = join(appDir, '.cache', 'fork30', 'target', 'debug', 'soroban-fork');
  mkdirSync(join(destination, '..'), { recursive: true });
  cpSync(resolve(repo, forkSource), destination);
  execFileSync('chmod', ['755', destination]);
  workerIncluded = true;
}

// Electron runtime distribution.
if (platform === 'linux') {
  const electronDist = join(repo, 'desktop', 'node_modules', 'electron', 'dist');
  if (!existsSync(join(electronDist, 'electron')))
    throw Error('Electron is not installed. Run npm run desktop:install first.');
  cpSync(electronDist, join(finalDir, 'electron'), { recursive: true });
  cpSync(join(electronDist, 'LICENSE'), join(appDir, 'THIRD-PARTY-ELECTRON-LICENSE.txt'));
  writeFileSync(
    join(finalDir, 'sorobox-desktop'),
    `#!/bin/sh\nset -eu\nAPP_DIR="$(dirname -- "$(readlink -f -- "$0")")"\nexport SOROBOX_NODE="\${SOROBOX_NODE:-node}"\nexec "$APP_DIR/electron/electron" "$APP_DIR/app" "$@"\n`,
    { mode: 0o755 },
  );
  mkdirSync(join(finalDir, 'share', 'applications'), { recursive: true });
  mkdirSync(join(finalDir, 'share', 'icons'), { recursive: true });
  if (existsSync(join(repo, 'web', 'public', 'sorobox-dark.png')))
    cpSync(join(repo, 'web', 'public', 'sorobox-dark.png'), join(finalDir, 'share', 'icons', 'sorobox.png'));
  writeFileSync(
    join(finalDir, 'share', 'applications', 'sorobox.desktop'),
    `[Desktop Entry]\nType=Application\nName=SoroBox\nExec=sorobox-desktop %U\nIcon=sorobox\nCategories=Development;\nTerminal=false\nStartupNotify=true\n`,
  );
} else {
  // Native Windows runtime packaging is validated on Windows only.
  writeFileSync(
    join(finalDir, 'README-WINDOWS.md'),
    'Extract the verified Windows Electron runtime zip into this directory, keep the app/ folder beside it, and run SoroBox.exe. Use the Linux backend in WSL2 via SOROBOX_WSL_ROOT. Native Windows validation is required before release.\n',
  );
}

const release = {
  format: 'sorobox-release',
  version: 1,
  appVersion: version,
  version,
  channel,
  platform,
  arch,
  electron: desktopPkg.devDependencies.electron,
  nodeBackend: '24.16.x',
  backendWorkerIncluded: workerIncluded,
  sourceCommit: git(['rev-parse', 'HEAD']),
  sourceDirty: Boolean(git(['status', '--short'])),
  signed: false,
  notes: [
    'Unsigned development build. Production signing requires the separate release signing pipeline and trusted credentials.',
    'Private workspace data stays in the per-user profile directory and is retained on uninstall.',
    'The loopback backend requires Node 24.16.x; Docker and Stellar CLI are optional for offline workspace features.',
  ],
  supportedBackends: ['soroban-fork 0.9.5 with ops/fork30 worker patch', 'Stellar testnet pinned read destination'],
  migrationRequirements: ['SQLite schema migrations v1→v4 run automatically and preserve existing records'],
  uninstall: 'Remove the installed app directory, launcher symlink and desktop entry. Keep or back up the per-user workspace unless deletion is explicit.',
};
writeFileSync(join(finalDir, 'release.json'), JSON.stringify(release, null, 2));
const inventory = {
  format: 'sorobox-dependency-inventory',
  version: 1,
  rootDependencies: Object.keys(pkg.dependencies ?? {}).map((name) => ({ name, version: pkg.dependencies[name] })),
  desktopDevDependencies: desktopPkg.devDependencies,
  productionPackages: [...new Set(productionPackages)].sort(),
  worker: workerIncluded ? { file: '.cache/fork30/target/debug/soroban-fork', sha256: sha256(join(appDir, '.cache', 'fork30', 'target', 'debug', 'soroban-fork')) } : null,
  licenses: ['LICENSE', 'app/THIRD-PARTY-ELECTRON-LICENSE.txt', 'app/web/public/licenses'],
};
writeFileSync(join(finalDir, 'dependency-inventory.json'), JSON.stringify(inventory, null, 2));
writeFileSync(
  join(finalDir, 'RELEASE-NOTES.md'),
  `# SoroBox ${version} (${platform}/${arch}, ${channel})\n\nUnsigned development build.\n\n## Backend versions\n- Node 24.16.x\n- Electron ${desktopPkg.devDependencies.electron}\n- Pinned Protocol 30 worker ${workerIncluded ? 'included' : 'not included (run npm run setup)'}\n\n## Install (Linux)\n1. Verify SHA256SUMS.\n2. Run ./install.sh to copy into ~/.local/share/sorobox/apps and create ~/.local/bin/sorobox-desktop.\n3. Launch SoroBox and review the first-run readiness screen.\n\n## Uninstall\nRun ./uninstall.sh. User data in ~/.local/share/sorobox/workspace is retained unless you back it up and remove it explicitly.\n`,
);
writeFileSync(
  join(finalDir, 'install.sh'),
  `#!/bin/sh\nset -eu\nROOT="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"\nDEST="\${XDG_DATA_HOME:-$HOME/.local/share}/sorobox/apps/${name}"\nmkdir -p "$DEST" "$HOME/.local/bin" "$HOME/.local/share/applications"\ncp -R "$ROOT/." "$DEST/"\nln -sf "$DEST/sorobox-desktop" "$HOME/.local/bin/sorobox-desktop"\nsed "s#^Exec=.*#Exec=$DEST/sorobox-desktop %U#" "$ROOT/share/applications/sorobox.desktop" > "$HOME/.local/share/applications/sorobox.desktop"\necho "Installed SoroBox to $DEST"\n`,
  { mode: 0o755 },
);
writeFileSync(
  join(finalDir, 'uninstall.sh'),
  `#!/bin/sh\nset -eu\nDEST="\${XDG_DATA_HOME:-$HOME/.local/share}/sorobox/apps/${name}"\nrm -f "$HOME/.local/bin/sorobox-desktop" "$HOME/.local/share/applications/sorobox.desktop"\nrm -rf "$DEST"\necho "Removed SoroBox application. User data in ~/.local/share/sorobox/workspace was kept."\n`,
  { mode: 0o755 },
);
writeFileSync(
  join(finalDir, 'README-INSTALL.md'),
  `# SoroBox desktop ${version}\n\nThis is an unsigned Linux/Windows development package. See RELEASE-NOTES.md for install, uninstall and data-retention details.\n`,
);

// Checksums for all packaged files (excluding the checksum file itself).
function walk(root, base = '') {
  const out = [];
  for (const entry of readdirSync(join(root, base), { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const rel = base ? `${base}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...walk(root, rel));
    else if (entry.isFile() && rel !== 'SHA256SUMS') out.push(rel);
  }
  return out;
}
const checksumLines = walk(finalDir).map((rel) => `${sha256(join(finalDir, rel))}  ${rel}`);
writeFileSync(join(finalDir, 'SHA256SUMS'), checksumLines.join('\n') + '\n');

// Deterministic archive.
execFileSync('tar', [
  '--sort=name',
  '--mtime=@0',
  '--owner=0',
  '--group=0',
  '--numeric-owner',
  '-czf',
  join(outRoot, `${name}.tar.gz`),
  '-C',
  outRoot,
  name,
], { cwd: repo });
const archivePath = join(outRoot, `${name}.tar.gz`);
writeFileSync(archivePath + '.sha256', `${sha256(archivePath)}  ${name}.tar.gz\n`);
console.log(
  JSON.stringify(
    {
      name,
      directory: finalDir,
      archive: archivePath,
      archiveSha256: sha256(archivePath),
      unsigned: true,
      workerIncluded,
      checksums: checksumLines.length,
    },
    null,
    2,
  ),
);
