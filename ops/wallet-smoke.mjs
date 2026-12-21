import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { checkWalletReplay } from './fixtures/wallet-replay.mjs';
import { Lab } from '../dist/core/lab.js';
import { PlaygroundService } from '../dist/core/playground-service.js';
import { loadExamples } from '../dist/core/example-loader.js';
import { walletScenario } from '../dist/core/wallet-scenarios.js';

const dataDir = mkdtempSync(join(tmpdir(), 'sorobox-wallet-'));
const service = new PlaygroundService({ dataDir });
const lab = new Lab(service.store, undefined, false);
const cmd = (action, data = {}) => lab.command({ action, requestId: randomUUID(), ...data });
try {
  for (const kind of ['07d', '07e']) {
    const plan = walletScenario(kind);
    await loadExamples(service, plan.digests);
    await checkWalletReplay(cmd, kind, plan);
    console.log(
      kind,
      'host rejected missing and invalid credentials, then transferred 20 units and verified both balances.',
    );
  }
} finally {
  await lab.close();
  service.close();
  rmSync(dataDir, { recursive: true, force: true });
}
