// Invoke with the packaged Linux Node binary, from a clean copy of the packaged app.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

assert.equal(process.execPath, resolve('runtime/node'));
process.env.SOROBOX_STELLAR_BIN = resolve('runtime/stellar');
const load = (file) => import(pathToFileURL(resolve('dist/core', file)));
const { Lab } = await load('lab.js');
const { PlaygroundService } = await load('playground-service.js');
const dataDir = mkdtempSync(join(tmpdir(), 'sorobox-private-package-'));
const service = new PlaygroundService({ dataDir });
const lab = new Lab(service.store);
const cmd = (action, data) => lab.command({ action, requestId: randomUUID(), ...data });
const use = (run) => ({ id: run.id, revision: run.revision, deployment: run.deployment?.id });
try {
  const { artifact } = await service.saveArtifact(
    readFileSync('artifacts/checkpoint1/sorobox_statebox.wasm'),
    'statebox.wasm',
  );
  const { environment } = await cmd('environment', {
    environment: {
      name: 'Desktop proof',
      actors: [{ name: 'Alice', xlm: '1000' }],
    },
  });
  const { run } = await cmd('start', {
    environmentId: environment.id,
    deployer: 'Alice',
    artifactId: artifact.id,
  });
  assert.equal(run.state, 'ready', run.error);
  const deployed = (await cmd('deploy', use(run))).run;
  assert.equal(deployed.state, 'active', deployed.error);
  const step = (fn, args = []) => ({ fn, args, kind: 'simulate', actor: 'Alice', id: randomUUID() });
  const five = { type: 'u64', value: '5' };
  const preview = await cmd('simulate', { ...use(deployed), step: step('add', [five]) });
  assert.deepEqual(preview.run.entries.at(-1).result, five);
  const applied = (await cmd('apply', { ...use(preview.run), token: preview.preview })).run;
  assert.ok(applied.entries.at(-1).receipt, applied.error);
  const read = (await cmd('simulate', { ...use(applied), step: step('get') })).run;
  assert.deepEqual(read.entries.at(-1).result, five);
  assert.equal((await cmd('stop', use(read))).run.cleanup, 'Complete');
  console.log('Packaged worker passed deploy, simulate, apply, read and cleanup.');
} finally {
  await lab.close();
  service.close();
  rmSync(dataDir, { recursive: true, force: true });
}
