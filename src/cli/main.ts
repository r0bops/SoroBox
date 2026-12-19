#!/usr/bin/env node
import { resolve } from 'node:path';
import { runCheckpoint1 } from '../core/checkpoint1.js';
import { recoverOrphans } from '../core/lab-recovery.js';
import { LiveDashboard } from './live-dashboard.js';

async function cleanup(): Promise<void> {
  const count = await recoverOrphans(new Set());
  console.log(
    `Removed ${count} abandoned SoroBox worker groups. Active and unverified resources were left alone.`,
  );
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
  if (command === 'run') {
    const [, , , path, flag, ...extra] = process.argv;
    if (!path || (flag !== undefined && flag !== '--check') || extra.length)
      throw Error('Usage: sorobox run <scenario.json> [--check]');
    const { runScenario } = await import('./run.js');
    const result = await runScenario(path, flag === '--check');
    console.log(JSON.stringify(result, null, 2));
    if (flag !== '--check' && (result.state !== 'passed' || result.cleanup !== 'Complete'))
      process.exitCode = 1;
    return;
  }
  if (command === 'cleanup') {
    await cleanup();
    return;
  }
  console.error(`unknown command ${command}`);
  console.error(
    'usage: node dist/cli/main.js [checkpoint1|checkpoint1:live|cleanup|run <scenario.json> [--check]]',
  );
  process.exitCode = 2;
}

main().catch((error: Error) => {
  console.error(`\nSOROBOX FAILED: ${error.message}`);
  process.exitCode = 1;
});
