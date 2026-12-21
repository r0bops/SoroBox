import { test } from 'node:test';
import assert from 'node:assert/strict';
import { localHeaders, localRequest } from './local-api.js';

function req(overrides: Record<string, unknown> = {}) {
  return {
    socket: { remoteAddress: '127.0.0.1', localPort: 5191 },
    headers: { host: '127.0.0.1:5191' },
    ...overrides,
  } as unknown as Parameters<typeof localRequest>[0];
}

test('loopback API rejects foreign hosts, origins, remote addresses and cross-site fetches', () => {
  assert.equal(localRequest(req()), true);
  assert.equal(localRequest(req({ headers: { host: '127.0.0.1:5191', origin: 'http://127.0.0.1:5191' } })), true);
  assert.equal(localRequest(req({ headers: { host: 'localhost:5191' } })), false);
  assert.equal(localRequest(req({ headers: { host: '127.0.0.1:5192' } })), false);
  assert.equal(localRequest(req({ headers: { host: '127.0.0.1:5191', origin: 'https://evil.test' } })), false);
  assert.equal(localRequest(req({ headers: { host: '127.0.0.1:5191', 'sec-fetch-site': 'cross-site' } })), false);
  assert.equal(localRequest(req({ socket: { remoteAddress: '10.0.0.4', localPort: 5191 } })), false);
  assert.equal(localHeaders['X-Frame-Options'], 'DENY');
  assert.match(localHeaders['Content-Security-Policy'], /frame-ancestors 'none'/);
  assert.equal(localHeaders['X-Content-Type-Options'], 'nosniff');
});
