import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { createReadRelay } from './relay-server.js';
import { DEFAULT_PUBLIC_RPC } from '../../core/public-rpc.js';

// Private to this checkpoint. A bind mount gives only the relay containers
// access to this socket. No TCP listener or Docker API is exposed.
export async function startHostReads() {
  const directory = await mkdtemp(join(tmpdir(), 'sorobox-reads-'));
  const path = join(directory, 'rpc.sock');
  const server = createReadRelay(DEFAULT_PUBLIC_RPC);
  const close = async () => {
    await new Promise<void>((done) => {
      server.close(() => done());
      server.closeAllConnections();
    });
    await rm(directory, { recursive: true, force: true });
  };
  try {
    // The parent remains 0700. Container UID 1000 can differ from the
    // supervisor UID, so mount just the socket itself in each relay.
    server.listen({ path, writableAll: true });
    await once(server, 'listening');
    return { path, close };
  } catch (error) {
    await close();
    throw error;
  }
}
