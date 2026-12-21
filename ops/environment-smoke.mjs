import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { PlaygroundService } from '../dist/core/playground-service.js';
import { Lab } from '../dist/core/lab.js';

const dir = await mkdtemp(join(tmpdir(), 'sorobox-lifetimes-'));
const service = new PlaygroundService({ dataDir: dir });
const lab = new Lab(service.store, undefined, false);
let run;
async function command(action, params = {}) {
  const result = await lab.command({
    action,
    requestId: randomUUID(),
    id: run?.id,
    revision: run?.revision,
    ...params,
  });
  if (result.run) run = result.run;
  assert.notEqual(run?.state, 'failed', run?.error);
  return result;
}
async function call(fn, value, negative = false) {
  const deployment = run.deployments[0].id;
  const step = {
    actor: 'Alice',
    fn,
    args: value === undefined ? [] : [{ type: 'u32', value: String(value) }],
    ...(negative
      ? { omitSignature: true, expectFailure: true, expectError: { domain: 'authorization' } }
      : {}),
  };
  const read = value === undefined && !negative;
  const result = await command(read ? 'read' : 'simulate', { deployment, step });
  if (negative) {
    const entry = run.entries.at(-1);
    assert.ok(entry.rejected && !entry.error, JSON.stringify(entry));
    return;
  }
  if (!read) {
    assert.ok(result.preview, JSON.stringify(run.entries.at(-1)));
    await command('apply', { deployment, token: result.preview });
  }
  const entry = run.entries.at(-1);
  assert.ok(!entry.error && !entry.rejected, JSON.stringify(entry));
  return entry.result?.value;
}
async function override(request) {
  const { overridePreview } = await command('previewOverride', { override: request });
  if (request.kind === 'lifetime' && request.restore && process.env.SOROBOX_ASSERT_RENT === '1')
    assert.match(overridePreview.detail, /unavailable for restoration/);
  const result = await command('applyOverride', { token: overridePreview.token });
  assert.ok(result.restorePoint);
  return overridePreview.oldValue;
}
async function lifetimes() {
  const { lifetimes } = await command('lifetimes');
  return Object.fromEntries(lifetimes.entries.map((e) => [e.kind, e]));
}
async function moveTo(height) {
  const ledgers = height - run.clock.sequence;
  assert.ok(ledgers > 0);
  await command('advance', { ledgers, seconds: ledgers * 5 });
  assert.equal(run.clock.sequence, height);
}
try {
  const { artifact } = await service.saveArtifact(
    await readFile('contracts/wasm/sorobox_lifetimes.wasm'),
    'lifetimes.wasm',
  );
  const { environment } = await command('environment', {
    environment: {
      name: 'Lifetime probe',
      signed: true,
      cosigned: true,
      actors: [
        { name: 'Alice', xlm: '100' },
        { name: 'Bob', xlm: '90' },
      ],
    },
  });
  await command('start', {
    environmentId: environment.id,
    artifactId: artifact.id,
    deployer: 'Alice',
    constructorArgs: [],
  });
  await command('deploy');
  assert.equal(run.authorizationMode, 'two-of-two');
  await call('height', undefined, true);
  await call('put', 42);
  assert.equal(await call('persistent'), '42');
  console.log('Two signatures accepted, one signature rejected.');
  const credit = {
    kind: 'classic-credit',
    actor: 'Alice',
    issuer: 'Bob',
    code: 'USDTEST',
    amountStroops: '123456789',
    creditLimit: '200000000',
    authorized: false,
  };
  assert.equal(await override(credit), 'absent');
  assert.equal(await override({ ...credit, amountStroops: '0', authorized: true }), '123456789');
  console.log('Classic trustline created and read back.');
  const before = await lifetimes();
  if (process.env.SOROBOX_ASSERT_RENT === '1') {
    for (const kind of ['temporary', 'persistent', 'instance', 'code']) {
      const entry = before[kind];
      const { overridePreview } = await command('previewOverride', {
        override: {
          kind: 'lifetime',
          entryId: entry.id,
          restore: false,
          liveUntilLedgerSeq: entry.liveUntil + 100,
        },
      });
      console.log(kind, overridePreview.detail);
      if (kind === 'code') assert.match(overridePreview.detail, /unavailable for contract code/);
      else assert.match(overridePreview.detail, /Estimated rent for [1-9]\d* bytes · [1-9]\d* stroops/);
    }
    assert.deepEqual(await lifetimes(), before, 'Preview must leave all entry lifetimes unchanged');
  }
  console.log(
    'Initial private TTLs',
    Object.fromEntries(Object.entries(before).map(([k, v]) => [k, v.liveUntil - run.clock.sequence])),
  );
  await call('extend', 45);
  const extended = await lifetimes();
  assert.ok(extended.temporary.liveUntil > before.temporary.liveUntil);
  await moveTo(extended.temporary.liveUntil - 1);
  assert.equal(await call('temporary'), '42');
  await moveTo(extended.temporary.liveUntil);
  assert.equal(await call('temporary'), '42');
  await moveTo(extended.temporary.liveUntil + 1);
  assert.equal(await call('temporary'), '0');
  assert.equal((await lifetimes()).temporary, undefined);
  console.log('WASM extended temporary storage and observed the inclusive expiration boundary.');
  const { persistent, code, instance } = extended;
  for (const entry of [code, instance])
    await override({
      kind: 'lifetime',
      entryId: entry.id,
      restore: false,
      liveUntilLedgerSeq: persistent.liveUntil + 100,
    });
  await moveTo(persistent.liveUntil);
  assert.equal(await call('persistent'), '42');
  await moveTo(persistent.liveUntil + 1);
  assert.equal((await lifetimes()).persistent.archived, true);
  await assert.rejects(call('persistent'), /storage|archiv|host|missing|error/i);
  await override({
    kind: 'lifetime',
    entryId: persistent.id,
    restore: true,
    liveUntilLedgerSeq: run.clock.sequence + 200,
  });
  assert.equal(await call('persistent'), '42');
  await moveTo(persistent.liveUntil + 101);
  for (const kind of ['instance', 'code']) {
    const entry = (await lifetimes())[kind];
    assert.equal(entry.archived, true);
    await override({
      kind: 'lifetime',
      entryId: entry.id,
      restore: true,
      liveUntilLedgerSeq: run.clock.sequence + 1000,
    });
  }
  assert.equal(await call('persistent'), '42');
  assert.equal(await call('temporary'), '0');
  console.log(
    'Archived and restored persistent data, contract code and instance. Temporary data stayed absent.',
  );
} finally {
  await lab.close();
  service.close();
  await rm(dir, { recursive: true, force: true });
}
