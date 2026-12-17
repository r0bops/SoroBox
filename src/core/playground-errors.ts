import type { PlaygroundApiError } from './playground-types.js';

export class PlaygroundError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
    message: string,
    readonly recovery: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'PlaygroundError';
  }

  toBody(): PlaygroundApiError {
    return {
      error: {
        code: this.code,
        message: this.message,
        recovery: this.recovery,
        ...(this.details ? { details: this.details } : {}),
      },
    };
  }
}
