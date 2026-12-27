import { CommandError, RpcError, WorkerStartupError } from './errors.js';

// Only local validation messages belong here. RPC bodies, subprocess output
// and untrusted diagnostic logs must never become API error messages.
export class RegressionError extends Error {}

export function rpcFailure(error: unknown, offline: boolean) {
  const rpc = offline ? 'Private worker RPC' : 'RPC';
  if (error instanceof RpcError) {
    const http = error.message.match(/^public RPC HTTP (\d{3})$/)?.[1];
    const status = http ? ' HTTP ' + http : Number.isInteger(error.code) ? ' code ' + error.code : '';
    return (
      rpc +
      status +
      ' failed. ' +
      (offline
        ? 'Check worker logs and the recorded reads.'
        : 'Check testnet availability and the private worker logs.')
    );
  }
  if (error instanceof Error) {
    const code = (error.cause as NodeJS.ErrnoException | undefined)?.code;
    const reason =
      code && /^(UND_ERR_CONNECT_TIMEOUT|ETIMEDOUT|ECONNREFUSED|ENOTFOUND|ECONNRESET)$/.test(code)
        ? ' (' + code + ')'
        : '';
    if (reason || error.name === 'TimeoutError' || error.message === 'fetch failed')
      return (
        rpc +
        (error.name === 'TimeoutError' ? ' timed out' : ' connection failed') +
        reason +
        (offline ? '. Check the worker and retry.' : '. Check testnet connectivity and retry.')
      );
  }
}

export function regressionMessage(error: unknown, offline: boolean): string {
  if (error instanceof RegressionError) return error.message;
  if (error instanceof WorkerStartupError || error instanceof CommandError)
    return 'Private worker could not start or run. Check docker info and run npm run setup.';
  const rpc = rpcFailure(error, offline);
  if (rpc) return rpc;
  if (error instanceof Error && error.name === 'CompileError')
    return 'Invalid WASM. Rebuild the candidate for the supported Soroban protocol.';
  return offline
    ? 'Could not validate the recorded state or replay it. Check the fixture with sorobox fixture validate <file>.'
    : 'Could not reconstruct the testnet call. Run sorobox prove with the same hash and WASM for details.';
}
