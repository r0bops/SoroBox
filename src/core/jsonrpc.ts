import { RpcError } from './errors.js';

export interface JsonRpcResponse<T = unknown> {
  jsonrpc: '2.0';
  id: number | string | null;
  result?: T;
  error?: { code: number; message: string; data?: unknown };
}

export interface ParsedHttpResponse {
  status: number;
  headers: Record<string, string>;
  body: string;
}

export function parseHttpResponse(raw: string): ParsedHttpResponse {
  const separator = raw.indexOf('\r\n\r\n');
  if (separator < 0) {
    throw new Error(`invalid HTTP response from worker: ${JSON.stringify(raw.slice(0, 200))}`);
  }
  const head = raw.slice(0, separator);
  const lines = head.split('\r\n');
  const statusLine = lines.shift() ?? '';
  const match = /^HTTP\/1\.[01] (\d{3})/.exec(statusLine);
  if (!match) throw new Error(`invalid HTTP status line: ${statusLine}`);
  const status = Number(match[1]);

  const headers: Record<string, string> = {};
  for (const line of lines) {
    const colon = line.indexOf(':');
    if (colon < 0) continue;
    headers[line.slice(0, colon).trim().toLowerCase()] = line.slice(colon + 1).trim();
  }

  let body = raw.slice(separator + 4);
  if ((headers['transfer-encoding'] ?? '').toLowerCase().includes('chunked')) {
    body = decodeChunked(body);
  }
  return { status, headers, body };
}

function decodeChunked(body: string): string {
  let offset = 0;
  let output = '';
  for (;;) {
    const lineEnd = body.indexOf('\r\n', offset);
    if (lineEnd < 0) break;
    const sizeText = body.slice(offset, lineEnd).split(';')[0]?.trim() ?? '';
    const size = Number.parseInt(sizeText, 16);
    if (!Number.isFinite(size)) throw new Error(`invalid chunk size: ${sizeText}`);
    offset = lineEnd + 2;
    if (size === 0) break;
    output += body.slice(offset, offset + size);
    offset += size + 2;
  }
  return output;
}

export function decodeJsonRpc<T>(body: string): T {
  const parsed = JSON.parse(body) as JsonRpcResponse<T>;
  if (parsed.error) {
    throw new RpcError(
      `JSON-RPC ${parsed.error.code}: ${parsed.error.message}`,
      parsed.error.code,
      parsed.error.data,
    );
  }
  if (!('result' in parsed)) {
    throw new RpcError('JSON-RPC response did not contain result', undefined, parsed);
  }
  return parsed.result as T;
}
