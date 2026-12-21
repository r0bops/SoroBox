import { readFile, stat } from 'node:fs/promises';
import { checkStandalone } from '../backends/standalone/check.js';

export async function standalone(args: string[]) {
  const [file, fn, ...values] = args;
  const apply = values.at(-1) === '--apply';
  if (apply) values.pop();
  if (!file || !fn || !/^[a-zA-Z0-9_]{1,32}$/.test(fn) || values.length > 32)
    throw Error('Usage: sorobox standalone <contract.wasm> <function> [i32:N|xdr:BASE64 ...] [--apply]');
  if ((await stat(file)).size > 2 * 1024 * 1024) throw Error('Standalone WASM exceeds 2 MiB.');
  const wasm = await readFile(file);
  return checkStandalone(wasm, fn, values, apply);
}
