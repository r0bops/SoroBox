// Shared pin list. No client-supplied paths are used to read local files.
export const DIGEST = {
  oracle: 'cf74918c0bcf1a3e3bfc89f3379d2b5ca74673730ff138a0b58dd9a541e26771',
  consumer: '03e2c936f1a63b5d6b89a6895117373ea156a8fb151fbe304df176337308a543',
  escrow: '750c2ad89ee54463404ac9c194939024f24e7951904a4462520c853919b18a18',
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

export const examplePaths = new Map<string, string>([
  [DIGEST.oracle, 'contracts/wasm/sorobox_oracle.wasm'],
  [DIGEST.consumer, 'contracts/wasm/sorobox_consumer.wasm'],
  [DIGEST.escrow, 'contracts/wasm/sorobox_escrow.wasm'],
  [DIGEST.comet, 'artifacts/dependencies/blend-comet-v2.0.0.wasm'],
  [
    DIGEST.oz,
    'artifacts/testing-rounds/07-OpenZeppelin-and-wallet-compatibility/07a-BLOCKED-oz-v0.6.0-upgradeable_v1.wasm',
  ],
  [DIGEST.statebox, 'artifacts/checkpoint1/sorobox_statebox.wasm'],
  [
    DIGEST.add01a,
    'artifacts/testing-rounds/01-Stellar-arithmetic/01a-RUN-rs-soroban-env-example_add_i32.wasm',
  ],
  [
    DIGEST.sum01d,
    'artifacts/testing-rounds/01-Stellar-arithmetic/01d-BLOCKED-rs-soroban-env-example_sum_i32.wasm',
  ],
  [
    DIGEST.token04a,
    'artifacts/testing-rounds/04-Soroswap-token/04a-RUN-core-soroban-token-contract_v0.0.6.wasm',
  ],
  [
    DIGEST.pair06e,
    'artifacts/testing-rounds/06-Soroswap-router-and-pair/06e-INSPECT-core-soroswap_pair.optimized.wasm',
  ],
  [
    DIGEST.factory06d,
    'artifacts/testing-rounds/06-Soroswap-router-and-pair/06d-BLOCKED-core-soroswap_factory.optimized.wasm',
  ],
  [
    DIGEST.router06f,
    'artifacts/testing-rounds/06-Soroswap-router-and-pair/06f-BLOCKED-core-soroswap_router.optimized.wasm',
  ],
  [DIGEST.pool05a, 'artifacts/testing-rounds/05-Blend-pool/05a-RUN-blend-contracts-v2-pool_v2.0.0.wasm'],
  [
    DIGEST.factory05b,
    'artifacts/testing-rounds/05-Blend-pool/05b-BLOCKED-blend-contracts-v2-pool-factory_v2.0.0.wasm',
  ],
  [
    DIGEST.backstop05c,
    'artifacts/testing-rounds/05-Blend-pool/05c-BLOCKED-blend-contracts-v2-backstop_v2.0.0.wasm',
  ],
]);
