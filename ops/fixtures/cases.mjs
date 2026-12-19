// Declarative Stage 3 compatibility cases. This file contains test data only;
// ops/fixtures-execution.mjs interprets these generic operations through the
// production Lab/PlaygroundService. No production code reads this module.

const T = (type, value) => ({ type, value });
const addr = (actor) => ({ actorRef: actor });
const str = (value) => T('string', value);
const sym = (value) => T('symbol', value);
const u32 = (value) => T('u32', String(value));
const i32 = (value) => T('i32', String(value));
const u64 = (value) => T('u64', String(value));
const i64 = (value) => T('i64', String(value));
const i128 = (value) => T('i128', String(value));
const bool = (value) => T('bool', value);
const bytes = (value) => T('bytes', value);
const bytesN = (n, value) => T(`BytesN<${n}>`, value);
const VOID = T('void', 'void');
const UNIT = T('()', []);
const actorAddress = (name) => ({ actorAddress: name });
const deploymentAddress = (alias) => ({ deploymentAddress: alias });
const contract = (alias) => T('address', { deploymentAddress: alias });
const fixtureSha = (id) => ({ fixtureSha256: id });
const memoryTyped = (name) => ({ memoryTyped: name });
const sortedAddress = (aliases, index) => ({ sortedDeploymentAddress: { aliases, index } });
const sortedContract = (aliases, index) => T('address', sortedAddress(aliases, index));

const optNone = (type) => T(`Option<${type}>`, { present: false });
const optSome = (type, value) => T(`Option<${type}>`, { present: true, value });
const sumVec = (values) => T('Vec<i32>', values.map((v) => i32(v)));

const i32Range = { type: 'i32', value: '2147483647' };
const u64Max = '18446744073709551615';

function scenarioSumStep(id, values, expected) {
  return {
    id,
    kind: 'assert',
    actor: 'Alice',
    deployment: 'Sum',
    fn: 'sum',
    args: [{ deploymentRef: 'Add' }, sumVec(values)],
    expected: i32(expected),
    compare: 'eq',
  };
}

const zeroBytes65 = '11'.repeat(65);

// A plain source signature must never authorize a contract wallet. The
// positive contract-credential checks are tracked separately below.
const walletFunds = { alias:'Funds', fixture:'SB5', deployer:'Admin' };
const walletProtection = [
  { op:'apply', phase:'apply', deployment:'Funds', name:'fund_wallet', fn:'initialize', args:[contract('Wallet'),i128(100)], expectResult:VOID },
  { op:'simulate', phase:'simulate', deployment:'Funds', name:'source_cannot_spend_wallet_funds', fn:'transfer', args:[contract('Wallet'),addr('Admin'),i128(1)], expectFailure:true, expectError:{domain:'authorization'} },
  { op:'read', phase:'assert', deployment:'Funds', name:'wallet_funds_unchanged', fn:'balance', args:[contract('Wallet')], expectResult:i128(100) },
];

const tokenState = (phase) => [
  { op:'read',phase:'assert',deployment:'V1',fn:'total_supply',args:[],name:phase+'_supply',expectResult:i128(100) },
  { op:'read',phase:'assert',deployment:'V1',fn:'get_admin',args:[],name:phase+'_admin',expectResult:optSome('address',T('address',actorAddress('Admin'))) },
  { op:'read',phase:'assert',deployment:'V1',fn:'balance',args:[addr('Admin')],name:phase+'_balance',expectResult:i128(100) },
];

export const CASES = {
  SB1: {
    sessions: [
      {
        name: 'workerA',
        actors: [{ name: 'Alice', xlm: '1000' }],
        deployments: [{ alias: 'Statebox', fixture: 'SB1', deployer: 'Alice' }],
        operations: [
          { op: 'read', phase: 'simulate', name: 'A_starts_at_zero', fn: 'get', deployment: 'Statebox', expectResult: u64(0) },
          { op: 'simulate', phase: 'simulate', name: 'add5_simulates_5_without_receipt', fn: 'add', args: [u64(5)], expectResult: u64(5), expectNoReceipt: true },
          { op: 'read', phase: 'assert', name: 'A_stays_zero_after_simulation', fn: 'get', expectResult: u64(0) },
          { op: 'apply', phase: 'apply', name: 'apply_set17', fn: 'set', args: [u64(17)], expectResult: VOID },
          { op: 'read', phase: 'assert', name: 'read_set17', fn: 'get', expectResult: u64(17) },
          { op: 'apply', phase: 'apply', name: 'apply_add5', fn: 'add', args: [u64(5)], expectResult: u64(22) },
          { op: 'read', phase: 'assert', name: 'read_add22', fn: 'get', expectResult: u64(22) },
          { op: 'reset', phase: 'replay', name: 'reset_A', probeFn: 'get' },
          { op: 'read', phase: 'assert', name: 'A_reset_to_zero', fn: 'get', expectResult: u64(0) },
        ],
      },
      {
        name: 'workerB',
        actors: [{ name: 'Alice', xlm: '1000' }],
        deployments: [{ alias: 'Statebox', fixture: 'SB1', deployer: 'Alice' }],
        operations: [
          { op: 'read', phase: 'simulate', name: 'B_starts_at_zero', fn: 'get', deployment: 'Statebox', expectResult: u64(0) },
          { op: 'read', phase: 'assert', name: 'B_remains_at_zero', fn: 'get', deployment: 'Statebox', expectResult: u64(0) },
        ],
      },
    ],
  },
  SB2: {
    sessions:[{name:'Metadata28',deployments:[{alias:'State',fixture:'SB2',deployer:'Alice'}],operations:[
      {op:'read',phase:'assert',fn:'get',name:'metadata_probe_28',expectResult:u64(0)}
    ]}],
  },
  SB3: {
    sessions: [{
      name: 'signedCompare',
      actors: [{ name: 'Alice', xlm: '1000' }],
      deployments: [{ alias: 'Compare', fixture: 'SB3', deployer: 'Alice' }],
      operations: [
        { op: 'simulate', phase: 'simulate', name: 'minus2_not_above_zero', fn: 'is_above', args: [i64(-2), i64(0)], expectResult: bool(false), expectNoReceipt: true },
        { op: 'simulate', phase: 'simulate', name: 'three_above_zero', fn: 'is_above', args: [i64(3), i64(0)], expectResult: bool(true), expectNoReceipt: true },
      ],
    }],
  },
  SB4: {
    sessions: [{
      name: 'scalarConstructorAndBytes',
      actors: [{ name: 'Alice', xlm: '1000' }],
      deployments: [{ alias: 'Edge', fixture: 'SB4', deployer: 'Alice', constructorArgs: [u64(1)] }],
      operations: [
        { op: 'read', phase: 'assert', name: 'constructor_seed_ping', fn: 'ping', expectResult: u32(1) },
        { op: 'read', phase: 'assert', name: 'echo_empty_bytes', fn: 'echo', args: [bytes('')], expectResult: bytes('') },
        { op: 'read', phase: 'assert', name: 'echo_roundtrip_00ff80', fn: 'echo', args: [bytes('00ff80')], expectResult: bytes('00ff80') },
        { op: 'expect_input_reject', phase: 'simulate', name: 'malformed_hex_rejected', fn: 'echo', args: [bytes('0g')], match: /hexadecimal/i },
        { op: 'expect_input_reject', phase: 'simulate', name: 'odd_hex_rejected', fn: 'echo', args: [bytes('abc')], match: /hexadecimal/i },
      ],
    }],
  },
  SB5: {
    sessions: [{
      name: 'twoActorBalances', signed: true,
      actors: [{ name: 'Alice', xlm: '1000' }, { name: 'Bob', xlm: '1000' }],
      deployments: [{ alias: 'Balances', fixture: 'SB5', deployer: 'Alice' }],
      operations: [
        { op: 'apply', phase: 'apply', name: 'initialize_alice_1000', fn: 'initialize', args: [addr('Alice'), i128(1000)], expectResult: VOID },
        { op: 'simulate', phase: 'simulate', name: 'reject_wrong_signature', fn: 'transfer', actor: 'Bob', args: [addr('Alice'), addr('Bob'), i128(100)], expectFailure: true, expectError: { domain: 'authorization' } },
        { op: 'read', phase: 'assert', name: 'wrong_signer_left_alice_1000', fn: 'balance', args: [addr('Alice')], expectResult: i128(1000) },
        { op: 'simulate', phase: 'simulate', name: 'simulate_transfer_100', fn: 'transfer', args: [addr('Alice'), addr('Bob'), i128(100)], expectResult: VOID, expectNoReceipt: true },
        { op: 'read', phase: 'assert', name: 'simulation_left_alice_1000', fn: 'balance', args: [addr('Alice')], expectResult: i128(1000) },
        { op: 'read', phase: 'assert', name: 'simulation_left_bob_0', fn: 'balance', args: [addr('Bob')], expectResult: i128(0) },
        { op: 'apply', phase: 'apply', name: 'apply_transfer_100', fn: 'transfer', args: [addr('Alice'), addr('Bob'), i128(100)], expectResult: VOID },
        { op: 'read', phase: 'assert', name: 'after_transfer_alice_900', fn: 'balance', args: [addr('Alice')], expectResult: i128(900) },
        { op: 'read', phase: 'assert', name: 'after_transfer_bob_100', fn: 'balance', args: [addr('Bob')], expectResult: i128(100) },
        { op: 'simulate', phase: 'simulate', name: 'excess_transfer_rejected', fn: 'transfer', args: [addr('Alice'), addr('Bob'), i128(2000)], expectFailure: true, expectError: { domain: 'contract' } },
        { op: 'read', phase: 'assert', name: 'rejected_transfer_left_alice_900', fn: 'balance', args: [addr('Alice')], expectResult: i128(900) },
        { op: 'read', phase: 'assert', name: 'rejected_transfer_left_bob_100', fn: 'balance', args: [addr('Bob')], expectResult: i128(100) },
        {
          op: 'save_scenario', phase: 'replay', name: 'save_transfer_100', scenarioName: 'Transfer 100',
          steps: [
            { id: 'init', kind: 'apply', actor: 'Alice', fn: 'initialize', args: [addr('Alice'), i128(1000)] },
            { id: 'xfer', kind: 'apply', actor: 'Alice', fn: 'transfer', args: [addr('Alice'), addr('Bob'), i128(100)] },
            { id: 'a1', kind: 'assert', actor: 'Alice', fn: 'balance', args: [addr('Alice')], expected: i128(900), compare: 'eq' },
            { id: 'b1', kind: 'assert', actor: 'Alice', fn: 'balance', args: [addr('Bob')], expected: i128(100), compare: 'eq' },
          ],
        },
        { op: 'replay_scenario', phase: 'replay', name: 'replay_transfer_100', expectResults: [VOID, VOID, i128(900), i128(100)], rememberReports: { runIdKey: 'report100' }, rememberContracts: true },
        {
          op: 'save_scenario', phase: 'replay', name: 'edit_transfer_to_250', scenarioName: 'Transfer 100',
          steps: [
            { id: 'init', kind: 'apply', actor: 'Alice', fn: 'initialize', args: [addr('Alice'), i128(1000)] },
            { id: 'xfer', kind: 'apply', actor: 'Alice', fn: 'transfer', args: [addr('Alice'), addr('Bob'), i128(250)] },
            { id: 'a1', kind: 'assert', actor: 'Alice', fn: 'balance', args: [addr('Alice')], expected: i128(750), compare: 'eq' },
            { id: 'b1', kind: 'assert', actor: 'Alice', fn: 'balance', args: [addr('Bob')], expected: i128(250), compare: 'eq' },
          ],
        },
        { op: 'replay_scenario', phase: 'replay', name: 'replay_edited_250_fresh_worker', expectResults: [VOID, VOID, i128(750), i128(250)], expectNewAddresses: true, assertRememberedUnchanged: 'report100' },
      ],
    }],
  },
  '01a': {
    sessions: [{
      name: 'signedAdd',
      actors: [{ name: 'Alice', xlm: '1000' }],
      deployments: [{ alias: 'Add', fixture: '01a', deployer: 'Alice' }],
      operations: [
        { op: 'simulate', phase: 'simulate', name: 'add_2_3_returns_5', fn: 'add', args: [i32(2), i32(3)], expectResult: i32(5), expectNoReceipt: true },
        { op: 'simulate', phase: 'simulate', name: 'add_negative_returns_1', fn: 'add', args: [i32(-2), i32(3)], expectResult: i32(1), expectNoReceipt: true },
        { op: 'simulate', phase: 'simulate', name: 'i32_upper_bound_rejects_overflow', fn: 'add', args: [i32Range, i32(1)], expectFailure: true, expectError: { domain: 'contract' } },
        { op: 'expect_input_reject', phase: 'simulate', name: 'i32_out_of_range_rejected_before_execution', fn: 'add', args: [T('i32', '2147483648'), i32(1)], match: /outside the i32 range/i },
      ],
    }],
  },
  '01b': {
    sessions: [{
      name: 'unsignedAdd',
      actors: [{ name: 'Alice', xlm: '1000' }],
      deployments: [{ alias: 'Add', fixture: '01b', deployer: 'Alice' }],
      operations: [
        { op: 'simulate', phase: 'simulate', name: 'beyond_safe_integer_exact', fn: 'add', args: [u64('9007199254740993'), u64('1')], expectResult: u64('9007199254740994'), expectNoReceipt: true },
        { op: 'expect_input_reject', phase: 'simulate', name: 'negative_u64_rejected', fn: 'add', args: [T('u64', '-1'), u64(1)], match: /outside.*u64 range|canonical decimal|decimal/i },
        { op: 'simulate', phase: 'simulate', name: 'u64_overflow_rejected', fn: 'add', args: [u64(u64Max), u64(1)], expectFailure: true, expectError: { domain: 'contract' } },
      ],
    }],
  },
  '01c': {
    sessions: [{
      name: 'fibonacciFixture',
      actors: [{ name: 'Alice', xlm: '1000' }],
      deployments: [{ alias: 'Fib', fixture: '01c', deployer: 'Alice' }],
      operations: [
        { op: 'observe_runtime', phase: 'simulate', name: 'main_under_normal_limits', fn: 'main', args: [], matchError: /Budget|ExceededLimit/i, errorStatus: 'BLOCKED', expectedIfSuccess: undefined },
      ],
    }],
  },
  '01d': {
    sessions: [{
      name: 'addSumWalkthrough',
      actors: [{ name: 'Alice', xlm: '1000' }],
      deployments: [{ alias: 'Add', fixture: '01a', deployer: 'Alice' }],
      operations: [
        { op: 'add_deployment', phase: 'deploy', name: 'deploy_sum_on_same_worker', fixture: '01d', alias: 'Sum', deployer: 'Alice' },
        { op: 'assert_deployments', phase: 'deploy', name: 'two_contracts_one_runtime_both_receipts', aliases: ['Add', 'Sum'] },
        { op: 'simulate', phase: 'simulate', name: 'sum_1_minus2_3_is_2', deployment: 'Sum', fn: 'sum', args: [{ deploymentRef: 'Add' }, sumVec([1, -2, 3])], expectResult: i32(2), expectNoReceipt: true },
        { op: 'simulate', phase: 'simulate', name: 'sum_empty_is_0', deployment: 'Sum', fn: 'sum', args: [{ deploymentRef: 'Add' }, sumVec([])], expectResult: i32(0), expectNoReceipt: true },
        { op: 'simulate', phase: 'simulate', name: 'sum_minus7_2_is_minus5', deployment: 'Sum', fn: 'sum', args: [{ deploymentRef: 'Add' }, sumVec([-7, 2])], expectResult: i32(-5), expectNoReceipt: true },
        { op: 'expect_input_reject', phase: 'simulate', name: 'invalid_vec_element_rejected', deployment: 'Sum', fn: 'sum', args: [{ deploymentRef: 'Add' }, T('Vec<i32>', [T('i32', '1.5')])], match: /canonical decimal/i },
        { op: 'expect_input_reject', phase: 'simulate', name: 'out_of_range_vec_element_rejected', deployment: 'Sum', fn: 'sum', args: [{ deploymentRef: 'Add' }, T('Vec<i32>', [T('i32', '2147483648')])], match: /outside the i32 range/i },
        { op: 'expect_step_reject', phase: 'simulate', name: 'unknown_contract_alias_rejected', step: { actor: 'Alice', deployment: 'Sum', fn: 'sum', args: [{ deploymentRef: 'Ghost' }, sumVec([1])] }, match: /Unknown deployment reference/i },
        { op: 'expect_scenario_reject', phase: 'replay', name: 'unknown_step_alias_rejected', scenarioName: 'bad alias', steps: [{ id: 'x', kind: 'assert', actor: 'Alice', deployment: 'Ghost', fn: 'sum', args: [{ deploymentRef: 'Add' }, sumVec([1])], expected: i32(1) }], match: /not part of this setup/i },
        { op: 'expect_preview_rejected', phase: 'apply', name: 'duplicate_preview_submission_rejected', deployment: 'Sum', fn: 'sum', args: [{ deploymentRef: 'Add' }, sumVec([1])], applyOnce: true },
        { op: 'read', phase: 'assert', name: 'read_view_still_2_after_duplicate', deployment: 'Sum', fn: 'sum', args: [{ deploymentRef: 'Add' }, sumVec([1, 1])], expectResult: i32(2) },
        { op: 'reset', phase: 'replay', name: 'reset_interactive_worker', probeFn: 'sum' },
        { op: 'read', phase: 'assert', name: 'fresh_worker_sum_still_2', deployment: 'Sum', fn: 'sum', args: [{ deploymentRef: 'Add' }, sumVec([1, -2, 3])], expectResult: i32(2) },
        {
          op: 'save_scenario', phase: 'replay', name: 'save_add_sum_scenario', scenarioName: 'Add + Sum vectors',
          steps: [
            scenarioSumStep('s1', [1, -2, 3], 2),
            scenarioSumStep('s2', [], 0),
            scenarioSumStep('s3', [-7, 2], -5),
          ],
        },
        { op: 'replay_scenario', phase: 'replay', name: 'replay_add_sum_fresh_worker', expectResults: [i32(2), i32(0), i32(-5)], rememberReports: { runIdKey: 'firstReplay' }, rememberContracts: true },
        { op: 'reload', phase: 'replay', name: 'reload_service_and_reject_old_handle', probeFn: 'sum' },
        { op: 'replay_scenario', phase: 'replay', name: 'replay_after_reload_new_addresses', expectResults: [i32(2), i32(0), i32(-5)], expectNewAddresses: true, assertRememberedUnchanged: 'firstReplay' },
        { op: 'expect_scenario_reject', phase: 'replay', name: 'stale_cross_worker_reference_rejected', scenarioName: 'stale ref', steps: [{ id: 'x', kind: 'assert', actor: 'Alice', deployment: 'Sum', fn: 'sum', args: [{ deploymentRef: 'Add' }, { ref: 'other-worker-step' }], expected: i32(1) }], match: /argument|type|previous/i },
      ],
    }],
  },
  '02a': {
    sessions: [{
      name: 'contractStorage',
      actors: [{ name: 'Alice', xlm: '1000' }],
      deployments: [{ alias: 'Storage', fixture: '02a', deployer: 'Alice' }],
      operations: [
        { op: 'apply', phase: 'apply', name: 'put_persistent_zero', fn: 'put_persistent', args: [sym('score'), u64(0)], expectResult: VOID },
        { op: 'read', phase: 'assert', name: 'persistent_zero_is_present', fn: 'has_persistent', args: [sym('score')], expectResult: bool(true) },
        { op: 'read', phase: 'assert', name: 'persistent_zero_reads_zero', fn: 'get_persistent', args: [sym('score')], expectResult: u64(0) },
        { op: 'apply', phase: 'apply', name: 'put_persistent_42', fn: 'put_persistent', args: [sym('score'), u64(42)], expectResult: VOID },
        { op: 'read', phase: 'assert', name: 'persistent_reads_42', fn: 'get_persistent', args: [sym('score')], expectResult: u64(42) },
        { op: 'apply', phase: 'apply', name: 'delete_persistent', fn: 'del_persistent', args: [sym('score')], expectResult: VOID },
        { op: 'read', phase: 'assert', name: 'persistent_absent_after_delete', fn: 'has_persistent', args: [sym('score')], expectResult: bool(false) },
        { op: 'apply', phase: 'apply', name: 'put_temporary_5', fn: 'put_temporary', args: [sym('temp'), u64(5)], expectResult: VOID },
        { op: 'read', phase: 'assert', name: 'temporary_reads_5', fn: 'get_temporary', args: [sym('temp')], expectResult: u64(5) },
        { op: 'apply', phase: 'apply', name: 'delete_temporary', fn: 'del_temporary', args: [sym('temp')], expectResult: VOID },
        { op: 'read', phase: 'assert', name: 'temporary_absent_after_delete', fn: 'has_temporary', args: [sym('temp')], expectResult: bool(false) },
        { op: 'apply', phase: 'apply', name: 'put_instance_9', fn: 'put_instance', args: [sym('inst'), u64(9)], expectResult: VOID },
        { op: 'read', phase: 'assert', name: 'instance_reads_9', fn: 'get_instance', args: [sym('inst')], expectResult: u64(9) },
        { op: 'apply', phase: 'apply', name: 'delete_instance', fn: 'del_instance', args: [sym('inst')], expectResult: VOID },
        { op: 'read', phase: 'assert', name: 'instance_absent_after_delete', fn: 'has_instance', args: [sym('inst')], expectResult: bool(false) },
        { op: 'apply', phase: 'apply', name: 'put_persistent_before_reset', fn: 'put_persistent', args: [sym('persist'), u64(7)], expectResult: VOID },
        { op: 'reset', phase: 'replay', name: 'reset_isolates_storage', probeFn: 'get_persistent' },
        { op: 'read', phase: 'assert', name: 'fresh_worker_storage_empty', fn: 'has_persistent', args: [sym('persist')], expectResult: bool(false) },
      ],
    }],
  },
  '02b': {
    sessions: [{
      name: 'constructorCustomKey',
      actors: [{ name: 'Alice', xlm: '1000' }],
      deployments: [{ alias: 'Ctor', fixture: '02b', deployer: 'Alice', constructorArgs: [u32(7), i64(-5)] }],
      operations: [
        { op: 'read', phase: 'assert', name: 'persistent_initialized_value', fn: 'get_data', args: [T('DataKey', { case: 'Persistent', values: [u32(7)] })], expectResult: optSome('i64', i64(-5)) },
        { op: 'read', phase: 'assert', name: 'temp_variant_missing', fn: 'get_data', args: [T('DataKey', { case: 'Temp', values: [u32(7)] })], expectResult: optNone('i64') },
        { op: 'read', phase: 'assert', name: 'instance_variant_missing', fn: 'get_data', args: [T('DataKey', { case: 'Instance', values: [u32(7)] })], expectResult: optNone('i64') },
        { op: 'read', phase: 'assert', name: 'other_key_absent', fn: 'get_data', args: [T('DataKey', { case: 'Persistent', values: [u32(8)] })], expectResult: optNone('i64') },
        { op: 'add_deployment', phase: 'deploy', name: 'second_same_digest_instance_zero', fixture: '02b', alias: 'CtorZero', deployer: 'Alice', constructorArgs: [u32(9), i64(0)] },
        { op: 'read', phase: 'assert', name: 'present_zero_is_some_zero', deployment: 'CtorZero', fn: 'get_data', args: [T('DataKey', { case: 'Persistent', values: [u32(9)] })], expectResult: optSome('i64', i64(0)) },
        { op: 'read', phase: 'assert', name: 'first_instance_state_independent', deployment: 'Ctor', fn: 'get_data', args: [T('DataKey', { case: 'Persistent', values: [u32(7)] })], expectResult: optSome('i64', i64(-5)) },
      ],
    }],
  },
  '03a': {
    sessions: [{
      name: 'errorFixture',
      actors: [{ name: 'Alice', xlm: '1000' }],
      deployments: [{ alias: 'Err', fixture: '03a', deployer: 'Alice' }],
      operations: [
        { op: 'read', phase: 'simulate', name: 'divide_2_returns_5', fn: 'divide', args: [u32(2)], expectResult: u32(5) },
        { op: 'simulate', phase: 'simulate', name: 'divide_0_rejected_generic_host', fn: 'divide', args: [u32(0)], expectFailure: true, expectError: { domain: 'contract' } },
        { op: 'simulate', phase: 'simulate', name: 'err_eek_maps_BADNESS_12345', fn: 'err_eek', args: [], expectFailure: true, expectError: { domain: 'contract', code: 12345, name: 'BADNESS' }, expectErrorCode: 12345, expectErrorName: 'BADNESS' },
        { op: 'simulate', phase: 'simulate', name: 'err_err_raw_contract_code', fn: 'err_err', args: [], expectFailure: true, expectError: { domain: 'contract', code: 12345 }, expectErrorCode: 12345, expectNoErrorName: true },
        { op: 'simulate', phase: 'simulate', name: 'ok_err_maps_BADNESS', fn: 'ok_err', args: [], expectFailure: true, expectError: { domain: 'contract', code: 12345, name: 'BADNESS' }, expectErrorCode: 12345, expectErrorName: 'BADNESS' },
        { op: 'simulate', phase: 'simulate', name: 'ok_val_err_maps_BADNESS', fn: 'ok_val_err', args: [], expectFailure: true, expectError: { domain: 'contract', code: 12345, name: 'BADNESS' }, expectErrorCode: 12345, expectErrorName: 'BADNESS' },
        { op: 'simulate', phase: 'simulate', name: 'raw_error_function', fn: 'err', args: [], expectFailure: true, expectError: { domain: 'contract', code: 12345 }, expectErrorCode: 12345 },
        { op: 'simulate', phase: 'simulate', name: 'raw_val_function_error', fn: 'val', args: [], expectFailure: true, expectError: { domain: 'contract', code: 12345 }, expectErrorCode: 12345 },
        { op: 'simulate', phase: 'simulate', name: 'missing_wasm_host_error', fn: 'missing_wasm', args: [], expectFailure: true, expectError: { domain: 'host' } },
        { op: 'simulate', phase: 'simulate', name: 'spoof_host_error', fn: 'spoof', args: [], expectFailure: true, expectError: { domain: 'host' } },
        { op: 'read', phase: 'assert', name: 'storage_updated_before_failure', fn: 'storage_updated', args: [], expectResult: bool(false) },
        { op: 'simulate', phase: 'simulate', name: 'fail_after_updates_rejected', fn: 'fail_after_updates', args: [addr('Alice')], expectFailure: true, expectError: { domain: 'any' } },
        { op: 'read', phase: 'assert', name: 'failure_left_storage_rolled_back', fn: 'storage_updated', args: [], expectResult: bool(false) },
        { op: 'simulate', phase: 'assert', name: 'mismatched_error_assertion_fails_explicitly', fn: 'err_eek', args: [], expectFailure: true, expectError: { domain: 'contract', code: 999 }, expectEntryError: /did not match/i },
      ],
    }],
  },
  '04a': {
    sessions: [{
      name: 'tokenFlow', signed: true,
      actors: [{ name: 'Admin', xlm: '1000' }, { name: 'Alice', xlm: '1000' }, { name: 'Bob', xlm: '1000' }],
      deployments: [{ alias: 'Token', fixture: '04a', deployer: 'Admin' }],
      operations: [
        { op: 'apply', phase: 'apply', name: 'initialize_admin_0_decimals', fn: 'initialize', actor: 'Admin', args: [addr('Admin'), u32(0), str('Test Token'), str('TEST')], expectResult: VOID },
        { op: 'apply', phase: 'apply', name: 'mint_alice_1000', fn: 'mint', actor: 'Admin', args: [addr('Alice'), i128(1000)], expectResult: VOID },
        { op: 'read', phase: 'assert', name: 'alice_starts_1000', fn: 'balance', args: [addr('Alice')], expectResult: i128(1000) },
        { op: 'read', phase: 'assert', name: 'bob_starts_0', fn: 'balance', args: [addr('Bob')], expectResult: i128(0) },
        { op: 'read', phase: 'assert', name: 'metadata_decimals', fn: 'decimals', args: [], expectResult: u32(0) },
        { op: 'read', phase: 'assert', name: 'metadata_name', fn: 'name', args: [], expectResult: str('Test Token') },
        { op: 'read', phase: 'assert', name: 'metadata_symbol', fn: 'symbol', args: [], expectResult: str('TEST') },
        { op: 'simulate', phase: 'simulate', name: 'reject_wrong_signature', fn: 'transfer', actor: 'Bob', args: [addr('Alice'), addr('Bob'), i128(100)], expectFailure: true, expectError: { domain: 'authorization' } },
        { op: 'read', phase: 'assert', name: 'wrong_signer_left_alice_1000', fn: 'balance', args: [addr('Alice')], expectResult: i128(1000) },
        { op: 'simulate', phase: 'simulate', name: 'simulate_transfer_100', fn: 'transfer', actor: 'Alice', args: [addr('Alice'), addr('Bob'), i128(100)], expectResult: VOID, expectNoReceipt: true },
        { op: 'read', phase: 'assert', name: 'simulation_left_alice_1000', fn: 'balance', args: [addr('Alice')], expectResult: i128(1000) },
        { op: 'read', phase: 'assert', name: 'simulation_left_bob_0', fn: 'balance', args: [addr('Bob')], expectResult: i128(0) },
        { op: 'apply', phase: 'apply', name: 'transfer_100_applied', fn: 'transfer', actor: 'Alice', args: [addr('Alice'), addr('Bob'), i128(100)], expectResult: VOID },
        { op: 'read', phase: 'assert', name: 'after_transfer_alice_900', fn: 'balance', args: [addr('Alice')], expectResult: i128(900) },
        { op: 'read', phase: 'assert', name: 'after_transfer_bob_100', fn: 'balance', args: [addr('Bob')], expectResult: i128(100) },
        { op: 'simulate', phase: 'simulate', name: 'excess_transfer_2000_rejected', fn: 'transfer', actor: 'Alice', args: [addr('Alice'), addr('Bob'), i128(2000)], expectFailure: true, expectError: { domain: 'contract' } },
        { op: 'read', phase: 'assert', name: 'rejection_left_alice_900', fn: 'balance', args: [addr('Alice')], expectResult: i128(900) },
        { op: 'read', phase: 'assert', name: 'rejection_left_bob_100', fn: 'balance', args: [addr('Bob')], expectResult: i128(100) },
        { op: 'apply', phase: 'apply', name: 'approve_bob_50', fn: 'approve', actor: 'Alice', args: [addr('Alice'), addr('Bob'), i128(50), T('u32', { ledgerPlus: 1000 })], expectResult: VOID },
        { op: 'read', phase: 'assert', name: 'allowance_is_50', fn: 'allowance', args: [addr('Alice'), addr('Bob')], expectResult: i128(50) },
        { op: 'apply', phase: 'apply', name: 'delegated_transfer_25', fn: 'transfer_from', actor: 'Bob', args: [addr('Bob'), addr('Alice'), addr('Bob'), i128(25)], expectResult: VOID },
        { op: 'read', phase: 'assert', name: 'delegated_alice_875', fn: 'balance', args: [addr('Alice')], expectResult: i128(875) },
        { op: 'read', phase: 'assert', name: 'delegated_bob_125', fn: 'balance', args: [addr('Bob')], expectResult: i128(125) },
        { op: 'read', phase: 'assert', name: 'allowance_after_delegated', fn: 'allowance', args: [addr('Alice'), addr('Bob')], expectResult: i128(25) },
        { op: 'apply', phase: 'apply', name: 'burn_bob_25', fn: 'burn', actor: 'Bob', args: [addr('Bob'), i128(25)], expectResult: VOID },
        { op: 'read', phase: 'assert', name: 'burned_bob_100', fn: 'balance', args: [addr('Bob')], expectResult: i128(100) },
      ],
    }],
  },
  '07a': {
    sessions: [{
      name: 'upgradeableV1', signed: true,
      actors: [{ name: 'Admin', xlm: '1000' }, { name: 'Other', xlm: '1000' }],
      deployments: [
        { alias: 'Oz', fixture: '07a', deployer: 'Admin', constructorArgs: [addr('Admin')] },
        { alias: 'Next', fixture: 'SB1', deployer: 'Admin' },
      ],
      operations: [
        { op: 'expect_input_reject', phase: 'simulate', name: 'reject_31_byte_hash', fn: 'upgrade', actor: 'Admin', args: [bytesN(32, '22'.repeat(31)), addr('Admin')], match: /Expected exactly 32 bytes/i },
        { op: 'simulate', phase: 'simulate', name: 'unauthorized_operator_rejected', fn: 'upgrade', actor: 'Other', args: [bytesN(32, fixtureSha('SB1')), addr('Other')], expectFailure: true, expectError: { domain: 'contract', code: 1 } },
        { op: 'simulate', phase: 'simulate', name: 'reject_impersonated_admin', fn: 'upgrade', actor: 'Other', args: [bytesN(32, fixtureSha('SB1')), addr('Admin')], expectFailure: true, expectError: { domain: 'authorization' } },
        { op: 'apply', phase: 'apply', name: 'authorized_upgrade_receipt', fn: 'upgrade', actor: 'Admin', args: [bytesN(32, fixtureSha('SB1')), addr('Admin')], expectResult: VOID },
        { op: 'verify_code', phase: 'assert', name: 'upgrade_updates_code_identity', deployment: 'Oz', expectedSha256: fixtureSha('SB1') },
        { op: 'read', phase: 'assert', name: 'read_new_get_after_upgrade', deployment: 'Oz', fn: 'get', actor: 'Admin', args: [], expectResult: u64(0) },
        { op: 'expect_input_reject', phase: 'simulate', name: 'removed_upgrade_method_rejected', deployment: 'Oz', fn: 'upgrade', actor: 'Admin', args: [], match: /missing or unsupported/i },
      ],
    }],
  },
  '07e': {
    sessions: [{
      name: 'demoWallet', signed: true,
      actors: [{ name: 'Admin', xlm: '1000' }],
      deployments: [{ alias: 'Wallet', fixture: '07e', deployer: 'Admin', constructorArgs: [bytes('0102'), bytesN(65, zeroBytes65)] }, walletFunds],
      operations: [
        { op: 'expect_plan_reject', phase: 'deploy', name: 'reject_64_byte_public_key', deployments: [{ fixture: '07e', alias: 'BadWallet', deployer: 'Admin', constructorArgs: [bytes('0102'), bytesN(65, '11'.repeat(64))] }], match: /Expected exactly 65 bytes/i },
        { op: 'assert_deployments', phase: 'deploy', name: 'deployed_with_no_selectable_methods', aliases: ['Wallet','Funds'] },
        ...walletProtection,
      ],
    }],
    staticChecks: [
      { phase: 'inspect', name: 'context_builtin_resolved', status: 'PASS', reason: 'Built-in soroban-sdk 25.3.2 auth::Context resolves for Protocol 23; __check_auth is kept as a host callback and excluded from selectable functions.' },
    ],
    blocked: [{
      phase: 'authorization',
      name: 'host_driven_check_auth_flow',
      reason: 'The signed worker enforces source accounts only. Contract wallet credentials are unsupported. __check_auth cannot be exercised as an ordinary callable method; valid and invalid host-driven evidence remains open.',
    }],
  },
  '07b': {
    sessions:[{name:'SignedToken',signed:true,actors:[{name:'Admin',xlm:'50'},{name:'Bob',xlm:'50'}],
      deployments:[{alias:'V1',fixture:'07b',deployer:'Admin',constructorArgs:[addr('Admin'),i128(100)]}],
      operations:[
        ...tokenState('initial'),
        {op:'apply',phase:'apply',fn:'transfer',args:[addr('Admin'),addr('Bob'),i128(10)],name:'signed_transfer',expectResult:VOID},
        {op:'read',phase:'assert',fn:'balance',args:[addr('Bob')],name:'recipient_balance',expectResult:i128(10)}
      ]}],
  },
  '07c': {
    sessions:[{name:'Migration',signed:true,actors:[{name:'Admin',xlm:'50'}],
      deployments:[{alias:'V1',fixture:'07b',deployer:'Admin',constructorArgs:[addr('Admin'),i128(100)]},{alias:'V2',fixture:'07c',deployer:'Admin'}],
      operations:[
        ...['manager','migrator'].map(role=>({op:'apply',phase:'apply',deployment:'V1',fn:'grant_role',args:[addr('Admin'),sym(role),addr('Admin')],name:'grant_'+role,expectResult:VOID})),
        ...tokenState('before_migration'),
        ...['manager','migrator'].map(role=>({op:'read',phase:'assert',deployment:'V1',fn:'has_role',args:[addr('Admin'),sym(role)],name:'before_'+role,expectResult:optSome('u32',u32(0))})),
        {op:'apply',phase:'apply',deployment:'V1',fn:'upgrade',args:[bytesN(32,fixtureSha('07c')),addr('Admin')],name:'upgrade_to_v2',expectResult:VOID},
        {op:'verify_code',phase:'assert',deployment:'V1',name:'verify_v2_digest',expectedSha256:fixtureSha('07c')},
        {op:'apply',phase:'apply',deployment:'V1',fn:'migrate',args:[addr('Admin')],name:'migrate_v2',expectResult:VOID},
        ...tokenState('after_migration'),
        ...['manager','migrator'].map(role=>({op:'read',phase:'assert',deployment:'V1',fn:'has_role',args:[addr('Admin'),sym(role)],name:'after_'+role,expectResult:optSome('u32',u32(0))}))
      ]}],
  },
  '07d': {
    sessions:[{name:'SmartAccount',signed:true,actors:[{name:'Admin',xlm:'50'}],
      deployments:[{alias:'Wallet',fixture:'07d',deployer:'Admin',constructorArgs:[str('Wallet'),T('Vec<Signer>',[T('Signer',{case:'Delegated',values:[addr('Admin')]})]),T('Map<address, val>',[])]},walletFunds],
      operations:[
        {op:'assert_deployments',phase:'deploy',name:'smart_account_deployed',aliases:['Wallet','Funds']},
        {op:'read',phase:'assert',deployment:'Wallet',fn:'get_context_rules_count',args:[],name:'initial_context_rule',expectResult:u32(1)},
        ...walletProtection
      ]}],
    blocked:[{phase:'authorization',name:'multisig_policy_authorization',reason:'The worker verifies a single source signature. Exercising a smart account policy with sufficient and insufficient delegated credentials requires wallet-specific signing.'}],
  },
  '05b': {
    sessions: [{
      name: 'blendFactory',
      actors: [{ name: 'Admin', xlm: '1000' }, { name: 'Alice', xlm: '1000' }, { name: 'Bob', xlm: '1000' }],
      deployments: [
        { alias: 'PoolCode', fixture: '05a', deployer: 'Admin', constructorArgs: [addr('Admin'), str('Private test'), addr('Alice'), u32(1000000), u32(5), i128(0), addr('Bob'), addr('Alice')] },
        { alias: 'Factory', fixture: '05b', deployer: 'Admin', constructorArgs: [T('PoolInitMeta', { backstop: addr('Bob'), blnd_id: addr('Alice'), pool_hash: T('BytesN<32>', fixtureSha('05a')) })] },
      ],
      operations: [
        { op: 'expect_plan_reject', phase: 'deploy', name: 'reject_31_byte_pool_hash', deployments: [{ fixture: '05b', alias: 'BadFactory', deployer: 'Admin', constructorArgs: [T('PoolInitMeta', { backstop: addr('Bob'), blnd_id: addr('Alice'), pool_hash: bytesN(32, '22'.repeat(31)) })] }], match: /Expected exactly 32 bytes/i },
        { op: 'apply', phase: 'apply', name: 'deploy_child_pool', deployment: 'Factory', fn: 'deploy', actor: 'Admin', args: [addr('Admin'), str('Child pool'), bytesN(32, '11'.repeat(32)), addr('Alice'), u32(1000000), u32(5), i128(0)], saveResultAs: 'childPool' },
        { op: 'assert_distinct_address', phase: 'assert', name: 'child_address_distinct', addressFrom: 'childPool' },
        { op: 'read', phase: 'assert', name: 'child_registered_as_pool', deployment: 'Factory', fn: 'is_pool', args: [memoryTyped('childPool')], expectResult: bool(true) },
        { op: 'read', phase: 'assert', name: 'unrelated_address_not_pool', deployment: 'Factory', fn: 'is_pool', args: [addr('Alice')], expectResult: bool(false) },
        { op: 'verify_address_code', phase: 'assert', name: 'child_uses_intended_pool_code', addressFrom: 'childPool', expectedSha256: fixtureSha('05a') },
        {
          op: 'save_scenario', phase: 'replay', name: 'save_factory_child_scenario', scenarioName: 'Factory child pool',
          steps: [
            { id: 'deploy', kind: 'apply', actor: 'Admin', deployment: 'Factory', fn: 'deploy', args: [addr('Admin'), str('Replay pool'), bytesN(32, '33'.repeat(32)), addr('Alice'), u32(1000000), u32(5), i128(0)] },
            { id: 'is', kind: 'assert', actor: 'Admin', deployment: 'Factory', fn: 'is_pool', args: [{ ref: 'deploy' }], expected: bool(true), compare: 'eq' },
          ],
        },
        { op: 'replay_scenario', phase: 'replay', name: 'replay_factory_child_fresh_worker', expectState: 'passed' },
      ],
    }],
  },
  '05c': {
    sessions: [{
      name: 'blendBackstop',
      actors: [{ name: 'Admin', xlm: '1000' }, { name: 'Alice', xlm: '1000' }, { name: 'Bob', xlm: '1000' }],
      deployments: [
        { alias: 'PoolCode', fixture: '05a', deployer: 'Admin', constructorArgs: [addr('Admin'), str('Private pool'), addr('Alice'), u32(1000000), u32(5), i128(0), addr('Bob'), addr('Alice')] },
        { alias: 'BackstopToken', fixture: '04a', deployer: 'Admin' },
        { alias: 'Factory', fixture: '05b', deployer: 'Admin', constructorArgs: [T('PoolInitMeta', { backstop: addr('Bob'), blnd_id: addr('Alice'), pool_hash: T('BytesN<32>', fixtureSha('05a')) })] },
        {
          alias: 'Backstop', fixture: '05c', deployer: 'Admin',
          constructorArgs: [
            { deploymentRef: 'BackstopToken' }, addr('Bob'), addr('Admin'), addr('Alice'), { deploymentRef: 'Factory' },
            T('Vec<(address, i128)>', [T('(address, i128)', [addr('Alice'), i128(100)])]),
          ],
        },
      ],
      operations: [
        { op: 'apply', phase: 'apply', name: 'init_backstop_token', deployment: 'BackstopToken', fn: 'initialize', actor: 'Admin', args: [addr('Admin'), u32(7), str('Backstop LP'), str('BLP')], expectResult: VOID },
        { op: 'apply', phase: 'apply', name: 'mint_backstop_tokens_to_alice', deployment: 'BackstopToken', fn: 'mint', actor: 'Admin', args: [addr('Alice'), i128(100000000)], expectResult: VOID },
        { op: 'apply', phase: 'apply', name: 'deploy_registered_pool_child', deployment: 'Factory', fn: 'deploy', actor: 'Admin', args: [addr('Admin'), str('Child pool'), bytesN(32, '55'.repeat(32)), addr('Alice'), u32(1000000), u32(5), i128(0)], saveResultAs: 'poolChild' },
        { op: 'assert_distinct_address', phase: 'assert', name: 'pool_child_distinct', addressFrom: 'poolChild' },
        { op: 'read', phase: 'assert', name: 'factory_registers_child_pool', deployment: 'Factory', fn: 'is_pool', args: [memoryTyped('poolChild')], expectResult: bool(true) },
        { op: 'verify_address_code', phase: 'assert', name: 'child_uses_pool_code', addressFrom: 'poolChild', expectedSha256: fixtureSha('05a') },
        { op: 'read', phase: 'assert', name: 'backstop_token_address', deployment: 'Backstop', fn: 'backstop_token', args: [], expectResult: contract('BackstopToken') },
        { op: 'read', phase: 'assert', name: 'reward_zone_vec', deployment: 'Backstop', fn: 'reward_zone', args: [], expectResult: T('Vec<address>', []) },
        { op: 'read', phase: 'assert', name: 'structured_balance_before_deposit', deployment: 'Backstop', fn: 'user_balance', args: [memoryTyped('poolChild'), addr('Alice')], expectResult: T('UserBalance', { q4w: T('Vec<Q4W>', []), shares: i128(0) }) },
        { op: 'read', phase: 'assert', name: 'alice_token_balance_before', deployment: 'BackstopToken', fn: 'balance', args: [addr('Alice')], expectResult: i128(100000000) },
        { op: 'apply', phase: 'apply', name: 'private_deposit_to_registered_pool', deployment: 'Backstop', fn: 'deposit', actor: 'Alice', args: [addr('Alice'), memoryTyped('poolChild'), i128(1000000)], saveResultAs: 'sharesMinted' },
        { op: 'read', phase: 'assert', name: 'structured_balance_after_deposit', deployment: 'Backstop', fn: 'user_balance', args: [memoryTyped('poolChild'), addr('Alice')], expectResult: T('UserBalance', { q4w: T('Vec<Q4W>', []), shares: memoryTyped('sharesMinted') }) },
        { op: 'read', phase: 'assert', name: 'alice_token_balance_after', deployment: 'BackstopToken', fn: 'balance', args: [addr('Alice')], expectResult: i128(99000000) },
        { op: 'read', phase: 'assert', name: 'backstop_received_tokens', deployment: 'BackstopToken', fn: 'balance', args: [contract('Backstop')], expectResult: i128(1000000) },
      ],
    }],
  },
  '05a': {
    dependencies: ['blend-comet'],
    sessions: [{
      name: 'blendPool',
      actors: [{ name: 'Admin', xlm: '1000' }, { name: 'Alice', xlm: '1000' }, { name: 'Bob', xlm: '1000' }],
      deployments: [
        { alias: 'BlndToken', fixture: '04a', deployer: 'Admin' },
        { alias: 'UsdcToken', fixture: '04a', deployer: 'Admin' },
        { alias: 'Comet', fixture: 'blend-comet', deployer: 'Admin' },
        { alias: 'Backstop', fixture: '05c', deployer: 'Admin', constructorArgs: [{ deploymentRef: 'Comet' }, addr('Bob'), { deploymentRef: 'BlndToken' }, { deploymentRef: 'UsdcToken' }, addr('Bob'), T('Vec<(address, i128)>', [])] },
        { alias: 'Pool', fixture: '05a', deployer: 'Admin', constructorArgs: [addr('Admin'), str('Private test'), addr('Alice'), u32(1000000), u32(5), i128(0), { deploymentRef: 'Backstop' }, { deploymentRef: 'BlndToken' }] },
      ],
      operations: [
        { op: 'apply', phase: 'apply', name: 'init_blnd_token', deployment: 'BlndToken', fn: 'initialize', actor: 'Admin', args: [addr('Admin'), u32(7), str('BLND'), str('BLND')], expectResult: VOID },
        { op: 'apply', phase: 'apply', name: 'init_usdc_token', deployment: 'UsdcToken', fn: 'initialize', actor: 'Admin', args: [addr('Admin'), u32(7), str('USDC'), str('USDC')], expectResult: VOID },
        { op: 'apply', phase: 'apply', name: 'mint_blnd_to_admin', deployment: 'BlndToken', fn: 'mint', actor: 'Admin', args: [addr('Admin'), i128(20000000000)], expectResult: VOID },
        { op: 'apply', phase: 'apply', name: 'mint_usdc_to_admin', deployment: 'UsdcToken', fn: 'mint', actor: 'Admin', args: [addr('Admin'), i128(250000000)], expectResult: VOID },
        { op: 'apply', phase: 'apply', name: 'init_comet_lp_pool', deployment: 'Comet', fn: 'init', actor: 'Admin', args: [addr('Admin'), T('Vec<address>', [contract('BlndToken'), contract('UsdcToken')]), T('Vec<i128>', [i128(8000000), i128(2000000)]), T('Vec<i128>', [i128(10000000000), i128(250000000)]), i128(30000)], expectResult: VOID },
        { op: 'apply', phase: 'apply', name: 'mint_reserve_tokens_to_alice', deployment: 'BlndToken', fn: 'mint', actor: 'Admin', args: [addr('Alice'), i128(1000000000)], expectResult: VOID },
        { op: 'read', phase: 'assert', name: 'admin_constructor', deployment: 'Pool', fn: 'get_admin', args: [], expectResult: T('address', actorAddress('Admin')) },
        { op: 'read', phase: 'assert', name: 'pool_config_setup_status', deployment: 'Pool', fn: 'get_config', args: [], expectResult: T('PoolConfig', { bstop_rate: u32(1000000), max_positions: u32(5), min_collateral: i128(0), oracle: T('address', actorAddress('Alice')), status: u32(6) }) },
        {
          op: 'apply', phase: 'apply', name: 'queue_set_reserve_struct', deployment: 'Pool', fn: 'queue_set_reserve', actor: 'Admin',
          args: [
            contract('BlndToken'),
            T('ReserveConfig', {
              c_factor: u32(7500000), decimals: u32(7), enabled: bool(true), index: u32(0), l_factor: u32(7500000),
              max_util: u32(9500000), r_base: u32(100000), r_one: u32(500000), r_three: u32(15000000),
              r_two: u32(5000000), reactivity: u32(100), supply_cap: i128(1000000000000000000), util: u32(5000000),
            }),
          ],
          expectResult: VOID,
        },
        { op: 'apply', phase: 'apply', name: 'admin_sets_on_ice_status', deployment: 'Pool', fn: 'set_status', actor: 'Admin', args: [u32(2)], expectResult: VOID },
        { op: 'read', phase: 'assert', name: 'pool_config_after_status', deployment: 'Pool', fn: 'get_config', args: [], expectResult: T('PoolConfig', { bstop_rate: u32(1000000), max_positions: u32(5), min_collateral: i128(0), oracle: T('address', actorAddress('Alice')), status: u32(2) }) },
        { op: 'apply', phase: 'apply', name: 'set_reserve_returns_index', deployment: 'Pool', fn: 'set_reserve', actor: 'Admin', args: [contract('BlndToken')], expectResult: u32(0) },
        { op: 'read', phase: 'assert', name: 'reserve_list_contains_token', deployment: 'Pool', fn: 'get_reserve_list', args: [], expectResult: T('Vec<address>', [contract('BlndToken')]) },
        { op: 'read', phase: 'assert', name: 'positions_before_supply', deployment: 'Pool', fn: 'get_positions', args: [addr('Alice')], saveResultAs: 'positionsBefore', expectResult: T('Positions', { collateral: T('Map<u32, i128>', []), liabilities: T('Map<u32, i128>', []), supply: T('Map<u32, i128>', []) }) },
        {
          op: 'simulate', phase: 'simulate', name: 'simulate_typed_vec_request_supply', deployment: 'Pool', fn: 'submit', actor: 'Alice',
          args: [addr('Alice'), addr('Alice'), addr('Alice'), T('Vec<Request>', [T('Request', { address: contract('BlndToken'), amount: i128(1000000), request_type: u32(0) })])],
          saveResultAs: 'submitSimResult', expectNoReceipt: true,
        },
        { op: 'read', phase: 'assert', name: 'positions_unchanged_after_simulation', deployment: 'Pool', fn: 'get_positions', args: [addr('Alice')], saveResultAs: 'positionsAfterSim', expectResult: memoryTyped('positionsBefore') },
        { op: 'compare_memory', phase: 'assert', name: 'simulation_positions_match_before', left: 'positionsBefore', right: 'positionsAfterSim' },
        {
          op: 'apply', phase: 'apply', name: 'apply_typed_vec_request_supply', deployment: 'Pool', fn: 'submit', actor: 'Alice',
          args: [addr('Alice'), addr('Alice'), addr('Alice'), T('Vec<Request>', [T('Request', { address: contract('BlndToken'), amount: i128(1000000), request_type: u32(0) })])],
          saveResultAs: 'submitResult',
        },
        { op: 'read', phase: 'assert', name: 'positions_after_supply_match_result', deployment: 'Pool', fn: 'get_positions', args: [addr('Alice')], saveResultAs: 'positionsAfter', expectResult: memoryTyped('submitResult') },
        { op: 'compare_memory', phase: 'assert', name: 'positions_after_match_submit', left: 'submitResult', right: 'positionsAfter' },
        { op: 'assert_memory_changed', phase: 'assert', name: 'positions_changed_by_supply', before: 'positionsBefore', after: 'positionsAfter' },
      ],
    }],
  },
  '06c': {
    sessions: [{
      name: 'soroswapLibrary',
      actors: [{ name: 'Admin', xlm: '1000' }, { name: 'Alice', xlm: '1000' }],
      deployments: [
        { alias: 'TokenA', fixture: '04a', deployer: 'Admin' },
        { alias: 'TokenB', fixture: '04a', deployer: 'Admin' },
        { alias: 'PairCode', fixture: '06e', deployer: 'Admin' },
        { alias: 'Factory', fixture: '06d', deployer: 'Admin' },
        { alias: 'Lib', fixture: '06c', deployer: 'Admin' },
      ],
      operations: [
        { op: 'apply', phase: 'apply', name: 'init_token_a', deployment: 'TokenA', fn: 'initialize', actor: 'Admin', args: [addr('Admin'), u32(0), str('Token A'), str('AAA')], expectResult: VOID },
        { op: 'apply', phase: 'apply', name: 'init_token_b', deployment: 'TokenB', fn: 'initialize', actor: 'Admin', args: [addr('Admin'), u32(0), str('Token B'), str('BBB')], expectResult: VOID },
        { op: 'apply', phase: 'apply', name: 'factory_initialize', deployment: 'Factory', fn: 'initialize', actor: 'Admin', args: [addr('Admin'), bytesN(32, fixtureSha('06e'))], expectResult: UNIT },
        { op: 'apply', phase: 'apply', name: 'factory_create_pair', deployment: 'Factory', fn: 'create_pair', actor: 'Admin', args: [contract('TokenA'), contract('TokenB')], saveResultAs: 'factoryPair' },
        { op: 'read', phase: 'assert', name: 'quote_10_100_200_is_20', deployment: 'Lib', fn: 'quote', args: [i128(10), i128(100), i128(200)], expectResult: i128(20) },
        { op: 'simulate', phase: 'simulate', name: 'quote_zero_reserve_rejected', deployment: 'Lib', fn: 'quote', args: [i128(10), i128(100), i128(0)], expectFailure: true, expectError: { domain: 'contract', code: 302, name: 'InsufficientLiquidity' }, expectErrorCode: 302, expectErrorName: 'InsufficientLiquidity' },
        { op: 'read', phase: 'assert', name: 'sort_tokens_orders_pair', deployment: 'Lib', fn: 'sort_tokens', args: [contract('TokenB'), contract('TokenA')], expectResult: T('(address, address)', [T('address', sortedAddress(['TokenA', 'TokenB'], 0)), T('address', sortedAddress(['TokenA', 'TokenB'], 1))]) },
        { op: 'simulate', phase: 'simulate', name: 'sort_identical_tokens_rejected', deployment: 'Lib', fn: 'sort_tokens', args: [contract('TokenA'), contract('TokenA')], expectFailure: true, expectError: { domain: 'contract', code: 306, name: 'SortIdenticalTokens' }, expectErrorCode: 306, expectErrorName: 'SortIdenticalTokens' },
        { op: 'read', phase: 'simulate', name: 'get_amount_out_positive', deployment: 'Lib', fn: 'get_amount_out', args: [i128(100), i128(1000), i128(2000)], saveResultAs: 'amountOut' },
        { op: 'read', phase: 'assert', name: 'pair_for_matches_factory_deployment', deployment: 'Lib', fn: 'pair_for', args: [contract('Factory'), contract('TokenA'), contract('TokenB')], saveResultAs: 'libraryPair' },
        { op: 'compare_memory', phase: 'assert', name: 'library_pair_matches_created_pair', left: 'factoryPair', right: 'libraryPair' },
      ],
    }],
  },
  '06d': {
    sessions: [{
      name: 'soroswapFactoryOptimized',
      actors: [{ name: 'Admin', xlm: '1000' }],
      deployments: [
        { alias: 'TokenA', fixture: '04a', deployer: 'Admin' },
        { alias: 'TokenB', fixture: '04a', deployer: 'Admin' },
        { alias: 'PairCode', fixture: '06e', deployer: 'Admin' },
        { alias: 'Factory', fixture: '06d', deployer: 'Admin' },
      ],
      operations: [
        { op: 'apply', phase: 'apply', name: 'init_token_a', deployment: 'TokenA', fn: 'initialize', actor: 'Admin', args: [addr('Admin'), u32(0), str('Token A'), str('AAA')], expectResult: VOID },
        { op: 'apply', phase: 'apply', name: 'init_token_b', deployment: 'TokenB', fn: 'initialize', actor: 'Admin', args: [addr('Admin'), u32(0), str('Token B'), str('BBB')], expectResult: VOID },
        { op: 'apply', phase: 'apply', name: 'initialize_factory', deployment: 'Factory', fn: 'initialize', actor: 'Admin', args: [addr('Admin'), bytesN(32, fixtureSha('06e'))], expectResult: UNIT },
        { op: 'apply', phase: 'apply', name: 'create_pair', deployment: 'Factory', fn: 'create_pair', actor: 'Admin', args: [contract('TokenA'), contract('TokenB')], saveResultAs: 'pairAddress' },
        { op: 'assert_distinct_address', phase: 'assert', name: 'pair_address_distinct', addressFrom: 'pairAddress' },
        { op: 'read', phase: 'assert', name: 'pair_count_is_one', deployment: 'Factory', fn: 'all_pairs_length', args: [], expectResult: u32(1) },
        { op: 'read', phase: 'assert', name: 'pair_exists', deployment: 'Factory', fn: 'pair_exists', args: [contract('TokenA'), contract('TokenB')], expectResult: bool(true) },
        { op: 'read', phase: 'assert', name: 'get_pair_matches_created', deployment: 'Factory', fn: 'get_pair', args: [contract('TokenA'), contract('TokenB')], expectResult: memoryTyped('pairAddress') },
        { op: 'read', phase: 'assert', name: 'all_pairs_zero_matches', deployment: 'Factory', fn: 'all_pairs', args: [u32(0)], expectResult: memoryTyped('pairAddress') },
        { op: 'verify_address_code', phase: 'assert', name: 'created_pair_uses_intended_code', addressFrom: 'pairAddress', expectedSha256: fixtureSha('06e') },
        { op: 'simulate', phase: 'simulate', name: 'duplicate_pair_rejected', deployment: 'Factory', fn: 'create_pair', actor: 'Admin', args: [contract('TokenA'), contract('TokenB')], expectFailure: true, expectError: { domain: 'contract', code: 203, name: 'CreatePairAlreadyExists' }, expectErrorCode: 203, expectErrorName: 'CreatePairAlreadyExists' },
        { op: 'simulate', phase: 'simulate', name: 'identical_tokens_rejected', deployment: 'Factory', fn: 'create_pair', actor: 'Admin', args: [contract('TokenA'), contract('TokenA')], expectFailure: true, expectError: { domain: 'contract', code: 202, name: 'CreatePairIdenticalTokens' }, expectErrorCode: 202, expectErrorName: 'CreatePairIdenticalTokens' },
      ],
    }],
  },
  '06e': {
    sessions: [{
      name: 'soroswapPairOptimized',
      actors: [{ name: 'Admin', xlm: '1000' }, { name: 'Alice', xlm: '1000' }],
      deployments: [
        { alias: 'TokenA', fixture: '04a', deployer: 'Admin' },
        { alias: 'TokenB', fixture: '04a', deployer: 'Admin' },
        { alias: 'PairCode', fixture: '06e', deployer: 'Admin' },
        { alias: 'Factory', fixture: '06d', deployer: 'Admin' },
        { alias: 'Pair', fixture: '06e', deployer: 'Admin' },
      ],
      operations: [
        { op: 'apply', phase: 'apply', name: 'init_token_a', deployment: 'TokenA', fn: 'initialize', actor: 'Admin', args: [addr('Admin'), u32(0), str('Token A'), str('AAA')], expectResult: VOID },
        { op: 'apply', phase: 'apply', name: 'init_token_b', deployment: 'TokenB', fn: 'initialize', actor: 'Admin', args: [addr('Admin'), u32(0), str('Token B'), str('BBB')], expectResult: VOID },
        { op: 'apply', phase: 'apply', name: 'mint_a', deployment: 'TokenA', fn: 'mint', actor: 'Admin', args: [addr('Alice'), i128(1000000)], expectResult: VOID },
        { op: 'apply', phase: 'apply', name: 'mint_b', deployment: 'TokenB', fn: 'mint', actor: 'Admin', args: [addr('Alice'), i128(1000000)], expectResult: VOID },
        { op: 'apply', phase: 'apply', name: 'factory_initialize', deployment: 'Factory', fn: 'initialize', actor: 'Admin', args: [addr('Admin'), bytesN(32, fixtureSha('06e'))], expectResult: UNIT },
        { op: 'verify_code', phase: 'assert', name: 'pair_code_identity', deployment: 'Pair', expectedSha256: fixtureSha('06e') },
        { op: 'apply', phase: 'apply', name: 'pair_initialize', deployment: 'Pair', fn: 'initialize', actor: 'Admin', args: [contract('Factory'), sortedContract(['TokenA', 'TokenB'], 0), sortedContract(['TokenA', 'TokenB'], 1)], expectResult: UNIT },
        { op: 'read', phase: 'assert', name: 'reserves_start_zero', deployment: 'Pair', fn: 'get_reserves', args: [], expectResult: T('(i128, i128)', [i128(0), i128(0)]) },
        { op: 'read', phase: 'assert', name: 'supply_starts_zero', deployment: 'Pair', fn: 'total_supply', args: [], expectResult: i128(0) },
        { op: 'apply', phase: 'apply', name: 'send_token_a_to_pair', deployment: 'TokenA', fn: 'transfer', actor: 'Alice', args: [addr('Alice'), contract('Pair'), i128(1000000)], expectResult: VOID },
        { op: 'apply', phase: 'apply', name: 'send_token_b_to_pair', deployment: 'TokenB', fn: 'transfer', actor: 'Alice', args: [addr('Alice'), contract('Pair'), i128(1000000)], expectResult: VOID },
        { op: 'read', phase: 'assert', name: 'pair_token_a_balance_before_deposit', deployment: 'TokenA', fn: 'balance', args: [contract('Pair')], expectResult: i128(1000000) },
        { op: 'read', phase: 'assert', name: 'pair_token_b_balance_before_deposit', deployment: 'TokenB', fn: 'balance', args: [contract('Pair')], expectResult: i128(1000000) },
        { op: 'read', phase: 'assert', name: 'pair_stores_sorted_token_0', deployment: 'Pair', fn: 'token_0', args: [], expectResult: sortedContract(['TokenA', 'TokenB'], 0) },
        { op: 'read', phase: 'assert', name: 'pair_stores_sorted_token_1', deployment: 'Pair', fn: 'token_1', args: [], expectResult: sortedContract(['TokenA', 'TokenB'], 1) },
        { op: 'apply', phase: 'apply', name: 'deposit_creates_liquidity', deployment: 'Pair', fn: 'deposit', actor: 'Alice', args: [addr('Alice')], saveResultAs: 'lpMinted', expectResult: i128(999000) },
        { op: 'read', phase: 'assert', name: 'reserves_after_deposit', deployment: 'Pair', fn: 'get_reserves', args: [], expectResult: T('(i128, i128)', [i128(1000000), i128(1000000)]) },
        { op: 'read', phase: 'assert', name: 'supply_after_deposit', deployment: 'Pair', fn: 'total_supply', args: [], expectResult: i128(1000000) },
      ],
    }],
  },
  '06b': {
    sessions: [{
      name: 'soroswapPairRelease',
      actors: [{ name: 'Admin', xlm: '1000' }, { name: 'Alice', xlm: '1000' }],
      deployments: [
        { alias: 'TokenA', fixture: '04a', deployer: 'Admin' },
        { alias: 'TokenB', fixture: '04a', deployer: 'Admin' },
        { alias: 'PairCode', fixture: '06b', deployer: 'Admin' },
        { alias: 'Factory', fixture: '06d', deployer: 'Admin' },
        { alias: 'Pair', fixture: '06b', deployer: 'Admin' },
      ],
      operations: [
        { op: 'apply', phase: 'apply', name: 'init_token_a', deployment: 'TokenA', fn: 'initialize', actor: 'Admin', args: [addr('Admin'), u32(0), str('Token A'), str('AAA')], expectResult: VOID },
        { op: 'apply', phase: 'apply', name: 'init_token_b', deployment: 'TokenB', fn: 'initialize', actor: 'Admin', args: [addr('Admin'), u32(0), str('Token B'), str('BBB')], expectResult: VOID },
        { op: 'apply', phase: 'apply', name: 'mint_a', deployment: 'TokenA', fn: 'mint', actor: 'Admin', args: [addr('Alice'), i128(1000000)], expectResult: VOID },
        { op: 'apply', phase: 'apply', name: 'mint_b', deployment: 'TokenB', fn: 'mint', actor: 'Admin', args: [addr('Alice'), i128(1000000)], expectResult: VOID },
        { op: 'apply', phase: 'apply', name: 'factory_initialize', deployment: 'Factory', fn: 'initialize', actor: 'Admin', args: [addr('Admin'), bytesN(32, fixtureSha('06b'))], expectResult: UNIT },
        { op: 'verify_code', phase: 'assert', name: 'pair_release_code_identity', deployment: 'Pair', expectedSha256: fixtureSha('06b') },
        { op: 'apply', phase: 'apply', name: 'pair_initialize', deployment: 'Pair', fn: 'initialize', actor: 'Admin', args: [contract('Factory'), sortedContract(['TokenA', 'TokenB'], 0), sortedContract(['TokenA', 'TokenB'], 1)], expectResult: UNIT },
        { op: 'read', phase: 'assert', name: 'reserves_start_zero', deployment: 'Pair', fn: 'get_reserves', args: [], expectResult: T('(i128, i128)', [i128(0), i128(0)]) },
        { op: 'read', phase: 'assert', name: 'supply_starts_zero', deployment: 'Pair', fn: 'total_supply', args: [], expectResult: i128(0) },
        { op: 'apply', phase: 'apply', name: 'send_token_a_to_pair', deployment: 'TokenA', fn: 'transfer', actor: 'Alice', args: [addr('Alice'), contract('Pair'), i128(1000000)], expectResult: VOID },
        { op: 'apply', phase: 'apply', name: 'send_token_b_to_pair', deployment: 'TokenB', fn: 'transfer', actor: 'Alice', args: [addr('Alice'), contract('Pair'), i128(1000000)], expectResult: VOID },
        { op: 'apply', phase: 'apply', name: 'deposit_creates_liquidity', deployment: 'Pair', fn: 'deposit', actor: 'Alice', args: [addr('Alice')], expectResult: i128(999000) },
        { op: 'read', phase: 'assert', name: 'reserves_after_deposit', deployment: 'Pair', fn: 'get_reserves', args: [], expectResult: T('(i128, i128)', [i128(1000000), i128(1000000)]) },
        { op: 'read', phase: 'assert', name: 'supply_after_deposit', deployment: 'Pair', fn: 'total_supply', args: [], expectResult: i128(1000000) },
      ],
    }],
  },
  '06a': {
    sessions: [{
      name: 'soroswapRouterRelease',
      actors: [{ name: 'Admin', xlm: '1000' }, { name: 'Alice', xlm: '1000' }],
      deployments: [
        { alias: 'TokenA', fixture: '04a', deployer: 'Admin' },
        { alias: 'TokenB', fixture: '04a', deployer: 'Admin' },
        { alias: 'PairCode', fixture: '06b', deployer: 'Admin' },
        { alias: 'Factory', fixture: '06d', deployer: 'Admin' },
        { alias: 'Router', fixture: '06a', deployer: 'Admin' },
      ],
      operations: [
        { op: 'apply', phase: 'apply', name: 'init_token_a', deployment: 'TokenA', fn: 'initialize', actor: 'Admin', args: [addr('Admin'), u32(7), str('Token A'), str('AAA')], expectResult: VOID },
        { op: 'apply', phase: 'apply', name: 'init_token_b', deployment: 'TokenB', fn: 'initialize', actor: 'Admin', args: [addr('Admin'), u32(7), str('Token B'), str('BBB')], expectResult: VOID },
        { op: 'apply', phase: 'apply', name: 'mint_a_alice', deployment: 'TokenA', fn: 'mint', actor: 'Admin', args: [addr('Alice'), i128(1000000000)], expectResult: VOID },
        { op: 'apply', phase: 'apply', name: 'mint_b_alice', deployment: 'TokenB', fn: 'mint', actor: 'Admin', args: [addr('Alice'), i128(1000000000)], expectResult: VOID },
        { op: 'apply', phase: 'apply', name: 'factory_initialize', deployment: 'Factory', fn: 'initialize', actor: 'Admin', args: [addr('Admin'), bytesN(32, fixtureSha('06b'))], expectResult: UNIT },
        { op: 'apply', phase: 'apply', name: 'router_initialize', deployment: 'Router', fn: 'initialize', actor: 'Admin', args: [contract('Factory')], expectResult: UNIT },
        { op: 'read', phase: 'assert', name: 'router_get_factory', deployment: 'Router', fn: 'get_factory', args: [], expectResult: contract('Factory') },
        { op: 'read', phase: 'assert', name: 'router_quote_10_100_200', deployment: 'Router', fn: 'router_quote', args: [i128(10), i128(100), i128(200)], expectResult: i128(20) },
        { op: 'apply', phase: 'apply', name: 'router_add_liquidity', deployment: 'Router', fn: 'add_liquidity', actor: 'Alice', args: [contract('TokenA'), contract('TokenB'), i128(1000000), i128(1000000), i128(1), i128(1), addr('Alice'), u64(9999999999)], expectResult: T('(i128, i128, i128)', [i128(1000000), i128(1000000), i128(999000)]) },
        { op: 'read', phase: 'assert', name: 'alice_token_a_after_liquidity', deployment: 'TokenA', fn: 'balance', args: [addr('Alice')], saveResultAs: 'aBeforeSwap', expectResult: i128(999000000) },
        { op: 'read', phase: 'assert', name: 'alice_token_b_after_liquidity', deployment: 'TokenB', fn: 'balance', args: [addr('Alice')], saveResultAs: 'bBeforeSwap', expectResult: i128(999000000) },
        { op: 'simulate', phase: 'simulate', name: 'simulate_two_token_swap', deployment: 'Router', fn: 'swap_exact_tokens_for_tokens', actor: 'Alice', args: [i128(100000), i128(1), T('Vec<address>', [contract('TokenA'), contract('TokenB')]), addr('Alice'), u64(9999999999)], saveResultAs: 'swapSimulation', expectNoReceipt: true },
        { op: 'read', phase: 'assert', name: 'simulation_left_token_a_balance', deployment: 'TokenA', fn: 'balance', args: [addr('Alice')], expectResult: memoryTyped('aBeforeSwap') },
        { op: 'read', phase: 'assert', name: 'simulation_left_token_b_balance', deployment: 'TokenB', fn: 'balance', args: [addr('Alice')], expectResult: memoryTyped('bBeforeSwap') },
        { op: 'apply', phase: 'apply', name: 'apply_two_token_swap', deployment: 'Router', fn: 'swap_exact_tokens_for_tokens', actor: 'Alice', args: [i128(100000), i128(1), T('Vec<address>', [contract('TokenA'), contract('TokenB')]), addr('Alice'), u64(9999999999)], saveResultAs: 'swapResult' },
        { op: 'read', phase: 'assert', name: 'token_a_decreased_after_swap', deployment: 'TokenA', fn: 'balance', args: [addr('Alice')], expectResult: i128(998900000) },
        { op: 'read', phase: 'assert', name: 'token_b_increased_after_swap', deployment: 'TokenB', fn: 'balance', args: [addr('Alice')], saveResultAs: 'bAfterSwap' },
        { op: 'assert_memory_changed', phase: 'assert', name: 'token_b_balance_changed', before: 'bBeforeSwap', after: 'bAfterSwap' },
      ],
    }],
  },
  '06f': {
    sessions: [{
      name: 'soroswapRouterOptimized',
      actors: [{ name: 'Admin', xlm: '1000' }, { name: 'Alice', xlm: '1000' }],
      deployments: [
        { alias: 'TokenA', fixture: '04a', deployer: 'Admin' },
        { alias: 'TokenB', fixture: '04a', deployer: 'Admin' },
        { alias: 'PairCode', fixture: '06e', deployer: 'Admin' },
        { alias: 'Factory', fixture: '06d', deployer: 'Admin' },
        { alias: 'Router', fixture: '06f', deployer: 'Admin' },
      ],
      operations: [
        { op: 'apply', phase: 'apply', name: 'init_token_a', deployment: 'TokenA', fn: 'initialize', actor: 'Admin', args: [addr('Admin'), u32(7), str('Token A'), str('AAA')], expectResult: VOID },
        { op: 'apply', phase: 'apply', name: 'init_token_b', deployment: 'TokenB', fn: 'initialize', actor: 'Admin', args: [addr('Admin'), u32(7), str('Token B'), str('BBB')], expectResult: VOID },
        { op: 'apply', phase: 'apply', name: 'mint_a_alice', deployment: 'TokenA', fn: 'mint', actor: 'Admin', args: [addr('Alice'), i128(1000000000)], expectResult: VOID },
        { op: 'apply', phase: 'apply', name: 'mint_b_alice', deployment: 'TokenB', fn: 'mint', actor: 'Admin', args: [addr('Alice'), i128(1000000000)], expectResult: VOID },
        { op: 'apply', phase: 'apply', name: 'factory_initialize', deployment: 'Factory', fn: 'initialize', actor: 'Admin', args: [addr('Admin'), bytesN(32, fixtureSha('06e'))], expectResult: UNIT },
        { op: 'apply', phase: 'apply', name: 'router_initialize', deployment: 'Router', fn: 'initialize', actor: 'Admin', args: [contract('Factory')], expectResult: UNIT },
        { op: 'read', phase: 'assert', name: 'router_get_factory', deployment: 'Router', fn: 'get_factory', args: [], expectResult: contract('Factory') },
        { op: 'read', phase: 'assert', name: 'router_quote_10_100_200', deployment: 'Router', fn: 'router_quote', args: [i128(10), i128(100), i128(200)], expectResult: i128(20) },
        { op: 'apply', phase: 'apply', name: 'router_add_liquidity', deployment: 'Router', fn: 'add_liquidity', actor: 'Alice', args: [contract('TokenA'), contract('TokenB'), i128(1000000), i128(1000000), i128(1), i128(1), addr('Alice'), u64(9999999999)], expectResult: T('(i128, i128, i128)', [i128(1000000), i128(1000000), i128(999000)]) },
        { op: 'read', phase: 'assert', name: 'alice_token_a_after_liquidity', deployment: 'TokenA', fn: 'balance', args: [addr('Alice')], saveResultAs: 'aBeforeSwap', expectResult: i128(999000000) },
        { op: 'read', phase: 'assert', name: 'alice_token_b_after_liquidity', deployment: 'TokenB', fn: 'balance', args: [addr('Alice')], saveResultAs: 'bBeforeSwap', expectResult: i128(999000000) },
        { op: 'simulate', phase: 'simulate', name: 'simulate_two_token_swap', deployment: 'Router', fn: 'swap_exact_tokens_for_tokens', actor: 'Alice', args: [i128(100000), i128(1), T('Vec<address>', [contract('TokenA'), contract('TokenB')]), addr('Alice'), u64(9999999999)], expectNoReceipt: true },
        { op: 'read', phase: 'assert', name: 'simulation_left_token_a_balance', deployment: 'TokenA', fn: 'balance', args: [addr('Alice')], expectResult: memoryTyped('aBeforeSwap') },
        { op: 'read', phase: 'assert', name: 'simulation_left_token_b_balance', deployment: 'TokenB', fn: 'balance', args: [addr('Alice')], expectResult: memoryTyped('bBeforeSwap') },
        { op: 'apply', phase: 'apply', name: 'apply_two_token_swap', deployment: 'Router', fn: 'swap_exact_tokens_for_tokens', actor: 'Alice', args: [i128(100000), i128(1), T('Vec<address>', [contract('TokenA'), contract('TokenB')]), addr('Alice'), u64(9999999999)], saveResultAs: 'swapResult' },
        { op: 'read', phase: 'assert', name: 'token_a_decreased_after_swap', deployment: 'TokenA', fn: 'balance', args: [addr('Alice')], expectResult: i128(998900000) },
        { op: 'read', phase: 'assert', name: 'token_b_increased_after_swap', deployment: 'TokenB', fn: 'balance', args: [addr('Alice')], saveResultAs: 'bAfterSwap' },
        { op: 'assert_memory_changed', phase: 'assert', name: 'token_b_balance_changed', before: 'bBeforeSwap', after: 'bAfterSwap' },
        { op: 'simulate', phase: 'simulate', name: 'impossible_min_output_rejected', deployment: 'Router', fn: 'swap_exact_tokens_for_tokens', actor: 'Alice', args: [i128(100000), i128(999999999999), T('Vec<address>', [contract('TokenA'), contract('TokenB')]), addr('Alice'), u64(9999999999)], expectFailure: true, expectError: { domain: 'contract' } },
        { op: 'read', phase: 'assert', name: 'failed_swap_left_token_a_balance', deployment: 'TokenA', fn: 'balance', args: [addr('Alice')], expectResult: i128(998900000) },
        { op: 'read', phase: 'assert', name: 'failed_swap_left_token_b_balance', deployment: 'TokenB', fn: 'balance', args: [addr('Alice')], expectResult: memoryTyped('bAfterSwap') },
      ],
    }],
  },
};
