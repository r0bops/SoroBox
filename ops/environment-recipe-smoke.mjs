import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Lab } from '../dist/core/lab.js';
import { PlaygroundService } from '../dist/core/playground-service.js';

const dir = await mkdtemp(join(tmpdir(), 'sorobox-recipe-'));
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
try {
  const deployments = [];
  for (const [alias, file, constructorArgs] of [
    ['Box', 'lifetimes', []],
    ['App', 'upgradeable', [{ actorRef: 'Alice' }]],
  ]) {
    const { artifact } = await svc.saveArtifact(
      await readFile('contracts/wasm/sorobox_' + file + '.wasm'),
      file + '.wasm',
    );
    deployments.push({
      alias,
      file: artifact.fileName,
      artifactId: artifact.id,
      deployer: 'Alice',
      constructorArgs,
    });
  }
  const initialSteps = [call('apply', 'put', [{ type: 'u32', value: '42' }])];
  const { environment } = await command('environment', {
    environment: {
      name: 'Project dependencies',
      actors: [
        { name: 'Alice', xlm: '100' },
        { name: 'Bob', xlm: '100' },
      ],
      recipe: { version: 1, deployments, initialSteps },
    },
  });
  const plan = {
    environmentId: environment.id,
    ...deployments[0],
    deployments: environment.recipe.deployments,
    initialSteps: environment.recipe.initialSteps,
  };
  await command('start', plan);
  await command('deploy');
  const { storageRows } = await command('storageView');
  console.log(storageRows.map((r) => [r.durability, r.key.display, r.value.display]));
  for (const [durability, name, text] of [
    ['persistent', 'balance', '95'],
    ['instance', 'value', '77'],
  ]) {
    const row = storageRows.find((r) => r.key.display === name && r.durability === durability);
    const { storageValueXdr } = await command('encodeStorage', { override: { type: row.value.type, text } });
    await override({
      kind: 'contract-storage',
      contract: row.contract,
      durability,
      keyXdr: row.key.xdr,
      valueXdr: storageValueXdr,
    });
  }
  const updated = (await command('storageView')).storageRows;
  for (const before of storageRows) {
    const row = updated.find((r) => r.key.xdr === before.key.xdr && r.durability === before.durability);
    assert.equal(row.liveUntil, before.liveUntil);
    assert.equal(
      row.value.display,
      before.durability === 'persistent'
        ? '95'
        : before.key.display === 'value'
          ? '77'
          : before.value.display,
    );
  }
  for (const [alias, fn, result] of [
    ['Box', 'persistent', '95'],
    ['Box', 'temporary', '42'],
    ['App', 'get', '77'],
    ['App', 'version', '1'],
  ]) {
    await command('read', {
      deployment: run.deployments.find((d) => d.alias === alias).id,
      step: { ...call('read', fn), deployment: alias },
    });
    assert.equal(run.entries.at(-1).result.value, result);
  }
  console.log(
    'Recipe deployed two WASMs. Instance and persistent writes preserved code, sibling keys and TTL.',
  );
} finally {
  await lab.close();
  svc.close();
  await rm(dir, { recursive: true, force: true });
}
