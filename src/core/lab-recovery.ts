import { rmdir, unlink } from 'node:fs/promises';
import { hostname, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { daemonPath } from '../backends/fork/worker.js';
import { dockerInspectJson, dockerOutput } from './docker.js';

const session = /^lab-[a-f0-9]{32}$/;
const checkpoint = /^\d{14}-[a-z0-9]{6}$/;
const stageWorker = /^(a|b|a-reset|bad-startup)$/;
const kinds = ['worker', 'relay', 'net', 'egress'] as const;
type Kind = (typeof kinds)[number];
const isNetwork = (kind: Kind) => kind === 'net' || kind === 'egress';
type Resource = Record<string, unknown>;

export function ownerAlive(pid: number): boolean {
  if (!Number.isSafeInteger(pid) || pid <= 0) return true;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== 'ESRCH';
  }
}

// An untracked session may belong to another project or a concurrent CLI.
// Never treat an unreadable owner, a foreign checkout or a name alone as proof.
export function removable(resource: Resource, kind: Kind, id: string, orphan: boolean, worker = 'private') {
  const legacyStage = checkpoint.test(id) && stageWorker.test(worker);
  const network = isNetwork(kind);
  const config = (network ? resource : resource.Config) as { Labels?: Record<string, string> };
  const labels = config?.Labels;
  if (
    !((session.test(id) && worker === 'private') || (orphan && legacyStage)) ||
    resource.Name !== (network ? '' : '/') + 'sorobox-' + kind + '-' + id + '-' + worker ||
    typeof resource.Id !== 'string' ||
    !/^[a-f0-9]{64}$/.test(resource.Id) ||
    labels?.['sorobox.managed'] !== 'true' ||
    labels['sorobox.checkpoint'] !== (legacyStage ? '1' : '2') ||
    labels['sorobox.worker'] !== worker ||
    labels['sorobox.session'] !== id
  )
    return false;
  // Outbound bridges have always carried checkout and owner labels.
  if (kind === 'egress' && (labels['sorobox.checkout'] !== resolve('.') || !labels['sorobox.owner'])) return false;
  if (!orphan) return true;
  if (!network) {
    const script = resolve(kind === 'worker' ? 'ops/worker-rpc.sh' : 'dist/backends/fork/relay-server.js');
    if (!Array.isArray(resource.Mounts) || !resource.Mounts.some((m) => m?.Source === daemonPath(script))) return false;
  }
  if (labels['sorobox.checkout'] !== undefined && labels['sorobox.checkout'] !== resolve('.')) return false;
  const owner = labels['sorobox.owner'];
  if (owner !== undefined) {
    const [host, pid, extra] = owner.split('/');
    return (
      host === hostname() && extra === undefined && !!pid && /^\d+$/.test(pid) && !ownerAlive(Number(pid))
    );
  }
  // Legacy workers lack owner labels. Allow four idle timeouts and only
  // consider sessions discovered via a container mounted from this checkout.
  return Date.now() - Date.parse(String(resource.Created)) > 60 * 60 * 1000;
}

export async function reconcile(id: string, orphan = false, worker = 'private') {
  if (!(
    (session.test(id) && worker === 'private') ||
    (orphan && checkpoint.test(id) && stageWorker.test(worker))
  ))
    throw new Error('Invalid runtime ID.');
  const resources: Array<{ kind: Kind; id: string }> = [];
  let verifiedNetwork = false;
  for (const kind of kinds) {
    const name = 'sorobox-' + kind + '-' + id + '-' + worker;
    const item = await dockerInspectJson(isNetwork(kind) ? 'network' : 'container', name);
    if (!item) continue;
    if (!removable(item, kind, id, orphan, worker)) {
      if (orphan) return false;
      throw new Error('Cannot verify private worker ownership.');
    }
    if (isNetwork(kind))
      verifiedNetwork ||= (item.Labels as Record<string, string>)['sorobox.checkout'] === resolve('.');
    resources.push({ kind, id: String(item.Id) });
  }
  // Validate the entire group before removing anything, by immutable ID.
  if (orphan && !verifiedNetwork && !resources.some((r) => !isNetwork(r.kind))) return false;
  for (const resource of resources) {
    const network = isNetwork(resource.kind);
    try {
      await dockerOutput(network ? ['network', 'rm', resource.id] : ['rm', '-f', resource.id], {
        timeoutMs: 20000,
      });
    } catch (error) {
      // Another recovering instance may have just removed the same ID.
      if (await dockerInspectJson(network ? 'network' : 'container', resource.id)) throw error;
    }
  }
  if (worker !== 'private') return true;
  const dir = join(tmpdir(), 'sorobox-reads-' + id);
  for (const clean of [() => unlink(join(dir, 'rpc.sock')), () => rmdir(dir)]) {
    try {
      await clean();
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
    }
  }
  return true;
}

export async function recoverOrphans(active: Set<string>) {
  const filter = ['--filter', 'label=sorobox.managed=true', '--format'];
  const [containers, networks] = await Promise.all([
    dockerOutput(['ps', '-a', ...filter, '{{.Names}}'], { timeoutMs: 10000 }),
    dockerOutput(['network', 'ls', ...filter, '{{.Name}}'], { timeoutMs: 10000 }),
  ]);
  const groups = new Map<string, [string, string]>();
  for (const name of (containers + '\n' + networks).split(/\s+/)) {
    const match =
      /^sorobox-(?:worker|relay|net|egress)-(lab-[a-f0-9]{32}|\d{14}-[a-z0-9]{6})-(private|a|b|a-reset|bad-startup)$/.exec(
        name,
      );
    if (!match) continue;
    const id = match[1]!,
      worker = match[2]!;
    if (session.test(id) !== (worker === 'private') || active.has(id)) continue;
    groups.set(id + '-' + worker, [id, worker]);
  }
  let failed = false;
  let removed = 0;
  for (const [id, worker] of groups.values()) {
    try {
      if (await reconcile(id, true, worker)) removed++;
    } catch {
      failed = true;
    }
  }
  if (failed) throw new Error('Private worker cleanup incomplete.');
  return removed;
}
