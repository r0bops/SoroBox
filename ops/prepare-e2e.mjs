// Only reset Playwright's private database after recovering interrupted runs.
import { globSync, rmSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Lab } from '../dist/core/lab.js';
import { PlaygroundStore } from '../dist/core/playground-store.js';

const dir = '.cache/playground-e2e';
for (const sessions of globSync([dir + '/sessions.sqlite', dir + '/projects/*/sessions.sqlite'])) {
  const artifacts = new PlaygroundStore(dirname(sessions));
  try {
    await new Lab(artifacts).close();
  } finally {
    artifacts.close();
  }
  const db = new DatabaseSync(sessions, { readOnly: true });
  const pending = db.prepare('SELECT id FROM runs WHERE owner IS NOT NULL').all();
  db.close();
  if (pending.length)
    throw new Error('Playwright workers still active or awaiting cleanup. Retaining recovery data.');
}
for (const path of [dir, dir + '-tmp']) rmSync(path, { recursive: true, force: true });
