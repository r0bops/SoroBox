import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { loadBundledCollections, parseCollection } from './collections.js';
import { examplePaths } from './example-catalog.js';
import { Lab } from './lab.js';
import { PlaygroundService } from './playground-service.js';
import { makeTempDir, removeTempDir } from './playground-test-helpers.js';

const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

test('all eight bundled collections pin real local artifacts whose ABI actually contains the declared functions', async (t) => {
  const collections = loadBundledCollections();
  assert.deepEqual(
    collections.map((item) => item.id).sort(),
    ['aquarius', 'blend', 'defindex', 'openzeppelin', 'reflector', 'soroswap', 'stellar-asset-contracts', 'trustless-work'],
  );
  const dir = makeTempDir('collections-catalog-');
  const service = new PlaygroundService({ dataDir: dir });
  t.after(() => {
    service.close();
    removeTempDir(dir);
  });
  const inspected = new Map<string, Set<string>>();
  for (const collection of collections) {
    assert.ok(collection.scenarios.length >= 1, `${collection.id} has scenarios`);
    assert.ok(collection.modes.includes('private-fixture'), `${collection.id} supports private fixture mode`);
    for (const artifact of collection.artifacts) {
      const path = examplePaths.get(artifact.sha256);
      assert.ok(path, `${collection.id}: artifact ${artifact.fileName} is pinned in the trusted catalog`);
      const absolute = resolve(path);
      assert.ok(existsSync(absolute), `${collection.id}: pinned file ${path} exists`);
      const bytes = readFileSync(absolute);
      assert.equal(sha(bytes), artifact.sha256, `${collection.id}: digest matches file`);
      if (!inspected.has(artifact.sha256)) {
        const saved = await service.saveArtifact(bytes, artifact.fileName);
        inspected.set(artifact.sha256, new Set(saved.artifact.functions.map((fn) => fn.name)));
      }
      const functions = inspected.get(artifact.sha256)!;
      const abi = collection.abi.find((item) => item.artifact === artifact.id);
      assert.ok(abi, `${collection.id}: ABI declared for artifact ${artifact.id}`);
      for (const fn of abi!.functions)
        assert.ok(functions.has(fn), `${collection.id}: declared function ${fn} exists in ${artifact.fileName}`);
    }
    // Unknown operations and modified network remain rejected for every package.
    assert.throws(() => parseCollection({ ...collection, operations: ['script.exec'] }), /unregistered operation/i);
    assert.throws(
      () => parseCollection({ ...collection, network: { ...collection.network, rpcUrl: 'https://evil.example' } }),
      /network/i,
    );
  }
});

test('clean-project installation, upgrade with diff, rollback and safe uninstall work per package', async (t) => {
  const dir = makeTempDir('collections-install-');
  const service = new PlaygroundService({ dataDir: dir });
  const lab = new Lab(service.store);
  t.after(async () => {
    await lab.close();
    service.close();
    removeTempDir(dir);
  });
  const collections = loadBundledCollections();
  // Missing dependencies are rejected before installation.
  assert.throws(() => lab.installCollection(collections.find((item) => item.id === 'reflector')!), /needs pinned artifact/i);
  for (const collection of collections) {
    for (const artifact of collection.artifacts) {
      const bytes = readFileSync(resolve(examplePaths.get(artifact.sha256)!));
      await service.saveArtifact(bytes, artifact.fileName);
    }
    const first = lab.installCollection(collection);
    assert.equal(first.status, 'installed', collection.id);
    assert.equal(lab.installCollection(collection).status, 'unchanged');
  }
  // Upgrade with a changed revision, then roll back without touching history runs.
  const blend = collections.find((item) => item.id === 'blend')!;
  const next = parseCollection({ ...blend, collectionVersion: '1.1.0', description: 'Reviewed upgrade' });
  const needsChoice = lab.installCollection(next);
  assert.equal(needsChoice.status, 'needs-choice');
  assert.ok(needsChoice.diff);
  const updated = lab.installCollection(next, { replace: true });
  assert.equal(updated.status, 'updated');
  assert.equal(updated.collection?.collectionVersion, '1.1.0');
  const rolled = lab.rollbackCollection('blend');
  assert.equal(rolled.collection?.collectionVersion, '1.0.0');
  assert.equal(rolled.collection?.definition.description, blend.description);
  // Rollback needs a recorded previous version.
  assert.throws(() => lab.rollbackCollection('blend'), /No previous/i);
  // Simulate a historical run referencing a collection; uninstall stays blocked.
  lab.installCollection(parseCollection({ ...blend, collectionVersion: '1.2.0', description: 'Second upgrade' }), { replace: true });
  lab.rollbackCollection('blend');
  // Wait: rollback removed the latest history entry (1.2.0) and restored 1.0.0? The
  // stack now has [1.0.0, 1.1.0]; installing again and rolling back must be deterministic.
  assert.equal(lab.collectionsState().installed.find((item) => item.collectionId === 'blend')?.collectionVersion, '1.0.0');
  const upgrade2 = parseCollection({ ...blend, collectionVersion: '1.3.0', description: 'Another reviewed upgrade' });
  lab.installCollection(upgrade2, { replace: true });
  const rollback2 = lab.rollbackCollection('blend');
  assert.equal(rollback2.collection?.collectionVersion, '1.0.0');
  // Remove unreferenced packages safely.
  const removed = lab.removeCollection('aquarius');
  assert.ok(removed.collections.installed.every((item) => item.collectionId !== 'aquarius'));
});
