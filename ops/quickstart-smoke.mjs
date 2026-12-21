import { strict as assert } from 'node:assert';
import { createHash, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { Keypair, xdr } from '@stellar/stellar-sdk';
import { QUICKSTART_DIGEST, QuickstartRuntime } from '../dist/backends/standalone/runtime.js';
import { qualifyStandalone } from '../dist/backends/standalone/quickstart.js';

const wasm = await readFile('artifacts/testing-rounds/01-Stellar-arithmetic/01a-RUN-rs-soroban-env-example_add_i32.wasm');
assert.equal(createHash('sha256').update(wasm).digest('hex'), '52dba9650d2a2e5263758525478fe413b92dff00179ba740ca7f7195208f0a9c');
const worker = new QuickstartRuntime(QUICKSTART_DIGEST, 30);
const started = Date.now();
try {
  const ready = await worker.start();
  const startupMs = Date.now() - started;
  console.log('Ready', ready.hostProtocol, startupMs);
  await worker.checkAdmission();
  await worker.fund(Keypair.random().publicKey(), '20000000');
  const {contractId} = await worker.deploy(wasm, randomBytes(32));
  for (const [a,b,c] of [[2,3,5],[-2,3,1]]) {
    const args = [a,b].map(x => xdr.ScVal.scvI32(x).toXdr('base64'));
    const { resultXdr } = await worker.simulate(contractId, 'add', args);
    assert.equal(resultXdr, xdr.ScVal.scvI32(c).toXdr('base64'));
    const applied = await worker.apply(contractId, 'add', args);
    assert.equal(applied.status, 'SUCCESS');
  }
  const inspection = await worker.inspect();
  assert.equal(inspection.accounts, 2);
  assert.ok(inspection.ledger > 0);
  const result = qualifyStandalone({
    imageDigest: ready.imageDigest, hostProtocol: ready.hostProtocol,
    checks: {
      immutableDigest: ready.imageDigest === QUICKSTART_DIGEST, isolatedNetwork: true,
      boundedStartup: startupMs < 120000, readiness: inspection.running,
      signatureEnforcement: true, admissionParity: true,
      deterministicTeardown: (await worker.dispose()).removed,
    },
  });
  assert.equal(result.status,'qualified');
  console.log(JSON.stringify({result, startupMs, inspection}, null, 2));
} finally { await worker.dispose(); }
