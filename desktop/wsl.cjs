const { win32, posix } = require('node:path');

function validateWslRoot(root) {
  if (typeof root !== 'string' || !root.startsWith('/'))
    throw Error('Set SOROBOX_WSL_ROOT to an absolute Linux path inside your WSL checkout.');
  if (root.length > 4096 || /[\x00-\x1f\x7f]/.test(root))
    throw Error('SOROBOX_WSL_ROOT contains invalid control characters.');
  if (root.startsWith('//'))
    throw Error('SOROBOX_WSL_ROOT must be a Linux path, not a Windows UNC path.');
  if (root.split('/').some((part) => part === '..'))
    throw Error('SOROBOX_WSL_ROOT must not contain parent-directory segments.');
  return root;
}

function validateWslNode(node) {
  if (node === undefined) return 'node';
  if (typeof node !== 'string' || !node.startsWith('/'))
    throw Error('SOROBOX_WSL_NODE must be an absolute Linux path to Node, or be omitted to use "node" from PATH.');
  if (node.length > 1024 || /[\x00-\x1f\x7f]/.test(node))
    throw Error('SOROBOX_WSL_NODE contains invalid characters.');
  return node;
}

function validateDistro(distro) {
  if (distro === undefined) return null;
  if (
    typeof distro !== 'string' ||
    !distro.trim() ||
    distro.length > 128 ||
    /[\x00-\x1f\x7f]/.test(distro) ||
    distro.startsWith('-')
  )
    throw Error('Pass a valid WSL distribution name without control characters or leading dashes.');
  return distro;
}

exports.backend = (platform, env, root, packaged = false) => {
  const bundled = packaged && !env.SOROBOX_WSL_ROOT;
  if (platform === 'win32' && bundled && env.SOROBOX_USE_WSL !== '1')
    return {
      command: env.SOROBOX_NODE || win32.join(root, 'runtime', 'node.exe'),
      args: ['desktop/server.mjs'],
      cwd: root,
    };
  if (platform === 'linux')
    return { command: env.SOROBOX_NODE || (packaged ? posix.join(root, 'runtime/node') : 'node'), args: ['desktop/server.mjs'], cwd: root };
  if (platform !== 'win32') throw Error('Supported development hosts are Linux and Windows with WSL2.');
  // WSL translates an absolute Windows --cd path. Keep it a single argument.
  if (bundled && !/^[a-z]:\\/i.test(root)) throw Error('Install SoroBox on a local Windows drive for WSL2.');
  const path = bundled ? root : validateWslRoot(env.SOROBOX_WSL_ROOT);
  const distro = validateDistro(env.SOROBOX_WSL_DISTRO);
  const node = bundled && !env.SOROBOX_WSL_NODE ? './runtime/node' : validateWslNode(env.SOROBOX_WSL_NODE);
  const args = distro ? ['--distribution', distro] : [];
  return {
    command: win32.join(env.SystemRoot || 'C:\\Windows', 'System32', 'wsl.exe'),
    args: [...args, '--cd', path, '--exec', node, 'desktop/server.mjs'],
    cwd: root,
  };
};

exports.validateWslRoot = validateWslRoot;
exports.validateWslNode = validateWslNode;
exports.validateDistro = validateDistro;

exports.decodeWslList = (buffer) => {
  const bytes = Buffer.isBuffer(buffer) ? buffer : Buffer.from(String(buffer));
  let text = bytes.toString('utf8');
  if (text.includes('\u0000') || /^.\u0000/.test(text)) text = bytes.toString('utf16le');
  text = text.replace(/^\uFEFF/, '');
  return text
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*\*\s*/, '').trim())
    .filter((line) => line && !/no installed distributions/i.test(line));
};

exports.discoverDistros = (options = {}) => {
  const platform = options.platform || process.platform;
  if (platform !== 'win32') return { available: false, distros: [], reason: 'WSL discovery is only available on Windows.' };
  const command = options.wslCommand || 'wsl.exe';
  const runner = options.runner || ((cmd, args) => require('node:child_process').execFileSync(cmd, args, {
    windowsHide: true,
    timeout: 5000,
    stdio: ['ignore', 'pipe', 'pipe'],
  }));
  try {
    const raw = runner(command, ['--list', '--quiet']);
    const distros = exports.decodeWslList(raw);
    return { available: true, distros, reason: distros.length ? undefined : 'No WSL distributions are installed.' };
  } catch (error) {
    return {
      available: false,
      distros: [],
      reason: String(error.code || error.message || 'wsl.exe failed').slice(0, 160),
    };
  }
};

exports.onboardingPlan = (options = {}) => {
  const platform = options.platform || process.platform;
  const env = options.env || process.env;
  const runner = options.runner;
  const steps = [];
  const issues = [];
  const repairs = [];
  if (platform !== 'win32') {
    return {
      ok: platform === 'linux',
      platform,
      distros: [],
      steps: ['Use the native Linux backend or run the Windows app against a WSL2 Linux checkout.'],
      issues,
      repairs,
    };
  }
  const found = exports.discoverDistros({ platform, env, runner });
  steps.push(
    found.available
      ? `Discovered WSL distributions: ${found.distros.join(', ') || 'none'}.`
      : `WSL discovery failed: ${found.reason}.`,
  );
  if (!found.available) {
    issues.push(found.reason || 'WSL unavailable.');
    repairs.push('Install WSL2 and a Linux distribution from an elevated shell, then reopen the app.');
    return { ok: false, platform, distros: found.distros, steps, issues, repairs };
  }
  let distro = env.SOROBOX_WSL_DISTRO || found.distros[0];
  if (env.SOROBOX_WSL_DISTRO && !found.distros.includes(env.SOROBOX_WSL_DISTRO)) {
    issues.push(`Configured distribution "${env.SOROBOX_WSL_DISTRO}" was not found.`);
    repairs.push(`Set SOROBOX_WSL_DISTRO to one of: ${found.distros.join(', ') || '(none)'}.`);
  }
  if (distro) steps.push(`Selected distribution: ${distro}.`);
  else {
    issues.push('No distribution selected.');
    repairs.push('Install a WSL2 distribution such as Ubuntu.');
  }
  let root = null;
  let node = 'node';
  try {
    root = exports.validateWslRoot(env.SOROBOX_WSL_ROOT);
    steps.push(`Linux checkout root: ${root}.`);
  } catch (error) {
    issues.push(error.message);
    repairs.push('Set SOROBOX_WSL_ROOT to the absolute Linux path of the checkout (spaces and Unicode are allowed).');
  }
  try {
    node = exports.validateWslNode(env.SOROBOX_WSL_NODE);
  } catch (error) {
    issues.push(error.message);
    repairs.push('Set SOROBOX_WSL_NODE to an absolute Linux Node path or remove it.');
  }
  const wslArgs = ['--distribution', distro, '--cd', root, '--exec'];
  if (distro && root && runner) {
    const probe = (args) => {
      try {
        return String(runner('wsl.exe', [...wslArgs, ...args], { windowsHide: true, timeout: 8000 })).trim();
      } catch (error) {
        return String(error.code || error.message || 'failed');
      }
    };
    const nodeVersion = probe([node, '--version']);
    if (/^v24\.16\./.test(nodeVersion)) steps.push(`WSL Node backend verified: ${nodeVersion}.`);
    else {
      issues.push(`WSL Node check returned: ${nodeVersion || 'no output'}.`);
      repairs.push('Install Node 24.16.x in the selected distribution or set SOROBOX_WSL_NODE to its absolute path.');
    }
    const build = probe(['sh', '-c', 'test -f dist/core/local-api.js && test -f dist/web/index.html && echo ok']);
    if (build === 'ok') steps.push('Linux backend build files are present in the WSL checkout.');
    else {
      issues.push('Linux backend build is missing in the WSL checkout.');
      repairs.push('Run npm ci && npm run build inside the WSL checkout.');
    }
    const docker = probe(['docker', 'info', '--format', '{{.ServerVersion}}']);
    if (/^\d+\.\d+/.test(docker)) steps.push(`Docker Linux engine reachable in WSL: ${docker}.`);
    else {
      issues.push(`Docker Linux integration check returned: ${docker || 'no output'}.`);
      repairs.push('Enable Docker Desktop WSL integration for this distribution or start Docker inside WSL.');
    }
  }
  steps.push('Keep port 5194 on loopback and verify WSL localhost forwarding before starting workers.');
  return { ok: issues.length === 0, platform, distros: found.distros, selectedDistro: distro || null, root, node, steps, issues, repairs };
};
