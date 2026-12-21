import { createHash, randomUUID } from 'node:crypto';
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  rmdirSync,
  unlinkSync,
  realpathSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { check } from './lab-values.js';

export const BACKUP_SCHEMA_VERSION = 1 as const;
export const BACKUP_LIMITS = {
  files: 5000,
  fileBytes: 64 * 1024 * 1024,
  totalBytes: 512 * 1024 * 1024,
} as const;

export interface BackupFileEntry {
  path: string;
  bytes: number;
  sha256: string;
  sqliteBackup: boolean;
}

export interface BackupManifest {
  format: 'sorobox-backup';
  version: typeof BACKUP_SCHEMA_VERSION;
  createdAt: string;
  source: string;
  sourceId?: string;
  toolVersion: string;
  files: BackupFileEntry[];
  totalBytes: number;
  notes: string[];
}

function sha256(value: Buffer | string) {
  return createHash('sha256').update(value).digest('hex');
}

function safeRelative(path: string): string {
  check(
    typeof path === 'string' &&
      path.length > 0 &&
      path.length <= 512 &&
      !path.startsWith('/') &&
      !path.includes('\\') &&
      !path.split('/').includes('..') &&
      !/[\/\\]\x00|\x00/.test(path) &&
      !path.startsWith('.'),
    'Backup contains an unsafe path.',
    'INVALID_BACKUP',
  );
  return path;
}

function listFiles(root: string, base = ''): string[] {
  const out: string[] = [];
  const directory = join(root, base);
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const rel = base ? `${base}/${entry.name}` : entry.name;
    // Worker scratch directories, process locks and SQLite sidecars belong
    // to the old process. VACUUM INTO already captures committed WAL state.
    if (entry.name === 'runs' || entry.name === 'backend.lock' ||
        /\.(sqlite|db)-(wal|shm|journal)$/i.test(entry.name)) continue;
    const stat = lstatSync(join(root, rel));
    check(!stat.isSymbolicLink(), 'Backup source contains a symlink.', 'INVALID_BACKUP');
    if (entry.isDirectory()) {
      if (out.length > BACKUP_LIMITS.files) break;
      out.push(...listFiles(root, rel));
    } else if (entry.isFile()) {
      out.push(rel);
    }
    check(out.length <= BACKUP_LIMITS.files, 'Workspace contains too many files to back up safely.');
  }
  return out.sort();
}

function backupSqlite(sourcePath: string, destinationPath: string) {
  mkdirSync(dirname(destinationPath), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(sourcePath, { readOnly: true });
  try {
    const integrity = db.prepare('PRAGMA integrity_check').get() as { integrity_check?: string } | undefined;
    const value = integrity?.integrity_check ?? Object.values(integrity ?? {})[0];
    check(
      String(value).toLowerCase() === 'ok',
      `SQLite integrity check failed for ${basename(sourcePath)}.`,
      'CORRUPT_BACKUP',
    );
    const target = destinationPath.replace(/'/g, "''");
    db.exec(`VACUUM INTO '${target}'`);
  } finally {
    db.close();
  }
}

let backupSequence = 0;

export function backupWorkspace(dataDir: string, destinationRoot: string, keep = 5): {
  directory: string;
  manifest: BackupManifest;
} {
  check(existsSync(dataDir), 'Workspace data directory does not exist.', 'INVALID_BACKUP');
  check(lstatSync(dataDir).isDirectory(), 'Workspace data path is not a directory.', 'INVALID_BACKUP');
  check(Number.isInteger(keep) && keep >= 1 && keep <= 100, 'Retention must be between 1 and 100 backups.');
  mkdirSync(destinationRoot, { recursive: true, mode: 0o700 });
  const rel = relative(realpathSync(dataDir), realpathSync(destinationRoot));
  check(rel === '..' || rel.startsWith('../'), 'Choose a backup directory outside the workspace.');
  const createdAt = new Date().toISOString();
  const sequence = String(++backupSequence).padStart(4, '0');
  const id =
    'backup-' +
    createdAt.replace(/[:.]/g, '-') +
    '-' +
    sequence +
    '-' +
    randomUUID().slice(0, 4);
  const staging = join(destinationRoot, '.staging-' + id);
  const final = join(destinationRoot, id);
  mkdirSync(staging, { mode: 0o700 });
  try {
    const files: BackupFileEntry[] = [];
    let totalBytes = 0;
    for (const rel of listFiles(dataDir)) {
      const source = join(dataDir, rel);
      const stat = statSync(source);
      check(stat.size <= BACKUP_LIMITS.fileBytes, `File ${rel} exceeds the backup size limit.`);
      const target = join(staging, rel);
      mkdirSync(dirname(target), { recursive: true, mode: 0o700 });
      const isSqlite = /\.(sqlite|db)$/i.test(rel);
      if (isSqlite) backupSqlite(source, target);
      else {
        mkdirSync(dirname(target), { recursive: true, mode: 0o700 });
        cpSync(source, target);
      }
      const bytes = statSync(target).size;
      totalBytes += bytes;
      check(totalBytes <= BACKUP_LIMITS.totalBytes, 'Workspace exceeds the backup size limit.');
      const digest = sha256(readFileSync(target));
      files.push({ path: safeRelative(rel), bytes, sha256: digest, sqliteBackup: isSqlite });
    }
    const manifest: BackupManifest = {
      format: 'sorobox-backup',
      version: BACKUP_SCHEMA_VERSION,
      createdAt,
      source: basename(resolve(dataDir)),
      sourceId: sha256(realpathSync(dataDir)),
      toolVersion: '0.1.0',
      files,
      totalBytes,
      notes: [
        'SQLite databases were copied with VACUUM INTO after PRAGMA integrity_check.',
        'Temporary worker run directories are excluded; persistent projects and checkpoints are included.',
        'Keep backups private: they can contain project data and public test identities.',
      ],
    };
    writeFileSync(join(staging, 'manifest.json'), JSON.stringify(manifest, null, 2), { mode: 0o600 });
    renameSync(staging, final);
    pruneBackups(destinationRoot, keep, manifest.sourceId);
    return { directory: final, manifest };
  } catch (error) {
    rmSync(staging, { recursive: true, force: true });
    throw error;
  }
}

export function validateBackup(backupDirectory: string): BackupManifest {
  const manifestPath = join(backupDirectory, 'manifest.json');
  check(existsSync(manifestPath), 'Backup manifest is missing.', 'INVALID_BACKUP');
  const info = lstatSync(manifestPath);
  check(info.isFile() && info.size <= 8 * 1024 * 1024, 'Invalid backup manifest.', 'INVALID_BACKUP');
  const raw = JSON.parse(readFileSync(manifestPath, 'utf8')) as BackupManifest;
  check(
    raw && raw.format === 'sorobox-backup' && raw.version === BACKUP_SCHEMA_VERSION,
    'Unsupported backup format or version.',
    'INVALID_BACKUP',
  );
  check(Array.isArray(raw.files) && raw.files.length <= BACKUP_LIMITS.files, 'Backup manifest is invalid.');
  let total = 0;
  const seen = new Set<string>();
  for (const file of raw.files) {
    const rel = safeRelative(file.path);
    check(!seen.has(rel), 'Backup contains duplicate file paths.', 'INVALID_BACKUP');
    seen.add(rel);
    let parent = backupDirectory;
    for (const part of rel.split('/').slice(0, -1)) {
      parent = join(parent, part);
      check(lstatSync(parent).isDirectory(), 'Invalid backup subdirectory.', 'INVALID_BACKUP');
    }
    const path = join(backupDirectory, rel);
    check(existsSync(path) && lstatSync(path).isFile(), `Backup file missing: ${rel}`, 'INVALID_BACKUP');
    const stat = statSync(path);
    check(stat.size === file.bytes && stat.size <= BACKUP_LIMITS.fileBytes, `Backup file size mismatch: ${rel}`, 'CORRUPT_BACKUP');
    check(sha256(readFileSync(path)) === file.sha256, `Backup file digest mismatch: ${rel}`, 'CORRUPT_BACKUP');
    if (file.sqliteBackup) {
      const db = new DatabaseSync(path, { readOnly: true });
      try {
        const integrity = db.prepare('PRAGMA integrity_check').get() as Record<string, unknown> | undefined;
        const value = integrity ? Object.values(integrity)[0] : undefined;
        check(String(value).toLowerCase() === 'ok', `Backup SQLite integrity check failed: ${rel}`, 'CORRUPT_BACKUP');
      } finally {
        db.close();
      }
    }
    total += stat.size;
  }
  check(total === raw.totalBytes && total <= BACKUP_LIMITS.totalBytes, 'Backup total size mismatch.', 'INVALID_BACKUP');
  return raw;
}

export function restoreBackup(backupDirectory: string, targetDataDir: string, options: { replace?: boolean } = {}) {
  const manifest = validateBackup(backupDirectory);
  check(!lstatSyncOrNull(targetDataDir) || options.replace === true, 'Target workspace already exists. Choose an empty directory or pass --replace explicitly.', 'CONFLICT');
  const parent = dirname(resolve(targetDataDir));
  mkdirSync(parent, { recursive: true, mode: 0o700 });
  const staging = join(parent, '.restore-' + randomUUID());
  mkdirSync(staging, { mode: 0o700 });
  try {
    for (const file of manifest.files) {
      const target = join(staging, file.path);
      mkdirSync(dirname(target), { recursive: true, mode: 0o700 });
      cpSync(join(backupDirectory, file.path), target);
    }
    const previous = options.replace && existsSync(targetDataDir) ? join(parent, '.replaced-' + randomUUID()) : undefined;
    if (previous) renameSync(targetDataDir, previous);
    try {
      renameSync(staging, targetDataDir);
    } catch (error) {
      if (previous && existsSync(previous) && !existsSync(targetDataDir)) renameSync(previous, targetDataDir);
      throw error;
    }
    if (previous) rmSync(previous, { recursive: true, force: true });
    return { restoredFiles: manifest.files.length, manifest };
  } catch (error) {
    rmSync(staging, { recursive: true, force: true });
    throw error;
  }
}

function lstatSyncOrNull(path: string) {
  try {
    return lstatSync(path);
  } catch {
    return null;
  }
}

export function listBackups(destinationRoot: string) {
  if (!existsSync(destinationRoot)) return [];
  return readdirSync(destinationRoot, { withFileTypes: true })
    .flatMap((entry) => {
      if (!entry.isDirectory() || !/^backup-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z-\d{4,}-[a-f0-9]{4}$/.test(entry.name))
        return [];
      const directory = join(destinationRoot, entry.name);
      try {
        const manifest = validateBackup(directory);
        if (!entry.name.startsWith('backup-' + manifest.createdAt.replace(/[:.]/g, '-') + '-')) return [];
        // Never claim or prune a directory containing unrelated files.
        const expected = new Set(['manifest.json', ...manifest.files.map((file) => file.path)]);
        for (const path of [...expected]) {
          for (let parent = dirname(path); parent !== '.'; parent = dirname(parent)) expected.add(parent);
        }
        const actual = readdirSync(directory, { recursive: true, encoding: 'utf8' });
        if (actual.length !== expected.size || actual.some((path) => !expected.has(path))) return [];
        return [{
          name: entry.name, directory, createdAt: manifest.createdAt, sourceId: manifest.sourceId,
          files: manifest.files.length, totalBytes: manifest.totalBytes,
        }];
      } catch {
        // Leave corrupt or unrecognized directories untouched for manual recovery.
        return [];
      }
    })
    .sort((a, b) => (a.createdAt === b.createdAt ? (a.name < b.name ? 1 : -1) : a.createdAt < b.createdAt ? 1 : -1));
}

export function pruneBackups(destinationRoot: string, keep = 5, sourceId?: string) {
  check(Number.isInteger(keep) && keep >= 1 && keep <= 100, 'Retention must be between 1 and 100 backups.');
  const backups = listBackups(destinationRoot).filter((copy) => !sourceId || copy.sourceId === sourceId);
  const removed: string[] = [];
  for (const backup of backups.slice(keep)) {
    const manifest = validateBackup(backup.directory);
    const directories = new Set<string>();
    for (const file of manifest.files) {
      unlinkSync(join(backup.directory, file.path));
      for (let parent = dirname(file.path); parent !== '.'; parent = dirname(parent)) directories.add(parent);
    }
    for (const path of [...directories].sort((a, b) => b.length - a.length)) rmdirSync(join(backup.directory, path));
    unlinkSync(join(backup.directory, 'manifest.json'));
    rmdirSync(backup.directory);
    removed.push(backup.name);
  }
  return removed;
}

export function backupSummary(backupDirectory: string) {
  const manifest = validateBackup(backupDirectory);
  return {
    directory: relative(process.cwd(), backupDirectory) || '.',
    createdAt: manifest.createdAt,
    version: manifest.version,
    files: manifest.files.length,
    totalBytes: manifest.totalBytes,
    sqliteFiles: manifest.files.filter((file) => file.sqliteBackup).length,
  };
}
