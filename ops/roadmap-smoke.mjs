import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { Lab } from '../dist/core/lab.js';
import { PlaygroundService } from '../dist/core/playground-service.js';
const dataDir = mkdtempSync(join(tmpdir(), 'sorobox-proof-'));
const service = new PlaygroundService({ dataDir });
const lab = new Lab(service.store);
const cmd = (action, data = {}) => lab.command({ action, requestId: randomUUID(), ...data });
const alice = { actorRef: 'Alice' },
  bob = { actorRef: 'Bob' },
  amount = (n) => ({ type: 'i128', value: String(n) });
const step = (kind, fn, args, actor = 'Alice', extra = {}) => ({
  kind,
  fn,
  args,
  actor,
  id: randomUUID(),
  ...extra,
});
try {
  const { artifact } = await service.saveArtifact(
    readFileSync('artifacts/playground/balances.wasm'),
    'balances.wasm',
  );
  const { environment } = await cmd('environment', {
    environment: {
      name: 'Signed test',
      signed: true,
      actors: [
        { name: 'Alice', xlm: '50' },
        { name: 'Bob', xlm: '50' },
      ],
    },
  });
  const plan = { artifactId: artifact.id, environmentId: environment.id, deployer: 'Alice' };
  let { run } = await cmd('start', plan);
  const act = async (action, params = {}) => {
    const result = await cmd(action, {
      id: run.id,
      revision: run.revision,
      deployment: run.deployment?.id,
      ...params,
    });
    run = result.run;
    assert(!run.error, run.error);
    return result;
  };
  assert.equal(run.state, 'ready', run.error);
  assert.equal(run.protocol, 30);
  assert.equal(run.authorizationMode, 'verified-signatures');
  await act('deploy');
  const init = step('apply', 'initialize', [alice, amount(100)]);
  const transfer = step('apply', 'transfer', [alice, bob, amount(20)]);
  const denied = step('simulate', 'transfer', transfer.args, 'Bob', {
    expectFailure: true,
    expectError: { domain: 'authorization' },
  });
  const write = async (step) => {
    const { preview } = await act('simulate', { step });
    assert(preview, run.entries.at(-1)?.error);
    await act('apply', { token: preview });
    assert(run.entries.at(-1).receipt, run.entries.at(-1).error);
  };
  const balance = async (n) => {
    await act('read', { step: step('read', 'balance', [alice]) });
    assert.deepEqual(run.entries.at(-1).result, amount(n), run.entries.at(-1).error);
  };
  await write(init);
  const unsigned = step('simulate', 'balance', [alice], 'Alice', {
    omitSignature: true,
    expectFailure: true,
    expectError: { domain: 'authorization' },
  });
  await act('simulate', { step: unsigned });
  assert(run.entries.at(-1).rejected, 'Unsigned envelope must be denied');
  await act('simulate', { step: denied });
  assert(run.entries.at(-1).rejected, JSON.stringify(run.entries.at(-1)).slice(0, 350));
  await balance(100);
  await act('saveSnapshot', { name: 'Funded' });
  const point = run.snapshots[0];
  await write(transfer);
  const changes = run.entries.at(-1).storage;
  assert(
    changes?.some((r) => r.before !== r.after && r.before.includes('100') && r.after.includes('80')),
    JSON.stringify(changes)?.slice(0, 160),
  );
  await act('advance', { ledgers: 3, seconds: 90 });
  assert.equal(run.lastAdvance.sequence, point.sequence + 3);
  await balance(80);
  await act('saveSnapshot', { name: 'Transferred' });
  const second = run.snapshots[1];
  await act('restoreSnapshot', { snapshotId: point.id });
  assert(!run.lastAdvance);
  await balance(100);
  // A second, divergent branch must not alter either saved point.
  await write(step('apply', 'transfer', [alice, bob, amount(5)]));
  await balance(95);
  await act('restoreSnapshot', { snapshotId: second.id });
  assert.equal(run.lastAdvance.sequence, point.sequence + 3);
  await balance(80);
  await act('deleteSnapshot', { snapshotId: second.id });
  await act('deleteSnapshot', { snapshotId: point.id });
  assert.equal(run.snapshots.length, 0);
  const sessionAddress = run.setup.environment.actors[0].address;
  assert.equal(JSON.stringify(run).includes('secretKey'), false);
  await act('stop');
  const { scenario } = await cmd('scenario', {
    ...plan,
    scenario: {
      name: 'Signed replay',
      steps: [
        init,
        unsigned,
        denied,
        step('advance', 'advance', [], 'Alice', { ledgers: 3, seconds: 90 }),
        transfer,
        step('assert', 'balance', [alice], 'Alice', { expected: amount(80) }),
      ],
    },
  });
  const replay = await cmd('replay', { id: scenario.id, version: scenario.version, all: true });
  assert.equal(replay.run.state, 'passed', replay.run.error);
  assert.equal(replay.run.cleanup, 'Complete');
  assert.notEqual(sessionAddress, replay.run.setup.environment.actors[0].address);
  console.log('Verified signatures, storage writes, snapshot restore, clock replay and balances.');
} finally {
  await lab.close();
  service.close();
  rmSync(dataDir, { recursive: true, force: true });
}
