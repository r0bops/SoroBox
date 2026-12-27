import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Keypair } from '@stellar/stellar-sdk';
import { testnetDeploy } from './testnet-deploy.js';
import type { Regression } from '../core/regression.js';

const fixture = 'fixtures/private-deposit.sorobox.json';
const sample = JSON.parse(readFileSync(fixture, 'utf8')) as Regression;
const path = 'contracts/wasm/sorobox_deposit.wasm';
const args = ['--wasm', path, '--fixture', fixture, '--source-env', 'SOROBOX_TESTNET_SECRET'];

function mock() {
  // No actual user credentials, CLI process, Docker or RPC in these tests.
  const calls: string[] = [];
  const seed = Keypair.random().secret();
  const env: NodeJS.ProcessEnv = { SOROBOX_TESTNET_SECRET: seed };
  const services = {
    async verify() {
      assert.ok(!('SOROBOX_TESTNET_SECRET' in env));
      calls.push('replay');
      return sample.result;
    },
    async deploy(bytes: Buffer, credential: string, values: string[]) {
      calls.push('deploy');
      assert.equal(bytes.toString('base64'), sample.fixed);
      assert.ok(credential === seed);
      assert.deepEqual(values, ['--initial', '100']);
      return sample.tx.contract;
    },
    async readCode() {
      calls.push('confirm');
      return {
        digest: sample.result.fixed.sha256,
        contract: sample.tx.contract,
        ledger: 42,
        bytes: Buffer.from(sample.fixed, 'base64'),
      };
    },
  };
  return { calls, env, services };
}

test('testnet deploy defaults to an offline verification without credentials or writes', async () => {
  const { services, calls, env } = mock();
  delete env.SOROBOX_TESTNET_SECRET;
  const result = await testnetDeploy(args, env, services);
  assert.equal(result.submitted, false);
  assert.deepEqual(calls, ['replay']);
});

test('testnet deploy requires explicit opt-in, exact bytes and a local environment', async () => {
  const { services, calls, env } = mock();
  for (const extra of [
    ['--network', 'mainnet'],
    ['--submit', '--submit'],
    ['--source-env', 'OTHER'],
    ['--', '--initial', '99'],
  ])
    await assert.rejects(testnetDeploy([...args, ...extra], { ...env }, services));
  await assert.rejects(testnetDeploy([...args, '--submit'], {}, services), /funded testnet seed/);
  await assert.rejects(
    testnetDeploy([...args, '--submit'], { ...env, CI: 'true' }, services),
    /disabled in CI/,
  );
  await assert.rejects(
    testnetDeploy(['--wasm', 'contracts/wasm/sorobox_vault.wasm', ...args.slice(2)], { ...env }, services),
    /differs/,
  );
  assert.deepEqual(calls, []);
});

test('testnet adapter checks replay before submission and confirms the returned code identity', async () => {
  const { services, calls, env } = mock();
  const seed = env.SOROBOX_TESTNET_SECRET!;
  const result = await testnetDeploy([...args, '--submit'], env, services);
  assert.equal(result.submitted, true);
  assert.ok(!JSON.stringify(result).includes(seed));
  assert.deepEqual(calls, ['replay', 'deploy', 'confirm']);
  await assert.rejects(
    testnetDeploy(
      [...args, '--submit'],
      { SOROBOX_TESTNET_SECRET: seed },
      {
        ...services,
        async readCode() {
          return { ...(await services.readCode()), digest: 'wrong' };
        },
      },
    ),
    /could not be verified/,
  );
  const blocked = mock();
  await assert.rejects(
    testnetDeploy([...args, '--submit'], blocked.env, {
      ...blocked.services,
      async verify() {
        throw Error('Mismatched evidence');
      },
    }),
    /Mismatched/,
  );
  assert.deepEqual(blocked.calls, []);
});
