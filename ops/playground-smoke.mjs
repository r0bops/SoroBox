// Real worker regression using isolated local storage. Run after setup and tsc.
import { mkdtempSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { dockerInspectJson } from '../dist/core/docker.js';
import { Lab } from '../dist/core/lab.js';
import { PlaygroundService } from '../dist/core/playground-service.js';
const dataDir = mkdtempSync('artifacts/playground-proof-');
console.log('Evidence', dataDir);
const service = new PlaygroundService({ dataDir });
let lab = new Lab(service.store);
const cmd = (action, data = {}) => lab.command({ action, requestId: randomUUID(), ...data });
const use = (run) => ({ id: run.id, revision: run.revision, deployment: run.deployment?.id });
const val = (type, value) => ({ type, value });
const u = (n) => val('u64', String(n));
const num = (n) => val('i128', String(n));
const step = (fn, args = [], kind = 'simulate', actor = 'Alice') => ({
  fn,
  args,
  kind,
  actor,
  id: randomUUID(),
});
async function load(file) {
  return (await service.saveArtifact(readFileSync('artifacts/' + file), file)).artifact.id;
}
function ok(run, state) {
  if (run.state !== state) console.error(run.logs.slice(-6), run.entries.at(-1));
  assert.equal(run.state, state, run.error);
  return run;
}
try {
  const { environment: env } = await cmd('environment', {
    environment: {
      name: 'Local proof',
      actors: [
        { name: 'Alice', xlm: '1000' },
        { name: 'Bob', xlm: '2.0000001' },
      ],
    },
  });
  const setup = {
    environmentId: env.id,
    deployer: 'Alice',
    artifactId: await load('checkpoint1/sorobox_statebox.wasm'),
  };
  async function start(plan) {
    const ready = ok((await cmd('start', plan)).run, 'ready');
    return ok((await cmd('deploy', use(ready))).run, 'active');
  }
  async function invoke(run, fn, args, expected, apply = false) {
    const info = await cmd('simulate', { ...use(run), step: step(fn, args) });
    let entry = info.run.entries.at(-1);
    console.log('simulation', fn, entry.result, entry.error ?? '');
    assert.deepEqual(entry.result, expected);
    assert(!entry.receipt);
    if (apply) {
      const write = { ...use(run), token: info.preview };
      entry = (await cmd('apply', write)).run.entries.at(-1);
      assert(entry.receipt, entry.error);
      assert.deepEqual(entry.result, expected);
      await assert.rejects(cmd('apply', write));
      console.log('private apply', fn, entry.receipt.hash);
    }
  }
  let a = await start(setup),
    b = await start(setup);
  assert.notEqual(a.worker, b.worker);
  for (const run of [a, b]) {
    const suffix = run.id + '-private';
    const worker = await dockerInspectJson('container', run.worker);
    const relay = await dockerInspectJson('container', 'sorobox-relay-' + suffix);
    const internal = 'sorobox-net-' + suffix;
    const outbound = 'sorobox-egress-' + suffix;
    assert.deepEqual(Object.keys(worker.NetworkSettings.Networks), [internal]);
    assert.equal((await dockerInspectJson('network', internal)).Internal, true);
    if (process.env.SOROBOX_RELAY_TRANSPORT === 'host') {
      assert.deepEqual(Object.keys(relay.NetworkSettings.Networks), [internal]);
      assert.equal(await dockerInspectJson('network', outbound), null);
    } else if (!process.env.SOROBOX_EGRESS_NETWORK) {
      assert.deepEqual(Object.keys(relay.NetworkSettings.Networks).sort(), [outbound, internal]);
      const bridge = await dockerInspectJson('network', outbound);
      assert.equal(bridge.Options['com.docker.network.driver.mtu'], '1280');
      assert.deepEqual(Object.keys(bridge.Containers), [relay.Id]);
    }
  }
  console.log('Worker and relay network isolation verified');
  const read = (run, n) => invoke(run, 'get', [], u(n));
  await read(a, 0);
  const previous = await cmd('simulate', { ...use(a), step: step('add', [u(5)]) });
  await read(a, 0);
  await assert.rejects(cmd('apply', { ...use(a), token: previous.preview }));
  await assert.rejects(cmd('simulate', { ...use(a), deployment: b.deployment.id, step: step('get') }));
  await invoke(a, 'add', [u(5)], u(5));
  await read(a, 0);
  const empty = val('void', 'void');
  await invoke(a, 'set', [u(17)], empty);
  await read(a, 0);
  await invoke(a, 'set', [u(17)], empty, true);
  await read(a, 17);
  await invoke(a, 'add', [u(5)], u(22));
  await read(a, 17);
  await invoke(a, 'add', [u(5)], u(22), true);
  await read(a, 22);
  await read(b, 0);
  const old = use(a);
  a = ok((await cmd('reset', use(a))).run, 'active');
  await assert.rejects(cmd('read', { ...old, step: step('get') }));
  await read(a, 0);
  for (const run of [a, b]) assert.equal((await cmd('stop', use(run))).run.cleanup, 'Complete');
  const starting = cmd('start', setup);
  await new Promise((resolve) => setImmediate(resolve));
  const pending = lab.snapshot().live[0];
  assert.equal(lab.report(pending.id).busy, true);
  await cmd('stop', { id: pending.id });
  const cancelled = ok((await starting).run, 'stopped');
  assert.equal(cancelled.cleanup, 'Complete');
  console.log('Startup cancellation verified');
  const cmp = await start({ ...setup, artifactId: await load('playground/is_above.wasm') });
  for (const n of [-2, 3])
    await invoke(cmp, 'is_above', [val('i64', String(n)), val('i64', '0')], val('bool', n > 0));
  await cmd('stop', use(cmp));
  const initialized = await start({
    ...setup,
    artifactId: await load('playground/playground_edge.wasm'),
    constructorArgs: [u(1)],
  });
  await invoke(initialized, 'ping', [], val('u32', '1'));
  await lab.expire(Date.now() + 16 * 60000);
  assert.equal(lab.report(initialized.id).state, 'expired');
  assert.equal(lab.report(initialized.id).cleanup, 'Complete');
  console.log('Expiry verified');
  setup.artifactId = await load('playground/balances.wasm');
  const [alice, bob] = env.actors.map((a) => val('address', a.address));
  const balance = (who, n, actor) => ({ ...step('balance', [who], 'assert', actor), expected: num(n) });
  const plan = (n) => [
    step('initialize', [alice, num(1000)], 'apply'),
    step('transfer', [alice, bob, num(n)]),
    balance(alice, 1000, 'Alice'),
    balance(bob, 0, 'Bob'),
    step('transfer', [alice, bob, num(n)], 'apply'),
    balance(alice, 1000 - n, 'Alice'),
    balance(bob, n, 'Bob'),
    { ...step('transfer', [alice, bob, num(2000)]), expectFailure: true },
    balance(alice, 1000 - n, 'Alice'),
    balance(bob, n, 'Bob'),
  ];
  let { scenario } = await cmd('scenario', { ...setup, scenario: { name: 'Transfer', steps: plan(100) } });
  let run = (await cmd('replay', scenario)).run;
  while (!run.finished) run = (await cmd('next', use(run))).run;
  function verify(run) {
    if (run.error) console.log(run.entries.filter((x) => x.error));
    ok(run, 'passed');
    assert.equal(run.cleanup, 'Complete');
    console.log(
      'balances',
      run.entries.map((e) => e.result?.value ?? e.error ?? 'rejected'),
    );
  }
  verify(run);
  const first = JSON.stringify(run);
  await lab.close();
  lab = new Lab(service.store);
  const next = plan(250);
  next.at(-1).expected = { ref: next[6].id };
  const edited = await cmd('scenario', { ...setup, scenario: { ...scenario, steps: next } });
  const replay = await cmd('replay', { ...edited.scenario, all: true });
  verify(replay.run);
  assert.equal(JSON.stringify(lab.report(run.id)), first);
  assert.notEqual(run.worker, replay.run.worker);
  const failure = plan(250);
  failure[2].expected = num(5);
  const bad = await cmd('scenario', { ...setup, scenario: { name: 'Deliberate mismatch', steps: failure } });
  const failed = await cmd('replay', { ...bad.scenario, all: true });
  ok(failed.run, 'failed');
  assert.equal(failed.run.cleanup, 'Complete');
  assert(failed.run.entries[0].receipt && failed.run.entries[2].error && failed.run.entries[3].skipped);
  console.log('Failed assertion retained earlier receipt and skipped following writes');
  console.log('PASS · Sessions, simulation, apply, isolation, reset, rejection and saved replays');
} finally {
  await lab.close();
  service.close();
}
