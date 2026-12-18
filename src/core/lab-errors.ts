import { CommandError, RpcError, WorkerStartupError } from './errors.js';
import { PlaygroundError } from './playground-errors.js';
import type { ErrorInfo } from './lab-types.js';
import type { PlaygroundArtifact, PlaygroundFunction, TypeNode } from './playground-types.js';

export interface ClassifiedError {
  info: ErrorInfo;
  message: string;
  contractCode?: number;
  contractError?: string;
  raw: string;
}

export function errorNodeForFunction(
  artifact: PlaygroundArtifact | undefined,
  fn: PlaygroundFunction | undefined,
): TypeNode | undefined {
  if (!artifact || !fn) return undefined;
  const output = fn.outputs[0];
  if (!output?.type.node) return undefined;
  const node = output.type.node;
  if (node.kind === 'result') return node.error;
  if (node.kind === 'primitive' && node.name === 'error') return node;
  return undefined;
}

export function mapContractError(
  artifact: PlaygroundArtifact | undefined,
  errorNode: TypeNode | undefined,
  code: number | undefined,
): string | undefined {
  if (!artifact || code === undefined) return undefined;
  if (errorNode?.kind === 'primitive' && errorNode.name === 'error') return undefined;
  if (errorNode?.kind === 'udt') {
    const def = artifact.types.find((item) => item.name === errorNode.name);
    if (def?.kind === 'error_enum') {
      const found = def.cases.find((item, index) => (item.value ?? index) === code);
      return found?.name;
    }
    return undefined;
  }
  if (errorNode) return undefined;
  const matches = artifact.types
    .filter((item) => item.kind === 'error_enum')
    .flatMap((item) => item.cases.filter((caseItem, index) => (caseItem.value ?? index) === code))
    .map((caseItem) => caseItem.name);
  return matches.length === 1 ? matches[0] : undefined;
}

function collectText(error: unknown, depth = 0): string {
  if (depth > 4) return '';
  if (typeof error === 'string') return error;
  if (error instanceof Error) {
    const extra = 'data' in error ? collectText((error as RpcError).data, depth + 1) : '';
    return `${error.message}${extra ? ' ' + extra : ''}`;
  }
  if (typeof error === 'object' && error !== null) {
    try {
      return JSON.stringify(error);
    } catch {
      return '';
    }
  }
  return String(error ?? '');
}

export function classifyRuntimeError(
  error: unknown,
  options: {
    artifact?: PlaygroundArtifact;
    fn?: PlaygroundFunction;
    applying?: boolean;
  } = {},
): ClassifiedError {
  const raw = collectText(error);
  if (error instanceof PlaygroundError) {
    let domain: ErrorInfo['domain'] = 'input';
    if (error.code === 'UNSUPPORTED_SIGNATURE') domain = 'unsupported_signature';
    else if (error.code === 'UNSUPPORTED_PROTOCOL') domain = 'protocol_mismatch';
    else if (error.code === 'CONFLICT') domain = 'conflict';
    else if (error.code === 'ASSERTION_FAILED' || /assertion failed/i.test(error.message)) domain = 'assertion';
    else if (error.code === 'MISSING_DEPENDENCY') domain = 'missing_dependency';
    else if (/write outcome/i.test(error.message)) domain = 'unknown_write';
    return {
      info: { domain, code: error.code, message: error.message, next: error.recovery },
      message: error.message,
      raw,
    };
  }
  if (error instanceof WorkerStartupError) {
    return {
      info: { domain: 'worker', code: 'WORKER_STARTUP_FAILED', message: error.message, next: 'Check Docker, local testnet read access and npm run setup.' },
      message: error.message,
      raw,
    };
  }
  if (error instanceof CommandError) {
    return {
      info: { domain: 'transport', code: `COMMAND_EXIT_${error.exitCode ?? 'UNKNOWN'}`, message: error.message, next: 'Check local Docker and relay state, then retry.' },
      message: error.message,
      raw,
    };
  }
  const errorNode = errorNodeForFunction(options.artifact, options.fn);
  const isAuth = /Error\(Auth|HostError:.*Auth|authorization/i.test(raw);
  const isSimulation = /simulation failed|host error:/i.test(raw);
  const isTransport = /ECONN|ETIMEDOUT|timeout|socket hang up|fetch failed|HTTP \d+|network error/i.test(raw) &&
    !isSimulation;
  const contractMatch =
    /Error\(Contract,\s*#?(\d+)\)/.exec(raw) ??
    /Contract,\s*#(\d+)/.exec(raw) ??
    /ContractError\((\d+)\)/.exec(raw) ??
    /contract error[:#\s]+(\d+)/i.exec(raw);
  const contractCode = contractMatch ? Number(contractMatch[1]) : undefined;
  const hostMatch = /Error\(([A-Za-z0-9_]+),\s*#?([A-Za-z0-9_]+)\)/.exec(raw);
  const contractError = mapContractError(options.artifact, errorNode, contractCode);
  if (isAuth) {
    const message = `Authorization denied${contractCode !== undefined ? ` · contract code ${contractCode}` : ''}.`;
    return {
      info: {
        domain: 'authorization',
        ...(contractCode !== undefined ? { contractCode } : {}),
        ...(contractError ? { contractError } : {}),
        message,
        next: 'Check the actor and authorization evidence. Trusted local execution does not enforce signatures.',
      },
      message,
      contractCode,
      contractError,
      raw,
    };
  }
  if (contractCode !== undefined) {
    const message = `Contract rejected${contractError ? ` · ${contractError}` : ''} (#${contractCode}).`;
    return {
      info: {
        domain: 'contract',
        contractCode,
        ...(contractError ? { contractError } : {}),
        code: `Error(Contract, #${contractCode})`,
        message,
        next: 'Inspect resolved inputs, contract conditions and earlier receipts.',
      },
      message,
      contractCode,
      contractError,
      raw,
    };
  }
  if (hostMatch && hostMatch[1] === 'WasmVm') {
    const message = `Contract rejected · ${hostMatch[0]}. Check inputs and contract conditions; a generic host error does not by itself prove insufficient funds.`;
    return {
      info: {
        domain: 'contract',
        code: hostMatch[0],
        message,
        next: 'Inspect resolved inputs, contract conditions and earlier receipts. Do not infer a specific cause from a generic InvalidAction.',
      },
      message,
      raw,
    };
  }
  if (hostMatch) {
    const kind = hostMatch[1]!;
    const detail = hostMatch[2]!;
    const message = `Host error · ${kind} / ${detail}. The contract host reported a ${kind} failure before returning a typed contract error.`;
    return {
      info: {
        domain: 'host',
        code: `${kind}:${detail}`,
        message,
        next: 'Inspect the host error domain and worker logs. Host errors are distinct from declared contract error codes.',
      },
      message,
      raw,
    };
  }
  if (isSimulation) {
    const message = `Simulation rejected without a structured contract code · ${raw.slice(0, 160)}`;
    return {
      info: {
        domain: 'host',
        code: 'SIMULATION_REJECTED',
        message,
        next: 'Inspect the raw host error and resolved inputs.',
      },
      message,
      raw,
    };
  }
  if (isTransport) {
    const message = 'Worker transport failed before a contract result was confirmed.';
    return {
      info: { domain: 'transport', code: 'TRANSPORT_ERROR', message, next: 'Check local Docker and relay connectivity, then inspect the report before retrying.' },
      message,
      raw,
    };
  }
  if (options.applying || /private receipt|private apply failed|write outcome/i.test(raw)) {
    const message = 'Private write outcome could not be confirmed. Inspect state before another write.';
    return {
      info: { domain: 'unknown_write', code: 'WRITE_OUTCOME_UNKNOWN', message, next: 'Read the affected state or reset to a fresh worker; do not replay uncertain writes blindly.' },
      message,
      raw,
    };
  }
  const message = error instanceof Error ? error.message : 'Private contract call failed.';
  return {
    info: { domain: 'worker', code: 'WORKER_CALL_FAILED', message, next: 'Inspect the technical evidence and worker logs.' },
    message,
    raw,
  };
}
