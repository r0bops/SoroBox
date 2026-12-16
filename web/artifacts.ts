import { app, create, notify, openPanel, option, panel } from './ui';

import { storageKey } from './storage';

export interface Artifact {
  name: string;
  protocol: number;
  hash: string;
  functions: string[];
}

// Compile for metadata only. No instance is created and no WASM can run.
async function inspect(file: File): Promise<Artifact> {
  if (file.size > 1024 * 1024) throw Error('The artifact exceeds the 1 MiB limit.');
  const bytes = await file.arrayBuffer();
  if (!WebAssembly.validate(bytes)) throw Error('Choose a valid compiled WASM file.');
  const module = await WebAssembly.compile(bytes);
  const [meta] = WebAssembly.Module.customSections(module, 'contractenvmetav0');
  if (!meta || meta.byteLength < 12 || new DataView(meta).getUint32(0) !== 0)
    throw Error('Missing Soroban interface version metadata.');
  const protocol = new DataView(meta).getUint32(4);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const hash = [...new Uint8Array(digest)].map((n) => n.toString(16).padStart(2, '0')).join('');
  const functions = WebAssembly.Module.exports(module)
    .filter((e) => e.kind === 'function')
    .map((e) => e.name);
  return { name: file.name, hash, protocol, functions };
}

const libraryKey = storageKey('metadata');
export function library(): Artifact[] {
  return JSON.parse(localStorage.getItem(libraryKey) || '[]');
}

export function details(item: Artifact, save?: () => void, deploy?: () => void) {
  const compatible = item.protocol <= 25;
  openPanel(compatible ? 'Compatible' : 'Upload rejected', item.name + ' · Protocol ' + item.protocol);
  panel.append(
    create('h3', 'SHA-256'),
    create('code', item.hash),
    create('h3', 'Exported functions'),
    create('code', item.functions.join(', ') || 'None'),
  );
  if (!compatible)
    panel.append(
      create('p', 'The local backend supports Protocol 25. Rebuild for Protocol 25 before deploying.'),
    );
  else if (save) {
    panel.append(create('p', 'Only metadata is saved in this browser. No code is executed or deployed.'));
    option('Save to Contracts', () => {
      try {
        localStorage.setItem(
          libraryKey,
          JSON.stringify([item, ...library().filter((a) => a.hash !== item.hash)]),
        );
        save();
      } catch {
        notify('Browser storage is full. Metadata could not be saved.');
      }
    });
  }
  if (compatible && deploy) option('Deploy to environment', deploy);
  if (save) option('Choose another file', () => chooseFile(save));
}

export async function readFile(file: File, save: () => void) {
  try {
    details(await inspect(file), save);
  } catch (error) {
    openPanel('Upload rejected', (error as Error).message);
  }
}

export function chooseFile(save: () => void) {
  const picker = create('input');
  picker.type = 'file';
  picker.accept = '.wasm';
  picker.onchange = () => {
    if (picker.files?.length) void readFile(picker.files[0], save);
  };
  picker.click();
}

export function enableDrop(save: () => void) {
  app.ondragover = (event) => event.preventDefault();
  app.ondrop = (event) => {
    event.preventDefault();
    const file = event.dataTransfer?.files[0];
    if (file) void readFile(file, save);
  };
}
