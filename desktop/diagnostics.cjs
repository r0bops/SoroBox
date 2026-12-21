const { execFileSync } = require('node:child_process');
const {
  existsSync,
  mkdirSync,
  readFileSync,
  statfsSync,
  accessSync,
  constants,
} = require('node:fs');
const { arch, homedir, platform: osPlatform } = require('node:os');
const { join, resolve } = require('node:path');

function runVersion(command, args, timeout = 4000) {
  try {
    const output = execFileSync(command, args, {
      encoding: 'utf8',
      timeout,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    return { ok: true, output: String(output).trim().slice(0, 240) };
  } catch (error) {
    return {
      ok: false,
      detail: String(error.code || error.message || 'command failed').slice(0, 160),
    };
  }
}

function parseSemver(value) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)/.exec(String(value || ''));
  return match ? { major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3]) } : null;
}

function compareSemver(a, b) {
  for (const key of ['major', 'minor', 'patch']) {
    if (a[key] !== b[key]) return a[key] - b[key];
  }
  return 0;
}

function redact(text, replacements = []) {
  let output = String(text);
  for (const [from, to] of replacements) {
    if (from && typeof from === 'string' && from.length > 1) output = output.split(from).join(to);
  }
  output = output.replace(/S[A-Z2-7]{55}/g, '[redacted-key]');
  output = output.replace(/\b((?:token|key|secret)=)[^&\s]+/gi, '$1[redacted]');
  output = output.replace(/\b[a-f0-9]{64}\b/gi, '[redacted-token]');
  return output;
}

function portInUse(port, net) {
  return new Promise((resolvePort) => {
    const probe = net.createServer();
    probe.once('error', () => resolvePort(true));
    probe.once('listening', () => probe.close(() => resolvePort(false)));
    probe.listen(port, '127.0.0.1');
  });
}

async function collectDiagnostics(options = {}) {
  const env = options.env || process.env;
  const platform = options.platform || osPlatform();
  const architecture = options.arch || arch();
  const root = resolve(options.root || join(__dirname, '..'));
  const dataDir = resolve(
    options.dataDir ||
      env.SOROBOX_DESKTOP_DATA ||
      join(env.XDG_DATA_HOME || join(homedir(), '.local', 'share'), 'sorobox', 'workspace'),
  );
  const port = options.port || 5194;
  const checks = [];
  const add = (check) => {
    checks.push({
      id: check.id,
      label: check.label,
      required: check.required === true,
      status: check.status,
      detail: String(check.detail || '').slice(0, 500),
      ...(check.repair ? { repair: String(check.repair).slice(0, 500) } : {}),
    });
  };

  let version = 'unknown';
  try {
    version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version || 'unknown';
  } catch {}
  let desktopVersion = 'unknown';
  try {
    desktopVersion = JSON.parse(readFileSync(join(root, 'desktop', 'package.json'), 'utf8')).version || 'unknown';
  } catch {}

  const supportedPlatform = platform === 'linux' || platform === 'win32';
  add({
    id: 'platform',
    label: 'Operating system',
    required: true,
    status: supportedPlatform ? 'ok' : 'fail',
    detail: `${platform} ${architecture}`,
    ...(supportedPlatform
      ? {}
      : { repair: 'Use the Linux desktop package or the Windows app with a Linux WSL2 backend.' }),
  });
  add({
    id: 'architecture',
    label: 'CPU architecture',
    required: true,
    status: ['x64', 'arm64'].includes(architecture) ? 'ok' : 'warn',
    detail: architecture,
    ...(['x64', 'arm64'].includes(architecture)
      ? {}
      : { repair: 'Build a package for this architecture from a native runner.' }),
  });

  const nodeVersion = options.nodeVersion || process.versions.node;
  const parsedNode = parseSemver(nodeVersion);
  const nodeOk = parsedNode
    ? compareSemver(parsedNode, { major: 24, minor: 16, patch: 0 }) >= 0 && parsedNode.major === 24
    : false;
  add({
    id: 'node',
    label: 'Node backend runtime',
    required: true,
    status: nodeOk ? 'ok' : 'fail',
    detail: `v${nodeVersion}${env.SOROBOX_NODE ? ' (override configured)' : ''}`,
    ...(nodeOk ? {} : { repair: 'Install Node 24.16.x and set SOROBOX_NODE to its absolute path.' }),
  });

  const versionMatch = version === desktopVersion;
  add({
    id: 'versions',
    label: 'App and backend versions',
    required: true,
    status: versionMatch ? 'ok' : 'warn',
    detail: `app ${version} · backend ${version} · desktop ${desktopVersion}`,
    ...(versionMatch
      ? {}
      : { repair: 'Reinstall a matching app and backend build; never mix desktop releases with stale dist files.' }),
  });

  let dataOk = false;
  let dataDetail = 'missing (will be created on first use)';
  try {
    mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    accessSync(dataDir, constants.R_OK | constants.W_OK);
    dataOk = true;
    const profiles = ['playground.sqlite', 'sessions.sqlite'].filter((name) => existsSync(join(dataDir, name)));
    dataDetail = `${dataDir} · profiles: ${profiles.length ? profiles.join(', ') : 'new (empty workspace)'}`;
  } catch (error) {
    dataDetail = `${dataDir} · ${error.code || error.message}`;
  }
  add({
    id: 'data',
    label: 'Workspace profile directory',
    required: true,
    status: dataOk ? 'ok' : 'fail',
    detail: dataDetail,
    ...(dataOk ? {} : { repair: 'Choose a writable SOROBOX_DESKTOP_DATA directory owned by your user.' }),
  });

  let diskOk = false;
  let diskDetail = 'unavailable';
  try {
    const stats = statfsSync(dataOk ? dataDir : root);
    const free = Number(stats.bavail) * Number(stats.bsize);
    diskOk = free > 256 * 1024 * 1024;
    diskDetail = `${(free / (1024 * 1024)).toFixed(0)} MiB free`;
  } catch (error) {
    diskDetail = String(error.code || error.message);
  }
  add({
    id: 'disk',
    label: 'Free disk space',
    required: true,
    status: diskOk ? 'ok' : 'fail',
    detail: diskDetail,
    ...(diskOk ? {} : { repair: 'Free at least 256 MiB in the workspace or profile volume.' }),
  });

  let portUsed = options.portOwnedByBackend === true;
  if (options.portOwnedByBackend !== true) {
    try {
      const net = options.net || require('node:net');
      portUsed = await portInUse(port, net);
    } catch {}
  }
  add({
    id: 'port',
    label: 'Loopback port',
    required: true,
    status: options.portOwnedByBackend || !portUsed ? 'ok' : 'fail',
    detail: `127.0.0.1:${port} ${portUsed ? 'in use' : 'available'}`,
    ...(options.portOwnedByBackend || !portUsed
      ? {}
      : { repair: `Close the process using 127.0.0.1:${port} and relaunch SoroBox.` }),
  });

  const forkBinary = env.SOROBOX_PLAYGROUND_FORK_BIN
    ? resolve(env.SOROBOX_PLAYGROUND_FORK_BIN)
    : join(root, '.cache', 'fork30', 'target', 'debug', 'soroban-fork');
  const forkPresent = platform === 'linux' && existsSync(forkBinary);
  add({
    id: 'worker-build',
    label: 'Pinned Protocol 30 worker build',
    required: false,
    status: forkPresent ? 'ok' : 'warn',
    detail: platform === 'win32' ? 'Private workers run inside WSL2' : forkPresent ? 'present' : 'worker binary missing',
    ...(forkPresent
      ? {}
      : { repair: platform === 'win32'
            ? 'Close this window and launch SoroBox (WSL2) with Docker integration enabled. Export your project first to transfer it to the separate Linux workspace.'
            : 'Run npm run setup in the Linux backend checkout to build the pinned worker. The workspace remains usable offline without it.' }),
  });

  const stellar = options.skipCommands
    ? { ok: false, detail: 'not probed' }
    : runVersion(env.SOROBOX_STELLAR_BIN || env.STELLAR_BIN || 'stellar', ['version']);
  add({
    id: 'stellar-cli',
    label: 'Stellar CLI (optional developer tool)',
    required: false,
    status: stellar.ok ? 'ok' : 'warn',
    detail: stellar.ok ? stellar.output.split('\n')[0] : stellar.detail,
    ...(stellar.ok
      ? {}
      : { repair: 'Install Stellar CLI 26.1.0 and ensure it is on PATH for contract inspection. Contract uploads need it.' }),
  });

  const docker = options.skipCommands
    ? { ok: false, detail: 'not probed' }
    : runVersion(env.SOROBOX_DOCKER || 'docker', ['info', '--format', '{{.ServerVersion}}']);
  add({
    id: 'docker',
    label: 'Docker access (required for private workers)',
    required: false,
    status: docker.ok ? 'ok' : 'warn',
    detail: docker.ok ? docker.output.split('\n')[0] : docker.detail,
    ...(docker.ok
      ? {}
      : { repair: 'Start Docker and grant your user access. Offline workspace, calculations, files and saved reports work without it.' }),
  });

  const offlineWorkspace = true;
  const workersAvailable = forkPresent && docker.ok && stellar.ok;
  const ready = checks.filter((check) => check.required).every((check) => check.status === 'ok');
  const supportReport = redact(
    [
      'SoroBox support report (redacted)',
      `app=${version} desktop=${desktopVersion} backend=${version}`,
      `platform=${platform}/${architecture} node=${nodeVersion}`,
      `dataDir=${dataDir}`,
      `port=${port}`,
      ...checks.map((check) => `${check.id}: ${check.status}${check.required ? ' (required)' : ''} — ${check.detail}`),
      `offlineWorkspace=${offlineWorkspace} workersAvailable=${workersAvailable}`,
    ].join('\n'),
    [
      [homedir(), '~'],
      [env.HOME || '', '~'],
      [root, '<app>'],
      [dataDir, '<profile>'],
    ],
  );
  return {
    format: 'sorobox-desktop-diagnostics',
    version: 1,
    generatedAt: new Date().toISOString(),
    app: { version, desktopVersion, backendVersion: version },
    platform: { os: platform, arch: architecture, node: nodeVersion },
    ready,
    offlineWorkspace,
    workersAvailable,
    checks,
    supportReport,
  };
}

module.exports = { collectDiagnostics, redact, parseSemver, compareSemver };
