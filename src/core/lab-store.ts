import { ownerAlive } from './lab-recovery.js';
import type { DatabaseSync } from 'node:sqlite';
import { privateDatabase } from './private-database.js';
import { join } from 'node:path';
import type { Environment, Scenario, LabRun, Summary } from './lab-types.js';

export class LabStore {
  private db: DatabaseSync;
  constructor(root: string) {
    const path = join(root, 'sessions.sqlite');
    this.db = privateDatabase(path);
    this.db.exec('PRAGMA busy_timeout=5000');
    const version = Number(this.db.prepare('PRAGMA user_version').get()?.user_version);
    if (version === 0)
      this.db.exec(`BEGIN;
 CREATE TABLE configs(id TEXT PRIMARY KEY,kind TEXT NOT NULL,body TEXT NOT NULL);
 CREATE TABLE runs(id TEXT PRIMARY KEY,started TEXT NOT NULL, state TEXT NOT NULL, name TEXT NOT NULL,owner INTEGER,body TEXT NOT NULL);
 PRAGMA user_version=1;
 COMMIT;`);
    else if (version !== 1) throw Error('Unknown playground schema version');
  }
  close() {
    this.db.close();
  }
  configs<T extends Environment | Scenario>(kind: 'environment' | 'scenario'): T[] {
    return this.db
      .prepare('SELECT body FROM configs WHERE kind=? ORDER BY rowid DESC')
      .all(kind)
      .map((row) => JSON.parse(String(row.body)));
  }
  config<T extends Environment | Scenario>(kind: 'environment' | 'scenario', id: string): T | undefined {
    const row = this.db.prepare('SELECT body FROM configs WHERE kind=? AND id=?').get(kind, id);
    return row ? JSON.parse(String(row.body)) : undefined;
  }
  save(kind: 'environment' | 'scenario', data: Environment | Scenario) {
    this.db.prepare('INSERT OR REPLACE INTO configs VALUES(?,?,?)').run(data.id, kind, JSON.stringify(data));
  }
  write(run: LabRun) {
    const owner = run.finished && run.cleanup === 'Complete' ? null : process.pid;
    this.db
      .prepare(
        `INSERT INTO runs VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
 state=excluded.state,owner=excluded.owner,body=excluded.body WHERE runs.owner IS NOT NULL`,
      )
      .run(run.id, run.started, run.state, run.name, owner, JSON.stringify(run));
  }
  read(id: string): LabRun | undefined {
    const row = this.db.prepare('SELECT body FROM runs WHERE id=?').get(id);
    return row ? JSON.parse(String(row.body)) : undefined;
  }
  references(id: string) {
    return !!(
      this.db.prepare("SELECT 1 FROM configs WHERE kind='scenario' AND instr(body,?)>0 LIMIT 1").get(id) ||
      this.db.prepare('SELECT 1 FROM runs WHERE instr(body,?)>0 LIMIT 1').get(id)
    );
  }
  remove(kind: 'run' | 'scenario' | 'environment', id: string) {
    return kind === 'run'
      ? this.db.prepare('DELETE FROM runs WHERE id=? AND owner IS NULL').run(id).changes === 1
      : this.db.prepare('DELETE FROM configs WHERE kind=? AND id=?').run(kind, id).changes === 1;
  }
  tracked() {
    return new Set(
      this.db
        .prepare('SELECT id FROM runs WHERE owner IS NOT NULL')
        .all()
        .map((row) => String(row.id)),
    );
  }
  abandoned(): LabRun[] {
    const rows = this.db.prepare('SELECT owner,body FROM runs WHERE owner IS NOT NULL').all();
    return rows.filter((row) => !ownerAlive(Number(row.owner))).map((row) => JSON.parse(String(row.body)));
  }
  history(): Summary[] {
    return this.db
      .prepare('SELECT id,name,state,started FROM runs ORDER BY started DESC')
      .all() as unknown as Summary[];
  }
}
