# Playground worker build

Run `bash ops/setup-playground.sh` from the SoroBox root after installing the repository prerequisites. The script verifies the files in this directory, extracts the revision in [fork.pin](../fork.pin) into a temporary directory, applies the patch there and builds with the locked dependency tree. The output is `.cache/fork30/target/debug/soroban-fork`. The original Stage 1 build stays in its own checkout.

Both binaries identify themselves as Fork 0.9.5. Playground checks the effective protocol and the private `soroboxState` feature response before funding actors. Use `SOROBOX_PLAYGROUND_FORK_BIN` for a compatible custom Playground build. Never substitute an unpatched binary based on its CLI version alone.

## Extension boundaries

- The additional worker RPC is reachable only over the private worker channel. The web API exposes specific actions and validates the session, project, run revision and checkpoint ownership. It does not forward arbitrary RPC methods.
- The worker records changed ledger entries while applying a successful host invocation. It captures the previous cached value before replacing it. Each value includes a digest and available live-until metadata. XDR is included up to 32 KiB per value. Reports have further display limits. These are host writes, excluding transaction admission and fee accounting.
- Save and restore copy the cache, including missing and deleted keys, ledger information and the receipt map. Limits are four points per worker and a maximum of 20,000 keys or 16 MiB of serialized keys and values per point. Host caches fetch uncached keys on demand. Snapshot restore is local to the worker and cannot restore historical testnet data.
- The signed profile verifies an Ed25519 envelope against the testnet network ID with the source account as the only signer. It rejects missing signatures and operation source overrides. The discovery call runs without applying writes. The enforcing invocation authorizes only the verified source. If the contract rolls back its authorization tree on failure, that source can still authorize the exact root invocation. Contract credentials and other addresses are never implicitly approved.
- An advance updates the private sequence and time through Fork's relative ledger-close operation. Test archival, storage expiry, account thresholds and wallet integration in the appropriate network environment.

## Revalidate a change

Update both files and regenerate the checksum list with `sha256sum Cargo.lock worker.patch > SHA256SUMS` in this directory. Build from a clean source archive using the setup command, then run the [worker checks](../../docs/developer-workflow.md#protocol-30-verification). Keep the original WASM digests and report every blocked case.
