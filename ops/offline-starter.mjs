// Build explicitly with --capture. The default verifies the distributed file
// in a fresh project using only the recorded relay inputs.
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { Lab } from '../dist/core/lab.js';
import { PlaygroundService } from '../dist/core/playground-service.js';
import { restoreScenarioData } from '../dist/core/projects.js';
import { parseFixture, sealFixture } from '../dist/core/fixture.js';

const capture = process.argv.includes('--capture');
const output = 'web/public/offline-deposits.sorobox.json';
const file = JSON.parse(await readFile(capture ? 'fixtures/suites/deposits.sorobox.json' : output, 'utf8'));
const dataDir = await mkdtemp(join(tmpdir(), 'sorobox-starter-'));
const service = new PlaygroundService({ dataDir });
const lab = new Lab(service.store, undefined, false);
try {
  await restoreScenarioData(file.playground, service, lab);
  for (const fixture of file.playground.fixtures ?? []) lab.saveFixture(parseFixture(fixture));
  let { job } = lab.startSuiteJob({
    suiteId: 'deposits', source: capture ? 'capture' : 'offline', requestId: randomUUID(),
  });
  const deadline = Date.now() + 240000;
  while (['queued', 'running'].includes(job.status) && Date.now() < deadline) {
    await wait(500);
    ({ job } = await lab.command({ action: 'jobStatus', requestId: randomUUID(), jobId: job.id }));
  }
  assert.equal(job.status, 'passed', JSON.stringify(job.cases.map(c => [c.key, c.state, c.error])));
  assert.equal(job.counts.passed, 5);
  assert.equal(Object.keys(job.fixtures).length, 5);
  if (capture) {
    // The worker uses the header and ledger time. Exclude unrelated public
    // transaction metadata from the distributed recordings and seal again.
    file.playground.fixtures = lab.exportFixtures().map(({contentHash, ...body}) => {
      for (const { result } of body.observations) {
        if (result) delete result.metadataXdr;
        for (const row of result?.ledgers ?? []) delete row.metadataXdr;
      }
      return sealFixture(body);
    });
    file.savedAt = new Date().toISOString();
    file.name = 'Offline deposit checks';
    await writeFile(output, JSON.stringify(file, null, 2) + '\n');
  }
  console.log(job.source, job.counts);
} finally {
  await lab.close();
  service.close();
  await rm(dataDir, {recursive: true, force: true});
}
