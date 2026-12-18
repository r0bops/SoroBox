import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { PlaygroundService } from './playground-service.js';
import { ensureFixtures, fixtureBytes, makeTempDir, removeTempDir, FIXTURE_PATHS } from './playground-test-helpers.js';

test('re-inspects cached artifacts so Stage 2 records gain Stage 3 typed signatures', async (t) => {
  ensureFixtures();
  const root = makeTempDir('sorobox-migration-');
  const dataDir = join(root, 'data');
  const tempRoot = join(root, 'tmp');
  t.after(() => removeTempDir(root));

  const first = new PlaygroundService({ dataDir, tempRoot });
  const saved = await first.saveArtifact(fixtureBytes(FIXTURE_PATHS.playgroundEdge), 'edge.wasm');
  first.close();

  // Simulate a persisted Stage 2 record: no specVersion and old type results.
  const db = new DatabaseSync(join(dataDir, 'playground.sqlite'));
  const row = db.prepare('SELECT spec_json FROM artifacts WHERE id = ?').get(saved.artifact.id) as { spec_json: string };
  const oldSpec = JSON.parse(row.spec_json);
  delete oldSpec.specVersion;
  for (const fn of oldSpec.functions) {
    if (fn.name === 'echo') {
      fn.callable = false;
      fn.unsupportedReason = 'Argument data: Unsupported type bytes.';
    }
    for (const input of fn.inputs) delete input.type.node;
    for (const output of fn.outputs) delete output.type.node;
  }
  for (const def of oldSpec.types) {
    for (const field of def.fields) delete field.typeNode;
  }
  db.prepare('UPDATE artifacts SET spec_json=? WHERE id=?').run(JSON.stringify(oldSpec), saved.artifact.id);
  db.close();

  const reopened = new PlaygroundService({ dataDir, tempRoot });
  try {
    await reopened.ready;
    const artifact = reopened.get(saved.artifact.id);
    assert.equal(artifact.sha256, saved.artifact.sha256);
    const echo = artifact.functions.find((fn) => fn.name === 'echo');
    assert.equal(echo?.callable, true);
    assert.equal(echo?.inputs[0]?.type.node?.kind, 'primitive');
    assert.equal(echo?.signature, 'echo(data: bytes) -> bytes');
    assert.ok(artifact.functions.every((fn) => fn.inputs.every((input) => input.type.node)));
    assert.equal(artifact.storedBytesVerified, true);
  } finally {
    reopened.close();
  }
});
