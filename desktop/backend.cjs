const { win32 } = require('node:path');

// Keep Windows paths out of Linux bind mounts and SQLite. The WSL checkout
// contains the worker, Node, Stellar CLI and dist files built on Linux.
exports.backend = (platform, env, root) => {
  if (platform === 'linux')
    return { command: env.SOROBOX_NODE || 'node', args: ['desktop/server.mjs'], cwd: root };
  if (platform !== 'win32') throw Error('Supported development hosts are Linux and Windows with WSL2.');
  const path = env.SOROBOX_WSL_ROOT;
  if (!path?.startsWith('/') || path.includes('\n'))
    throw Error('Set SOROBOX_WSL_ROOT to the Linux path of your SoroBox checkout.');
  const args = env.SOROBOX_WSL_DISTRO ? ['--distribution', env.SOROBOX_WSL_DISTRO] : [];
  return {
    command: win32.join(env.SystemRoot, 'System32', 'wsl.exe'),
    args: [...args, '--cd', path, '--exec', env.SOROBOX_WSL_NODE || 'node', 'desktop/server.mjs'],
    cwd: root,
  };
};
