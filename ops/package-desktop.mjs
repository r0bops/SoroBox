#!/usr/bin/env node
import { createPublicKey } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { basename, join, relative, resolve } from 'node:path';
import { examplePaths } from '../dist/core/example-catalog.js';
import { appImageRuntime, compileInstaller, installRuntime, sha256 } from './desktop-runtime.mjs';

const args = process.argv.slice(2);
function flag(name, fallback) {
  const i = args.indexOf('--' + name);
  if (i < 0) return fallback;
  if (!args[i + 1] || args[i + 1].startsWith('--')) throw Error('Missing --' + name + ' value');
  return args[i + 1];
}
const run = (cmd, args, options) => execFileSync(cmd, args, { encoding: 'utf8', ...options }).trim();
const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
const desktop = JSON.parse(readFileSync('desktop/package.json', 'utf8'));
const version = pkg.version;
const channel = flag('channel', 'beta');
const target = flag('platform', 'linux');
const output = resolve(flag('out', 'artifacts/desktop'));
const lite = args.includes('--workspace-only');
const worker = '.cache/fork30/target/debug/soroban-fork';

if (process.platform !== 'linux' || process.arch !== 'x64') throw Error('Build on Linux x64.');
if (!['linux', 'win32', 'all'].includes(target)) throw Error('Use --platform linux, win32 or all.');
if (!['beta', 'stable'].includes(channel) || (lite && channel === 'stable'))
  throw Error('Invalid channel or incomplete stable build.');
if (version !== desktop.version || !/^\d+\.\d+\.\d+$/.test(version))
  throw Error('Align app and backend versions.');
if (!existsSync('dist/web/index.html') || !existsSync('dist/cli/main.js'))
  throw Error('Run npm run build first.');
if (!lite && !existsSync(worker)) throw Error('Run npm run setup first.');
const fixtures = [...examplePaths].filter(([, file]) => !lite || file.startsWith('contracts/'));
for (const [digest, file] of fixtures) {
  if (!existsSync(file) || sha256(file) !== digest)
    throw Error(
      'Missing or incorrect pinned example ' +
        file +
        '. Run npm run setup and npm run fixtures:compatibility.',
    );
}
const production = run('npm', ['ls', '--omit=dev', '--parseable', '--all'])
  .split('\n')
  .map((path) => relative('.', path))
  .filter((path) => path.startsWith('node_modules/'))
  .sort();
const git = (...args) => {
  try {
    return run('git', args);
  } catch {
    return null;
  }
};
const sourceCommit = git('rev-parse', 'HEAD');
const sourceDirty = Boolean(git('status', '--short'));
const json = (path, data) => writeFileSync(path, JSON.stringify(data, null, 2) + '\n');

const publisher = {};
if (process.env.SOROBOX_RELEASE_PUBLIC_KEY || channel === 'stable') {
  const id = process.env.SOROBOX_RELEASE_KEY_ID ?? '';
  if (!/^[a-zA-Z0-9._-]{1,64}$/.test(id) || id.startsWith('test-') || id === '__proto__')
    throw Error('Configure SOROBOX_RELEASE_KEY_ID for production update verification.');
  const pem = process.env.SOROBOX_RELEASE_PUBLIC_KEY ?? '';
  if (!pem.startsWith('-----BEGIN PUBLIC KEY-----') || createPublicKey(pem).asymmetricKeyType !== 'ed25519')
    throw Error('Set SOROBOX_RELEASE_PUBLIC_KEY to the approved Ed25519 public PEM.');
  publisher[id] = createPublicKey(pem).export({type: 'spki', format: 'pem'});
}

function fillApp(app) {
  const copy = (path, dest = path) => cpSync(path, join(app, dest), { recursive: true });
  for (const file of [
    'main.cjs',
    'update.mjs',
    'preload.cjs',
    'backend.cjs',
    'diagnostics.cjs',
    'ipc.cjs',
    'wsl.cjs',
    'server.mjs',
    'package.json',
  ])
    copy('desktop/' + file);
  json(join(app, 'package.json'), {
    name: 'sorobox-desktop-app',
    productName: 'SoroBox',
    version,
    private: true,
    type: 'module',
    main: 'desktop/main.cjs',
    updates: { channel, publisher },
  });
  for (const file of [
    'web/routes.ts',
    'web/docs-content.ts',
    'LICENSE',
    'ops/raw-http.sh',
    'ops/worker-rpc.sh',
    'ops/fork30',
    'ops/fork.pin',
    'contracts/reflector-btc-usd.json',
    'contracts/wasm/sorobox_lifetimes.wasm',
  ])
    copy(file);
  for (const file of readdirSync('collections').filter((file) => file.endsWith('.json')))
    copy('collections/' + file);
  for (const [, file] of fixtures) copy(file);
  cpSync('dist', join(app, 'dist'), { recursive: true, filter: (path) => !/\.test\.js$|\.map$/.test(path) });
  for (const path of production) {
    cpSync(path, join(app, path), { recursive: true, filter: (file) => !file.endsWith('.map') });
  }
  if (!lite) {
    copy(worker);
    const fork = process.env.SOROBOX_FORK_SRC || '.cache/soroban-fork';
    for (const name of ['LICENSE-APACHE', 'LICENSE-MIT']) copy(join(fork, name), 'ops/fork30/' + name);
  }
}

function linuxFiles(dir) {
  for (const file of [
    'AppRun',
    'sorobox.desktop',
    'sorobox-desktop',
    'install.sh',
    'rollback.sh',
    'uninstall.sh',
  ])
    cpSync(join('desktop/packaging', file), join(dir, file));
  cpSync('web/public/sorobox-dark.png', join(dir, 'sorobox.png'));
  cpSync(join(dir, 'sorobox.png'), join(dir, '.DirIcon'));
}

function archiveLinux(dir, name) {
  const tar = dir + '.tar.gz';
  run('tar', [
    '--sort=name',
    '--mtime=@0',
    '--owner=0',
    '--group=0',
    '--numeric-owner',
    '-czf',
    tar,
    '-C',
    output,
    name,
  ]);
  const image = dir + '.AppImage';
  const payload = dir + '.squashfs';
  try {
    run('mksquashfs', [
      dir,
      payload,
      '-all-root',
      '-noappend',
      '-comp',
      'zstd',
      '-mkfs-time',
      '0',
      '-all-time',
      '0',
      '-no-progress',
      '-processors',
      '4',
    ]);
    cpSync(appImageRuntime(), image);
    run('sh', ['-c', 'cat "$1" >> "$2"', 'append-image', payload, image]);
    chmodSync(image, 0o755);
  } finally {
    rmSync(payload, { force: true });
  }
  return [tar, image];
}

function archiveWindows(dir, name) {
  const installer = dir + '-Setup.exe';
  const zip = dir + '.zip';
  rmSync(zip, { force: true });
  run('zip', ['-q', '-X', '-r', zip, name], { cwd: output });
  compileInstaller([
    '-V2',
    '-NOCD',
    '-DSOURCE=' + dir,
    '-DOUTPUT=' + installer,
    '-DVERSION=' + version,
    'desktop/packaging/windows.nsi',
  ]);
  return [zip, installer];
}

function build(platform) {
  const windows = platform === 'win32';
  const name = 'SoroBox-' + version + '-' + platform + '-x64' + (lite ? '-workspace' : '');
  const dir = join(output, name);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const appPath = windows ? 'resources/app' : 'app';
  const app = join(dir, appPath);
  const runtimes = installRuntime(dir, app, platform, desktop.devDependencies.electron);
  fillApp(app);
  if (windows)
    run(process.env.IMAGEMAGICK || 'magick', [
      'web/public/sorobox-dark.png',
      '-define',
      'icon:auto-resize=256,128,64,48,32,16',
      join(dir, 'sorobox.ico'),
    ]);
  else linuxFiles(dir);
  const release = {
    format: 'sorobox-release',
    schemaVersion: 1,
    version,
    appVersion: version,
    channel,
    platform,
    arch: 'x64',
    sourceCommit,
    sourceDirty,
    signed: false,
    backendWorkerIncluded: !lite,
    examples: fixtures.length,
    electron: runtimes.electron,
    nodeBackend: runtimes.node,
    stellarCli: runtimes.stellar,
  };
  json(join(dir, 'release.json'), release);
  json(join(dir, 'dependency-inventory.json'), {
    format: 'sorobox-dependency-inventory',
    version: 1,
    runtimes,
    productionPackages: production.map((path) => {
      const { name, version, license } = JSON.parse(readFileSync(join(path, 'package.json'), 'utf8'));
      return { name, version, license };
    }),
    worker: lite ? null : { file: join(appPath, worker), sha256: sha256(worker) },
    examples: fixtures.map(([sha256, path]) => ({ sha256, path })),
  });
  cpSync('docs/desktop.md', join(dir, 'README-INSTALL.md'));
  const files = readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => relative(dir, join(e.parentPath, e.name)))
    .sort();
  if (windows && new Set(files.map((p) => p.toLowerCase())).size !== files.length)
    throw Error('Conflicting case-insensitive Windows filenames.');
  writeFileSync(
    join(dir, 'SHA256SUMS'),
    files.map((file) => sha256(join(dir, file)) + '  ' + file + '\n').join(''),
  );
  const archives = windows ? archiveWindows(dir, name) : archiveLinux(dir, name);
  for (const archive of archives)
    writeFileSync(archive + '.sha256', sha256(archive) + '  ' + basename(archive) + '\n');
  console.log(JSON.stringify({ ...release, archives }, null, 2));
}

for (const platform of target === 'all' ? ['linux', 'win32'] : [target]) build(platform);
