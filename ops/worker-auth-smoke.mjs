import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { Lab } from '../dist/core/lab.js';
import { PlaygroundService } from '../dist/core/playground-service.js';

const dataDir = mkdtempSync(join(tmpdir(), 'sorobox-worker-auth-'));
const service = new PlaygroundService({ dataDir });
const lab = new Lab(service.store, undefined, false);
const cmd = (action, data = {}) => lab.command({ action, requestId: randomUUID(), ...data });
const alice = { actorRef: 'Alice' },
  bob = { actorRef: 'Bob' };
const amount = (n) => ({ type: 'i128', value: String(n) });
const denied = { expectFailure: true, expectError: { domain: 'authorization' } };
const policy = {
  sourceWeight: 1,
  threshold: 3,
  cosigners: [
    { name: 'Operator', weight: 1 },
    { name: 'Reviewer', weight: 2 },
  ],
};
try {
  const { artifact } = await service.saveArtifact(
    readFileSync('contracts/wasm/sorobox_balances.wasm'),
    'balances.wasm',
  );
  for (const weighted of [true, false]) {
    const { environment } = await cmd('environment', {
      environment: {
        name: weighted ? 'Weighted' : 'Credentials',
        signed: true,
        ...(weighted ? { signerPolicy: policy } : {}),
        actors: [
          { name: 'Alice', xlm: '50' },
          { name: 'Bob', xlm: '50' },
        ],
      },
    });
    let { run } = await cmd('start', {
      artifactId: artifact.id,
      environmentId: environment.id,
      deployer: 'Alice',
    });
    const act = async (action, params = {}) => {
      const result = await cmd(action, {
        id: run.id,
        revision: run.revision,
        deployment: run.deployment?.id,
        ...params,
      });
      run = result.run;
      assert(!run.error, run.error);
      return result;
    };
    assert.equal(run.state, 'ready', run.error);
    const simulate = async (step, apply = false) => {
      const { preview } = await act('simulate', { step });
      const entry = run.entries.at(-1);
      if (step.expectFailure) {
        assert(entry.rejected && !entry.error, JSON.stringify(entry));
        return entry;
      }
      assert(preview, JSON.stringify(entry));
      if (apply) await act('apply', { token: preview });
      return entry;
    };
    await act('deploy');
    const init = await simulate({ actor: 'Alice', fn: 'initialize', args: [alice, amount(100)] }, true);
    console.log('Trace', init.evidence.frames);
    assert.equal(init.evidence.trace, 'provided');
    const transfer = { actor: 'Alice', fn: 'transfer', args: [alice, bob, amount(20)] };
    if (weighted) {
      const rejected = await simulate({ ...transfer, signers: ['Operator'], ...denied });
      assert.equal(rejected.evidence.signerWeight.total, 2);
      const allowed = await simulate({ ...transfer, signers: ['Reviewer'] }, true);
      assert.equal(allowed.evidence.signerWeight.total, 3);
    } else {
      await simulate({ ...transfer, actor: 'Bob', ...denied });
      const allowed = await simulate({ ...transfer, actor: 'Bob', authActors: ['Alice'] }, true);
      assert(allowed.simulation.auth > 0);
    }
    await act('read', { step: { actor: 'Bob', fn: 'balance', args: [bob] } });
    assert.deepEqual(run.entries.at(-1).result, amount(20));
    console.log(environment.name, 'admission, rejection and balances passed.');
    await act('stop');
  }
} finally {
  await lab.close();
  service.close();
  rmSync(dataDir, { recursive: true, force: true });
}
