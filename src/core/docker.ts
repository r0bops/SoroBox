import { run, type RunOptions, type RunResult } from './process.js';

export async function docker(args: string[], options: RunOptions = {}): Promise<RunResult> {
  return run('docker', args, options);
}

export async function dockerOutput(args: string[], options: RunOptions = {}): Promise<string> {
  const result = await docker(args, options);
  return result.stdout.trim();
}

export async function dockerInspectJson(
  kind: 'container' | 'network',
  name: string,
): Promise<Record<string, unknown> | null> {
  const result = await docker([kind, 'inspect', name], { allowFailure: true, timeoutMs: 10_000 });
  if (result.exitCode !== 0) {
    if (/No such (object|container|network)|network [^ ]+ not found/i.test(result.stderr)) return null;
    throw new Error(`Unable to verify Docker ${kind} state.`);
  }
  const parsed = JSON.parse(result.stdout) as Record<string, unknown>[];
  return parsed[0] ?? null;
}

export async function dockerExists(kind: 'container' | 'network', name: string): Promise<boolean> {
  return (await dockerInspectJson(kind, name)) !== null;
}

export async function dockerLogs(name: string, tail = 80): Promise<string> {
  const result = await docker(['logs', '--tail', String(tail), name], {
    allowFailure: true,
    timeoutMs: 15_000,
  });
  return `${result.stdout}${result.stderr}`;
}

export async function dockerImageId(image: string): Promise<string> {
  return dockerOutput(['image', 'inspect', image, '--format', '{{.Id}}'], { timeoutMs: 10_000 });
}

export async function dockerContainerId(name: string): Promise<string> {
  return dockerOutput(['inspect', name, '--format', '{{.Id}}'], { timeoutMs: 10_000 });
}

export async function dockerPorts(name: string): Promise<string> {
  const result = await docker(['port', name], { timeoutMs: 10_000 });
  return result.stdout.trim();
}

export async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}
