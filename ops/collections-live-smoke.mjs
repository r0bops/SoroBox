// Bundled collection smoke for the six added packages. Uses the same collection
// manifest defaults and preset step generator as the Integrations UI.
// Run non-live: node ops/collections-live-smoke.mjs
// Run with a real private worker:
//   SOROBOX_LIVE_WORKER=1 SOROBOX_RELAY_TRANSPORT=host node ops/collections-live-smoke.mjs
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { loadBundledCollections } from '../dist/core/collections.js';
import { examplePaths } from '../dist/core/example-catalog.js';
import { Lab } from '../dist/core/lab.js';
import { PlaygroundService } from '../dist/core/playground-service.js';
import { collectionSteps, resolvePreset } from '../web/presets.ts';

const ids = ['blend', 'soroswap', 'aquarius', 'defindex', 'openzeppelin', 'stellar-asset-contracts'];
const selected = process.argv.slice(2);
const runIds = selected.length ? selected : ids;
const live = process.env.SOROBOX_LIVE_WORKER === '1';

const EXPECTED_RESULTS = {
  blend: { debt_cleared: '0', health_after: '-100000' },
  soroswap: { reserve_b_after_swap: '1905', shares_final: '1500' },
  aquarius: { shares_final: '4000' },
  defindex: { assets_after_redeem: '450', shares_after_redeem: '500' },
  openzeppelin: { version_after_upgrade: '2', state_preserved: '5' },
  'stellar-asset-contracts': { alice_after_transfer: '300', bob_after_transfer: '100' },
};
const EXPECTED_REJECTIONS = {
  blend: { reject_unsafe_borrow: 1, reject_premature_liquidation: 2 },
  soroswap: { reject_slippage: 1 },
  aquarius: { reject_excess_slippage: 1, reject_invalid_withdrawal: 2 },
  defindex: { reject_unauthorized_allocation: 1, reject_excess_redeem: 2 },
  openzeppelin: { reject_unauthorized_upgrade: 1 },
  'stellar-asset-contracts': {
    reject_missing_trustline_mint: 1,
    reject_limit_exceeded: 3,
    reject_unauthorized_transfer: 2,
    reject_missing_trustline_transfer: 1,
  },
};

function verifyEntries(id, run) {
  const failed = run.entries.filter((entry) => entry.error || entry.errorInfo);
  assert.equal(run.state, 'passed', `${id}: ${JSON.stringify(failed.map((entry) => [entry.step.id, entry.error ?? entry.errorInfo]))}`);
  assert.equal(run.error, undefined, id);
  assert.equal(run.cleanup, 'Complete', `${id}: cleanup`);
  const byId = new Map(run.entries.map((entry) => [entry.step.id, entry]));
  for (const [step, expected] of Object.entries(EXPECTED_RESULTS[id] ?? {})) {
    const entry = byId.get(step);
    assert.ok(entry, `${id}: missing entry ${step}`);
    assert.equal(String(entry.result?.value), expected, `${id}: ${step} result`);
  }
  for (const [step, code] of Object.entries(EXPECTED_REJECTIONS[id] ?? {})) {
    const entry = byId.get(step);
    assert.ok(entry, `${id}: missing entry ${step}`);
    assert.equal(entry.rejected, true, `${id}: ${step} should be rejected`);
    assert.equal(entry.expectedErrorMatched?.code, code, `${id}: ${step} code`);
  }
}

const dir = mkdtempSync(join(tmpdir(), 'sorobox-collections-live-'));
const service = new PlaygroundService({ dataDir: join(dir, 'artifacts'), tempRoot: join(dir, 'tmp') });
await service.ready;
const lab = new Lab(service.store);
const cmd = (action, data = {}) => lab.command({ action, requestId: randomUUID(), ...data });

try {
  const collections = loadBundledCollections();
  const artifacts = [];
  const prepared = [];
  let liveRun;
  for (const id of runIds) {
    const collection = collections.find((item) => item.id === id);
    assert.ok(collection, `Unknown bundled collection ${id}`);
    for (const artifact of collection.artifacts) {
      const path = examplePaths.get(artifact.sha256);
      assert.ok(path, `${id}: artifact ${artifact.fileName} is pinned in the trusted catalog`);
      const bytes = readFileSync(resolve(path));
      const { artifact: saved } = await service.saveArtifact(bytes, artifact.fileName);
      assert.equal(saved.sha256, artifact.sha256, `${id}: artifact digest`);
      if (!artifacts.some((item) => item.sha256 === saved.sha256)) artifacts.push(saved);
    }
    const installed = lab.installCollection(collection);
    assert.equal(installed.status, 'installed', `${id}: install status`);
    assert.equal(lab.installCollection(collection).status, 'unchanged', `${id}: reinstall status`);

    const scenarioDefinition = collection.scenarios[0];
    const preset = resolvePreset(scenarioDefinition.presetRef, artifacts);
    assert.ok(preset, `${id}: preset ${scenarioDefinition.presetRef} exists`);
    assert.deepEqual(preset.missing, [], `${id}: preset requirements`);
    const variables = Object.fromEntries(collection.variables.map((item) => [item.id, item.default]));
    const steps = collectionSteps(scenarioDefinition.presetRef, variables);
    const { environment } = await cmd('environment', {
      environment: { name: preset.definition.name, actors: preset.definition.actors },
    });
    const first = preset.deployments[0];
    const { scenario } = await cmd('scenario', {
      environmentId: environment.id,
      reviewedEnvironment: environment,
      deployments: preset.deployments,
      installations: preset.definition.installations,
      artifactId: first.artifactId,
      deployer: first.deployer,
      constructorArgs: first.constructorArgs,
      scenario: {
        name: preset.definition.name,
        steps,
        metadata: {
          collectionId: collection.id,
          collectionVersion: collection.collectionVersion,
          variables,
        },
      },
    });
    prepared.push({ collection, scenario });
    console.log('Prepared', id, scenario.id, steps.length, 'steps');
    if (!live) continue;

    const { run } = await cmd('replay', { id: scenario.id, version: scenario.version, all: true });
    verifyEntries(id, run);
    liveRun = run;
    console.log('Passed', id, run.entries.length, 'steps', run.cleanup);
  }
  if (!live) console.log('Verified collection installation and scenario preparation for', runIds.length, 'packages');

  // Upgrade and roll back one package without changing the saved scenario or
  // historical run, then confirm uninstall stays blocked while they depend on it.
  const first = prepared[0];
  const scenarioBefore = JSON.stringify(
    lab.snapshot().scenarios.find((item) => item.id === first.scenario.id),
  );
  const runBefore = liveRun ? JSON.stringify(lab.report(liveRun.id)) : undefined;
  const upgraded = {
    ...first.collection,
    collectionVersion: '1.1.0',
    description: first.collection.description + ' (smoke upgrade)',
  };
  assert.equal(lab.installCollection(upgraded).status, 'needs-choice');
  assert.equal(lab.installCollection(upgraded, { replace: true }).status, 'updated');
  assert.equal(
    JSON.stringify(lab.snapshot().scenarios.find((item) => item.id === first.scenario.id)),
    scenarioBefore,
  );
  if (liveRun) assert.equal(JSON.stringify(lab.report(liveRun.id)), runBefore);
  const rolled = lab.rollbackCollection(first.collection.id);
  assert.equal(rolled.collection?.collectionVersion, first.collection.collectionVersion);
  assert.equal(
    JSON.stringify(lab.snapshot().scenarios.find((item) => item.id === first.scenario.id)),
    scenarioBefore,
  );
  if (liveRun) assert.equal(JSON.stringify(lab.report(liveRun.id)), runBefore);
  assert.throws(
    () => lab.removeCollection(first.collection.id),
    /still depends on this collection|preserve old runs/i,
  );
  console.log('Verified upgrade, rollback and dependency-safe uninstall for', first.collection.id);
} finally {
  await lab.close();
  service.close();
  rmSync(dir, { recursive: true, force: true });
}
