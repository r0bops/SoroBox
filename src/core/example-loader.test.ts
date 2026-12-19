import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DIGEST, examplePaths } from './example-catalog.js';
import { loadExamples } from './example-loader.js';
import { PlaygroundService } from './playground-service.js';
import { makeTempDir, removeTempDir } from './playground-test-helpers.js';

test('example registration rejects paths and verifies the full set before saving', async (t) => {
  const dir = makeTempDir('lab-examples-');
  const service = new PlaygroundService({ dataDir: dir });
  const original = examplePaths.get(DIGEST.consumer)!;
  t.after(() => {
    examplePaths.set(DIGEST.consumer, original);
    service.close();
    removeTempDir(dir);
  });
  await assert.rejects(loadExamples(service, ['../../README.md']), /Unknown example/);
  examplePaths.set(DIGEST.consumer, examplePaths.get(DIGEST.oracle)!);
  await assert.rejects(loadExamples(service, [DIGEST.oracle, DIGEST.consumer]), /mismatched/);
  assert.equal(service.list().artifacts.length, 0);
  examplePaths.set(DIGEST.consumer, original);
  await loadExamples(service, [DIGEST.oracle, DIGEST.consumer, DIGEST.oracle]);
  assert.deepEqual(
    service
      .list()
      .artifacts.map((a) => a.sha256)
      .sort(),
    [DIGEST.oracle, DIGEST.consumer].sort(),
  );
});
