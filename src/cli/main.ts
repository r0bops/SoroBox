#!/usr/bin/env node
import { resolve } from 'node:path';
import { runCheckpoint1 } from '../core/checkpoint1.js';
import { dockerOutput } from '../core/docker.js';
import { LiveDashboard } from './live-dashboard.js';

async function cleanup(): Promise<void> {
  const containers = await dockerOutput([
    'ps',
    '-aq',
    '--filter',
    'label=sorobox.checkpoint=1',
    '--filter',
    'label=sorobox.managed=true',
    '--no-trunc',
  ]);
  if (containers) {
    await dockerOutput(['rm', '-f', ...containers.split(/\s+/).filter(Boolean)]);
    console.log(`cleanup: removed containers ${containers.split(/\s+/).filter(Boolean).join(', ')}`);
  }
  const networks = await dockerOutput([
    'network',
    'ls',
    '-q',
    '--filter',
    'label=sorobox.checkpoint=1',
    '--filter',
    'label=sorobox.managed=true',
    '--no-trunc',
  ]);
  for (const network of networks.split(/\s+/).filter(Boolean)) {
    try {
      await dockerOutput(['network', 'rm', network]);
      console.log(`cleanup: removed network ${network}`);
    } catch (error) {
      process.exitCode = 1;
      console.error(`cleanup: could not remove network ${network}`);
    }
  }
  if (!containers && !networks) console.log('cleanup: no SoroBox Checkpoint 1 resources found');
}

function artifactPaths(): { reportPath: string; summaryPath: string } {
  const artifactDir = resolve(process.cwd(), 'artifacts', 'checkpoint1');
  return {
    reportPath: resolve(artifactDir, 'report.json'),
    summaryPath: resolve(artifactDir, 'summary.md'),
  };
}

async function main(): Promise<void> {
  const command = process.argv[2] ?? 'checkpoint1';
  if (command === 'checkpoint1') {
    const report = await runCheckpoint1();
    console.log(`\nCheckpoint 1 disposition: ${report.disposition.toUpperCase()}`);
    if (report.disposition !== 'pass') process.exitCode = 1;
    return;
  }
  if (command === 'checkpoint1:live' || command === 'live') {
    const plain = process.argv.includes('--plain') || !process.stdout.isTTY;
    const dashboard = new LiveDashboard({ plain });
    const paths = artifactPaths();
    dashboard.start();
    try {
      const report = await runCheckpoint1({ onEvent: (event) => dashboard.handle(event) });
      dashboard.finish(report, paths);
      if (report.disposition !== 'pass') process.exitCode = 1;
    } catch (error) {
      dashboard.fail(error as Error, paths);
      process.exitCode = 1;
    }
    return;
  }
  if (command === 'cleanup') {
    await cleanup();
    return;
  }
  console.error(`unknown command ${command}`);
  console.error('usage: node dist/cli/main.js [checkpoint1|checkpoint1:live|cleanup]');
  process.exitCode = 2;
}

main().catch((error: Error) => {
  console.error(`\nCHECKPOINT FAILED: ${error.message}`);
  process.exitCode = 1;
});
