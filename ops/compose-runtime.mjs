import { execFileSync } from 'node:child_process';
import { chownSync, copyFileSync, mkdirSync, statSync } from 'node:fs';
import { hostname } from 'node:os';
import { isIPv4 } from 'node:net';
import { dirname, join } from 'node:path';

// Docker resolves sibling bind mounts in the daemon's filesystem, not in
// this container. Only stage the worker runtime and the per-session files.
export function prepareCompose(starting = false) {
  const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8', timeout: 15000 });
  const [self] = JSON.parse(docker('inspect', '--type', 'container', hostname()));
  const mount = self.Mounts.find((m) => m.Type === 'volume' && m.Destination === '/runtime');
  const gateway = Object.values(self.NetworkSettings.Networks)[0]?.Gateway;
  if (!mount?.Source?.startsWith('/') || !isIPv4(gateway)) throw Error('Start via docker compose up.');
  process.env.SOROBOX_VOLUME_ROOT = mount.Source;
  process.env.SOROBOX_COMPOSE_GATEWAY = gateway;
  if (starting) {
    for (const file of [
      'ops/worker-rpc.sh',
      'ops/raw-http.sh',
      'dist/backends/fork/relay-server.js',
      '.cache/fork30/target/debug/soroban-fork',
      '.cache/soroban-fork/target/debug/soroban-fork',
    ]) {
      const target = join('/runtime/bin', file);
      mkdirSync(dirname(target), { recursive: true });
      copyFileSync(file, target);
    }
    for (const dir of ['/runtime/tmp', '/runtime/projects']) {
      mkdirSync(dir, { recursive: true });
      chownSync(dir, 1000, 1000);
    }
  }
  // Keep the socket group for sibling containers and write audit logs as
  // the same UID as the relay. Docker access remains host-privileged.
  process.setgroups([statSync('/var/run/docker.sock').gid]);
  process.setgid(1000);
  process.setuid(1000);
  process.env.HOME = '/home/node';
  if (starting) {
    for (const image of ['postgres:16', 'node:24-alpine']) {
      try {
        docker('image', 'inspect', image);
      } catch {
        execFileSync('docker', ['pull', image], { stdio: 'inherit' });
      }
    }
  }
}
