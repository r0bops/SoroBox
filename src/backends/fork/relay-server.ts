/**
 * SoroBox private read relay.
 *
 * The Fork worker is attached only to an internal Docker network. This process
 * is its sole upstream route. It accepts a single JSON-RPC request for a fixed
 * allowlist of read methods and forwards it to one fixed public testnet RPC
 * URL. Batches, writes, arbitrary methods, redirects and oversized payloads
 * are rejected locally and never forwarded.
 */
import { createServer, request as httpRequest, type IncomingMessage, type ServerResponse } from 'node:http';
import { appendFileSync } from 'node:fs';
import { setDefaultResultOrder } from 'node:dns';

const PORT = Number(process.env.SOROBOX_RELAY_PORT ?? '8787');
const UPSTREAM = process.env.SOROBOX_UPSTREAM ?? '';
const AUDIT_PATH = process.env.SOROBOX_AUDIT ?? '';
const MAX_REQUEST_BYTES = 2 * 1024 * 1024;
const MAX_RESPONSE_BYTES = 8 * 1024 * 1024;
const ALLOWED = new Set(['getNetwork', 'getLatestLedger', 'getLedgers', 'getLedgerEntries']);

type AuditEvent = {
  ts: string;
  method?: string;
  decision: 'allow' | 'deny' | 'retry';
  attempt?: number;
  cause?: string;
  reason?: string;
  forwarded: boolean;
  upstream?: string;
  upstreamStatus?: number;
  requestBytes: number;
  responseBytes?: number;
  keyCount?: number;
  durationMs?: number;
};

function audit(event: AuditEvent): void {
  const line = JSON.stringify(event);
  console.log(line);
  if (!AUDIT_PATH) return;
  try {
    appendFileSync(AUDIT_PATH, `${line}\n`, { encoding: 'utf8' });
  } catch (error) {
    console.error(`relay: audit write failed: ${(error as Error).message}`);
  }
}

function jsonRpcError(res: ServerResponse, id: unknown, code: number, message: string): void {
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ jsonrpc: '2.0', id: id ?? null, error: { code, message } }));
}

function deny(res: ServerResponse, event: AuditEvent, id: unknown, code: number, message: string): void {
  audit({ ...event, decision: 'deny', forwarded: false, reason: message });
  jsonRpcError(res, id, code, message);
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

// The relay container can reach a second, equally restricted read relay on
// a per-run Unix socket. Never pass request headers or a URL from the worker.
export function socketRead(socketPath: string, body: string): Promise<Response> {
  return new Promise((resolve, reject) => {
    const request = httpRequest(
      {
        socketPath,
        path: '/',
        method: 'POST',
        signal: AbortSignal.timeout(20_000),
        headers: { 'content-type': 'application/json' },
      },
      (response) => {
        const chunks: Buffer[] = [];
        let bytes = 0;
        response.on('data', (chunk: Buffer) => {
          bytes += chunk.length;
          if (bytes > MAX_RESPONSE_BYTES) response.destroy(new Error('Relay response too large'));
          else chunks.push(chunk);
        });
        response.on('error', reject);
        response.on('end', () =>
          resolve(new Response(Buffer.concat(chunks), { status: response.statusCode ?? 502 })),
        );
      },
    );
    request.on('error', reject);
    request.end(body);
  });
}

export function createReadRelay(upstreamUrl: string, socketPath?: string) {
  return createServer((req, res) => void handleRead(req, res, upstreamUrl, socketPath));
}

async function handleRead(
  req: IncomingMessage,
  res: ServerResponse,
  upstreamUrl: string,
  socketPath?: string,
) {
  if (req.method === 'GET' && req.url === '/healthz') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: true, service: 'sorobox-read-relay', version: '0.1.0' }));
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
  } catch (error) {
    jsonRpcError(res, null, -32700, `SOROBOX_RELAY_BAD_REQUEST: ${(error as Error).message}`);
    return;
  }

  const base: AuditEvent = {
    ts: new Date().toISOString(),
    decision: 'deny',
    forwarded: false,
    requestBytes: collected.bytes,
  };

  if (collected.tooLarge) {
    deny(res, base, null, -32600, `SOROBOX_RELAY_REQUEST_TOO_LARGE: limit ${MAX_REQUEST_BYTES} bytes`);
    return;
  }

  let payload: unknown;
  try {
    payload = JSON.parse(collected.body);
  } catch {
    deny(res, base, null, -32700, 'SOROBOX_RELAY_PARSE_ERROR');
    return;
  }

  if (Array.isArray(payload)) {
    deny(res, base, null, -32600, 'SOROBOX_RELAY_BATCH_DENIED: batches are not permitted');
    return;
  }
  if (payload === null || typeof payload !== 'object') {
    deny(res, base, null, -32600, 'SOROBOX_RELAY_INVALID_REQUEST');
    return;
  }

  const request = payload as Record<string, unknown>;
  const id = request.id;
  const method = request.method;
  if (request.jsonrpc !== '2.0' || typeof method !== 'string') {
    deny(res, base, id, -32600, 'SOROBOX_RELAY_INVALID_REQUEST');
    return;
  }
  if (!ALLOWED.has(method)) {
    deny(
      res,
      { ...base, method },
      id,
      -32601,
      `SOROBOX_RELAY_METHOD_DENIED: ${method} is not permitted on the private read relay`,
    );
    return;
  }

  const params = request.params ?? {};
  let keyCount: number | undefined;
  if (method === 'getLedgerEntries') {
    const keys = (params as Record<string, unknown>).keys;
    if (!Array.isArray(keys) || keys.length === 0 || keys.length > 200) {
      deny(res, base, id, -32602, 'SOROBOX_RELAY_INVALID_PARAMS: getLedgerEntries requires 1..200 keys');
      return;
    }
    keyCount = keys.length;
  }

  const started = Date.now();
  const forwardedBody = JSON.stringify({ jsonrpc: '2.0', id: id ?? null, method, params });
  try {
    let upstream: Response | null = null;
    let lastError: unknown = null;
    // Docker's embedded DNS occasionally returns EAI_AGAIN on the first
    // lookup after a network attach. Reads are idempotent, so retry the
    // transport a few times before surfacing an upstream error.
    for (let attempt = 0; attempt < 4; attempt += 1) {
      try {
        upstream = socketPath
          ? await socketRead(socketPath, forwardedBody)
          : await fetch(upstreamUrl, {
              method: 'POST',
              redirect: 'error',
              signal: AbortSignal.timeout(20_000),
              headers: { 'content-type': 'application/json' },
              body: forwardedBody,
            });
        break;
      } catch (error) {
        lastError = error;
        if (attempt === 3) break;
        const failure = error as { name?: string; cause?: { code?: string } };
        audit({
          ...base,
          method,
          decision: 'retry',
          attempt: attempt + 1,
          cause: failure.cause?.code ?? failure.name,
          durationMs: Date.now() - started,
        });
        await new Promise((resolve) => setTimeout(resolve, 250 * (attempt + 1)));
      }
    }
    if (!upstream) throw lastError ?? new Error('upstream fetch failed');
    const text = await upstream.text();
    const responseBytes = Buffer.byteLength(text);
    if (responseBytes > MAX_RESPONSE_BYTES) {
      deny(
        res,
        { ...base, method, keyCount },
        id,
        -32000,
        `SOROBOX_RELAY_RESPONSE_TOO_LARGE: limit ${MAX_RESPONSE_BYTES} bytes`,
      );
      return;
    }

    let upstreamJson: unknown;
    try {
      upstreamJson = JSON.parse(text);
    } catch {
      deny(
        res,
        { ...base, method, keyCount, upstreamStatus: upstream.status },
        id,
        -32000,
        'SOROBOX_RELAY_UPSTREAM_INVALID_JSON',
      );
      return;
    }

    audit({
      ...base,
      method,
      keyCount,
      decision: 'allow',
      forwarded: true,
      upstream: socketPath ? 'host-read-socket' : upstreamUrl,
      upstreamStatus: upstream.status,
      responseBytes,
      durationMs: Date.now() - started,
    });
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(upstreamJson));
  } catch (error) {
    deny(
      res,
      {
        ...base,
        method,
        keyCount,
        durationMs: Date.now() - started,
        cause: (error as { cause?: { code?: string } }).cause?.code ?? (error as Error).name,
      },
      id,
      -32000,
      `SOROBOX_RELAY_UPSTREAM_ERROR: ${(error as Error).message}`,
    );
  }
}

if (import.meta.main) {
  setDefaultResultOrder('ipv4first');
  const socket = process.env.SOROBOX_READ_SOCKET;
  if (!UPSTREAM && !socket) throw Error('Missing read relay destination');
  const server = createReadRelay(UPSTREAM, socket);
  server.listen(PORT, '0.0.0.0', () => {
    console.log(`relay: listening on 0.0.0.0:${PORT} -> ${socket ? 'host read socket' : 'configured RPC'}`);
  });

  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    process.on(signal, () => {
      server.close(() => process.exit(0));
      setTimeout(() => process.exit(0), 2_000).unref();
    });
  }
}
