export class CommandError extends Error {
  constructor(
    message: string,
    readonly command: string,
    readonly exitCode: number | null,
    readonly stdout: string,
    readonly stderr: string,
  ) {
    super(message);
    this.name = 'CommandError';
  }
}

export class RpcError extends Error {
  constructor(
    message: string,
    readonly code: number | undefined,
    readonly data: unknown,
  ) {
    super(message);
    this.name = 'RpcError';
  }
}

export class ArtifactCompatibilityError extends Error {
  constructor(
    message: string,
    readonly requiredProtocol: number,
    readonly backendProtocol: number,
    readonly artifactSha256: string,
  ) {
    super(message);
    this.name = 'ArtifactCompatibilityError';
  }
}

export class WorkerStartupError extends Error {
  constructor(
    message: string,
    readonly workerId: string,
    readonly detail?: unknown,
  ) {
    super(message);
    this.name = 'WorkerStartupError';
  }
}
