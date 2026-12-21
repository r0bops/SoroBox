import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import {
  buildOfflineIndex,
  matchOfflineRead,
  type FixtureManifestV1,
  type OfflineIndex,
} from '../../core/fixture.js';

export interface OfflineTransportStats {
  mode: 'offline-fixture';
  upstreamAttempts: number;
  forwarded: number;
  matched: number;
  misses: number;
  denied: number;
  lastMiss?: { code: string; method: string; key?: string; message: string; next: string };
}

const MAX_REQUEST_BYTES = 2 * 1024 * 1024;
const MAX_RESPONSE_BYTES = 8 * 1024 * 1024;

function jsonRpcError(
  res: ServerResponse,
  id: unknown,
  code: number,
  message: string,
  data?: unknown,
): void {
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(
    JSON.stringify({
      jsonrpc: '2.0',
      id: id ?? null,
      error: { code, message, ...(data === undefined ? {} : { data }) },
    }),
  );
}

function collect(req: IncomingMessage): Promise<{ body: string; bytes: number; tooLarge: boolean }> {
  return new Promise((resolve, reject) => {
    let bytes = 0;
    let tooLarge = false;
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => {
      bytes += chunk.byteLength;
      if (bytes > MAX_REQUEST_BYTES) {
        tooLarge = true;
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve({ body: Buffer.concat(chunks).toString('utf8'), bytes, tooLarge }));
    req.on('error', reject);
  });
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function createOfflineReadRelay(fixture: FixtureManifestV1 | OfflineIndex) {
  const index: OfflineIndex =
    'rpc' in fixture && fixture.rpc instanceof Map && fixture.entries instanceof Map
      ? fixture
      : buildOfflineIndex(fixture as FixtureManifestV1);
  const stats: OfflineTransportStats = {
    mode: 'offline-fixture',
    upstreamAttempts: 0,
    forwarded: 0,
    matched: 0,
    misses: 0,
    denied: 0,
  };

  const server = createServer({ requestTimeout: 30_000, headersTimeout: 10_000 }, (req, res) => {
    void (async () => {
      if (req.method === 'GET' && req.url === '/healthz') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: true, service: 'sorobox-offline-relay', version: '1' }));
        return;
      }
      if (req.method !== 'POST' || req.url !== '/') {
        res.writeHead(404, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: 'not found' }));
        return;
      }
      let collected: { body: string; bytes: number; tooLarge: boolean };
      try {
        collected = await collect(req);
      } catch {
        stats.denied++;
        jsonRpcError(res, null, -32700, 'SOROBOX_OFFLINE_BAD_REQUEST');
        return;
      }
      if (collected.tooLarge) {
        stats.denied++;
        jsonRpcError(res, null, -32600, 'SOROBOX_OFFLINE_REQUEST_TOO_LARGE');
        return;
      }
      let payload: unknown;
      try {
        payload = JSON.parse(collected.body);
      } catch {
        stats.denied++;
        jsonRpcError(res, null, -32700, 'SOROBOX_OFFLINE_PARSE_ERROR');
        return;
      }
      if (Array.isArray(payload) || !record(payload)) {
        stats.denied++;
        jsonRpcError(res, null, -32600, 'SOROBOX_OFFLINE_INVALID_REQUEST');
        return;
      }
      const id = payload.id;
      const method = payload.method;
      if (
        payload.jsonrpc !== '2.0' ||
        typeof method !== 'string' ||
        !['getNetwork', 'getLatestLedger', 'getLedgers', 'getLedgerEntries'].includes(method)
      ) {
        stats.denied++;
        jsonRpcError(
          res,
          id,
          -32601,
          `SOROBOX_OFFLINE_METHOD_DENIED: ${String(method)} is not available offline`,
        );
        return;
      }
      const params = payload.params === undefined ? {} : payload.params;
      const match = matchOfflineRead(index, method, params);
      if (!match.ok) {
        stats.misses++;
        stats.lastMiss = {
          code: match.code,
          method,
          ...(match.key ? { key: match.key } : {}),
          message: match.message,
          next: match.next,
        };
        jsonRpcError(res, id, -32010, `SOROBOX_${match.code}: ${match.message} ${match.next}`, {
          code: match.code,
          method,
          ...(match.key ? { key: match.key } : {}),
          next: match.next,
        });
        return;
      }
      const response = JSON.stringify({ jsonrpc: '2.0', id: id ?? null, result: match.result });
      if (Buffer.byteLength(response) > MAX_RESPONSE_BYTES) {
        stats.denied++;
        jsonRpcError(res, id, -32000, 'SOROBOX_OFFLINE_RESPONSE_TOO_LARGE');
        return;
      }
      stats.matched++;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(response);
    })().catch(() => {
      if (res.headersSent) res.destroy();
      else jsonRpcError(res, null, -32603, 'SOROBOX_OFFLINE_INTERNAL_ERROR');
    });
  });
  server.maxConnections = 32;
  return { server, index, stats };
}

export async function startOfflineReads(sessionId: string, fixture: FixtureManifestV1 | OfflineIndex) {
  if (!/^lab-[a-f0-9]{32}$/.test(sessionId)) throw Error('Invalid offline read socket ID');
  const directory = join(tmpdir(), 'sorobox-offline-' + sessionId);
  await mkdir(directory, { mode: 0o700 });
  const path = join(directory, 'rpc.sock');
  const { server, index, stats } = createOfflineReadRelay(fixture);
  const close = async () => {
    await new Promise<void>((done) => {
      server.close(() => done());
      server.closeAllConnections();
    });
    await rm(directory, { recursive: true, force: true });
  };
  try {
    server.listen({ path, writableAll: true });
    await once(server, 'listening');
    return { path, close, stats: () => ({ ...stats }), index };
  } catch (error) {
    await close();
    throw error;
  }
}
