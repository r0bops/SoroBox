// Exercises direct worker state, recipe deployment and the same steps the
// interactive editor saves. All state and signer keys are disposable.
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { xdr } from '@stellar/stellar-sdk';
import { Lab } from '../dist/core/lab.js';
import { PlaygroundService } from '../dist/core/playground-service.js';

const dir = await mkdtemp(join(tmpdir(), 'sorobox-state-replay-'));
const svc = new PlaygroundService({ dataDir: dir });
const lab = new Lab(svc.store, undefined, false);
let run;
async function command(action, options = {}) {
  const result = await lab.command({
    action,
    requestId: randomUUID(),
    id: run?.id,
    revision: run?.revision,
    deployment: run?.deployments?.[0]?.id,
    ...options,
  });
  if (result.run) run = result.run;
  if (run?.state === 'failed')
    console.log(
      'Failure',
      run.transport,
      run.logs.slice(-8),
      run.entries.map((e) => [e.step.kind, e.error]),
    );
  assert.notEqual(run?.state, 'failed', run?.error);
  return result;
}
async function override(request) {
  const { overridePreview } = await command('previewOverride', { override: request });
  await command('applyOverride', { token: overridePreview.token });
}
const call = (kind, fn, args = []) => ({
  id: randomUUID(),
  kind,
  actor: 'Alice',
  fn,
  deployment: 'Box',
  args,
});
const expected = { type: 'u32', value: '95' };
try {
  const { artifact } = await svc.saveArtifact(
    await readFile('contracts/wasm/sorobox_lifetimes.wasm'),
    'lifetimes.wasm',
  );
  const { environment } = await command('environment', {
    environment: {
      name: 'Review',
      signed: true,
      actors: [
        { name: 'Alice', xlm: '100' },
        { name: 'Bob', xlm: '100' },
      ],
    },
  });
  const plan = {
    environmentId: environment.id,
    artifactId: artifact.id,
    deployer: 'Alice',
    constructorArgs: [],
    deployments: [
      {
        alias: 'Box',
        artifactId: artifact.id,
        file: artifact.fileName,
        deployer: 'Alice',
        constructorArgs: [],
      },
    ],
  };
  await command('start', { ...plan, initialSteps: [call('apply', 'put', [{ type: 'u32', value: '42' }])] });
  await command('deploy');
  assert.equal(run.entries[0].step.fn, 'put');
  const { lifetimes } = await command('lifetimes');
  const temporary = lifetimes.entries.find((e) => e.kind === 'temporary');
  await override({
    kind: 'lifetime',
    entryId: temporary.id,
    restore: false,
    liveUntilLedgerSeq: lifetimes.sequence + 500,
  });
  await override({
    kind: 'contract-storage',
    contract: run.deployments[0].contract,
    keyXdr: xdr.ScVal.scvSymbol('balance').toXdr('base64'),
    valueXdr: xdr.ScVal.scvU32(95).toXdr('base64'),
    durability: 'persistent',
  });
  await override({ kind: 'native-xlm', actor: 'Alice', amountStroops: '123456789' });
  const credit = {
    kind: 'classic-credit',
    actor: 'Alice',
    issuer: 'Bob',
    code: 'USD',
    amountStroops: '12345',
    creditLimit: '20000',
    authorized: false,
  };
  await override(credit);
  await command('read', { step: call('read', 'persistent') });
  assert.deepEqual(run.entries.at(-1).result, expected);
  assert.deepEqual(
    run.entries.map((e) => e.step.kind),
    ['apply', 'override', 'override', 'override', 'override', 'read'],
  );
  const steps = run.entries.map((e) => e.step);
  const initial = run.setup.environment.actors[0].address;
  assert.equal(run.capabilities.snapshots.uncachedReadsCanReachLiveSource, true);
  const { checkpoint } = await command('saveCheckpoint', { name: 'Signed checkpoint' });
  await command('stop');
  run = undefined;
  await command('branchCheckpoint', { checkpointId: checkpoint.id, rebind: true, name: 'Rebound branch' });
  assert.equal(run.capabilities.snapshots.uncachedReadsCanReachLiveSource, true);
  const { balances } = await command('readBalances');
  assert.notEqual(initial, run.setup.environment.actors[0].address);
  assert.equal(balances[0].stroops, '123456789');
  assert.equal((await command('previewOverride', { override: credit })).overridePreview.oldValue, '12345');
  await command('read', { step: call('read', 'persistent') });
  assert.deepEqual(run.entries.at(-1).result, expected);
  console.log('Rebound branch retained 12.3456789 XLM, credit trustline and storage value 95.');
  await command('stop');
  run = undefined;
  const { scenario } = await command('scenario', {
    ...plan,
    scenario: {
      name: 'Review save',
      steps: [...steps, { ...call('assert', 'persistent'), expected }],
      requiredCapabilities: ['ttl.extension', 'overrides.storage', 'overrides.creditTrustline'],
    },
  });
  await command('replay', { id: scenario.id, version: scenario.version, all: true, capture: true });
  assert.equal(run.state, 'passed');
  assert.equal(run.overrides.length, 4);
  assert.deepEqual(run.entries.at(-1).result, expected);
  console.log('Ordered override steps replayed on new identities. Read and assertion both returned 95.');
  const { fixture } = await command('saveFixture');
  await command('replayFixture', { fixture, rebind: true, all: true });
  assert.equal(run.state, 'passed', JSON.stringify(run.entries.at(-1)));
  assert.deepEqual(run.entries.at(-1).result, expected);
  assert.equal(run.transport.upstreamAttempts, 0);
  assert.equal(run.capabilities.snapshots.uncachedReadsCanReachLiveSource, false);
  await command('replayFixture', { fixture, rebind: true, all: false });
  await command('next');
  const frozen = (await command('saveCheckpoint', {name: 'Frozen after first write'})).checkpoint;
  assert.equal(frozen.uncachedReadsReachable, false);
  await command('stop');
  run = undefined;
  await command('branchCheckpoint', { checkpointId: frozen.id, rebind: true, name: 'Frozen resume' });
  assert.equal(run.entries.length, 1);
  assert.equal(run.origin.fixtureHash, fixture.contentHash);
  assert.equal(run.capabilities.snapshots.uncachedReadsCanReachLiveSource, false);
  await command('all');
  assert.equal(run.state, 'passed');
  assert.deepEqual(run.entries.at(-1).result, expected);
  assert.equal(run.transport.upstreamAttempts, 0);
  console.log('Signed offline checkpoint resumed after first write with zero upstream attempts.');
} finally {
  await lab.close();
  svc.close();
  await rm(dir, { recursive: true, force: true });
}
