# Playground worker build

Run `bash ops/setup-playground.sh` from the SoroBox root after installing the repository prerequisites. The script verifies the files in this directory, extracts the revision in [fork.pin](../fork.pin) into a temporary directory, applies the patch there and builds with the locked dependency tree. The output is `.cache/fork30/target/debug/soroban-fork`. The original Stage 1 build stays in its own checkout.

Both binaries identify themselves as Fork 0.9.5. Playground checks the effective protocol and the private `soroboxState` feature response before funding actors. Use `SOROBOX_PLAYGROUND_FORK_BIN` for a compatible custom Playground build. Never substitute an unpatched binary based on its CLI version alone.

## Extension boundaries

- The additional worker RPC is reachable only over the private worker channel. The web API exposes specific actions and validates the session, project, run revision and checkpoint ownership. It does not forward arbitrary RPC methods.
- The worker records changed ledger entries while applying a successful host invocation. It captures the previous cached value before replacing it. Each value includes a digest and available live-until metadata. XDR is included up to 32 KiB per value. Reports have further display limits. These are host writes, excluding transaction admission and fee accounting.
- Save and restore copy the cache, including missing and deleted keys, ledger information and the receipt map. Limits are four points per worker and a maximum of 20,000 keys or 16 MiB of serialized keys and values per point. Host caches fetch uncached keys on demand. Snapshot restore is local to the worker and cannot restore historical testnet data.
- The signed profile verifies an Ed25519 envelope against the testnet network ID with the source account as the signer. A worker launched with a pinned public cosigner additionally requires its independent signature in slot two. It rejects missing signatures and operation source overrides. The discovery call runs without applying writes. The enforcing invocation accepts the verified source and explicitly signed authorization entries. If the contract rolls back its authorization tree on failure, that source can still authorize the exact root invocation. Contract credentials and other addresses are never implicitly approved.
- An advance updates the private sequence and time through Fork's relative ledger-close operation. The last live ledger is inclusive. On the next close, temporary keys become absent, while persistent data, code and instances block access until restored. Host TTL-only updates are retained. Worker controls can extend an entry or restore archived bytes by ledger key digest within the maximum lifetime. This private model omits automatic restoration, rent and transaction fees.

## Revalidate a change

Update both files and regenerate the checksum list with `sha256sum Cargo.lock worker.patch > SHA256SUMS` in this directory. Build from a clean source archive using the setup command, then run the [worker checks](../../docs/developer-workflow.md#protocol-30-verification). Keep the original WASM digests and report every blocked case.


## Handshake v2, durable checkpoints and private deletion

The patched worker now reports `soroboxState features` version 2 with a
capability object (protocol, state modes, bounded snapshots export/import,
overrides, clock, enforced private TTL, nested call tracing from diagnostic events, authorization and
source, weighted or fixed two-signature admission coverage). `save`/`restore`/`delete` remain in-memory,
bounded to four points; `export` serializes the complete cache (including
negative-cache absent markers and TTL hints), ledger info and private receipts
with schema version 2; `import` revalidates XDR and size bounds before mutating;
`deleteEntry` records an explicit absent marker and bounded change evidence.
A durable checkpoint is only written after export succeeds, and restore imports
into a fresh worker only after schema/ownership/backend validation. Update
`Cargo.lock`/`worker.patch` checksums whenever either changes (see above).

## Private state checks

- `SOROBOX_RELAY_TRANSPORT=host node ops/environment-smoke.mjs` exercises verified two-of-two envelopes, an authorized and restricted classic credit line, TTL extension from WASM and last-live boundaries. No signer seed is placed in the worker environment. Only public keys and the selected policy are transmitted.
- `node ops/history-worker-smoke.mjs` captures two Reflector testnet heights and runs the recorded executable on two offline workers. Pass two previously captured Reflector history JSON files for a fully offline test. `SOROBOX_EXACT_HEIGHT` removes the fork's normal time buffer for this source. The source is a local dataset with provider-attested entries. Missing keys fail closed and live reset is disabled.

## Signed private scenarios

Rebuild with `bash ops/setup-playground.sh` and compile the TypeScript backend before running these checks. Each script uses a temporary workspace and closes its private workers.

- In a signed environment, choose **Additional address credentials** on a protected call. For example, let Bob submit an operation transferring Alice’s balance. Verify that omitting Alice fails, then select Alice and replay. A disposable discovery simulation records the exact requested invocation. The backend signs it with the selected private actor, the recorded nonce and a 12-ledger expiration. The enforcing simulation and submission reuse those credentials. Unrequested signers fail validation.
- In a weighted environment, the source is mandatory. Set source weight 1, threshold 3, Operator weight 1 and Reviewer weight 2. In **Envelope signatures**, choose Operator alone and expect rejection, then choose Reviewer to pass. Omitting the signer list selects all configured cosigners. An empty list selects only the source. The policy applies to private envelope admission. It does not update Classic account thresholds. Address and wallet credentials require the single-source envelope profile.
- For both tests run `SOROBOX_RELAY_TRANSPORT=host node ops/worker-auth-smoke.mjs`.
- Run `npm run fixtures:compatibility`, then install **OpenZeppelin** in Integrations. Open **Manage → Signed wallet tests** and choose a draft. Review the protected transfer before starting a worker. The pinned OpenZeppelin account (07d) requires Admin and Reviewer. One delegate fails with code 3002. The Stellar demo wallet (07e) uses an ephemeral P-256 test authenticator. Its zero-filled public-key placeholder is replaced at deployment. A mismatched challenge fails with code 4. Both scenarios check missing credentials, unchanged balance after rejection, then a transfer of 20 units from a balance of 100. Run `SOROBOX_RELAY_TRANSPORT=host node ops/wallet-smoke.mjs` for these scenarios and nested callback assertions.
- Wallet drafts are specific to those two contract hashes and the pinned SoroBox balances contract. The 07e authenticator does not access a browser passkey or emulate device attestation. Its private key lives in memory for the current worker only. Restart the scenario to generate a new one after a process restart. Inspect the successful simulation for the host callback under the transfer. Incomplete, unbalanced or failed diagnostic sequences produce no call tree.

## Entry lifetime rent preview

In a live interactive session, open **Entry lifetimes**, pick a live temporary, persistent or instance entry and preview a later last live ledger. The read-only estimate covers unchanged-size storage rent plus the TTL write, in stroops. It excludes transaction inclusion and other resource fees. SoroBox never debits the estimate.

The Protocol 30 worker reads the full cached ledger entry size and requests four current testnet settings together through the read-only relay. It derives the rent rate from the mean live state size window and the ledger cost settings with the host’s `compute_rent_write_fee_per_1kb`. It then calls `compute_rent_fee` with the durability-specific archival rates and the previous and proposed TTLs. These are current network rates applied to a private ledger. The preview leaves the private entry, its TTL and the snapshot cache unchanged.

Contract code requires additional size accounting. Restoration has separate costs. These cases and missing configuration report an unavailable estimate. Captures, offline sessions, fault injection and replay do not issue the extra read. To verify all three supported entry types and the unavailable cases, run `SOROBOX_ASSERT_RENT=1 SOROBOX_RELAY_TRANSPORT=host node ops/environment-smoke.mjs` after rebuilding.
