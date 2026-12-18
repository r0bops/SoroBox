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
const DIGEST = {
  comet: '5d721fa580714291f6846fc01738e86d70acb47e449ea75312e272a0f7436dd8',
  oz: 'd451e854533a92b9f97c2e0dd857d0f0ec0717c77adf0ef4ce4015fc54e37884',
  statebox: 'aa41fcb44d42e440199645c4f593fe60d2874d9e31370dcaef36f44e0c4ec7f2',
  add01a: '52dba9650d2a2e5263758525478fe413b92dff00179ba740ca7f7195208f0a9c',
  sum01d: '32f5489080ab3a52f47ccacf25a751a3b287efd2ab653fa9da7a368e08ecbc4d',
  token04a: '2d2fd6219a54e1eae76ab85e0b6ea85443811730fbb11ae3b73f18fd2c614aa0',
  pair06e: '18051456816b66f12e773a56f77c5794fac1b1fb7ab6e22d4fad5a412770f73e',
  factory06d: '5db738b05d9148128a240b0e2c1cb935c2805192bf98a579421aacda364c8dae',
  router06f: '4c3db3ebd2d6a2ab23de1f622eaabb39501539b4611b68622ec4e47f76c4ba07',
  pool05a: 'a41fc53d6753b6c04eb15b021c55052366a4c8e0e21bc72700f461264ec1350e',
  factory05b: '31328050548831f63d2b72e37bcfd0bb7371b7907135755dbe09ed434d755ca9',
  backstop05c: 'c1f4502a757e25c611f5a159bc1ab0eef64085adac6c68123dca66e87faffbc2',
} as const;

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
