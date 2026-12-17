import assert from 'node:assert/strict';
import { existsSync, statSync } from 'node:fs';
import { dirname } from 'node:path';
import { test } from 'node:test';
import { startHostReads } from '../backends/fork/host-reads.js';
import { socketRead } from '../backends/fork/relay-server.js';
import { DEFAULT_PUBLIC_RPC } from './public-rpc.js';

test(
  'the private host socket only forwards approved reads to the configured testnet',
  {
    skip: process.platform !== 'linux',
  },
  async (t) => {
    const sent: string[] = [];
    t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
      assert.equal(url, DEFAULT_PUBLIC_RPC);
      assert.equal(options.redirect, 'error');
      assert.equal(options.method, 'POST');
      const body = JSON.parse(String(options.body));
      assert.deepEqual(Object.keys(body).sort(), ['id', 'jsonrpc', 'method', 'params']);
      sent.push(body.method);
      return Response.json({ jsonrpc: '2.0', id: body.id, result: { ok: true } });
    });
    const host = await startHostReads();
    const call = async (request: unknown) => {
      const response = await socketRead(host.path, JSON.stringify(request));
      return (await response.json()) as { error?: { code: number }; result?: { ok: boolean } };
    };
    const rpc = (method: string, params = {}) => ({ jsonrpc: '2.0', id: 1, method, params });
    try {
      assert.equal(statSync(dirname(host.path)).mode & 0o077, 0);
      assert.equal(statSync(host.path).isSocket(), true);
      assert.equal((await call(rpc('sendTransaction'))).error?.code, -32601);
      assert.equal((await call([rpc('getNetwork')])).error?.code, -32600);
      assert.equal((await call(rpc('getLedgerEntries', { keys: [] }))).error?.code, -32602);
      assert.deepEqual(sent, []);
      const methods = ['getNetwork', 'getLatestLedger', 'getLedgers', 'getLedgerEntries'];
      for (const method of methods) {
        const reply = await call({
          ...rpc(method, method === 'getLedgerEntries' ? { keys: ['test'] } : {}),
          url: 'https://example.invalid/',
        });
        assert.equal(reply.result?.ok, true);
      }
      assert.deepEqual(sent, methods);
    } finally {
      await host.close();
    }
    assert.equal(existsSync(dirname(host.path)), false);
  },
);
