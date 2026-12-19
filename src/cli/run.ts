import { randomUUID } from 'node:crypto';
import { mkdtemp, open, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { restoreScenarioData } from '../core/projects.js';
import { Lab } from '../core/lab.js';
import { PlaygroundService } from '../core/playground-service.js';
import { parseProject, PROJECT_LIMIT } from '../core/project-file.js';

// Use the same portable v1 format as the UI. Never attach imported reports,
// use the user's database, or accept an executable command or path from JSON.
async function readScenario(path: string) {
  const source = await open(path, 'r');

  try {
    const info = await source.stat();
    if (!info.isFile() || info.size > PROJECT_LIMIT)
      throw Error('Expected a SoroBox JSON file up to 32 MiB.');
    return await source.readFile('utf8');
  } finally {
    await source.close();
  }
}

export async function runScenario(path: string, validateOnly = false) {
  const project = parseProject(await readScenario(path)).playground;
  if (!project || project.scenarios.length !== 1)
    throw Error('Export exactly one saved scenario with Export scenario JSON.');
  const scenario = project.scenarios[0]!;
  const dir = await mkdtemp(join(tmpdir(), 'sorobox-cli-'));
  try {
    const service = new PlaygroundService({ dataDir: dir });
    try {
      const lab = new Lab(service.store, undefined, false);
      try {
        await restoreScenarioData(project, service, lab);
        if (validateOnly)
          return { state: 'validated', scenario: scenario.name, steps: scenario.steps.length };
        const { run } = await lab.command({
          action: 'replay',
          requestId: randomUUID(),
          id: scenario.id,
          version: scenario.version,
          all: true,
        });
        if (!run) throw Error('Missing scenario report.');
        return {
          scenario: scenario.name,
          state: run.state,
          cleanup: run.cleanup,
          error: run.error,
          steps: run.entries.map(({ step, result, error, skipped, rejected }) => ({
            deployment: step.deployment,
            method: step.fn,
            kind: step.kind,
            result,
            error,
            skipped,
            expectedRejection: rejected,
          })),
        };
      } finally {
        await lab.close();
      }
    } finally {
      service.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
