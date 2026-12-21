// Only checksum-pinned upstream inputs enter distribution packages.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  closeSync,
  cpSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  renameSync,
  rmSync,
} from 'node:fs';
import { join, resolve } from 'node:path';

const cache = resolve('.cache/distro');
const node = '24.16.0';
const stellar = '26.1.0';
export function sha256(path) {
  const fd = openSync(path, 'r');
  try {
    const buf = Buffer.allocUnsafe(1024 * 1024);
    const hash = createHash('sha256');
    for (let size; (size = readSync(fd, buf)) > 0;) hash.update(buf.subarray(0, size));
    return hash.digest('hex');
  } finally {
    closeSync(fd);
  }
}

function verified(name, url, expected, override) {
  if (!/^[a-f0-9]{64}$/.test(expected)) throw Error('Missing pin for ' + name);
  mkdirSync(cache, { recursive: true });
  const path = override ? resolve(override) : join(cache, name);
  if (!override && !existsSync(path)) {
    const tmp = path + '.' + process.pid;
    try {
      execFileSync(
        'curl',
        [
          '-fsSL',
          '--retry',
          '3',
          '--proto',
          '=https',
          '--proto-redir',
          '=https',
          '--max-time',
          '600',
          '-o',
          tmp,
          url,
        ],
        { stdio: 'inherit' },
      );
      if (sha256(tmp) !== expected) throw Error('Downloaded checksum mismatch for ' + name);
      renameSync(tmp, path);
    } finally {
      rmSync(tmp, { force: true });
    }
  }
  if (sha256(path) !== expected)
    throw Error('Checksum mismatch for ' + path + '. Remove the invalid cache file and retry.');
  return path;
}

export function appImageRuntime() {
  return verified(
    'runtime-x86_64',
    'https://github.com/AppImage/type2-runtime/releases/download/continuous/runtime-x86_64',
    '617aa77314d57c8b8e4fae9c3f0b35af7b30d5529cb69e98f64f92510ed98a46',
    process.env.SOROBOX_APPIMAGE_RUNTIME,
  );
}

export function installRuntime(root, app, platform, version) {
  const windows = platform === 'win32';
  const filename = 'electron-v' + version + '-' + platform + '-x64.zip';
  const pins = JSON.parse(readFileSync('desktop/node_modules/electron/checksums.json', 'utf8'));
  const electron = verified(
    filename,
    'https://github.com/electron/electron/releases/download/v' + version + '/' + filename,
    pins[filename],
    windows ? process.env.SOROBOX_ELECTRON_WIN32_ZIP : process.env.SOROBOX_ELECTRON_LINUX_ZIP,
  );
  const dest = windows ? root : join(root, 'electron');
  execFileSync('unzip', ['-q', electron, '-d', dest]);
  // Linux needs Electron's default loader for the adjacent app directory.
  if (windows) {
    rmSync(join(dest, 'resources/default_app.asar'), { force: true });
    renameSync(join(dest, 'electron.exe'), join(root, 'SoroBox.exe'));
  }
  const dir = join(app, 'runtime');
  mkdirSync(dir, { recursive: true });
  const base = 'https://nodejs.org/dist/v' + node + '/';
  const folder = 'node-v' + node + '-linux-x64';
  const archive = verified(
    'node-linux.tar.xz',
    base + folder + '.tar.xz',
    'd804845d34eddc21dc1092b519d643ef40b1f58ec5dec5c22b1f4bd8fabde6c9',
  );
  execFileSync('tar', ['-xJf', archive, '-C', dir, '--strip-components=2', folder + '/bin/node']);
  execFileSync('tar', ['-xJf', archive, '-C', dir, '--strip-components=1', folder + '/LICENSE']);
  renameSync(join(dir, 'LICENSE'), join(dir, 'LICENSE-node.txt'));
  if (windows)
    cpSync(
      verified(
        'node.exe',
        base + 'win-x64/node.exe',
        'b3094d0b49f9ad602262a9921551737bb97637c05dd357a06ae98188d7290aa3',
      ),
      join(dir, 'node.exe'),
    );
  const cli =
    'https://github.com/stellar/stellar-cli/releases/download/v' +
    stellar +
    '/stellar-cli-' +
    stellar +
    '-x86_64-';
  const linux = verified(
    'stellar-unknown-linux-gnu.tgz',
    cli + 'unknown-linux-gnu.tar.gz',
    'e18d5a7629102e1ccc07241acbcbebfc05b1c02476ce7d3204ba2d7418be5c0c',
  );
  execFileSync('tar', ['-xzf', linux, '-C', dir, 'stellar']);
  if (windows) {
    const win = verified(
      'stellar-pc-windows-msvc.tgz',
      cli + 'pc-windows-msvc.tar.gz',
      '169117face45d86161270bfa82beeda0f3c63f3b944f466e2518bfc1825db56d',
    );
    execFileSync('tar', ['-xzf', win, '-C', dir, 'stellar.exe']);
  }
  cpSync(
    verified(
      'stellar-license',
      'https://raw.githubusercontent.com/stellar/stellar-cli/v' + stellar + '/LICENSE',
      '598523fd9c1ed2ad2e916efc14fb27e838a7f6824cf99fc0dc26dac7085bd840',
    ),
    join(dir, 'LICENSE-stellar.txt'),
  );
  return { node, stellar, electron: version, electronSha256: pins[filename] };
}

// Extract the compiler into the build cache only. No privileged install or
// maintainer script runs. A distro-provided makensis can be selected explicitly.
export function compileInstaller(args) {
  if (process.env.MAKENSIS) return execFileSync(process.env.MAKENSIS, args, { stdio: 'inherit' });
  const prefix = join(cache, 'nsis');
  mkdirSync(prefix, { recursive: true });
  for (const [name, digest] of [
    ['nsis_3.08-3+deb12u1_amd64.deb', 'b9ca8de84341753dd1c071a3f65453dc06bd7b6f2230140a36755d7e402827c2'],
    [
      'nsis-common_3.08-3+deb12u1_all.deb',
      'f1c9e63389c947442fddd5ca446e22966e8f03fc10663f998cf7df58642f9b52',
    ],
  ]) {
    const deb = verified(name, 'https://deb.debian.org/debian/pool/main/n/nsis/' + name, digest);
    const input = execFileSync('ar', ['p', deb, 'data.tar.xz'], { maxBuffer: 4 * 1024 * 1024 });
    execFileSync('tar', ['-xJ', '-C', prefix], { input });
  }
  execFileSync(join(prefix, 'usr/bin/makensis'), args, {
    stdio: 'inherit',
    env: { ...process.env, NSISDIR: join(prefix, 'usr/share/nsis') },
  });
}
