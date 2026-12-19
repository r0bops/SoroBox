import assert from 'node:assert/strict';
import { mkdirSync, readdirSync } from 'node:fs';
import { request as httpRequest, createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { test } from 'node:test';
import { PlaygroundService } from './playground-service.js';
import {
  ensureFixtures,
  FIXTURE_PATHS,
  fixtureBytes,
  makeTempDir,
  removeTempDir,
} from './playground-test-helpers.js';
import { playgroundMiddleware } from './playground-view.js';
import { PLAYGROUND_MAX_BYTES, type PlaygroundListResponse } from './playground-types.js';

interface TestServer {
  origin: string;
  port: number;
  close: () => Promise<void>;
}

async function startServer(
  t: { after: (fn: () => void | Promise<void>) => void },
  service?: PlaygroundService,
): Promise<TestServer> {
  const handler = playgroundMiddleware(service);
  const server = createServer((req, res) => {
    void handler(req, res, () => {
      res.writeHead(404);
      res.end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  const close = () =>
    new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
  t.after(async () => {
    await close();
    service?.close();
  });
  return { origin: `http://127.0.0.1:${port}`, port, close };
}

function upload(
  origin: string,
  bytes: Buffer,
  options: {
    originHeader?: string | null;
    csrf?: string | null;
    contentType?: string | null;
    fileName?: string;
  } = {},
) {
  const headers: Record<string, string> = {};
  const originHeader = options.originHeader === undefined ? origin : options.originHeader;
  if (originHeader !== null) headers.Origin = originHeader;
  const csrf = options.csrf === undefined ? 'save' : options.csrf;
  if (csrf !== null) headers['X-SoroBox-Playground'] = csrf;
  const contentType =
    options.contentType === undefined ? 'application/wasm' : options.contentType;
  if (contentType !== null) headers['Content-Type'] = contentType;
  if (options.fileName !== undefined) {
    headers['X-SoroBox-Playground-File'] = encodeURIComponent(options.fileName);
  }
  return fetch(`${origin}/api/playground/artifacts`, {
    method: 'POST',
    headers,
    body: bytes,
  });
}

function chunkedUpload(origin: string, totalBytes: number): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const url = new URL('/api/playground/artifacts', origin);
    const request = httpRequest(
      {
        hostname: url.hostname,
        port: url.port,
        path: url.pathname,
        method: 'POST',
        headers: {
          Origin: origin,
          'X-SoroBox-Playground': 'save',
          'Content-Type': 'application/wasm',
          'Transfer-Encoding': 'chunked',
        },
      },
      (response) => {
        let body = '';
        response.setEncoding('utf8');
        response.on('data', (chunk) => {
          body += chunk;
        });
        response.on('end', () => resolve({ status: response.statusCode ?? 0, body }));
      },
    );
    request.on('error', reject);
    const chunk = Buffer.alloc(64 * 1024, 0x41);
    let sent = 0;
    const write = () => {
      while (sent < totalBytes) {
        const part = chunk.subarray(0, Math.min(chunk.length, totalBytes - sent));
        sent += part.length;
        if (!request.write(part)) {
          request.once('drain', write);
          return;
        }
      }
      request.end();
    };
    write();
  });
}

function rawGet(origin: string, path: string, headers: Record<string, string> = {}) {
  return new Promise<{ status: number; body: string }>((resolve, reject) => {
    const url = new URL(path, origin);
    const request = httpRequest(
      {
        hostname: url.hostname,
        port: url.port,
        path: url.pathname + url.search,
        method: 'GET',
        headers,
      },
      (response) => {
        let body = '';
        response.setEncoding('utf8');
        response.on('data', (chunk) => {
          body += chunk;
        });
        response.on('end', () => resolve({ status: response.statusCode ?? 0, body }));
      },
    );
    request.on('error', reject);
    request.end();
  });
}

test('ordinary read-only middleware reports playground unavailable and rejects mutations', async (t) => {
  const server = await startServer(t);
  const listResponse = await fetch(`${server.origin}/api/playground/artifacts`);
  assert.equal(listResponse.status, 200);
  const list = (await listResponse.json()) as PlaygroundListResponse;
  assert.equal(list.enabled, false);
  assert.deepEqual(list.artifacts, []);
  assert.equal(list.backendCeiling, 30);
  assert.equal(list.maxBytes, PLAYGROUND_MAX_BYTES);

  const mutation = await upload(server.origin, fixtureBytes(FIXTURE_PATHS.statebox), {
    fileName: 'statebox.wasm',
  });
  assert.equal(mutation.status, 403);
  const body = (await mutation.json()) as { error: { code: string; message: string } };
  assert.equal(body.error.code, 'PLAYGROUND_UNAVAILABLE');
  assert.match(body.error.message, /read-only/);

  const detail = await fetch(`${server.origin}/api/playground/artifacts/art_${'a'.repeat(64)}`);
  assert.equal(detail.status, 403);
  const unknown = await fetch(`${server.origin}/api/playground/other`);
  assert.equal(unknown.status, 404);
});

test('playground API uploads, lists and reopens verified interfaces with strict local checks', async (t) => {
  ensureFixtures();
  const root = makeTempDir('sorobox-playground-view-');
  const dataDir = join(root, 'data');
  const tempRoot = join(root, 'tmp');
  mkdirSync(tempRoot, { recursive: true });
  t.after(() => removeTempDir(root));
  const service = new PlaygroundService({ dataDir, tempRoot });
  const server = await startServer(t, service);

  const initial = (await (await fetch(`${server.origin}/api/playground/artifacts`)).json()) as PlaygroundListResponse;
  assert.equal(initial.enabled, true);
  assert.equal(initial.artifacts.length, 0);

  for (const [options, message] of [
    [{ originHeader: null }, /origin check/],
    [{ originHeader: 'http://127.0.0.1:1' }, /origin check/],
    [{ csrf: null }, /origin check/],
    [{ csrf: 'other' }, /origin check/],
  ] as const) {
    const rejected = await upload(server.origin, fixtureBytes(FIXTURE_PATHS.statebox), options);
    assert.equal(rejected.status, 403);
    const body = (await rejected.json()) as { error: { code: string; message: string } };
    assert.equal(body.error.code, 'FORBIDDEN');
    assert.match(body.error.message, message);
  }

  const wrongType = await upload(server.origin, fixtureBytes(FIXTURE_PATHS.statebox), {
    contentType: 'text/plain',
  });
  assert.equal(wrongType.status, 415);
  assert.equal(((await wrongType.json()) as { error: { code: string } }).error.code, 'UNSUPPORTED_CONTENT_TYPE');

  const badHost = await rawGet(server.origin, '/api/playground/artifacts', { Host: 'evil.example' });
  assert.equal(badHost.status, 403);
  assert.equal((JSON.parse(badHost.body) as { error: { code: string } }).error.code, 'FORBIDDEN');

  const wrongMethod = await fetch(`${server.origin}/api/playground/artifacts`, { method: 'DELETE' });
  assert.equal(wrongMethod.status, 405);
  assert.equal(wrongMethod.headers.get('allow'), 'GET, POST');

  const statebox = await upload(server.origin, fixtureBytes(FIXTURE_PATHS.statebox), {
    fileName: 'sorobox_statebox.wasm',
  });
  assert.equal(statebox.status, 201);
  const stateboxBody = (await statebox.json()) as {
    created: boolean;
    artifact: { id: string; sha256: string; fileName: string; functions: unknown[]; signatures: string[] };
  };
  assert.equal(stateboxBody.created, true);
  assert.equal(stateboxBody.artifact.fileName, 'sorobox_statebox.wasm');
  assert.equal(stateboxBody.artifact.sha256, 'aa41fcb44d42e440199645c4f593fe60d2874d9e31370dcaef36f44e0c4ec7f2');
  assert.deepEqual(stateboxBody.artifact.signatures, [
    'add(delta: u64) -> u64',
    'get() -> u64',
    'set(value: u64) -> void',
  ]);

  const duplicate = await upload(server.origin, fixtureBytes(FIXTURE_PATHS.statebox), {
    fileName: 'renamed.wasm',
  });
  assert.equal(duplicate.status, 200);
  const duplicateBody = (await duplicate.json()) as { created: boolean; artifact: { id: string; fileName: string } };
  assert.equal(duplicateBody.created, false);
  assert.equal(duplicateBody.artifact.id, stateboxBody.artifact.id);
  assert.equal(duplicateBody.artifact.fileName, 'sorobox_statebox.wasm');

  const isAbove = await upload(server.origin, fixtureBytes(FIXTURE_PATHS.isAbove), {
    fileName: '../../outside.wasm',
  });
  assert.equal(isAbove.status, 201);
  const isAboveBody = (await isAbove.json()) as { artifact: { fileName: string; signatures: string[] } };
  assert.equal(isAboveBody.artifact.fileName, 'outside.wasm');
  assert.deepEqual(isAboveBody.artifact.signatures, ['is_above(value: i64, limit: i64) -> bool']);

  const protocol31 = await upload(server.origin, fixtureBytes(FIXTURE_PATHS.protocol31), {
    fileName: 'protocol31.wasm',
  });
  assert.equal(protocol31.status, 422);
  const protocol31Body = (await protocol31.json()) as {
    error: { code: string; message: string; recovery: string; details: { requiredProtocol: number; backendProtocol: number } };
  };
  assert.equal(protocol31Body.error.code, 'UNSUPPORTED_PROTOCOL');
  assert.equal(protocol31Body.error.details.requiredProtocol, 31);
  assert.equal(protocol31Body.error.details.backendProtocol, 30);
  assert.match(protocol31Body.error.recovery, /Rebuild for Protocol 30/);

  const malformed = await upload(server.origin, Buffer.from('not wasm'), {
    fileName: 'bad.wasm',
  });
  assert.equal(malformed.status, 422);
  assert.equal(((await malformed.json()) as { error: { code: string } }).error.code, 'INVALID_ARTIFACT');

  const longLength = await upload(server.origin, Buffer.alloc(PLAYGROUND_MAX_BYTES + 1), {
    fileName: 'too-big.wasm',
  });
  assert.equal(longLength.status, 413);
  assert.equal(((await longLength.json()) as { error: { code: string } }).error.code, 'ARTIFACT_TOO_LARGE');

  const chunked = await chunkedUpload(server.origin, PLAYGROUND_MAX_BYTES + 1);
  assert.equal(chunked.status, 413);
  assert.equal((JSON.parse(chunked.body) as { error: { code: string } }).error.code, 'ARTIFACT_TOO_LARGE');

  const list = (await (await fetch(`${server.origin}/api/playground/artifacts`)).json()) as PlaygroundListResponse;
  assert.equal(list.enabled, true);
  assert.equal(list.artifacts.length, 2);
  assert.deepEqual(
    list.artifacts.map((artifact) => artifact.sha256).sort(),
    [
      'aa41fcb44d42e440199645c4f593fe60d2874d9e31370dcaef36f44e0c4ec7f2',
      'dd6db049ee13469610c4f7dc97fd6c4f6c08000d74105b3e2139af78de486430',
    ],
  );

  const detail = await fetch(`${server.origin}/api/playground/artifacts/${stateboxBody.artifact.id}`);
  assert.equal(detail.status, 200);
  const detailBody = (await detail.json()) as { artifact: { id: string; storedBytesVerified: boolean; functions: unknown[] } };
  assert.equal(detailBody.artifact.id, stateboxBody.artifact.id);
  assert.equal(detailBody.artifact.storedBytesVerified, true);
  assert.equal(detailBody.artifact.functions.length, 3);

  const missing = await fetch(`${server.origin}/api/playground/artifacts/art_${'f'.repeat(64)}`);
  assert.equal(missing.status, 404);
  assert.equal(((await missing.json()) as { error: { code: string } }).error.code, 'ARTIFACT_NOT_FOUND');

  const detailMethod = await fetch(`${server.origin}/api/playground/artifacts/${stateboxBody.artifact.id}`, {
    method: 'POST',
  });
  assert.equal(detailMethod.status, 405);
  assert.equal(detailMethod.headers.get('allow'), 'GET');

  assert.deepEqual(readdirSync(tempRoot), []);
  assert.equal(readdirSync(service.store.wasmDir).length, 2);
});
