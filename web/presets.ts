import { DIGEST } from '../src/core/example-catalog.ts';
import quote from '../contracts/reflector-btc-usd.json' with { type: 'json' };
import type { Argument, Actor, DeploymentPlan, Step } from '../src/core/lab-types';
import type { PlaygroundArtifact } from '../src/core/playground-types';

export interface PresetDefinition {
  id: string;
  name: string;
  description: string;
  requirements: Array<{ digest: string; label: string }>;
  actors: Array<{ name: string; xlm: string; role?: string }>;
  deployments: Array<{
    alias: string;
    digest: string;
    deployer: string;
    constructorArgs?: Argument[];
    dependsOn?: string[];
  }>;
  steps: Step[];
  installations?: string[];
}

const T = (type: string, value: unknown): Argument => ({ type, value });
const addr = (actor: string): Argument => ({ actorRef: actor });
const i32 = (value: number) => T('i32', String(value));
const i128 = (value: string | number) => T('i128', String(value));
const u32 = (value: string | number) => T('u32', String(value));
const u64 = (value: string | number) => T('u64', String(value));
const bool = (value: boolean) => T('bool', value);
const sumVec = (values: number[]) =>
  T(
    'Vec<i32>',
    values.map((value) => i32(value)),
  );

const contract = (deploymentRef: string): Argument => ({ deploymentRef });
const write = (id: string, deployment: string, fn: string, args: Argument[], actor = 'Admin'): Step => ({
  id,
  deployment,
  fn,
  args,
  actor,
  kind: 'apply',
});
const init = (target: string, symbol: string) =>
  write('init_' + target, target, 'initialize', [
    addr('Admin'),
    u32(7),
    T('string', symbol),
    T('string', symbol),
  ]);

function assertStep(
  id: string,
  actor: string,
  deployment: string,
  fn: string,
  args: Argument[],
  expected: Argument,
): Step {
  return { id, kind: 'assert', actor, deployment, fn, args, expected, compare: 'eq' };
}

// Test USDC uses seven decimal places. Check both the approval gate and
// signer independently: a trusted-local auth recording is not a signature.
const principal = 10_000_000_000;
const escrowBalance = (id: string, target: Argument, value: number) =>
  assertStep(id, 'Client', 'USDC', 'balance', [target], i128(value));
const rejectRelease = (id: string, code: number): Step => ({
  ...write(id, 'Escrow', 'release_funds', [addr('Freelancer')], 'Freelancer'),
  kind: 'simulate',
  expectFailure: true,
  expectError: { domain: 'contract', code },
});

// Replay the actual captured age, not the age of the JSON file today.
const age = quote.observedAt - quote.sourceTimestamp;
const maxAge = 900;
const priceAt = (bps: bigint) => i128(((BigInt(quote.price) * bps) / 10000n).toString());
const eligible = (id: string, result: boolean, bps = 9000n) =>
  assertStep(
    id,
    'Admin',
    'Consumer',
    'eligible',
    [contract('Oracle'), priceAt(bps), u64(maxAge)],
    bool(result),
  );

export const PRESETS: PresetDefinition[] = [
  {
    id: 'add-sum',
    name: 'Add + Sum',
    description:
      'Two deployments on one private worker: Add (01a) and Sum (01d) with typed Vec<i32> calls and contract references.',
    requirements: [
      { digest: DIGEST.add01a, label: '01a add_i32' },
      { digest: DIGEST.sum01d, label: '01d sum_i32' },
    ],
    actors: [{ name: 'Alice', xlm: '1000', role: 'deployer' }],
    deployments: [
      { alias: 'Add', digest: DIGEST.add01a, deployer: 'Alice' },
      { alias: 'Sum', digest: DIGEST.sum01d, deployer: 'Alice' },
    ],
    steps: [
      assertStep('sum_1', 'Alice', 'Sum', 'sum', [{ deploymentRef: 'Add' }, sumVec([1, -2, 3])], i32(2)),
      assertStep('sum_2', 'Alice', 'Sum', 'sum', [{ deploymentRef: 'Add' }, sumVec([])], i32(0)),
      assertStep('sum_3', 'Alice', 'Sum', 'sum', [{ deploymentRef: 'Add' }, sumVec([-7, 2])], i32(-5)),
    ],
  },
  {
    id: 'trustless-work-escrow',
    name: 'Trustless Work Escrow',
    description:
      'Local single-release model with four roles, two rejected releases and a 2.5% fee. Uses a test SEP-41 token.',
    requirements: [
      { digest: DIGEST.token04a, label: '04a token' },
      { digest: DIGEST.escrow, label: 'contracts/wasm/sorobox_escrow.wasm' },
    ],
    actors: [
      { name: 'Client', role: 'Approver', xlm: '1000' },
      { name: 'Freelancer', role: 'Service Provider', xlm: '1000' },
      { name: 'ReleaseSigner', role: 'Release signer', xlm: '1000' },
      { name: 'Platform', role: 'Token admin and fee recipient', xlm: '1000' },
    ],
    deployments: [
      { alias: 'USDC', digest: DIGEST.token04a, deployer: 'Platform' },
      { alias: 'Escrow', digest: DIGEST.escrow, deployer: 'Client' },
    ],
    steps: [
      write(
        'init_token',
        'USDC',
        'initialize',
        [addr('Platform'), u32(7), T('string', 'Test USDC'), T('string', 'USDC')],
        'Platform',
      ),
      write('mint', 'USDC', 'mint', [addr('Client'), i128(principal)], 'Platform'),
      write(
        'terms',
        'Escrow',
        'initialize_escrow',
        [
          contract('USDC'),
          addr('Client'),
          addr('Freelancer'),
          addr('ReleaseSigner'),
          addr('Platform'),
          i128(principal),
          u32(250),
        ],
        'Client',
      ),
      write('fund', 'Escrow', 'fund_escrow', [], 'Client'),
      escrowBalance('locked', contract('Escrow'), principal),
      rejectRelease('early', 1),
      escrowBalance('unchanged', contract('Escrow'), principal),
      write('approve', 'Escrow', 'approve_milestone', [], 'Client'),
      rejectRelease('wrong_signer', 2),
      write('release', 'Escrow', 'release_funds', [addr('ReleaseSigner')], 'ReleaseSigner'),
      escrowBalance('payout', addr('Freelancer'), 9_750_000_000),
      escrowBalance('fee', addr('Platform'), 250_000_000),
      escrowBalance('settled', contract('Escrow'), 0),
    ],
  },
  {
    id: 'reflector-oracle',
    name: 'Reflector Oracle',
    description: `Replay BTC/USD from Stellar testnet ledger ${quote.simulationLedger} on a local feed. Check a 30% drop and a stale quote.`,
    requirements: [
      { digest: DIGEST.oracle, label: 'contracts/wasm/sorobox_oracle.wasm' },
      { digest: DIGEST.consumer, label: 'contracts/wasm/sorobox_consumer.wasm' },
    ],
    actors: [{ name: 'Admin', role: 'Local feed operator', xlm: '1000' }],
    deployments: [
      { alias: 'Oracle', digest: DIGEST.oracle, deployer: 'Admin' },
      { alias: 'Consumer', digest: DIGEST.consumer, deployer: 'Admin' },
    ],
    steps: [
      eligible('missing', false),
      write('seed', 'Oracle', 'put_age', [i128(quote.price), u64(age)]),
      eligible('fresh', true),
      write('shock', 'Oracle', 'put_age', [priceAt(7000n), u64(age)]),
      eligible('below_limit', false),
      eligible('lower_limit', true, 6500n),
      write('expire', 'Oracle', 'put_age', [i128(quote.price), u64(maxAge + 1)]),
      eligible('stale', false),
    ],
  },
  {
    id: 'token-users',
    name: 'Two users with a token',
    description:
      'Soroswap token (04a) with Admin, Alice and Bob; initialize, mint, transfer, allowance, burn and explicit balance reads.',
    requirements: [{ digest: DIGEST.token04a, label: '04a token' }],
    actors: [
      { name: 'Admin', xlm: '1000', role: 'token admin' },
      { name: 'Alice', xlm: '1000', role: 'holder' },
      { name: 'Bob', xlm: '1000', role: 'recipient' },
    ],
    deployments: [{ alias: 'Token', digest: DIGEST.token04a, deployer: 'Admin' }],
    steps: [
      {
        id: 'init',
        kind: 'apply',
        actor: 'Admin',
        deployment: 'Token',
        fn: 'initialize',
        args: [addr('Admin'), u32(0), T('string', 'Test Token'), T('string', 'TEST')],
      },
      {
        id: 'mint',
        kind: 'apply',
        actor: 'Admin',
        deployment: 'Token',
        fn: 'mint',
        args: [addr('Alice'), i128(1000)],
      },
      assertStep('bal1', 'Alice', 'Token', 'balance', [addr('Alice')], i128(1000)),
      assertStep('bal2', 'Alice', 'Token', 'balance', [addr('Bob')], i128(0)),
      {
        id: 'transfer',
        kind: 'apply',
        actor: 'Alice',
        deployment: 'Token',
        fn: 'transfer',
        args: [addr('Alice'), addr('Bob'), i128(100)],
      },
      assertStep('bal3', 'Alice', 'Token', 'balance', [addr('Alice')], i128(900)),
      assertStep('bal4', 'Alice', 'Token', 'balance', [addr('Bob')], i128(100)),
      {
        id: 'overflow',
        kind: 'simulate',
        actor: 'Alice',
        deployment: 'Token',
        fn: 'transfer',
        args: [addr('Alice'), addr('Bob'), i128(2000)],
        expectFailure: true,
      },
      assertStep('bal5', 'Alice', 'Token', 'balance', [addr('Alice')], i128(900)),
      assertStep('bal6', 'Alice', 'Token', 'balance', [addr('Bob')], i128(100)),
      {
        id: 'approve',
        kind: 'apply',
        actor: 'Alice',
        deployment: 'Token',
        fn: 'approve',
        args: [addr('Alice'), addr('Bob'), i128(50), T('u32', { ledgerPlus: 1000 })],
      },
      assertStep('allow1', 'Alice', 'Token', 'allowance', [addr('Alice'), addr('Bob')], i128(50)),
      {
        id: 'transfer_from',
        kind: 'apply',
        actor: 'Bob',
        deployment: 'Token',
        fn: 'transfer_from',
        args: [addr('Bob'), addr('Alice'), addr('Bob'), i128(25)],
      },
      assertStep('bal7', 'Alice', 'Token', 'balance', [addr('Alice')], i128(875)),
      assertStep('bal8', 'Alice', 'Token', 'balance', [addr('Bob')], i128(125)),
      {
        id: 'burn',
        kind: 'apply',
        actor: 'Bob',
        deployment: 'Token',
        fn: 'burn',
        args: [addr('Bob'), i128(25)],
      },
      assertStep('bal9', 'Alice', 'Token', 'balance', [addr('Bob')], i128(100)),
    ],
  },
  {
    id: 'soroswap-stack',
    name: 'Soroswap factory / pair / router',
    description:
      'Optimized Soroswap stack preset. Tokens and factory code installation are explicit editable prerequisites.',
    requirements: [
      { digest: DIGEST.factory06d, label: '06d factory optimized' },
      { digest: DIGEST.pair06e, label: '06e pair optimized' },
      { digest: DIGEST.router06f, label: '06f router optimized' },
      { digest: DIGEST.token04a, label: '04a token (two instances)' },
    ],
    actors: [
      { name: 'Admin', xlm: '1000', role: 'factory setter' },
      { name: 'Alice', xlm: '1000', role: 'liquidity provider' },
    ],
    installations: ['art_' + DIGEST.pair06e],
    deployments: [
      { alias: 'TokenA', digest: DIGEST.token04a, deployer: 'Admin' },
      { alias: 'TokenB', digest: DIGEST.token04a, deployer: 'Admin' },
      { alias: 'Factory', digest: DIGEST.factory06d, deployer: 'Admin' },
      { alias: 'Router', digest: DIGEST.router06f, deployer: 'Admin', dependsOn: ['Factory'] },
    ],
    steps: [
      init('TokenA', 'AAA'),
      init('TokenB', 'BBB'),
      write('fund_a', 'TokenA', 'mint', [addr('Alice'), i128(1000000000)]),
      write('fund_b', 'TokenB', 'mint', [addr('Alice'), i128(1000000000)]),
      write('factory_init', 'Factory', 'initialize', [addr('Admin'), T('BytesN<32>', DIGEST.pair06e)]),
      assertStep('factory_fee_setter', 'Admin', 'Factory', 'fee_to_setter', [], addr('Admin')),
      write('router_init', 'Router', 'initialize', [contract('Factory')]),
      assertStep('router_factory', 'Admin', 'Router', 'get_factory', [], contract('Factory')),
      {
        ...write('create_pair', 'Factory', 'create_pair', [contract('TokenA'), contract('TokenB')]),
        registerChild: { alias: 'Pair', artifactId: 'art_' + DIGEST.pair06e },
      },
      assertStep('verified_pair', 'Admin', 'Factory', 'all_pairs', [u32(0)], contract('Pair')),
      write(
        'liquidity',
        'Router',
        'add_liquidity',
        [
          contract('TokenA'),
          contract('TokenB'),
          i128(1000000),
          i128(1000000),
          i128(1),
          i128(1),
          addr('Alice'),
          u64(9999999999),
        ],
        'Alice',
      ),
      assertStep(
        'reserves',
        'Alice',
        'Pair',
        'get_reserves',
        [],
        T('(i128, i128)', [i128(1000000), i128(1000000)]),
      ),
      write(
        'swap',
        'Router',
        'swap_exact_tokens_for_tokens',
        [
          i128(100000),
          i128(1),
          T('Vec<address>', [contract('TokenA'), contract('TokenB')]),
          addr('Alice'),
          u64(9999999999),
        ],
        'Alice',
      ),
      assertStep('balance_after_swap', 'Alice', 'TokenA', 'balance', [addr('Alice')], i128(998900000)),
    ],
  },
  {
    id: 'blend-pool',
    name: 'Blend pool setup',
    description:
      'Deploy two tokens, Comet, Backstop and Pool. Alice stands in for the oracle and Bob for the emitter and the backstop’s factory reference. This checks initialization only.',
    requirements: [
      { digest: DIGEST.pool05a, label: '05a pool' },
      { digest: DIGEST.factory05b, label: '05b pool factory' },
      { digest: DIGEST.backstop05c, label: '05c backstop' },
      { digest: DIGEST.token04a, label: '04a token dependencies' },
      { digest: DIGEST.comet, label: 'Blend Comet v2.0.0' },
    ],
    actors: [
      { name: 'Admin', xlm: '1000', role: 'admin' },
      { name: 'Alice', xlm: '1000', role: 'oracle stand-in' },
      { name: 'Bob', xlm: '1000', role: 'emitter and factory stand-in' },
    ],
    deployments: [
      { alias: 'BlndToken', digest: DIGEST.token04a, deployer: 'Admin' },
      { alias: 'UsdcToken', digest: DIGEST.token04a, deployer: 'Admin' },
      { alias: 'Comet', digest: DIGEST.comet, deployer: 'Admin' },
      {
        alias: 'Backstop',
        digest: DIGEST.backstop05c,
        deployer: 'Admin',
        constructorArgs: [
          contract('Comet'),
          addr('Bob'),
          contract('BlndToken'),
          contract('UsdcToken'),
          addr('Bob'),
          T('Vec<(address, i128)>', []),
        ],
      },
      {
        alias: 'Factory',
        digest: DIGEST.factory05b,
        deployer: 'Admin',
        constructorArgs: [
          T('PoolInitMeta', {
            backstop: contract('Backstop'),
            blnd_id: contract('BlndToken'),
            pool_hash: T('BytesN<32>', DIGEST.pool05a),
          }),
        ],
      },
    ],
    installations: ['art_' + DIGEST.pool05a],
    steps: [
      init('BlndToken', 'BLND'),
      init('UsdcToken', 'USDC'),
      write('fund_blnd', 'BlndToken', 'mint', [addr('Admin'), i128(20000000000)]),
      write('fund_usdc', 'UsdcToken', 'mint', [addr('Admin'), i128(250000000)]),
      write('init_lp', 'Comet', 'init', [
        addr('Admin'),
        T('Vec<address>', [contract('BlndToken'), contract('UsdcToken')]),
        T('Vec<i128>', [i128(8000000), i128(2000000)]),
        T('Vec<i128>', [i128(10000000000), i128(250000000)]),
        i128(30000),
      ]),
      {
        ...write('deploy_pool', 'Factory', 'deploy', [
          addr('Admin'),
          T('string', 'Private pool'),
          T('BytesN<32>', '11'.repeat(32)),
          addr('Alice'),
          u32(1000000),
          u32(5),
          i128(0),
        ]),
        registerChild: { alias: 'Pool', artifactId: 'art_' + DIGEST.pool05a },
      },
      assertStep('pool_registered', 'Admin', 'Factory', 'is_pool', [contract('Pool')], bool(true)),
      assertStep('pool_admin', 'Admin', 'Pool', 'get_admin', [], addr('Admin')),
      assertStep('backstop_token', 'Admin', 'Backstop', 'backstop_token', [], contract('Comet')),
    ],
  },
  {
    id: 'upgrade',
    name: 'Verify a private upgrade',
    description:
      'Install Statebox code, upgrade the OpenZeppelin instance and verify the new interface at the same address.',
    requirements: [
      { digest: DIGEST.oz, label: '07a OpenZeppelin upgradeable' },
      { digest: DIGEST.statebox, label: 'SB1 Statebox' },
    ],
    actors: [{ name: 'Admin', xlm: '1000', role: 'upgrade operator' }],
    installations: ['art_' + DIGEST.statebox],
    deployments: [{ alias: 'Oz', digest: DIGEST.oz, deployer: 'Admin', constructorArgs: [addr('Admin')] }],
    steps: [
      {
        ...write('upgrade', 'Oz', 'upgrade', [T('BytesN<32>', DIGEST.statebox), addr('Admin')]),
        expectedCode: DIGEST.statebox,
      },
      assertStep('read_new_interface', 'Admin', 'Oz', 'get', [], u64(0)),
    ],
  },
];

export interface ResolvedPreset {
  definition: PresetDefinition;
  artifacts: Map<string, PlaygroundArtifact>;
  deployments: DeploymentPlan[];
  missing: Array<{ digest: string; label: string }>;
}

export function resolvePreset(id: string, artifacts: PlaygroundArtifact[]): ResolvedPreset | null {
  const definition = PRESETS.find((preset) => preset.id === id);
  if (!definition) return null;
  const byDigest = new Map<string, PlaygroundArtifact>();
  for (const artifact of artifacts) {
    if (artifact.deployment.ready && artifact.storedBytesVerified) byDigest.set(artifact.sha256, artifact);
  }
  const resolved = new Map<string, PlaygroundArtifact>();
  const missing: Array<{ digest: string; label: string }> = [];
  for (const requirement of definition.requirements) {
    const artifact = byDigest.get(requirement.digest);
    if (artifact) resolved.set(requirement.digest, artifact);
    else missing.push(requirement);
  }
  const deployments: DeploymentPlan[] = definition.deployments.flatMap((item) => {
    const artifact = resolved.get(item.digest);
    if (!artifact) return [];
    return [
      {
        alias: item.alias,
        artifactId: artifact.id,
        file: artifact.fileName,
        deployer: item.deployer,
        constructorArgs: item.constructorArgs ?? [],
        ...(item.dependsOn?.length ? { dependsOn: item.dependsOn } : {}),
      },
    ];
  });
  return { definition, artifacts: resolved, deployments, missing };
}

export function presetActors(definition: PresetDefinition): Actor[] {
  return definition.actors.map((actor) => ({ ...actor, address: '' }));
}
