import { PROJECT_LIMIT, validFileName, type ProjectAttachment } from '../src/core/project-file';

// Keep filesystem concerns here. A desktop adapter can map the same opaque
// file IDs to managed copies. User-provided names never act as file paths.
export type SavedFile = { id: string; name: string; added: number; content: Blob };
interface FileStore {
  checkCapacity(bytes: number): Promise<void>;
  list(scope: string): Promise<SavedFile[]>;
  add(scope: string, files: SavedFile[]): Promise<void>;
  remove(scope: string, id: string): Promise<void>;
  rename(scope: string, id: string, name: string): Promise<void>;
}

// File slices can still refer to the original path. Materialize the bytes
// in bounded reads before starting the atomic IndexedDB write.
export async function copyFile(file: File): Promise<Blob> {
  const chunks: Blob[] = [];
  const chunkSize = 4 * 1024 * 1024;
  for (let offset = 0; offset < file.size; offset += chunkSize) {
    chunks.push(new Blob([await file.slice(offset, offset + chunkSize).arrayBuffer()]));
  }
  return new Blob(chunks, { type: 'application/octet-stream' });
}

let opening: Promise<IDBDatabase> | undefined;
function database() {
  return (opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('sorobox.files', 1);
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore('files', { keyPath: ['scope', 'id'] });
      store.createIndex('byProject', 'scope');
    };
    request.onsuccess = () => {
      request.result.onversionchange = () => {
        request.result.close();
        opening = undefined;
      };
      resolve(request.result);
    };
    request.onerror = () => {
      opening = undefined;
      reject(Error('Local file storage is unavailable in this browser.'));
    };
  }));
}

async function transaction<T>(mode: IDBTransactionMode, start: (store: IDBObjectStore) => () => T) {
  const db = await database();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction('files', mode);
    tx.onabort = () =>
      reject(
        Error(
          tx.error?.name === 'QuotaExceededError'
            ? 'Device storage is full. Free up space and retry.'
            : 'Could not access these files. Refresh and try again.',
        ),
      );
    try {
      const result = start(tx.objectStore('files'));
      tx.oncomplete = () => resolve(result());
    } catch (error) {
      tx.abort();
      reject(error);
    }
  });
}

export const fileStore: FileStore = {
  async checkCapacity(bytes) {
    await transaction('readwrite', () => () => {});
    const space = await navigator.storage?.estimate?.();
    if (space?.quota !== undefined && space.usage !== undefined && bytes > space.quota - space.usage)
      throw Error('Free up browser storage before saving project files.');
  },
  list(scope) {
    return transaction('readonly', (store) => {
      const request = store.index('byProject').getAll(scope);
      return () => request.result as SavedFile[];
    });
  },
  add(scope, files) {
    return transaction('readwrite', (store) => {
      for (const file of files) {
        if (!validFileName(file.name)) throw Error('Choose files with valid names, without paths.');
        store.add({ ...file, scope });
      }
      return () => {};
    });
  },
  remove(scope, id) {
    return transaction('readwrite', (store) => {
      store.delete([scope, id]);
      return () => {};
    });
  },
  rename(scope, id, name) {
    return transaction('readwrite', (store) => {
      if (!validFileName(name)) throw Error('Enter a filename without a path.');
      const request = store.get([scope, id]);
      request.onsuccess = () => {
        if (!request.result) store.transaction.abort();
        else store.put({ ...request.result, name });
      };
      return () => {};
    });
  },
};

async function digest(content: Blob) {
  const hash = await crypto.subtle.digest('SHA-256', await content.arrayBuffer());
  return Array.from(new Uint8Array(hash), (value) => value.toString(16).padStart(2, '0')).join('');
}

function base64Data(content: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = () => reject(Error('Failed to read a local file.'));
    reader.readAsDataURL(content);
  });
}

export async function packFiles(scope: string): Promise<ProjectAttachment[]> {
  const files = await fileStore.list(scope);
  if (files.length > 500 || files.reduce((n, f) => n + Math.ceil(f.content.size / 3) * 4, 0) > PROJECT_LIMIT)
    throw Error(
      'Files exceed the backup limit of 500 files or 32 MiB. Download them separately or exclude them.',
    );
  const packed: ProjectAttachment[] = [];
  for (const { name, added, content } of files)
    packed.push({ name, added, sha256: await digest(content), base64: await base64Data(content) });
  return packed;
}

export async function unpackFiles(files: ProjectAttachment[]): Promise<SavedFile[]> {
  const result: SavedFile[] = [];
  for (const { name, added, sha256, base64 } of files) {
    const bytes = atob(base64);
    const data = new Uint8Array(bytes.length);
    for (let i = 0; i < data.length; i++) data[i] = bytes.charCodeAt(i);
    const content = new Blob([data]);
    if ((await digest(content)) !== sha256) throw Error('Damaged file in project backup — ' + name);
    result.push({ id: crypto.randomUUID(), name, added, content });
  }
  return result;
}
