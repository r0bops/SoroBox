import { closeSync, constants, fchmodSync, fstatSync, lstatSync, openSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

// Never follow an existing link or adjust permissions on a shared inode.
export function privateDatabase(path: string): DatabaseSync {
  const prior = lstatSync(path, { throwIfNoEntry: false });
  if (prior && (!prior.isFile() || prior.nlink !== 1)) throw new Error('Expected a private database file.');
  const fd = openSync(
    path,
    constants.O_RDWR | constants.O_CREAT | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    0o600,
  );
  try {
    const info = fstatSync(fd);
    if (!info.isFile() || info.nlink !== 1) throw new Error('Expected a private database file.');
    if (info.mode & 0o077) fchmodSync(fd, 0o600);
    return new DatabaseSync(path);
  } finally {
    closeSync(fd);
  }
}
