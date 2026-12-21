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
const CAPTURE_PATH = process.env.SOROBOX_RELAY_CAPTURE ?? '';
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
  // Embedded host reads share stdout with the CLI's machine-readable report.
  if (!AUDIT_PATH) {
    console.error(line);
    return;
  }
  console.log(line);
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
  audit({ ...event, decision: 'deny', reason: message });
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
export function socketRead(
  socketPath: string,
  body: string,
  signal = AbortSignal.timeout(20_000),
): Promise<Response> {
  return new Promise((resolve, reject) => {
    const request = httpRequest(
      {
        socketPath,
        path: '/',
        method: 'POST',
        signal,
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
          response.statusCode === 200
            ? resolve(new Response(Buffer.concat(chunks)))
            : reject(new Error('Host relay unavailable')),
        );
      },
    );
    request.on('error', reject);
    request.end(body);
  });
}

export interface RelayFaultEvaluator {
  evaluate(method: string): {
    delayMs: number;
    outcome: 'pass' | 'error';
    code?: string;
    message?: string;
  };
  summary?(): unknown;
}

export function createReadRelay(
  upstreamUrl: string,
  socketPath?: string,
  capturePath = CAPTURE_PATH,
  faults?: RelayFaultEvaluator,
) {
  const server = createServer({ requestTimeout: 30_000, headersTimeout: 10_000 }, (req, res) => {
    void handleRead(req, res, upstreamUrl, socketPath, capturePath, faults).catch(() => {
      if (res.headersSent) res.destroy();
      else jsonRpcError(res, null, -32603, 'SOROBOX_RELAY_INTERNAL_ERROR');
    });
  });
  if (faults) {
    (server as unknown as { faultSummary?: () => unknown }).faultSummary = () => faults.summary?.();
  }
  server.maxConnections = 32;
  return server;
}

// Keep this module standalone. Docker mounts just the compiled relay script.
function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function validParams(method: string, params: unknown): params is Record<string, unknown> {
  if (!record(params)) return false;
  const count = Object.keys(params).length;
  if (method === 'getLedgerEntries') {
    const keys = params.keys;
    return (
      count === 1 &&
      Array.isArray(keys) &&
      keys.length > 0 &&
      keys.length <= 200 &&
      keys.every(
        (key) =>
          typeof key === 'string' &&
          key.length > 0 &&
          key.length <= 16384 &&
          key.length % 4 === 0 &&
          /^[A-Za-z0-9+/]+={0,2}$/.test(key),
      )
    );
  }
  if (method === 'getLedgers') {
    const { startLedger, pagination } = params;
    return (
      count === 2 &&
      typeof startLedger === 'number' &&
      Number.isInteger(startLedger) &&
      startLedger > 0 &&
      startLedger <= 0xffffffff &&
      record(pagination) &&
      Object.keys(pagination).length === 1 &&
      pagination.limit === 1
    );
  }
  return count === 0;
}

async function limitedResponse(response: Response): Promise<Buffer | null> {
  const reader = response.body?.getReader();
  if (!reader) return Buffer.alloc(0);
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return Buffer.concat(chunks, size);
      size += value.byteLength;
      if (size > MAX_RESPONSE_BYTES) {
        await reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
}

async function handleRead(
  req: IncomingMessage,
  res: ServerResponse,
  upstreamUrl: string,
  socketPath?: string,
  capturePath = '',
  faults?: RelayFaultEvaluator,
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
  if (
    id != null &&
    !Number.isSafeInteger(id) &&
    !(typeof id === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(id))
  ) {
    deny(res, base, null, -32600, 'SOROBOX_RELAY_INVALID_ID');
    return;
  }
  const method = request.method;
  if (request.jsonrpc !== '2.0' || typeof method !== 'string' || !/^[a-zA-Z0-9_.-]{1,64}$/.test(method)) {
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

  const params = request.params === undefined ? {} : request.params;
  if (!validParams(method, params)) {
    deny(res, { ...base, method }, id, -32602, 'SOROBOX_RELAY_INVALID_PARAMS');
    return;
  }
  const keyCount = Array.isArray(params.keys) ? params.keys.length : undefined;
  if (faults) {
    const verdict = faults.evaluate(method);
    if (verdict.delayMs > 0)
      await new Promise((resolveDelay) => setTimeout(resolveDelay, Math.min(Math.max(0, verdict.delayMs), 10_000)));
    if (verdict.outcome === 'error') {
      deny(
        res,
        { ...base, method, keyCount },
        id,
        -32000,
        verdict.message ?? `${verdict.code ?? 'SOROBOX_FAULT'}: injected fault for ${method}`,
      );
      return;
    }
  }
  const deadline = AbortSignal.timeout(19_000);
  const disconnected = new AbortController();
  res.once('close', () => disconnected.abort());
  const signal = AbortSignal.any([deadline, disconnected.signal]);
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
          ? await socketRead(socketPath, forwardedBody, signal)
          : await fetch(upstreamUrl, {
              method: 'POST',
              redirect: 'error',
              signal,
              headers: { 'content-type': 'application/json' },
              body: forwardedBody,
            });
        break;
      } catch (error) {
        lastError = error;
        if (signal.aborted || attempt === 3) break;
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
    // A rejected response still means the read reached the upstream.
    base.forwarded = true;
    const bytes = await limitedResponse(upstream);
    if (!bytes) {
      deny(
        res,
        { ...base, method, keyCount },
        id,
        -32000,
        `SOROBOX_RELAY_RESPONSE_TOO_LARGE: limit ${MAX_RESPONSE_BYTES} bytes`,
      );
      return;
    }

    const responseBytes = bytes.length;
    const text = bytes.toString('utf8');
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

    if (
      !upstream.ok ||
      !record(upstreamJson) ||
      upstreamJson.jsonrpc !== '2.0' ||
      upstreamJson.id !== (id ?? null) ||
      Object.hasOwn(upstreamJson, 'result') === Object.hasOwn(upstreamJson, 'error')
    ) {
      deny(
        res,
        { ...base, method, keyCount, upstreamStatus: upstream.status },
        id,
        -32000,
        'SOROBOX_RELAY_UPSTREAM_INVALID_REPLY',
      );
      return;
    }
    if (capturePath && record(upstreamJson) && 'result' in upstreamJson) {
      try {
        const line = JSON.stringify({
          ts: new Date().toISOString(),
          method,
          params,
          result: upstreamJson.result,
        });
        if (Buffer.byteLength(line) <= 12 * 1024 * 1024)
          appendFileSync(capturePath, `${line}\n`, { encoding: 'utf8', mode: 0o600 });
      } catch (error) {
        console.error(`relay: capture write failed: ${(error as Error).message}`);
      }
    }
    audit({
      ...base,
      method,
      keyCount,
      decision: 'allow',
      forwarded: true,
      upstream: socketPath ? 'host-read-socket' : new URL(upstreamUrl).origin,
      upstreamStatus: upstream.status,
      responseBytes,
      durationMs: Date.now() - started,
    });
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(text);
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
      'SOROBOX_RELAY_UPSTREAM_ERROR',
    );
  }
}

// Standalone container mode cannot import shared modules, so the relay parses
// the same bounded allowlisted fault rules inline. Only private read methods
// and ordinals are accepted; destinations and shell-like fields are rejected.
function createEnvFaultEvaluator(raw: string | undefined): RelayFaultEvaluator | undefined {
  if (!raw) return undefined;
  const METHODS = new Set(['getNetwork', 'getLatestLedger', 'getLedgers', 'getLedgerEntries']);
  const parsed = JSON.parse(raw) as unknown;
  if (!Array.isArray(parsed) || parsed.length > 8) throw Error('Invalid relay fault rules');
  const rules = parsed.map((item) => {
    if (!record(item)) throw Error('Invalid relay fault rule');
    const { id, method, ordinal, action } = item as Record<string, unknown>;
    if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,40}$/.test(id)) throw Error('Invalid fault id');
    if (typeof method !== 'string' || !METHODS.has(method)) throw Error('Fault method must be an allowlisted read');
    if (!Number.isSafeInteger(ordinal) || (ordinal as number) < 1 || (ordinal as number) > 1000)
      throw Error('Invalid fault ordinal');
    if (!['latency', 'timeout', 'dropped-read', 'unavailable'].includes(String(action)))
      throw Error('Invalid fault action');
    for (const key of ['url', 'destination', 'host', 'hosts', 'endpoint', 'headers'])
      if (key in item) throw Error('Fault rules cannot supply destinations');
    const delayMs = item.delayMs === undefined ? undefined : Number(item.delayMs);
    if (delayMs !== undefined && (!Number.isSafeInteger(delayMs) || delayMs < 0 || delayMs > 10_000))
      throw Error('Invalid fault delay');
    const repetitions = item.repetitions === undefined ? 1 : Number(item.repetitions);
    if (!Number.isSafeInteger(repetitions) || repetitions < 1 || repetitions > 5)
      throw Error('Invalid fault repetitions');
    const durationMs = item.durationMs === undefined ? undefined : Number(item.durationMs);
    if (durationMs !== undefined && (!Number.isSafeInteger(durationMs) || durationMs < 1 || durationMs > 60_000))
      throw Error('Invalid fault duration');
    if (action === 'latency' && !delayMs) throw Error('Latency fault requires delayMs');
    return {
      id,
      method,
      ordinal: ordinal as number,
      action: String(action),
      delayMs,
      repetitions,
      durationMs,
    };
  });
  const counts = new Map<string, number>();
  const startedAt = Date.now();
  const triggers: unknown[] = [];
  return {
    evaluate(method: string) {
      const ordinal = (counts.get(method) ?? 0) + 1;
      counts.set(method, ordinal);
      const rule = rules.find(
        (item) => item.method === method && ordinal >= item.ordinal && ordinal < item.ordinal + item.repetitions,
      );
      if (!rule) return { delayMs: 0, outcome: 'pass' as const };
      if (rule.durationMs !== undefined && Date.now() - startedAt > rule.durationMs)
        return { delayMs: 0, outcome: 'pass' as const };
      triggers.push({ ruleId: rule.id, method, ordinal, action: rule.action, at: new Date().toISOString() });
      if (rule.action === 'latency') return { delayMs: rule.delayMs ?? 0, outcome: 'pass' as const };
      const code =
        rule.action === 'timeout'
          ? 'SOROBOX_FAULT_TIMEOUT'
          : rule.action === 'dropped-read'
            ? 'SOROBOX_FAULT_DROPPED_READ'
            : 'SOROBOX_FAULT_UNAVAILABLE';
      return {
        delayMs: rule.action === 'timeout' ? rule.delayMs ?? 750 : 0,
        outcome: 'error' as const,
        code,
        message: `${code}: injected ${rule.action} for ${method} ordinal ${ordinal}`,
      };
    },
    summary() {
      return { rules, triggers, counts: Object.fromEntries(counts) };
    },
  };
}

if (import.meta.main) {
  setDefaultResultOrder('ipv4first');
  const socket = process.env.SOROBOX_READ_SOCKET;
  if (!UPSTREAM && !socket) throw Error('Missing read relay destination');
  const faults = createEnvFaultEvaluator(process.env.SOROBOX_RELAY_FAULT_RULES);
  const server = createReadRelay(UPSTREAM, socket, CAPTURE_PATH, faults);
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
