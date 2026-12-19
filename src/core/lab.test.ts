import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Keypair } from '@stellar/stellar-sdk';
import { createServer } from 'node:http';
import { decode, encode, stroops } from './lab-values.js';
import { Lab } from './lab.js';
import { playgroundMiddleware } from './playground-view.js';
import { PlaygroundService } from './playground-service.js';
import {
  makeTempDir,
  removeTempDir,
  ensureFixtures,
  fixtureBytes,
  FIXTURE_PATHS,
} from './playground-test-helpers.js';
import type { Typed } from './lab-types.js';

test('private inputs preserve signed and unsigned widths, precision and return types', () => {
  const round = (v: Typed) => assert.deepEqual(decode(encode(v, v.type).toXDR('base64'), v.type), v);
  for (const bit of [32, 64, 128])
    for (const sign of ['u', 'i']) {
      const type = sign + bit;
      const limit = 2n ** BigInt(sign === 'i' ? bit - 1 : bit);
      const lower = sign === 'i' ? -limit : 0n;
      for (const n of [lower, 0n, limit - 1n]) round({ type, value: n.toString() });
      for (const value of [String(lower - 1n), String(limit), '1.1', '-0', '01', '1e5', false])
        assert.throws(() => encode({ type, value }, type));
    }
  round({ type: 'bool', value: false });
  round({ type: 'string', value: 'Ω text' });
  round({ type: 'symbol', value: 'amount_1' });
  round({ type: 'address', value: Keypair.random().publicKey() });
  assert.throws(() => encode({ type: 'symbol', value: 'bad space' }, 'symbol'));
  assert.throws(() => encode({ type: 'address', value: 'A' }, 'address'));
  const bytesRound = decode(encode({ type: 'bytes', value: '00ff80' }, 'bytes').toXDR('base64'), 'bytes');
  assert.deepEqual(bytesRound, { type: 'bytes', value: '00ff80' });
  assert.throws(() => encode({ type: 'bool', value: 'false' }, 'bool'));
  assert.equal(decode(null, 'void'), undefined);
  assert.equal(stroops('123.0000001'), '1230000001');
  assert.throws(() => stroops('0.00000001'));
  assert.throws(() => stroops('922337203685.4775808'));
});

test('saved plans enforce actor scope, typed references and immutable revisions', async (t) => {
  ensureFixtures();
  const dir = makeTempDir('lab-plan-');
  const service = new PlaygroundService({ dataDir: dir });
  const { artifact } = await service.saveArtifact(fixtureBytes(FIXTURE_PATHS.statebox), 'fixture.wasm');
  let lab = new Lab(service.store);
  t.after(async () => {
    await lab.close();
    service.close();
    removeTempDir(dir);
  });
  const cmd = (action: string, params: object) => lab.command({ action, requestId: randomUUID(), ...params });
  const env = { name: 'test', actors: [{ name: 'Alice', xlm: '123' }] };
  const { environment } = await cmd('environment', { environment: env });
  assert(environment);
  const plan = {
    environmentId: environment.id,
    artifactId: artifact.id,
    deployer: 'Alice',
    constructorArgs: [],
  };
  const step = { actor: 'Alice', fn: 'get', kind: 'read', args: [], id: 'one' };
  const write = { actor: 'Alice', fn: 'set', kind: 'apply', args: [{ ref: 'one' }], id: 'two' };
  const save = (steps: unknown[], extra = {}) =>
    cmd('scenario', { ...plan, scenario: { name: 'a', steps, ...extra } });
  await assert.rejects(save([write]));
  await assert.rejects(save([step, step]));
  await assert.rejects(save([{ ...step, actor: 'Bob' }]));
  await assert.rejects(save([{ ...step, fn: '__constructor' }]));
  await assert.rejects(save([{ ...write, args: [{ type: 'i128', value: '1' }] }]));
  await assert.rejects(cmd('start', { ...plan, deployments: [null] }), /Invalid deployment plan/);
  await assert.rejects(cmd('start', { ...plan, deployments: [{ ...plan, constructorArgs: {} }] }), /Invalid deployment plan/);
  await assert.rejects(save([step, { ...write, args: [{ ref: 'one', type: 'u64', value: '99' }] }]), /exactly one reference/);
  const { scenario } = await save([step, write]);
  assert(scenario);
  const { id, version } = scenario;
  const edited = await cmd('environment', {
    id: environment.id,
    environment: {
      name: 'revised',
      actors: [
        { name: 'Alice', xlm: '5', role: 'operator' },
        { name: 'Bob', xlm: '99' },
      ],
    },
  });
  const revision = await save([step], { id, version });
  assert.deepEqual(revision.scenario?.setup.environment, environment);
  await assert.rejects(save([step], { id, version }));
  await assert.rejects(cmd('replay', { id, version }));
  await lab.close();
  lab = new Lab(service.store);
  assert.equal(lab.snapshot().scenarios[0]?.version, 2);
  assert.deepEqual(lab.snapshot().scenarios[0]?.setup.environment, environment);
  const refresh = { ...plan, refreshEnvironment: true, scenario: revision.scenario };
  await assert.rejects(
    cmd('scenario', { ...refresh, reviewedEnvironment: environment }),
    /changed during review/,
  );
  const refreshed = await cmd('scenario', { ...refresh, reviewedEnvironment: edited.environment });
  assert.equal(refreshed.scenario?.version, 3);
  assert.deepEqual(refreshed.scenario?.setup.environment, edited.environment);
  assert.deepEqual(scenario.setup.environment, environment);
  assert.equal(lab.snapshot().environments[0]?.actors[0]?.address, environment.actors[0]?.address);
  assert.deepEqual(lab.snapshot().history, []);
  const remove=(resource:string,id:string,version?:number)=>cmd('remove',{resource,id,version});
  await assert.rejects(remove('artifact',artifact.id),/dependent/);
  await assert.rejects(remove('environment',environment.id),/dependent/);
  await assert.rejects(remove('scenario',scenario.id,1),/changed/);
  await remove('scenario',scenario.id,3);
  await remove('environment',environment.id);
  await remove('artifact',artifact.id);
  assert.equal(service.list().artifacts.length,0);
});

test('private controls require loopback origin, current session and unique request IDs', async (t) => {
  const dir = makeTempDir('lab-api-');
  const service = new PlaygroundService({ dataDir: dir });
  const lab = new Lab(service.store);
  const handle = playgroundMiddleware(service, lab);
  const server = createServer((req, res) => void handle(req, res, () => res.writeHead(404).end()));
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  t.after(async () => {
    server.close();
    await lab.close();
    service.close();
    removeTempDir(dir);
  });
  const addr = server.address();
  assert(addr && typeof addr !== 'string');
  const origin = 'http://127.0.0.1:' + addr.port;
  const url = origin + '/api/playground/lab';
  const token = ((await (await fetch(url)).json()) as { csrf: string }).csrf;
  const body = JSON.stringify({
    action: 'environment',
    environment: { name: 'A', actors: [{ name: 'Alice', xlm: '1' }] },
    requestId: randomUUID(),
  });
  const post = async (source: string, key: string, payload = body) =>
    (
      await fetch(url, {
        method: 'POST',
        body: payload,
        headers: { origin: source, 'X-SoroBox-Session': key, 'Content-Type': 'application/json' },
      })
    ).status;
  const foreign = await fetch(url, { headers: { Origin: 'https://example.org' } });
  assert.equal(foreign.status, 403);
  assert.equal(foreign.headers.get('cross-origin-resource-policy'), 'same-origin');
  assert(!(await foreign.text()).includes(token));
  assert.equal(await post(origin, token, JSON.stringify({ nested: '['.repeat(80) })), 422);
  assert.equal(await post(origin, token, '{"value":' + '['.repeat(80) + '0' + ']'.repeat(80) + '}'), 400);
  assert.equal(await post(origin, token, 'null'), 400);
  assert.equal(await post(origin, token, '{"xlm":1e999}'), 400);
  assert.equal(await post('https://example.org', token), 403);
  assert.equal(await post(origin, 'stale'), 403);
  assert.equal(await post(origin, token, '{}'), 422);
  assert.equal(await post(origin, token, ' '.repeat(140000)), 413);
  assert.equal(await post(origin, token), 200);
  assert.equal(await post(origin, token), 409);
  assert.equal(lab.snapshot().environments.length, 1);
});
