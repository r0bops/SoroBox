import assert from 'node:assert/strict';
import { importTestnet } from '../dist/core/testnet-import.js';
import { PlaygroundService } from '../dist/core/playground-service.js';
import { Lab } from '../dist/core/lab.js';
import { readFileSync, rmSync, mkdtempSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
const dataDir = mkdtempSync(join(tmpdir(), 'sorobox-import-'));
const service = new PlaygroundService({ dataDir });
const lab = new Lab(service.store);
const cmd = (action, data = {}) => lab.command({ action, requestId: randomUUID(), ...data });
try {
  const capture = JSON.parse(readFileSync('contracts/reflector-btc-usd.json', 'utf8'));
  const address = capture.contract;
  const result = await importTestnet(service, address);
  assert.equal(
    result.digest,
    capture.wasmSha256,
    'Reflector has changed since capture. Review the new code before running.',
  );
  const artifact = service.store.getArtifact(result.artifactId);
  console.log('Verified Reflector', {
    ledger: result.ledger,
    digest: result.digest,
    protocol: artifact.requiredProtocol,
  });
  const { environment } = await cmd('environment', {
    environment: { name: 'Live read', actors: [{ name: 'Alice', xlm: '1' }] },
  });
  const plan = {
    environmentId: environment.id,
    deployments: [
      { alias: 'Oracle', artifactId: artifact.id, testnet: address, deployer: 'Alice', constructorArgs: [] },
    ],
  };
  const { scenario } = await cmd('scenario', {
    ...plan,
    scenario: {
      name: 'Reflector read',
      steps: [
        { id: 'decimals', kind: 'read', actor: 'Alice', deployment: 'Oracle', fn: 'decimals', args: [] },
      ],
    },
  });
  const { run } = await cmd('replay', { id: scenario.id, version: scenario.version, all: true });
  assert.equal(run.state, 'passed', run.error);
  assert.equal(run.cleanup, 'Complete');
  assert.deepEqual(run.entries[0]?.result, { type: 'u32', value: String(capture.decimals) });
  console.log('Private decimals() returned', capture.decimals, 'and cleanup completed.');
} finally {
  await lab.close();
  service.close();
  rmSync(dataDir, { recursive: true, force: true });
}
