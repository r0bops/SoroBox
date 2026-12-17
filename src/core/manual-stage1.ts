import type { ManualInputs, StageRun } from './stage1-types.js';

export function parseInputs(setValue: unknown, addValue: unknown): ManualInputs | undefined {
  const positive = (n: unknown): n is string => typeof n === 'string' && /^[1-9]\d{0,19}$/.test(n);
  if (positive(setValue) && positive(addValue) && BigInt(setValue) + BigInt(addValue) < 2n ** 64n)
    return { setValue, addValue };
}

export class ManualStop extends Error {}

// The checkpoint keeps ownership of its live workers and releases them in finally.
// A request can only release the specific pause that the browser actually saw.
export class ManualSession {
  private release?: (stop?: ManualStop) => void;
  constructor(
    private readonly run: StageRun,
    readonly inputs: ManualInputs,
    private readonly pauseMs = 15 * 60_000,
  ) {}

  wait(index: number): Promise<void> {
    this.run.nextPhase = index;
    this.run.expiresAt = new Date(Date.now() + this.pauseMs).toISOString();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => this.release?.(new ManualStop('The manual run expired after inactivity.')),
        this.pauseMs,
      );
      this.release = (stop) => {
        clearTimeout(timer);
        delete this.run.nextPhase;
        delete this.run.expiresAt;
        this.release = undefined;
        if (stop) {
          this.run.message = 'Stopping and cleaning up…';
          reject(stop);
        } else {
          this.run.phase = index;
          resolve();
        }
      };
    });
  }

  respond(id: unknown, phase: unknown, stop: boolean) {
    if (!this.release || !this.run.runId || id !== this.run.runId || phase !== String(this.run.nextPhase))
      return false;
    this.release(stop ? new ManualStop('You stopped this manual run.') : undefined);
    return true;
  }
}
