import { PLAYGROUND_BACKEND_PROTOCOL } from './playground-types.js';
import { Keypair, StrKey, nativeToScVal, scValToNative, xdr } from '@stellar/stellar-sdk';
import type { Environment, Typed, Step, Argument, Entry, Setup } from './lab-types.js';
import type { PlaygroundArtifact, PlaygroundInput } from './playground-types.js';
import { PlaygroundError } from './playground-errors.js';

export function check(ok: unknown, message: string, code = 'INVALID_INPUT'): asserts ok {
  if (!ok)
    throw new PlaygroundError(
      code,
      code === 'CONFLICT' ? 409 : 422,
      message,
      'Review the inputs and refresh the session before retrying.',
    );
}
export function label(name: unknown) {
  check(
    typeof name === 'string' && name.trim() && name.length <= 64 && !/[\x00-\x1f]|S[A-Z2-7]{55}/.test(name),
    'Enter a name of 1–64 characters without keys or control characters.',
  );
  return name.trim();
}
export function stroops(xlm: string) {
  check(
    typeof xlm === 'string' && /^(0|[1-9]\d{0,11})(\.\d{1,7})?$/.test(xlm),
    'Enter native XLM with up to seven decimal places.',
  );
  const [whole, fraction = ''] = xlm.split('.');
  const n = BigInt(whole!) * 10000000n + BigInt(fraction.padEnd(7, '0'));
  check(n > 0n && n < 2n ** 63n, 'Choose a positive native balance within the signed 64-bit limit.');
  return n.toString();
}
export function environment(id: string, data: Environment, old?: Environment): Environment {
  check(
    Array.isArray(data?.actors) && data.actors.length > 0 && data.actors.length <= 10,
    'Choose 1–10 private actors.',
  );
  const actors = data.actors.map((actor) => {
    const name = label(actor?.name);
    stroops(actor.xlm);
    const existing = old?.actors.find((a) => a.name === name);
    return { name, xlm: actor.xlm, address: existing?.address ?? Keypair.random().publicKey() };
  });
  check(new Set(actors.map((a) => a.name)).size === actors.length, 'Actor names must be unique.');
  return { id, name: label(data.name), actors };
}

export function encode(arg: Typed, type: string): xdr.ScVal {
  check(arg?.type === type, 'Expected ' + type + '.');
  const v = arg.value;
  if (type === 'bool') {
    check(typeof v === 'boolean', 'Choose true or false.');
    return nativeToScVal(v);
  }
  check(
    typeof v === 'string' && Buffer.byteLength(v) <= 4096 && !/S[A-Z2-7]{55}/.test(v),
    'Enter a string up to 4 KiB. Never enter secret keys.',
  );
  const numeric = /^([iu])(32|64|128)$/.exec(type);
  if (numeric) {
    check(/^(0|-?[1-9]\d{0,38})$/.test(v), 'Use a whole decimal number without leading zeros.');
    const n = BigInt(v);
    const signed = numeric[1] === 'i';
    const limit = 1n << (BigInt(numeric[2]!) - (signed ? 1n : 0n));
    check(n >= (signed ? -limit : 0n) && n < limit, 'Value outside ' + type + ' range.');
    return nativeToScVal(numeric[2] === '32' ? Number(n) : n, {
      type: type as 'u32' | 'i32' | 'i64' | 'u64' | 'i128' | 'u128',
    });
  }
  if (type === 'address')
    check(StrKey.isValidEd25519PublicKey(v) || StrKey.isValidContract(v), 'Enter a valid G or C address.');
  else if (type === 'symbol')
    check(/^[a-zA-Z0-9_]{0,32}$/.test(v), 'Symbols allow up to 32 letters, digits or underscores.');
  else check(type === 'string', 'Unsupported input type.');
  return nativeToScVal(v, { type });
}

export function decode(raw: string | null, type: string): Typed | undefined {
  if (!raw) return;
  const sc = xdr.ScVal.fromXdr(raw, 'base64');
  check(
    sc.type.toLowerCase() === 'scv' + type,
    'The returned value differs from the declared ' + type + '.',
    'RESULT_MISMATCH',
  );
  const native = scValToNative(sc);
  const value = type === 'void' ? 'void' : type === 'bool' ? Boolean(native) : String(native);
  check(
    typeof value !== 'string' || Buffer.byteLength(value) <= 8192,
    'Result exceeds the 8 KiB display limit.',
    'RESULT_LIMIT',
  );
  return { type, value };
}

export function inputs(args: Typed[], spec: PlaygroundInput[]) {
  check(Array.isArray(args) && args.length === spec.length, 'Incorrect number of arguments.');
  return args.map((arg, i) => encode(arg, spec[i]!.type.display));
}

export function verifySetup(artifact: PlaygroundArtifact, setup: Setup) {
  check(
    artifact.id === setup.artifactId &&
      artifact.storedBytesVerified &&
      artifact.deployment.ready &&
      artifact.requiredProtocol <= PLAYGROUND_BACKEND_PROTOCOL,
    'This artifact cannot be deployed. Check its integrity, protocol and constructor.',
  );
  check(
    setup.environment.actors.some((a) => a.name === setup.deployer),
    'Select a deployer from this environment.',
  );
  return inputs(setup.constructorArgs, artifact.constructor.inputs);
}
export function validateStep(
  step: Step,
  setup: Setup,
  artifact: PlaygroundArtifact,
  prior: Map<string, string>,
) {
  check(
    step && typeof step.id === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(step.id) && !prior.has(step.id),
    'Use a unique step ID.',
  );
  check(['simulate', 'apply', 'read', 'assert'].includes(step.kind), 'Unsupported operation.');
  check(
    setup.environment.actors.some((a) => a.name === step.actor),
    'Choose a private actor in this environment.',
  );
  const fn = artifact.functions.find((f) => f.name === step.fn);
  check(fn?.callable, 'Function missing or unsupported.');
  check(Array.isArray(step.args) && step.args.length === fn.inputs.length, 'Wrong argument count.');
  function match(arg: Argument, type: string) {
    check(arg && typeof arg === 'object', 'Missing argument.');
    if ('ref' in arg)
      check(
        typeof arg.ref === 'string' && prior.get(arg.ref) === type,
        'Choose a previous output of type ' + type + '.',
      );
    else encode(arg, type);
  }
  step.args.forEach((arg, i) => match(arg, fn.inputs[i]!.type.display));
  const type = fn.outputs[0]?.type.display ?? 'void';
  if (step.kind === 'assert') {
    check(type !== 'void' && step.expected, 'Choose an expected value for a non-void function.');
    match(step.expected, type);
    check(
      step.compare === 'eq' ||
        !step.compare ||
        (/^[iu]\d+$/.test(type) && ['gt', 'lt', 'gte', 'lte'].includes(step.compare)),
      'Choose a valid comparison.',
    );
  }
  check(
    step.expectFailure === undefined || (step.expectFailure === true && step.kind === 'simulate'),
    'Expected rejections require a simulation.',
  );
  prior.set(step.id, step.expectFailure ? 'failed' : type);
  return type;
}
export function resolveValue(arg: Argument, entries: Entry[]): Typed {
  if ('ref' in arg) {
    const prior = entries.find((e) => e.step.id === arg.ref && !e.error)?.result;
    check(prior, 'Previous output unavailable.');
    return prior;
  }
  return { type: arg.type, value: arg.value };
}
export function matches(value: Typed, expected: Typed, compare: Step['compare']) {
  if (!compare || compare === 'eq') return value.type === expected.type && value.value === expected.value;
  const a = BigInt(String(value.value)),
    b = BigInt(String(expected.value));
  return compare === 'gt' ? a > b : compare === 'lt' ? a < b : compare === 'gte' ? a >= b : a <= b;
}
