import { reattachLegacyWasm } from './playground';
import { create, notify, openPanel, option, panel } from './ui';
import { pickWasmFile, enableWasmDrop } from './wasm-file';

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

export function removeLegacy(hash: string) {
  try {
    localStorage.setItem(
      libraryKey,
      JSON.stringify(library().filter((item) => item.hash !== hash)),
    );
  } catch {
    notify('Browser metadata could not be updated.');
  }
}

export function details(item: Artifact, save?: () => void) {
  const compatible = item.protocol <= 25;
  openPanel(
    item.name,
    'Legacy browser metadata · Interface not verified by the playground',
  );
  panel.append(
    create(
      'p',
      'This older record stores only basic metadata in this browser. Reattach the compiled WASM to verify its digest and save its full Soroban interface.',
    ),
  );
  panel.append(create('h3', 'SHA-256'), create('code', item.hash));
  panel.append(create('h3', 'Exported function names (legacy metadata)'), create('code', item.functions.join(', ') || 'None'));
  if (!compatible)
    panel.append(
      create('p', 'The local playground supports Protocol 25. Rebuild for Protocol 25 before saving a verified interface.'),
    );
  option(
    'Reattach WASM',
    () => {
      reattachLegacyWasm(
        { name: item.name, hash: item.hash, protocol: item.protocol },
        () => removeLegacy(item.hash),
      );
    },
    'Verify digest and save the full interface',
  );
  if (save && compatible) {
    option('Save metadata only to Contracts', () => {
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
  pickWasmFile((file) => {
    void readFile(file, save);
  });
}

export function enableDrop(save: () => void) {
  enableWasmDrop((file) => {
    void readFile(file, save);
  });
}
