import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hostname } from 'node:os';
import { resolve } from 'node:path';
import { removable, reconcile } from './lab-recovery.js';

const id = 'lab-' + 'a'.repeat(32);
const labels = {
  'sorobox.managed': 'true',
  'sorobox.session': id,
  'sorobox.worker': 'private',
  'sorobox.checkpoint': '2',
};
const legacy = {
  Name: '/sorobox-worker-' + id + '-private',
  Id: 'b'.repeat(64),
  Config: { Labels: labels },
  Created: new Date(0).toISOString(),
  Mounts: [{ Source: resolve('ops/worker-rpc.sh') }],
};

test('orphan discovery protects live owners and recent legacy sessions', () => {
  assert(removable(legacy, 'worker', id, true));
  assert(!removable({ ...legacy, Created: new Date().toISOString() }, 'worker', id, true));
  for (const owner of [hostname() + '/' + process.pid, 'another-host/23', 'invalid', hostname() + '/0']) {
    const Config = { Labels: { ...labels, 'sorobox.owner': owner } };
    assert(!removable({ ...legacy, Config }, 'worker', id, true));
  }
});

test('recovery verifies exact identity and refuses unrelated resources', async () => {
  await assert.rejects(reconcile('lab-bad'), /Invalid runtime/);
  for (const override of [
    { Id: 'short' },
    { Name: legacy.Name + '-copy' },
    { Mounts: [] },
    ...Object.keys(labels).map((key) => ({ Config: { Labels: { ...labels, [key]: 'other' } } })),
  ]) {
    assert(!removable({ ...legacy, ...override }, 'worker', id, true));
  }
  assert(!removable(legacy, 'relay', id, true));
  assert(removable({ ...legacy, Name: 'sorobox-net-' + id + '-private', Labels: labels }, 'net', id, true));
});

test('Stage 1 discovery requires matching session, checkpoint, mount and inactive owner', () => {
  const run = '20261217090325-abpzhb';
  const resource = {
    ...legacy,
    Name: '/sorobox-worker-' + run + '-a-reset',
    Config: {
      Labels: { ...labels, 'sorobox.session': run, 'sorobox.worker': 'a-reset', 'sorobox.checkpoint': '1' },
    },
  };
  assert(removable(resource, 'worker', run, true, 'a-reset'));
  assert(!removable(resource, 'worker', run, true, 'b'));
  assert(!removable(resource, 'worker', run, false, 'a-reset'));
  for (const extra of [
    { 'sorobox.owner': hostname() + '/' + process.pid },
    { 'sorobox.checkout': '/elsewhere' },
    { 'sorobox.checkpoint': '2' },
  ]) {
    assert(
      !removable(
        { ...resource, Config: { Labels: { ...resource.Config.Labels, ...extra } } },
        'worker',
        run,
        true,
        'a-reset',
      ),
    );
  }
});

test('only managed outbound bridges from this checkout are eligible for recovery', () => {
  const owned = { ...labels, 'sorobox.checkout': resolve('.'), 'sorobox.owner': hostname() + '/2147483647' };
  const bridge = { Name: 'sorobox-egress-' + id + '-private', Id: legacy.Id, Labels: owned };
  assert(removable(bridge, 'egress', id, true));
  assert(!removable(bridge, 'net', id, true));
  assert(!removable({ ...bridge, Name: 'bridge' }, 'egress', id, true));
  assert(!removable({ ...bridge, Labels: labels }, 'egress', id, true));
  for (const extra of [
    { 'sorobox.owner': hostname() + '/' + process.pid },
    { 'sorobox.checkout': '/elsewhere' },
    { 'sorobox.session': 'different' },
    { 'sorobox.managed': 'false' },
  ]) {
    assert(!removable({ ...bridge, Labels: { ...owned, ...extra } }, 'egress', id, true));
  }
});
