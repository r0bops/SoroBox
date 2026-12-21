import { DIGEST, examplePaths } from './example-catalog.js';
import type { Argument, DeploymentPlan, Step } from './lab-types.js';

export function walletScenario(kind: '07d' | '07e') {
  const delegated = kind === '07d';
  const delegates = ['Admin', 'Reviewer'];
  const name = delegated ? 'Wallet · delegated multisig' : 'Wallet · test authenticator';
  const wallet = { deploymentRef: 'Wallet' };
  const payer = { actorRef: 'Payer' };
  const funds = { actor: 'Payer', deployment: 'Funds' };
  const amount = (value: number) => ({ type: 'i128', value: String(value) });
  const transfer = { ...funds, fn: 'transfer', args: [wallet, payer, amount(20)] };
  const balance = (id: string, owner: Argument, value: number): Step => ({
    ...funds,
    id,
    kind: 'assert',
    fn: 'balance',
    args: [owner],
    expected: amount(value),
  });
  const steps: Step[] = [
    { ...funds, id: 'seed', kind: 'apply', fn: 'initialize', args: [wallet, amount(100)] },
    {
      ...transfer,
      id: 'missing',
      kind: 'simulate',
      expectFailure: true,
      expectError: { domain: 'authorization' },
    },
  ];
  if (delegated)
    steps.push({
      ...transfer,
      id: 'incomplete',
      kind: 'simulate',
      expectFailure: true,
      expectError: { domain: 'authorization', code: 3002 },
      walletAuth: { alias: 'Wallet', delegates: ['Admin'] },
    });
  else
    steps.push({
      ...transfer,
      id: 'wrongChallenge',
      kind: 'simulate',
      expectFailure: true,
      expectError: { domain: 'authorization', code: 4 },
      walletAuth: { alias: 'Wallet', wrongChallenge: true },
    });
  steps.push(
    balance('unchanged', wallet, 100),
    {
      ...transfer,
      id: 'authorized',
      kind: 'apply',
      walletAuth: { alias: 'Wallet', ...(delegated ? { delegates } : {}) },
    },
    balance('remaining', wallet, 80),
    balance('received', payer, 20),
  );
  const digests = [delegated ? DIGEST.wallet07d : DIGEST.wallet07e, DIGEST.balances];
  const constructorArgs: Argument[] = delegated
    ? [
        { type: 'string', value: 'Wallet' },
        {
          type: 'Vec<Signer>',
          value: delegates.map((actorRef) => ({
            type: 'Signer',
            value: { case: 'Delegated', values: [{ actorRef }] },
          })),
        },
        { type: 'Map<address, val>', value: [] },
      ]
    : [
        { type: 'bytes', value: '0102' },
        { type: 'BytesN<65>', value: '00'.repeat(65) },
      ];
  const deployments: DeploymentPlan[] = digests.map((digest, i) => ({
    alias: i ? 'Funds' : 'Wallet',
    artifactId: 'art_' + digest,
    file: examplePaths.get(digest)!.split('/').at(-1)!,
    deployer: 'Payer',
    constructorArgs: i ? [] : constructorArgs,
  }));
  return {
    digests,
    environment: {
      name,
      signed: true,
      actors: ['Payer', ...(delegated ? delegates : [])].map((name) => ({ name, xlm: '100' })),
    },
    deployments,
    scenario: { name, steps },
  };
}
