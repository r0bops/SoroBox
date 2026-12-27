import { test } from 'node:test';
import assert from 'node:assert/strict';
import { regressionMessage, RegressionError } from './regression-errors.js';
import { RpcError, WorkerStartupError } from './errors.js';

test('proof errors preserve local explanations without exposing RPC responses or paths', () => {
  const message = 'Transaction unavailable. Check the testnet hash or RPC retention window.';
  assert.equal(regressionMessage(new RegressionError(message), false), message);
  for (const [error, expected] of [
    [new RpcError('public RPC HTTP 429', undefined, 'private'), /HTTP 429/],
    [new RpcError('private', -32602, 'private'), /code -32602/],
    [new WorkerStartupError('private', 'worker'), /docker info/],
    [
      new TypeError('fetch failed', { cause: { code: 'UND_ERR_CONNECT_TIMEOUT' } }),
      /UND_ERR_CONNECT_TIMEOUT/,
    ],
    [new Error('/tmp/private'), /sorobox prove/],
  ] as const) {
    const hint = regressionMessage(error, false);
    assert.match(hint, expected);
    assert.doesNotMatch(hint, /\/tmp|private$/);
  }
  assert.match(regressionMessage(new Error('private'), true), /fixture validate/);
});
