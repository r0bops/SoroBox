import { spawn } from 'node:child_process';
import { CommandError } from './errors.js';

export interface RunOptions {
  input?: string;
  timeoutMs?: number;
  maxOutputBytes?: number;
  env?: NodeJS.ProcessEnv;
  allowFailure?: boolean;
  cwd?: string;
}

export interface RunResult {
  stdout: string;
  stderr: string;
  exitCode: number | null;
}

const DEFAULT_TIMEOUT_MS = 20_000;
const DEFAULT_MAX_OUTPUT = 16 * 1024 * 1024;

/** Run a program without a shell. Arguments are passed as an array. */
export function run(command: string, args: string[], options: RunOptions = {}): Promise<RunResult> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxOutput = options.maxOutputBytes ?? DEFAULT_MAX_OUTPUT;

  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: options.cwd,
      env: options.env ?? process.env,
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';
    let outputBytes = 0;
    let settled = false;
    let timer: NodeJS.Timeout | undefined;

    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      fn();
    };

    timer = setTimeout(() => {
      child.kill('SIGKILL');
      finish(() =>
        reject(
          new CommandError(
            `${command} timed out after ${timeoutMs}ms`,
            [command, ...args].join(' '),
            null,
            stdout,
            stderr,
          ),
        ),
      );
    }, timeoutMs);

    const capture = (chunk: Buffer, stream: 'stdout' | 'stderr') => {
      outputBytes += chunk.byteLength;
      if (outputBytes > maxOutput) {
        child.kill('SIGKILL');
        finish(() =>
          reject(
            new CommandError(
              `${command} exceeded output cap (${maxOutput} bytes)`,
              [command, ...args].join(' '),
              null,
              stdout,
              stderr,
            ),
          ),
        );
        return;
      }
      if (stream === 'stdout') stdout += chunk.toString('utf8');
      else stderr += chunk.toString('utf8');
    };

    child.stdout.on('data', (chunk: Buffer) => capture(chunk, 'stdout'));
    child.stderr.on('data', (chunk: Buffer) => capture(chunk, 'stderr'));
    child.on('error', (error) => finish(() => reject(error)));
    child.on('close', (code) => {
      finish(() => {
        if (code === 0 || options.allowFailure) {
          resolve({ stdout, stderr, exitCode: code });
          return;
        }
        reject(
          new CommandError(
            `${command} exited with ${code}: ${stderr.trim() || stdout.trim()}`,
            [command, ...args].join(' '),
            code,
            stdout,
            stderr,
          ),
        );
      });
    });

    child.stdin.on('error', (error: NodeJS.ErrnoException) => {
      if (settled || error.code === 'EPIPE') return;
      child.kill('SIGKILL');
      finish(() => reject(error));
    });
    if (options.input !== undefined) child.stdin.end(options.input);
    else child.stdin.end();
  });
}

export async function firstLine(command: string, args: string[]): Promise<string> {
  const result = await run(command, args, { timeoutMs: 10_000 });
  return result.stdout.split('\n')[0]?.trim() ?? '';
}
