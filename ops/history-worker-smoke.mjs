// Two distinct Stellar testnet observations, then execution with offline reads only.
// Pass --recent to rewind a recent height, or two saved SoroBox history JSON files to skip network capture.
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';
import { captureHeight, prepareHeight } from '../dist/core/history-worker.js';
import { captureRecent, recentWindow } from '../dist/core/history-connected.js';
import { sealHistoryDataset } from '../dist/core/history.js';
import { Projects } from '../dist/core/projects.js';
const contract = JSON.parse(await readFile('contracts/reflector-btc-usd.json', 'utf8')).contract;
const sources = process.argv.slice(2);
const records =
  sources.length === 1 && sources[0] === '--recent'
    ? [await captureRecent(contract, [], (await recentWindow()).latest - 2), await captureHeight(contract)]
    : await Promise.all(sources.map(async (file) => JSON.parse(await readFile(file, 'utf8'))));
if (!records.length) {
  records.push(await captureHeight(contract));
  for (let retry = 0; retry < 4; retry++) {
    await wait(5000);
    const next = await captureHeight(contract);
    if (next.ledgers[0].header.sequence > records[0].ledgers[0].header.sequence) {
      records.push(next);
      break;
    }
  }
}
const dataset = sealHistoryDataset({
  network: records[0].network,
  continuity: 'sparse',
  ledgers: records.flatMap((r) => r.ledgers),
});
assert.ok(dataset.ledgers.length >= 2);
const dir = await mkdtemp(join(tmpdir(), 'sorobox-history-execution-'));
const projects = new Projects({ dataDir: dir });
const { lab } = projects.scope();
try {
  const { environment } = await lab.command({
    action: 'environment',
    requestId: randomUUID(),
    environment: { name: 'Recorded heights', actors: [{ name: 'Reader', xlm: '100' }] },
  });
  for (const { header } of dataset.ledgers) {
    const height = prepareHeight(dataset, header.sequence, contract);
    const { run } = await lab.startHeight(height, environment.id);
    assert.equal(run.state, 'active', run.error);
    assert.equal(run.clock.sequence, header.sequence);
    assert.equal(run.clock.timestamp, header.closeTime);
    assert.equal(run.origin.liveSourceReachable, false);
    const { run: observed } = await lab.command({
      action: 'read',
      id: run.id,
      revision: run.revision,
      requestId: randomUUID(),
      deployment: run.deployments[0].id,
      step: { deployment: 'archived', fn: 'decimals', actor: 'Reader', args: [] },
    });
    const entry = observed.entries.at(-1);
    assert.equal(entry.result?.value, '14', entry.error);
    assert.equal(observed.transport.upstreamAttempts, 0);
    assert.equal(observed.transport.misses, 0);
    console.log(
      'Reflector',
      header.sequence,
      header.closeTime,
      'decimals',
      entry.result.value,
      'upstream attempts',
      observed.transport.upstreamAttempts,
    );
    await assert.rejects(
      lab.command({ action: 'reset', id: run.id, requestId: randomUUID(), revision: observed.revision }),
      /original dataset/,
    );
    const { checkpoint } = await lab.command({
      action: 'saveCheckpoint', requestId: randomUUID(), id: run.id, revision: observed.revision,
      name: 'Recorded height ' + header.sequence,
    });
    assert.equal(checkpoint.uncachedReadsReachable, false);
    await lab.command({ action: 'stop', requestId: randomUUID(), id: run.id });
    const { run: resumed } = await lab.command({
      action:'restoreCheckpoint', requestId:randomUUID(), checkpointId:checkpoint.id, name:'Recorded branch',
    });
    assert.equal(resumed.origin.historyHash, dataset.contentHash);
    assert.equal(resumed.capabilities.snapshots.uncachedReadsCanReachLiveSource, false);
    const next = await lab.command({
      action:'read', requestId:randomUUID(), id:resumed.id, revision:resumed.revision,
      deployment:resumed.deployments[0].id,
      step:{deployment:'archived', fn:'decimals', actor:'Reader', args:[]},
    });
    assert.equal(next.run.entries.at(-1).result?.value,'14');
    assert.equal(next.run.transport.upstreamAttempts,0);
    assert.equal(next.run.transport.misses,0);
    await lab.command({ action:'stop', requestId:randomUUID(), id:resumed.id });
    console.log('Frozen history restore verified at', header.sequence);
  }
} finally {
  await projects.close();
  await rm(dir, { recursive: true, force: true });
}
