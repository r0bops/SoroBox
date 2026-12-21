# Reproduce a testnet contract at a recorded ledger

In **Environments**, select a saved environment, open **Historical state** and choose **Open recorded ledger**. Each run starts on a new private worker with local test actors. Public access is limited to gathering data. Worker execution uses the selected dataset offline.

## Run a recent height

1. Enter the contract's testnet address. To try Reflector, use the address in `contracts/reflector-btc-usd.json`.
2. Open **Capture from Stellar testnet**. SoroBox requests the instance, its WASM and the network fee settings together. If the function reads other storage, add those base64 XDR ledger keys, one per line. The limit is 64 additional keys.
3. Click **Check latest height**, select a recent sequence and click **Capture recent ledger**. The window covers the last 32 ledgers before the current head. It moves while the dialog is open. **Capture current height** reads the head directly.
4. Review the ledger and provenance. Choose **Download history JSON** to keep the exact input, then **Start offline worker**. For Reflector, call `decimals()` and expect `14`. Reopen the JSON to start again.

If a read misses an unrecorded key, execution stops. Add the key and capture again while the selected height is available, or use a trusted archive. A recorded `entry: null` explicitly represents absence. Omitting a key provides no evidence about its state.

### How the recent reader works

The reader gets one state batch from the fixed Stellar testnet RPC and follows `getLedgers` backward from that exact observation. It checks the SHA-256 header IDs, previous-header links, sequence, protocol, close times and ledger-close metadata. For each selected entry and its separate TTL record, the reader reverses matching ledger-entry state and update pairs. It compares the post-image with the current value before using the pre-image.

Incomplete history, an unproven absence, a missing lifetime, unsupported metadata, a protocol transition, creation, deletion, eviction or restoration stops the rewind. A code upgrade that needs different WASM bytes also requires a separate archive. Each RPC response has a 4 MiB limit. The reader stops requesting more ledgers after one minute.

## Configure older heights

A server operator can pin a trusted HTTPS index of single-height SoroBox history files. A file may come from a previous capture or a compatible archival exporter. It must contain the selected contract's instance, matching WASM, fee settings and required keys. Execution requires the worker's protocol, a matching header XDR, last-modification metadata on present records and live-through ledgers for contract code and data.

To build an index, place reviewed files in an empty directory with names like `6357630.json`, one per sequence. Run this command in that directory.

```sh
node --input-type=module <<'NODE'
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
const hash = data => createHash('sha256').update(data).digest('hex');
const networkId = hash('Test SDF Network ; September 2015');
const ledgers = readdirSync('.').filter(f => /^\d+\.json$/.test(f)).map(file => {
  const bytes = readFileSync(file);
  const dataset = JSON.parse(bytes);
  const { sequence, id } = dataset.ledgers[0].header;
  if (dataset.network.networkId !== networkId || dataset.ledgers.length !== 1 ||
      file !== sequence + '.json') throw Error('Check ' + file);
  return { sequence, id, sha256: hash(bytes) };
});
if (!ledgers.length) throw Error('No numeric history files');
const index = JSON.stringify({ format: 'sorobox-history-index', version: 1, networkId, ledgers });
writeFileSync('index.json', index);
console.log('SOROBOX_HISTORY_MANIFEST_SHA256=' + hash(index));
NODE
```

Serve the immutable files beside `index.json` over HTTPS. Set `SOROBOX_HISTORY_MANIFEST_URL` to the full HTTPS URL of the index and `SOROBOX_HISTORY_MANIFEST_SHA256` to its independently reviewed digest in the backend environment. Restart the backend. In **Load from a pinned archive**, choose **List archived heights**, select a ledger and click **Load pinned ledger**.

The server fetches only the configured index and a numeric sibling file. It refuses redirects, credentials, query strings and fragments in the index URL. It verifies exact response bytes against the configured digest, the selected file digest and header ID against the index, and the dataset's internal content hash. Indexes are limited to 1 MiB and 4,096 heights. Each dataset is limited to 32 MiB and 500 keys per height.

**Trust boundary.** The testnet RPC or archive operator attests entry inclusion and metadata completeness. Header checks and file pins detect mismatches. They do not prove consensus or independently establish inclusion in the Stellar state tree. The run therefore remains classified as captured observations. Keep the source dataset and review its provider before relying on results.

## Verify locally

After building the backend and setting up the private worker, run `node ops/history-worker-smoke.mjs --recent`. For a completely offline check, pass two distinct Reflector history JSON filenames in place of `--recent`. The script uses a temporary project, checks both worker clocks, calls `decimals()`, verifies zero upstream attempts and zero misses, then removes the project.

Signed checkpoint verification is separate. Run `node ops/replay-state-smoke.mjs` to exercise startup calls, storage changes, credit authorization, XLM balances and TTL replays. Signed restores create fresh test identities, remap address-typed state and verify balances. If an identity is embedded in opaque bytes or a composite map key, recreate the state from the original scenario.

## Verify an archive against an independent recording

Configure the pinned HTTPS manifest as above. Use an independently obtained recording containing the same contract and height. Run `node dist/cli/main.js history compare-archive reference.json 6357630 CONTRACT_ID` with your actual height and contract ID. SoroBox checks the header, every supplied value or absence, modification ledger and expiry. A mismatch returns a nonzero status. Additional provider keys are counted separately. Agreement covers only the supplied keys at the selected height. A frozen checkpoint embeds the verified history dataset and rebuilds its offline index during restore.
