import { createHash } from 'node:crypto';
import { open } from 'node:fs/promises';
import { basename } from 'node:path';
import { examplePaths } from './example-catalog.js';
import { PlaygroundError } from './playground-errors.js';
import { PLAYGROUND_MAX_BYTES } from './playground-types.js';
import type { PlaygroundService } from './playground-service.js';

// Accept digests only. Verify the whole selection before persisting any of it.
export async function loadExamples(service: PlaygroundService, digests: unknown) {
  if (
    !Array.isArray(digests) ||
    !digests.length ||
    digests.length > examplePaths.size ||
    !digests.every((digest) => typeof digest === 'string' && examplePaths.has(digest))
  ) {
    throw new PlaygroundError('BAD_REQUEST', 400, 'Unknown example selection.', 'Select a bundled preset.');
  }
  const files = await Promise.all(
    [...new Set<string>(digests)].map(async (digest) => {
      const path = examplePaths.get(digest)!;
      try {
        const file = await open(path, 'r');
        try {
          const stat = await file.stat();
          if (!stat.isFile() || stat.size > PLAYGROUND_MAX_BYTES) throw Error();
          const bytes = await file.readFile();
          if (createHash('sha256').update(bytes).digest('hex') !== digest) throw Error();
          return { bytes, name: basename(path) };
        } finally {
          await file.close();
        }
      } catch {
        const fix = path.startsWith('contracts/')
          ? 'Restore the pinned contracts/wasm files from this checkout.'
          : path.startsWith('artifacts/checkpoint1/')
            ? 'Run npm run setup.'
            : 'Run npm run fixtures:compatibility.';
        throw new PlaygroundError(
          'BAD_REQUEST',
          400,
          'Missing or mismatched example · ' + path + '. ' + fix,
          fix,
        );
      }
    }),
  );
  for (const file of files) await service.saveArtifact(file.bytes, file.name);
}
