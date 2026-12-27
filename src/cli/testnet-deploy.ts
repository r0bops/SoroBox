// Deliberately CLI-only. Private RPC, the read client, browser actions and CI
// never call the public submission path.
import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { StrKey } from '@stellar/stellar-sdk';
import { DEFAULT_PUBLIC_RPC, TESTNET_PASSPHRASE } from '../core/public-rpc.js';
import { parseRegression, verifyRegression } from '../core/regression.js';
import { readTestnetCode } from '../core/testnet-import.js';
import { readBounded } from './run.js';
import { readWasm } from './regression.js';

const source = 'SOROBOX_TESTNET_SECRET';
const usage =
  'Usage: sorobox testnet deploy --wasm <fixed.wasm> --source-env SOROBOX_TESTNET_SECRET [--fixture regression.sorobox.json] [--submit] [-- <constructor arguments>]';
const execute = promisify(execFile);

function options(args: string[]) {
  const fields = new Map<string, string>();
  let submit = false;
  let constructorArgs: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const flag = args[i]!;
    if (flag === '--') {
      constructorArgs = args.slice(i + 1);
      if (constructorArgs.some((value) => /S[A-Z2-7]{55}/.test(value)))
        throw Error('Do not pass credentials on the command line.');
      break;
    }
    if (flag === '--submit' && !submit) {
      submit = true;
      continue;
    }
    const value = args[++i];
    if (
      !['--wasm', '--fixture', '--source-env'].includes(flag) ||
      fields.has(flag) ||
      !value ||
      value.startsWith('--')
    )
      throw Error(usage);
    fields.set(flag, value);
  }
  const wasm = fields.get('--wasm');
  if (!wasm || fields.get('--source-env') !== source) throw Error(usage);
  return { wasm, fixture: fields.get('--fixture') ?? 'regression.sorobox.json', submit, constructorArgs };
}

async function deploy(bytes: Buffer, secret: string, constructorArgs: string[]) {
  const dir = await mkdtemp(join(tmpdir(), 'sorobox-testnet-'));
  try {
    // Stage the bytes checked by both workers. Never reopen a mutable input
    // after verification or allow the CLI to re-optimize the executable.
    const path = join(dir, 'fixed.wasm');
    await writeFile(path, bytes, { flag: 'wx', mode: 0o600 });
    const args = [
      'contract',
      'deploy',
      '--wasm',
      path,
      '--optimize=false',
      '--rpc-url',
      DEFAULT_PUBLIC_RPC,
      '--network-passphrase',
      TESTNET_PASSPHRASE,
      '--no-cache',
      '--quiet',
      '--config-dir',
      dir,
    ];
    if (constructorArgs.length) args.push('--', ...constructorArgs);
    try {
      const { stdout } = await execute('stellar', args, {
        cwd: dir,
        timeout: 180000,
        maxBuffer: 1024 * 1024,
        env: { PATH: process.env.PATH, HOME: dir, STELLAR_ACCOUNT: secret },
      });
      const contract = stdout.trim();
      if (!StrKey.isValidContract(contract)) throw Error();
      return contract;
    } catch {
      // The CLI diagnostic can contain source-account material. Never print it.
      throw Error(
        'Deployment was not confirmed. Check Stellar CLI and the source account on testnet before retrying. A submission may already exist.',
      );
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export async function testnetDeploy(
  args: string[],
  env = process.env,
  services = { verify: verifyRegression, deploy, readCode: readTestnetCode },
) {
  if (env.CI || env.GITHUB_ACTIONS || env.GITLAB_CI || env.BUILDKITE)
    throw Error('Testnet deployment is disabled in CI.');
  const opts = options(args);
  const secret = env[source];
  // Avoid passing the deployment credential to the Docker CLI during verification.
  delete env[source];
  if (opts.submit && (!secret || !StrKey.isValidEd25519SecretSeed(secret)))
    throw Error('Set SOROBOX_TESTNET_SECRET to a funded testnet seed in the local environment.');
  const fixture = parseRegression(JSON.parse(await readBounded(opts.fixture)));
  const bytes = await readWasm(opts.wasm);
  if (bytes.toString('base64') !== fixture.fixed)
    throw Error('The supplied WASM differs from the fixed build in this regression.');
  if (fixture.origin.kind === 'private') {
    if (
      opts.constructorArgs.length &&
      JSON.stringify(opts.constructorArgs) !== JSON.stringify(['--initial', '100'])
    )
      throw Error('The recorded deposit constructor requires --initial 100.');
    opts.constructorArgs = ['--initial', '100'];
  }
  const verified = await services.verify(fixture);
  const report = {
    network: 'testnet',
    sha256: verified.fixed.sha256,
    fixture: fixture.digest,
    tx: fixture.tx.hash,
  };
  if (!opts.submit)
    return {
      ...report,
      state: 'verified',
      submitted: false,
      next: 'Review the fixed WASM and constructor before explicitly adding --submit.',
    };
  const contract = await services.deploy(bytes, secret!, opts.constructorArgs);
  try {
    const code = await services.readCode(contract);
    if (code.digest !== report.sha256) throw Error();
    return { ...report, state: 'deployed', submitted: true, contract, ledger: code.ledger };
  } catch {
    throw Error(
      'Deployment returned ' +
        contract +
        ' but its testnet code identity could not be verified. Inspect the contract before retrying.',
    );
  }
}
