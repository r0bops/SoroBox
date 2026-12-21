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
const rejectRelease = (id: string, code: number): Step => ({
  ...write(id, 'Escrow', 'release_funds', [addr('Freelancer')], 'Freelancer'),
  kind: 'simulate',
  expectFailure: true,
  expectError: { domain: 'contract', code },
});

function escrowSteps(principal: bigint, feeBps: bigint) {
  const fee = principal * feeBps / 10000n;
  const escrowBalance = (id: string, target: Argument, value: bigint) =>
    assertStep(id, 'Client', 'USDC', 'balance', [target], i128(value.toString()));
  return [
    write(
      'init_token',
      'USDC',
      'initialize',
      [addr('Platform'), u32(7), T('string', 'Test USDC'), T('string', 'USDC')],
      'Platform',
    ),
    write('mint', 'USDC', 'mint', [addr('Client'), i128(principal.toString())], 'Platform'),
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
        i128(principal.toString()),
        u32(feeBps.toString()),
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
    escrowBalance('payout', addr('Freelancer'), principal - fee),
    escrowBalance('fee', addr('Platform'), fee),
    escrowBalance('settled', contract('Escrow'), 0n),
  ];
}

export type Quote = {
  price: string;
  sourceTimestamp: number | string;
  observedAt: number | string;
  observedAtUnix?: number;
  simulationLedger: number;
};

function oracleSteps(source: Quote, threshold: bigint, shock: bigint, maxAge: number) {
  const age = Number(source.observedAtUnix ?? source.observedAt) - Number(source.sourceTimestamp);
  if (!Number.isSafeInteger(age) || age < 0) throw Error('Invalid quote timestamps.');
  const scaled = (bps: bigint) => BigInt(source.price) * bps / 10000n;
  const priceAt = (bps: bigint) => i128(scaled(bps).toString());
  const passes = (bps: bigint) => age <= maxAge && scaled(shock) >= scaled(bps);
  const eligible = (id: string, result: boolean, bps = threshold) =>
    assertStep(id, 'Admin', 'Consumer', 'eligible', [contract('Oracle'), priceAt(bps), u64(maxAge)], bool(result));
  return [
    eligible('missing', false),
    write('seed', 'Oracle', 'put_age', [i128(source.price), u64(age)]),
    eligible('fresh', age <= maxAge),
    write('shock', 'Oracle', 'put_age', [priceAt(shock), u64(age)]),
    eligible('below_limit', passes(threshold)),
    eligible('lower_limit', passes(6500n), 6500n),
    write('expire', 'Oracle', 'put_age', [i128(source.price), u64(maxAge + 1)]),
    eligible('stale', false),
  ];
}

function rejectStep(
  id: string,
  actor: string,
  deployment: string,
  fn: string,
  args: Argument[],
  domain: 'contract' | 'authorization',
  code?: number,
): Step {
  return {
    id,
    kind: 'simulate',
    actor,
    deployment,
    fn,
    args,
    expectFailure: true,
    expectError: { domain, ...(code !== undefined ? { code } : {}) },
  };
}

function blendSteps(priceAfter: bigint): Step[] {
  const healthAfter = 1000n * priceAfter - 500n * 1000n;
  return [
    write('init_market', 'Market', 'initialize', [addr('Admin')]),
    write('supply', 'Market', 'supply', [addr('Alice'), i128('1000')], 'Alice'),
    assertStep('collateral_1000', 'Alice', 'Market', 'collateral_of', [addr('Alice')], i128('1000')),
    write('borrow_500', 'Market', 'borrow', [addr('Alice'), i128('500')], 'Alice'),
    assertStep('debt_500', 'Alice', 'Market', 'debt_of', [addr('Alice')], i128('500')),
    assertStep('health_before', 'Alice', 'Market', 'health', [addr('Alice')], i128('500000')),
    rejectStep('reject_unsafe_borrow', 'Alice', 'Market', 'borrow', [addr('Alice'), i128('600')], 'contract', 1),
    assertStep('debt_unchanged', 'Alice', 'Market', 'debt_of', [addr('Alice')], i128('500')),
    rejectStep('reject_premature_liquidation', 'Bob', 'Market', 'liquidate', [addr('Alice')], 'contract', 2),
    write('price_drop', 'Market', 'set_price', [i128(priceAfter.toString())], 'Admin'),
    assertStep('health_after', 'Alice', 'Market', 'health', [addr('Alice')], i128(healthAfter.toString())),
    write('liquidate', 'Market', 'liquidate', [addr('Alice')], 'Bob'),
    assertStep('debt_cleared', 'Alice', 'Market', 'debt_of', [addr('Alice')], i128('0')),
  ];
}

function soroswapSteps(swapIn: bigint, removeShares: bigint): Step[] {
  if (removeShares > 2000n) throw Error('withdrawShares must not exceed 2000.');
  const out = (swapIn * 2000n) / (2000n + swapIn);
  const ra1 = 2000n + swapIn;
  const rb1 = 2000n - out;
  const outA = (removeShares * ra1) / 2000n;
  const outB = (removeShares * rb1) / 2000n;
  return [
    write('initialize_pool', 'Pool', 'initialize', [i128('1000'), i128('1000')]),
    write('add_liquidity', 'Pool', 'add_liquidity', [addr('Alice'), i128('1000'), i128('1000')], 'Alice'),
    assertStep('lp_shares', 'Alice', 'Pool', 'shares_of', [addr('Alice')], i128('2000')),
    assertStep('quote', 'Alice', 'Pool', 'quote_a_for_b', [i128(swapIn.toString())], i128(out.toString())),
    rejectStep(
      'reject_slippage',
      'Alice',
      'Pool',
      'swap_a_for_b',
      [addr('Alice'), i128(swapIn.toString()), i128((out + 1n).toString())],
      'contract',
      1,
    ),
    assertStep('reserve_a_unchanged', 'Alice', 'Pool', 'reserve_a', [], i128('2000')),
    assertStep('reserve_b_unchanged', 'Alice', 'Pool', 'reserve_b', [], i128('2000')),
    write('swap', 'Pool', 'swap_a_for_b', [addr('Alice'), i128(swapIn.toString()), i128(out.toString())], 'Alice'),
    assertStep('reserve_a_after_swap', 'Alice', 'Pool', 'reserve_a', [], i128(ra1.toString())),
    assertStep('reserve_b_after_swap', 'Alice', 'Pool', 'reserve_b', [], i128(rb1.toString())),
    write('remove_liquidity', 'Pool', 'remove_liquidity', [addr('Alice'), i128(removeShares.toString())], 'Alice'),
    assertStep('reserve_a_final', 'Alice', 'Pool', 'reserve_a', [], i128((ra1 - outA).toString())),
    assertStep('reserve_b_final', 'Alice', 'Pool', 'reserve_b', [], i128((rb1 - outB).toString())),
    assertStep('shares_final', 'Alice', 'Pool', 'shares_of', [addr('Alice')], i128((2000n - removeShares).toString())),
  ];
}

function aquariusSteps(swapIn: bigint, withdrawShares: bigint): Step[] {
  if (withdrawShares > 5000n) throw Error('withdrawShares must not exceed 5000.');
  const out = (swapIn * 7500n) / (7500n + swapIn);
  const ra1 = 7500n + swapIn;
  const rb1 = 7500n - out;
  const outA = (withdrawShares * ra1) / 5000n;
  const outB = (withdrawShares * rb1) / 5000n;
  return [
    write('initialize_pool', 'Pool', 'initialize', [i128('5000'), i128('5000')]),
    write('deposit', 'Pool', 'add_liquidity', [addr('Bob'), i128('2500'), i128('2500')], 'Bob'),
    assertStep('pool_shares', 'Bob', 'Pool', 'shares_of', [addr('Bob')], i128('5000')),
    assertStep('quote', 'Carol', 'Pool', 'quote_a_for_b', [i128(swapIn.toString())], i128(out.toString())),
    rejectStep(
      'reject_excess_slippage',
      'Carol',
      'Pool',
      'swap_a_for_b',
      [addr('Carol'), i128(swapIn.toString()), i128((out + 1n).toString())],
      'contract',
      1,
    ),
    write('swap', 'Pool', 'swap_a_for_b', [addr('Carol'), i128(swapIn.toString()), i128(out.toString())], 'Carol'),
    assertStep('reserve_a_after_swap', 'Bob', 'Pool', 'reserve_a', [], i128(ra1.toString())),
    assertStep('reserve_b_after_swap', 'Bob', 'Pool', 'reserve_b', [], i128(rb1.toString())),
    rejectStep(
      'reject_invalid_withdrawal',
      'Bob',
      'Pool',
      'remove_liquidity',
      [addr('Bob'), i128((5000n + 1n).toString())],
      'contract',
      2,
    ),
    write('withdraw', 'Pool', 'remove_liquidity', [addr('Bob'), i128(withdrawShares.toString())], 'Bob'),
    assertStep('reserve_a_final', 'Bob', 'Pool', 'reserve_a', [], i128((ra1 - outA).toString())),
    assertStep('reserve_b_final', 'Bob', 'Pool', 'reserve_b', [], i128((rb1 - outB).toString())),
    assertStep('shares_final', 'Bob', 'Pool', 'shares_of', [addr('Bob')], i128((5000n - withdrawShares).toString())),
  ];
}

function defindexSteps(loss: bigint, redeemShares: bigint): Step[] {
  if (loss >= 1000n) throw Error('lossAmount must be below the 1000 initial deposit.');
  if (redeemShares < 1n || redeemShares > 999n) throw Error('redeemShares must be between 1 and 999.');
  const remaining = 1000n - redeemShares;
  const totalAfterLoss = 1000n - loss;
  const payout = (redeemShares * totalAfterLoss) / 1000n;
  const remainingValue = (remaining * totalAfterLoss) / 1000n;
  return [
    write('initialize_vault', 'Vault', 'initialize', [addr('Admin')]),
    write('deposit', 'Vault', 'deposit', [addr('Alice'), i128('1000')], 'Alice'),
    assertStep('minted_shares', 'Alice', 'Vault', 'shares_of', [addr('Alice')], i128('1000')),
    rejectStep(
      'reject_unauthorized_allocation',
      'Alice',
      'Vault',
      'allocate',
      [addr('Alice'), u32('1'), i128('400')],
      'contract',
      1,
    ),
    write('allocate', 'Vault', 'allocate', [addr('Admin'), u32('1'), i128('400')], 'Admin'),
    assertStep('strategy_allocation', 'Alice', 'Vault', 'allocation_of', [u32('1')], i128('400')),
    write('report_loss', 'Vault', 'report', [addr('Admin'), i128((-loss).toString())], 'Admin'),
    assertStep('assets_after_loss', 'Alice', 'Vault', 'total_assets', [], i128(totalAfterLoss.toString())),
    write('redeem', 'Vault', 'redeem', [addr('Alice'), i128(redeemShares.toString())], 'Alice'),
    assertStep('assets_after_redeem', 'Alice', 'Vault', 'assets_of', [addr('Alice')], i128(remainingValue.toString())),
    assertStep('shares_after_redeem', 'Alice', 'Vault', 'shares_of', [addr('Alice')], i128(remaining.toString())),
    rejectStep(
      'reject_excess_redeem',
      'Alice',
      'Vault',
      'redeem',
      [addr('Alice'), i128((remaining + 1n).toString())],
      'contract',
      2,
    ),
  ];
}

function assetSteps(aliceLimit: bigint, transferAmount: bigint): Step[] {
  if (aliceLimit < 400n || transferAmount < 1n || transferAmount > 400n) {
    throw Error('aliceLimit must be at least 400 and transferAmount between 1 and 400.');
  }
  const bobLimitExcess = 501n - transferAmount;
  return [
    write('initialize_asset', 'Asset', 'initialize', [addr('Admin')]),
    write('trustline_alice', 'Asset', 'set_trustline', [addr('Alice'), i128(aliceLimit.toString())], 'Admin'),
    write('trustline_bob', 'Asset', 'set_trustline', [addr('Bob'), i128('500')], 'Admin'),
    write('authorize_alice', 'Asset', 'set_authorized', [addr('Alice'), bool(true)], 'Admin'),
    write('authorize_bob', 'Asset', 'set_authorized', [addr('Bob'), bool(true)], 'Admin'),
    rejectStep('reject_missing_trustline_mint', 'Admin', 'Asset', 'mint', [addr('Carol'), i128('10')], 'contract', 1),
    write('mint_alice', 'Asset', 'mint', [addr('Alice'), i128('400')], 'Admin'),
    assertStep('alice_balance', 'Alice', 'Asset', 'balance', [addr('Alice')], i128('400')),
    write(
      'transfer',
      'Asset',
      'transfer',
      [addr('Alice'), addr('Bob'), i128(transferAmount.toString())],
      'Alice',
    ),
    assertStep('alice_after_transfer', 'Alice', 'Asset', 'balance', [addr('Alice')], i128((400n - transferAmount).toString())),
    assertStep('bob_after_transfer', 'Alice', 'Asset', 'balance', [addr('Bob')], i128(transferAmount.toString())),
    rejectStep(
      'reject_limit_exceeded',
      'Admin',
      'Asset',
      'mint',
      [addr('Bob'), i128(bobLimitExcess.toString())],
      'contract',
      3,
    ),
    assertStep('bob_limit_unchanged', 'Alice', 'Asset', 'balance', [addr('Bob')], i128(transferAmount.toString())),
    write('revoke_alice', 'Asset', 'set_authorized', [addr('Alice'), bool(false)], 'Admin'),
    rejectStep(
      'reject_unauthorized_transfer',
      'Alice',
      'Asset',
      'transfer',
      [addr('Alice'), addr('Bob'), i128('1')],
      'contract',
      2,
    ),
    rejectStep(
      'reject_missing_trustline_transfer',
      'Bob',
      'Asset',
      'transfer',
      [addr('Bob'), addr('Carol'), i128('1')],
      'contract',
      1,
    ),
  ];
}

function upgradeFixtureSteps(expectedVersion = 2n): Step[] {
  return [
    write('set_value', 'App', 'set', [u32('5')], 'Admin'),
    assertStep('read_value', 'Admin', 'App', 'get', [], u32('5')),
    rejectStep(
      'reject_unauthorized_upgrade',
      'Other',
      'App',
      'upgrade',
      [T('BytesN<32>', DIGEST.upgradeableV2), addr('Other')],
      'contract',
      1,
    ),
    {
      ...write('upgrade', 'App', 'upgrade', [T('BytesN<32>', DIGEST.upgradeableV2), addr('Admin')], 'Admin'),
      expectedCode: DIGEST.upgradeableV2,
    },
    assertStep('version_after_upgrade', 'Admin', 'App', 'version', [], u32(expectedVersion.toString())),
    assertStep('state_preserved', 'Admin', 'App', 'get', [], u32('5')),
  ];
}

export function collectionSteps(preset: string, variables: Record<string, string | undefined>, source: Quote = quote) {
  function integer(name: string, min: bigint, max: bigint, fallback?: bigint) {
    const raw = variables[name];
    if ((raw === undefined || raw === '') && fallback !== undefined) return fallback;
    if (!raw || !/^[0-9]{1,39}$/.test(raw) || BigInt(raw) < min || BigInt(raw) > max)
      throw Error(name + ' must be an integer from ' + min + ' to ' + max + '.');
    return BigInt(raw);
  }
  if (preset === 'trustless-work-escrow')
    return escrowSteps(integer('escrowAmount', 1n, (1n << 127n) - 1n), integer('platformFeeBps', 0n, 10000n));
  if (preset === 'reflector-oracle')
    return oracleSteps(source, integer('thresholdBps', 1n, 10000n), integer('shockBps', 1n, 10000n),
      Number(integer('maxAgeSeconds', 1n, 31536000n)));
  if (preset === 'blend-market') return blendSteps(integer('priceAfter', 1n, 100000n, 400n));
  if (preset === 'soroswap-pool')
    return soroswapSteps(integer('swapAmount', 1n, 100000n, 100n), integer('withdrawShares', 1n, 2000n, 500n));
  if (preset === 'aquarius-pool')
    return aquariusSteps(integer('swapAmount', 1n, 100000n, 250n), integer('withdrawShares', 1n, 5000n, 1000n));
  if (preset === 'defindex-vault')
    return defindexSteps(integer('lossAmount', 1n, 999n, 100n), integer('redeemShares', 1n, 999n, 500n));
  if (preset === 'stellar-asset-controls')
    return assetSteps(integer('aliceLimit', 400n, 1000000n, 1000n), integer('transferAmount', 1n, 400n, 100n));
  if (preset === 'upgradeable-fixture') return upgradeFixtureSteps(integer('expectedVersion', 1n, 1000n, 2n));
  throw Error('This collection has no supported private preset.');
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
    steps: escrowSteps(10_000_000_000n, 250n),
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
    steps: oracleSteps(quote, 9000n, 7000n, 900),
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
  {
    id: 'blend-market',
    name: 'Blend local lending market',
    description:
      'Synthetic local fixture modelling supply, collateralized borrowing, oracle price movement and liquidation. Not upstream Blend bytecode.',
    requirements: [{ digest: DIGEST.lending, label: 'contracts/wasm/sorobox_lending.wasm' }],
    actors: [
      { name: 'Admin', xlm: '1000', role: 'Market admin' },
      { name: 'Alice', xlm: '1000', role: 'Borrower' },
      { name: 'Bob', xlm: '1000', role: 'Liquidator' },
    ],
    deployments: [{ alias: 'Market', digest: DIGEST.lending, deployer: 'Admin' }],
    steps: blendSteps(400n),
  },
  {
    id: 'soroswap-pool',
    name: 'Soroswap local pool',
    description:
      'Synthetic local constant-product pool fixture modelling add liquidity, quote, slippage rejection, swap and remove liquidity. Not upstream Soroswap bytecode.',
    requirements: [{ digest: DIGEST.pool, label: 'contracts/wasm/sorobox_pool.wasm' }],
    actors: [
      { name: 'Admin', xlm: '1000', role: 'Pool creator' },
      { name: 'Alice', xlm: '1000', role: 'Liquidity provider and trader' },
    ],
    deployments: [{ alias: 'Pool', digest: DIGEST.pool, deployer: 'Admin' }],
    steps: soroswapSteps(100n, 500n),
  },
  {
    id: 'aquarius-pool',
    name: 'Aquarius local pool',
    description:
      'Synthetic local pool fixture modelling deposit, swap limit, invalid withdrawal rejection and proportional withdrawal. Not upstream Aquarius bytecode.',
    requirements: [{ digest: DIGEST.pool, label: 'contracts/wasm/sorobox_pool.wasm' }],
    actors: [
      { name: 'Admin', xlm: '1000', role: 'Pool creator' },
      { name: 'Bob', xlm: '1000', role: 'Liquidity provider' },
      { name: 'Carol', xlm: '1000', role: 'Trader' },
    ],
    deployments: [{ alias: 'Pool', digest: DIGEST.pool, deployer: 'Admin' }],
    steps: aquariusSteps(250n, 1000n),
  },
  {
    id: 'defindex-vault',
    name: 'DeFindex local vault',
    description:
      'Synthetic local vault fixture modelling deposit shares, manager-only strategy allocation, reported loss, rounded redemption and invalid redemption rejection. Not upstream DeFindex bytecode.',
    requirements: [{ digest: DIGEST.vault, label: 'contracts/wasm/sorobox_vault.wasm' }],
    actors: [
      { name: 'Admin', xlm: '1000', role: 'Vault manager' },
      { name: 'Alice', xlm: '1000', role: 'Depositor' },
    ],
    deployments: [{ alias: 'Vault', digest: DIGEST.vault, deployer: 'Admin' }],
    steps: defindexSteps(100n, 500n),
  },
  {
    id: 'stellar-asset-controls',
    name: 'Stellar asset controls',
    description:
      'Synthetic local asset fixture modelling issuer trustlines, authorization, mint limits, transfers and revoked-account rejection. Not the on-chain Stellar Asset Contract bytecode.',
    requirements: [{ digest: DIGEST.asset, label: 'contracts/wasm/sorobox_asset.wasm' }],
    actors: [
      { name: 'Admin', xlm: '1000', role: 'Asset issuer' },
      { name: 'Alice', xlm: '1000', role: 'Authorized holder' },
      { name: 'Bob', xlm: '1000', role: 'Second holder' },
      { name: 'Carol', xlm: '1000', role: 'Holder without a trustline' },
    ],
    deployments: [{ alias: 'Asset', digest: DIGEST.asset, deployer: 'Admin' }],
    steps: assetSteps(1000n, 100n),
  },
  {
    id: 'upgradeable-fixture',
    name: 'Upgradeable contract fixture',
    description:
      'Admin-gated in-place upgrade from local v1 to v2 with rejected unauthorized operator and preserved state. Smart-account authorization stays disabled on unqualified profiles.',
    requirements: [
      { digest: DIGEST.upgradeableV1, label: 'contracts/wasm/sorobox_upgradeable.wasm' },
      { digest: DIGEST.upgradeableV2, label: 'contracts/wasm/sorobox_upgradeable_v2.wasm' },
    ],
    actors: [
      { name: 'Admin', xlm: '1000', role: 'Upgrade administrator' },
      { name: 'Other', xlm: '1000', role: 'Unauthorized operator' },
    ],
    installations: ['art_' + DIGEST.upgradeableV2],
    deployments: [
      { alias: 'App', digest: DIGEST.upgradeableV1, deployer: 'Admin', constructorArgs: [addr('Admin')] },
    ],
    steps: upgradeFixtureSteps(),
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
