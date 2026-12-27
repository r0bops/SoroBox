import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { examplePaths } from '../dist/core/example-catalog.js';
import { PRESETS, resolvePreset } from '../web/presets.ts';
import { Lab } from '../dist/core/lab.js';
import { PlaygroundService } from '../dist/core/playground-service.js';
import { verifyFile } from './fixtures/integrity.mjs';

const inventory = [
  ...JSON.parse(readFileSync('docs/stage-3/fixtures.json')).fixtures,
  ...JSON.parse(readFileSync('docs/stage-3/dependencies.json')).dependencies,
];
const dir = mkdtempSync(join(tmpdir(), 'sorobox-presets-'));
const service = new PlaygroundService({ dataDir: join(dir, 'artifacts'), tempRoot: join(dir, 'tmp') });
await service.ready;
const lab = new Lab(service.store);
const cmd = (action, data) => lab.command({ action, requestId: randomUUID(), ...data });
const selected = process.argv.slice(2);
const presets = PRESETS.filter((p) => !selected.length || selected.includes(p.id));
assert(presets.length);
async function checkTargetIsolation(environmentId, token) {
  const deployments = ['First', 'Second'].map((alias) => ({ ...token, alias }));
  const started = await cmd('start', { environmentId, deployments });
  const { run } = await cmd('deploy', { id: started.run.id, revision: started.run.revision });
  const [first, second] = run.deployments;
  const ref = (target) => ({ id: run.id, revision: run.revision, deployment: target.id });
  const preview = async (target, step) =>
    cmd('simulate', {
      ...ref(target),
      step: { ...step, deployment: target.alias },
    });
  const [init, mint, balance] = PRESETS.find((p) => p.id === 'token-users').steps;
  try {
    for (const target of [first, second]) {
      const { preview: token } = await preview(target, init);
      await cmd('apply', { ...ref(target), token });
    }
    const { preview: token } = await preview(first, mint);
    assert(token);
    await assert.rejects(cmd('apply', { ...ref(second), token }), /different deployment/);
    await assert.rejects(cmd('apply', { ...ref(first), token }), /Simulate again/);
    async function read(target, expected) {
      const result = await cmd('read', { ...ref(target), step: { ...balance, deployment: target.alias } });
      assert.equal(result.run.entries.at(-1).result?.value, expected);
    }
    await read(first, '0');
    await read(second, '0');
    const valid = await preview(first, mint);
    await cmd('apply', { ...ref(first), token: valid.preview });
    await read(first, '1000');
    await read(second, '0');
    console.log('Passed wrong-target rejection and isolated balances');
  } finally {
    const stopped = await cmd('stop', { id: run.id });
    assert.equal(stopped.run.cleanup, 'Complete');
  }
}

try {
  const artifacts = [];
  for (const preset of presets) {
    for (const req of preset.requirements) {
      if (artifacts.some((a) => a.sha256 === req.digest)) continue;
      const item = inventory.find((i) => i.sha256 === req.digest);
      const local = examplePaths.get(req.digest);
      assert(item || (local && local.startsWith('contracts/wasm/') && local === req.label), req.label);
      const bytes = item ? verifyFile(process.cwd(), item) : readFileSync(local);
      assert.equal(createHash('sha256').update(bytes).digest('hex'), req.digest, req.label);
      artifacts.push(
        (await service.saveArtifact(bytes, item ? item.id + '.wasm' : req.label.split('/').pop())).artifact,
      );
    }
    const { deployments, missing } = resolvePreset(preset.id, artifacts);
    assert.deepEqual(missing, []);
    const { environment } = await cmd('environment', {
      environment: { name: preset.name, actors: preset.actors },
    });
    const { scenario } = await cmd('scenario', {
      environmentId: environment.id,
      deployments,
      installations: preset.installations,
      scenario: { name: preset.name, steps: preset.steps },
    });
    console.log('Validated', preset.id);
    if (process.env.SOROBOX_LIVE_WORKER !== '1') continue;
    if (preset.id === 'token-users') await checkTargetIsolation(environment.id, deployments[0]);
    await cmd('environment', {
      id: environment.id,
      environment: {
        ...environment,
        actors: environment.actors.map((a) => ({ ...a, xlm: '5', role: 'edited' })),
      },
    });
    const { run } = await cmd('replay', { id: scenario.id, version: scenario.version, all: true });
    assert.deepEqual(run.setup.environment, scenario.setup.environment);
    assert.equal(run.cleanup, 'Complete');
    assert.equal(run.state, 'passed', JSON.stringify(run.entries.filter((e) => e.error)) + run.error);
    assert.equal(run.entries.length, preset.steps.length);
    console.log('Passed', preset.id, run.entries.length, 'steps', run.cleanup);
  }
} finally {
  await lab.close();
  service.close();
}
rmSync(dir, { recursive: true, force: true });
