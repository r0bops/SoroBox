#!/usr/bin/env node
import { resolve } from 'node:path';
import { runCheckpoint1 } from '../core/checkpoint1.js';
import { recoverOrphans } from '../core/lab-recovery.js';
import { PlaygroundError } from '../core/playground-errors.js';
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

function structuredError(error: unknown) {
  const err = error as Error & {
    code?: string;
    next?: string;
    recovery?: string;
    data?: Record<string, unknown>;
    info?: Record<string, unknown>;
  };
  const info = err.info ?? err.data ?? {};
  return {
    state: 'error',
    error: {
      code: error instanceof PlaygroundError ? error.code : (err.code ?? 'CLI_ERROR'),
      message: err.message ?? 'Unknown error',
      next:
        error instanceof PlaygroundError
          ? error.recovery
          : err.next ?? (info.next as string | undefined) ?? 'Inspect the diagnostic on stderr and retry.',
      ...(typeof info.step === 'string' ? { step: info.step } : {}),
      ...(typeof info.key === 'string' ? { key: info.key } : {}),
      ...(typeof info.method === 'string' ? { method: info.method } : {}),
    },
  };
}

function parseFlags(args: string[], allowed: string[]): Record<string, string | boolean> {
  const flags: Record<string, string | boolean> = {};
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (!arg.startsWith('--')) throw Error(`Unexpected argument: ${arg}`);
    const name = arg.slice(2);
    if (!allowed.includes(name)) throw Error(`Unknown flag: ${arg}`);
    if (['out', 'from', 'to', 'parent', 'data', 'target', 'keep'].includes(name)) {
      const value = args[++i];
      if (!value) throw Error(`Missing value for --${name}`);
      flags[name] = value;
    } else flags[name] = true;
  }
  return flags;
}

async function runRoadmap(handler: () => Promise<number>, errorExit?: (error: unknown) => number): Promise<void> {
  const { errorPayload, exitCodeForError } = await import('./roadmap.js');
  try {
    process.exitCode = await handler();
  } catch (error) {
    console.log(JSON.stringify(errorPayload(error), null, 2));
    console.error(`SOROBOX FAILED: ${(error as Error).message}`);
    process.exitCode = (errorExit ?? exitCodeForError)(error);
  }
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const command = argv[0] ?? 'checkpoint1';
  if (['help', '--help', '-h'].includes(command)) {
    const { roadmapHelp } = await import('./roadmap.js');
    console.log(roadmapHelp());
    return;
  }
  if (['init', 'build', 'test', 'report', 'bundle'].includes(command)) {
    const roadmap = await import('./roadmap.js');
    await runRoadmap(() =>
      command === 'init'
        ? roadmap.runInitCommand(argv.slice(1))
        : command === 'build'
          ? roadmap.runBuildCommand(argv.slice(1))
          : command === 'test'
            ? roadmap.runTestCommand(argv.slice(1))
            : command === 'report'
              ? roadmap.runReportCommand(argv.slice(1))
              : roadmap.runBundleCommand(argv.slice(1)),
    );
    return;
  }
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
  if (command === 'backup') {
    const sub = argv[1];
    const { backupWorkspace, listBackups, restoreBackup, backupSummary, validateBackup } = await import('../core/backup.js');
    if (!['create', 'list', 'validate', 'restore'].includes(sub ?? ''))
      throw Error('Usage: sorobox backup create --data <workspace> --out <dir> | list --out <dir> | validate <dir> | restore <dir> --target <dir> [--replace]');
    const flagsStart = sub === 'create' || sub === 'list' ? 2 : 3;
    const flags = parseFlags(argv.slice(flagsStart), ['data', 'out', 'target', 'replace', 'keep']);
    if (sub === 'create') {
      const data = String(flags.data ?? 'artifacts/playground');
      const out = String(flags.out ?? 'artifacts/backups');
      const created = backupWorkspace(data, out, flags.keep ? Number(flags.keep) : 5);
      console.log(JSON.stringify(backupSummary(created.directory), null, 2));
      return;
    }
    if (sub === 'list') {
      console.log(JSON.stringify({ backups: listBackups(String(flags.out ?? 'artifacts/backups')) }, null, 2));
      return;
    }
    if (sub === 'validate') {
      const dir = argv[2];
      if (!dir) throw Error('Usage: sorobox backup validate <backup-dir>');
      const manifest = validateBackup(dir);
      console.log(JSON.stringify({ valid: true, createdAt: manifest.createdAt, files: manifest.files.length, totalBytes: manifest.totalBytes }, null, 2));
      return;
    }
    if (sub === 'restore') {
      const dir = argv[2];
      if (!dir || !flags.target) throw Error('Usage: sorobox backup restore <backup-dir> --target <workspace-dir> [--replace]');
      const result = restoreBackup(dir, String(flags.target), { replace: flags.replace === true });
      console.log(JSON.stringify({ restoredFiles: result.restoredFiles, target: flags.target, manifest: { createdAt: result.manifest.createdAt, version: result.manifest.version } }, null, 2));
      return;
    }
    throw Error('Usage: sorobox backup create --data <workspace> --out <dir> | list --out <dir> | validate <dir> | restore <dir> --target <dir> [--replace]');
  }
  if (command === 'testnet' && argv[1] === 'deploy') {
    const { testnetDeploy } = await import('./testnet-deploy.js');
    console.log(JSON.stringify(await testnetDeploy(argv.slice(2)), null, 2));
    return;
  }
  if (command === 'prove') {
    const { prove } = await import('./regression.js');
    console.log(JSON.stringify(await prove(argv.slice(1)), null, 2));
    return;
  }
  if (command === 'run') {
    const path = argv[1];
    if (!path || path.startsWith('--')) throw Error('Usage: sorobox run <scenario-fixture-or-regression.json> [--check] [--offline] [--rebind-signers]');
    const flags = parseFlags(argv.slice(2), ['check', 'offline', 'rebind-signers']);
    const { runScenario } = await import('./run.js');
    try {
      const result = await runScenario(path, flags.check === true, {
        offline: flags.offline === true,
        rebindSigners: flags['rebind-signers'] === true,
      });
      console.log(JSON.stringify(result, null, 2));
      if (
        flags.check !== true &&
        (result.state !== 'passed' || ('cleanup' in result && result.cleanup !== 'Complete'))
      )
        process.exitCode = 1;
    } catch (error) {
      console.log(JSON.stringify(structuredError(error), null, 2));
      console.error(`SOROBOX FAILED: ${(error as Error).message}`);
      process.exitCode = 1;
    }
    return;
  }
  if (command === 'capture') {
    const path = argv[1];
    if (!path || path.startsWith('--')) throw Error('Usage: sorobox capture <scenario.json> --out <fixture.json>');
    const flags = parseFlags(argv.slice(2), ['out', 'parent']);
    const { captureScenario } = await import('./run.js');
    try {
      const result = await captureScenario(path, String(flags.out ?? ''), flags.parent ? String(flags.parent) : undefined);
      console.log(JSON.stringify(result, null, 2));
      if (result.state !== 'passed' || result.cleanup !== 'Complete') process.exitCode = 1;
    } catch (error) {
      console.log(JSON.stringify(structuredError(error), null, 2));
      console.error(`SOROBOX FAILED: ${(error as Error).message}`);
      process.exitCode = 1;
    }
    return;
  }
  if (command === 'fixture') {
    const sub = argv[1];
    const path = argv[2];
    if (!['validate', 'inspect'].includes(sub ?? '') || !path)
      throw Error('Usage: sorobox fixture validate|inspect <fixture.json>');
    const { inspectFixtureFile, runScenario } = await import('./run.js');
    try {
      const result =
        sub === 'validate'
          ? await runScenario(path, true)
          : await inspectFixtureFile(path);
      console.log(JSON.stringify(result, null, 2));
    } catch (error) {
      console.log(JSON.stringify(structuredError(error), null, 2));
      console.error(`SOROBOX FAILED: ${(error as Error).message}`);
      process.exitCode = 1;
    }
    return;
  }
  if (command === 'compare') {
    const roadmap = await import('./roadmap.js');
    await runRoadmap(() => roadmap.runCompareCommand(argv.slice(1)));
    return;
  }
  if (command === 'standalone') {
    const { standalone } = await import('./standalone.js');
    console.log(JSON.stringify(await standalone(argv.slice(1)), null, 2));
    return;
  }
  if (command === 'history' && argv[1] === 'compare-archive') {
    const { readFile, stat } = await import('node:fs/promises');
    const { HISTORY_LIMITS } = await import('../core/history.js');
    const { compareArchive } = await import('../core/history-connected.js');
    const [file, height, contract] = argv.slice(2);
    if (!file || !height || !contract || argv.length !== 5 || (await stat(file)).size > HISTORY_LIMITS.bytes)
      throw Error('Usage: sorobox history compare-archive <reference.json> <ledger> <contract>');
    const report = await compareArchive(JSON.parse(await readFile(file,'utf8')), Number(height), contract);
    console.log(JSON.stringify(report, null, 2));
    if (!report.ok) process.exitCode = 1;
    return;
  }
  if (command === 'history') {
    const sub = argv[1];
    const path = argv[2];
    if (!['validate', 'inspect'].includes(sub ?? '') || !path)
      throw Error('Usage: sorobox history validate|inspect <history.json> [--from n --to n]');
    const flags = parseFlags(argv.slice(3), ['from', 'to']);
    const { historyInspect } = await import('./run.js');
    try {
      const result = await historyInspect(
        path,
        flags.from !== undefined || flags.to !== undefined
          ? {
              fromLedger: Number(flags.from),
              toLedger: Number(flags.to ?? flags.from),
            }
          : undefined,
      );
      console.log(JSON.stringify(result, null, 2));
      if (sub === 'validate' && !result.preflight.ok) process.exitCode = 1;
    } catch (error) {
      console.log(JSON.stringify(structuredError(error), null, 2));
      console.error(`SOROBOX FAILED: ${(error as Error).message}`);
      process.exitCode = 1;
    }
    return;
  }
  console.error(`unknown command ${command}`);
  console.error(
    'usage: node dist/cli/main.js [checkpoint1|checkpoint1:live|cleanup|init|build|test|report|bundle|run <file> [--check] [--offline] [--rebind-signers]|capture <file> --out <fixture>|fixture validate|inspect <file>|compare ...|prove <hash> --wasm <fixed.wasm> --out <file>|testnet deploy --wasm <fixed.wasm> --source-env SOROBOX_TESTNET_SECRET [--fixture <file>] [--submit] [-- <constructor arguments>]|history validate|inspect <file>|backup create|list|validate|restore ...|help]',
  );
  process.exitCode = 2;
}

main().catch((error: Error) => {
  console.error(`\nSOROBOX FAILED: ${error.message}`);
  process.exitCode = 1;
});
