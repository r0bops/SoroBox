import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

export const FIXTURE_PATHS = {
  statebox: 'artifacts/checkpoint1/sorobox_statebox.wasm',
  protocol31: 'artifacts/checkpoint1/sorobox_statebox_protocol31.wasm',
  protocol28: 'artifacts/checkpoint1/sorobox_statebox_protocol28.wasm',
  isAbove: 'artifacts/playground/is_above.wasm',
  playgroundEdge: 'artifacts/playground/playground_edge.wasm',
} as const;

export function ensureFixtures(): void {
  const missing = Object.values(FIXTURE_PATHS).some(
    (path) => !existsSync(resolve(process.cwd(), path)),
  );
  if (!missing) return;
  execFileSync('bash', ['ops/setup-fixture.sh'], {
    cwd: process.cwd(),
    stdio: 'inherit',
  });
}

export function fixtureBytes(path: string): Buffer {
  return readFileSync(resolve(process.cwd(), path));
}

export function makeTempDir(prefix: string): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

export function removeTempDir(path: string): void {
  rmSync(path, { recursive: true, force: true });
}

function readUleb(bytes: Buffer, offset: number): { value: number; next: number } {
  let value = 0;
  let shift = 0;
  let position = offset;
  for (;;) {
    if (position >= bytes.length) throw new Error('Truncated WASM section');
    const byte = bytes[position++]!;
    value |= (byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) return { value: value >>> 0, next: position };
    shift += 7;
    if (shift > 35) throw new Error('Invalid WASM length');
  }
}

function encodeUleb(value: number): Buffer {
  const bytes: number[] = [];
  let remaining = value >>> 0;
  do {
    let byte = remaining & 0x7f;
    remaining >>>= 7;
    if (remaining) byte |= 0x80;
    bytes.push(byte);
  } while (remaining);
  return Buffer.from(bytes);
}

export function stripCustomSection(wasm: Buffer, name: string): Buffer {
  const parts: Buffer[] = [wasm.subarray(0, 8)];
  let offset = 8;
  while (offset < wasm.length) {
    const id = wasm[offset++]!;
    const size = readUleb(wasm, offset);
    const payloadStart = size.next;
    const payloadEnd = payloadStart + size.value;
    if (payloadEnd > wasm.length) throw new Error('Truncated WASM section payload');
    let drop = false;
    if (id === 0) {
      const nameLength = readUleb(wasm, payloadStart);
      const customName = wasm
        .subarray(nameLength.next, nameLength.next + nameLength.value)
        .toString('utf8');
      if (customName === name) drop = true;
    }
    if (!drop) {
      const payload = wasm.subarray(payloadStart, payloadEnd);
      parts.push(Buffer.from([id]), encodeUleb(payload.length), payload);
    }
    offset = payloadEnd;
  }
  return Buffer.concat(parts);
}

// Damage the first function body while preserving both custom sections.
export function brokenCode(original: Buffer) {
  const bytes = Buffer.from(original);
  for (let i = 8; i < bytes.length;) {
    const section = bytes[i++];
    const size = readUleb(bytes,i);
    if (section === 10) {
      const count = readUleb(bytes,size.next);
      const body = readUleb(bytes,count.next);
      bytes[body.next + body.value - 1] = 0;
      return bytes;
    }
    i = size.next + size.value;
  }
  throw Error('Missing code section');
}
