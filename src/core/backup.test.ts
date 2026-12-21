import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  backupWorkspace,
  listBackups,
  restoreBackup,
  validateBackup,
} from './backup.js';

test('workspace backup uses consistent SQLite copies, verifies integrity and restores safely', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'sorobox-backup-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const data = join(root, 'workspace');
  const backups = join(root, 'backups');
  await mkdir(join(data, 'wasm'), { recursive: true });
  const db = new DatabaseSync(join(data, 'playground.sqlite'));
  db.exec('CREATE TABLE items(id TEXT PRIMARY KEY, body TEXT); PRAGMA user_version=2;');
  db.prepare('INSERT INTO items VALUES(?,?)').run('one', 'durable state');
  db.close();
  await writeFile(join(data, 'wasm', 'a.wasm'), Buffer.from('wasm-bytes'));
  await mkdir(join(data, 'runs', 'tmp'), { recursive: true });
  await writeFile(join(data, 'runs', 'tmp', 'ignored.log'), 'transient');

  const created = backupWorkspace(data, backups, 2);
  assert.equal(created.manifest.files.some((f) => f.path === 'playground.sqlite' && f.sqliteBackup), true);
  assert.equal(created.manifest.files.some((f) => f.path.startsWith('runs/')), false);
  const validated = validateBackup(created.directory);
  assert.equal(validated.totalBytes, created.manifest.totalBytes);

  const second = backupWorkspace(data, backups, 2);
  const third = backupWorkspace(data, backups, 2);
  assert.equal(listBackups(backups).length, 2);
  assert.ok(listBackups(backups).some((b) => b.name === third.directory.split('/').pop()));
  assert.ok(!listBackups(backups).some((b) => b.name === created.directory.split('/').pop()));
  assert.ok(listBackups(backups).some((b) => b.name === second.directory.split('/').pop()));

  const target = join(root, 'restored');
  const restored = restoreBackup(third.directory, target);
  assert.equal(restored.restoredFiles, 2);
  const checkDb = new DatabaseSync(join(target, 'playground.sqlite'), { readOnly: true });
  const row = checkDb.prepare('SELECT body FROM items WHERE id=?').get('one') as { body: string };
  assert.equal(row.body, 'durable state');
  checkDb.close();
  assert.equal((await readFile(join(target, 'wasm', 'a.wasm'), 'utf8')), 'wasm-bytes');

  assert.throws(() => restoreBackup(third.directory, target), /already exists/i);
  await writeFile(join(target, 'extra.txt'), 'replace me');
  restoreBackup(third.directory, target, { replace: true });
  await assert.rejects(readFile(join(target, 'extra.txt'), 'utf8'));

  // Corrupt backup bytes are rejected before restore mutates anything.
  await writeFile(join(third.directory, 'wasm', 'a.wasm'), 'tampered');
  assert.throws(() => validateBackup(third.directory), /size mismatch|digest mismatch/i);
  const untouched = join(root, 'still-empty');
  assert.throws(() => restoreBackup(third.directory, untouched), /size mismatch|digest mismatch/i);
});

test('retention leaves unrelated directories, unverified copies and extra user files alone', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'sorobox-retention-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const data = join(root, 'profile');
  const out = join(root, 'copies');
  await mkdir(data);
  await writeFile(join(data, 'item'), 'original');
  const foreign = join(out, 'backup-other');
  await mkdir(foreign, { recursive: true });
  const other = join(root, 'other');
  await mkdir(other);
  const otherCopy = backupWorkspace(other, out, 1).directory;
  const damaged = backupWorkspace(data, out, 1).directory;
  await writeFile(join(damaged, 'item'), 'changed');
  const extra = backupWorkspace(data, out, 1).directory;
  for (const dir of [extra, foreign]) await writeFile(join(dir, 'notes'), 'mine');
  backupWorkspace(data, out, 1);
  assert.equal(listBackups(out).length, 2);
  assert.equal(validateBackup(otherCopy).source, 'other');
  for (const dir of [extra, foreign]) assert.equal(await readFile(join(dir, 'notes'), 'utf8'), 'mine');
  assert.equal(await readFile(join(damaged, 'item'), 'utf8'), 'changed');
});
