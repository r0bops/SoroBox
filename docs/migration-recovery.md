# Migration, backup and recovery

SoroBox separates portable evidence from local runtime state. Keep project exports for moving work between machines or profiles, and use verified workspace backups for a full local profile including its databases. No migration or restore step starts a worker, signs a public transaction or uploads data anywhere.

## Compatibility rules

| Format | Current version | Compatibility notes |
| --- | --- | --- |
| Project file (`format: "sorobox"`) | 1 | The `sorobox` v1 envelope stays readable; optional fields such as attached local files, fixtures, collections and the contract/suite registry are additive. Unknown future project versions are rejected. `fixtures/golden/project.v1.json` guards readability. |
| Fixture (`format: "sorobox-fixture"`) | 1 | Version 1 remains readable and immutable. A legacy scenario/project file passed to the fixture parser is rejected with `LEGACY_SCENARIO_NOT_FIXTURE`; use project export/import for scenarios. Future fixture versions exit with `UNSUPPORTED_FIXTURE_VERSION`. |
| Report (`format: "sorobox-report"`) | 1 | Machine reports keep schema, profile, provenance and case evidence. Future report versions are rejected; report conversion never rewrites the input verdict. |
| Suite (`format: "sorobox-suite"`) and manifest (`format: "sorobox-manifest"`) | 1 | Reviewed relative paths and digests are validated before execution; unknown future versions are rejected. |
| Collection (`format: "sorobox-collection"`) | 1 | Declarative metadata only; unknown operations, network changes and secret material are rejected. |
| Debug bundle (`format: "sorobox-debug"`) | 1 | Bounded, content-addressed records; unsupported versions and tampered hashes are rejected. Import never executes. |
| Backup (`format: "sorobox-backup"`) | 1 | SQLite `VACUUM INTO` copies plus SHA-256/size manifests. Validation runs before any restore mutation. |

A newer SoroBox may read older formats, but older binaries should not be pointed at a store whose schema or file version is newer than they support. Keep a verified backup before changing application versions.

## SQLite schemas and pre-migration copies

The private workspace uses per-scope databases:

- `sessions.sqlite` (workspace root, each imported/created project and the separate demo scope) uses `PRAGMA user_version`. Current schema is version **6**. Opening an older schema performs transactional migrations:
  - `v1`: base `configs` (environments/scenarios) and `runs` tables.
  - `v2`: durable `checkpoints` and immutable imported/captured `fixtures`.
  - `v3`: installed `collections`.
  - `v4`: immutable `observations`.
  - `v5`: versioned `contracts`/`contract_versions`, `suites`/`suite_revisions`/`suite_jobs`, `collection_history` and `debug_bundles`.
  - `v6`: immutable `scenario_revisions` pinned by suites and reports.
- Before upgrading an existing v1–v5 store, SoroBox writes a pre-migration copy with `VACUUM INTO` named `sessions.sqlite.pre-v<N>.bak` (for example `sessions.sqlite.pre-v4.bak`) if that copy does not already exist. Existing rows are preserved; each upgrade step commits transactionally and reopens idempotently. A database with a user version newer than 6 is refused (`Unknown playground schema version`) rather than modified.
- `playground.sqlite` uses the `schema_migrations` table for its artifact catalog (current migration version 1). Cached interface records carry a spec version and checksum; stale or damaged records are re-inspected from verified WASM bytes or marked unavailable, and re-uploading a matching digest repairs storage. A Stage 2 record without the newer typed signature tree is refreshed on open.
- Durable checkpoints use checkpoint body schema version 2. Unsupported checkpoint schemas fail with recovery guidance instead of being guessed at.

### Project export and local state

**Export project** writes a portable `sorobox` v1 file with the project's verified contracts, environments, scenarios, optional reports, fixtures, installed collections, contract/version registry and suites, plus the browser workspace records and optional local Files copies selected in the dialog. It is limited to 32 MiB and excludes live workers, temporary runtime state, local build grants, credentials and durable checkpoints. Durable checkpoints stay local in the project's `sessions.sqlite`.

Import validates the envelope, base64/digests, quotas (up to 128 contracts, 500 environments, 500 scenarios, 1,000 reports, 100 fixtures, 50 collections, 500 attached files), forbidden keys and secret-seed patterns. It stages the new project under `projects/.import-<id>` and only publishes the project directory after validation succeeds; any failure removes the staged directory and leaves existing projects untouched. Imported reports are retained as read-only evidence and imported reports/archives never participate in worker cleanup or receipt ownership. Starting a replay still requires a fresh private worker.

### Browser records are separate

Browser state is scoped to the current browser profile and origin (including the port; the desktop app uses its own Electron partition at `http://127.0.0.1:5194`):

- `localStorage` uses keys under `sorobox.local.v1.` (project-scoped records use `sorobox.local.v1.project.<projectId>.<name>`, while layout/sidebar stay global). Saved calculations, variables, metadata, previews, workspace names and legacy contract metadata live here. Legacy browser metadata stays visible but requires a matching WASM digest when reattached.
- IndexedDB database `sorobox.files` (object store `files`, scoped by project) stores **Files** copies. The **Include local files from this project** export option packs them into the project JSON; otherwise they remain only in the browser profile.
- Changing hostname (`localhost` versus `127.0.0.1`) or port looks like a different workspace. Clearing site data, private browsing or browser eviction can remove these records. Server data under `artifacts/playground/` (or the desktop workspace) is separate from browser storage. Desktop workspace backups do not copy the Electron browser profile; export the project when browser Files/local records matter.

## CLI backup and restore

Workspace backups copy persistent files and `VACUUM INTO` SQLite snapshots into a backup directory outside the workspace.

```sh
# Create a backup of a workspace or desktop data directory (default keep 5, allowed 1-100).
node dist/cli/main.js backup create --data artifacts/playground --out artifacts/backups --keep 5

# List validated backups; invalid or foreign directories are ignored.
node dist/cli/main.js backup list --out artifacts/backups

# Validate manifest, file sizes, SHA-256 digests and SQLite integrity.
node dist/cli/main.js backup validate artifacts/backups/<backup-dir>

# Restore into a new empty directory.
node dist/cli/main.js backup restore artifacts/backups/<backup-dir> --target artifacts/restored

# Replace an existing target only explicitly; close SoroBox and the web server first.
node dist/cli/main.js backup restore artifacts/backups/<backup-dir> --target <workspace-dir> --replace
```

Backup behavior and limits:

- SQLite databases are copied with `VACUUM INTO` after `PRAGMA integrity_check`. Each database is hashed and verified on restore. `runs/`, `backend.lock` and SQLite sidecars (`-wal`, `-shm`, `-journal`) are excluded; persistent projects, fixtures, suites, collections and durable checkpoints in SQLite are included. Symlinks and unsafe paths are rejected. Limits are 5,000 files, 64 MiB per file and 512 MiB total.
- Retention prunes only verified SoroBox copies whose manifest matches and whose directory contains exactly the manifest files; corrupt copies, unrelated folders and folders with extra user files are left untouched for manual recovery.
- Restore validates every digest, size and SQLite integrity check **before** mutating anything. A non-empty target requires explicit `--replace`; replacement stages into a sibling temporary directory, moves the old target aside, renames the staged copy into place and removes the old copy only after success (rolling back the rename on failure).
- Backups can contain project data and public test identities. Keep them private and do not place secrets or seed phrases in workspace files.

## Desktop scheduled backups and restore

The desktop backend exposes `/api/desktop/backups` for status and `/api/desktop/backups/create`, `/api/desktop/backups/validate` and `/api/desktop/backups/restore` for actions. Settings shows workspace/backup locations, retention, a manual **Back up now**, validation and restore preview.

- **Schedule:** a startup check creates a backup when the workspace has data (`sessions.sqlite` or project directories) and no backup exists or the newest is more than 24 hours old; while running, a backup runs every 6 hours. Retention is 7 verified backups.
- **Location:** by default the sibling directory `<dataDir>-backups`; override it with `SOROBOX_DESKTOP_BACKUPS`. The workspace defaults to `$XDG_DATA_HOME/sorobox/workspace` or `~/.local/share/sorobox/workspace` (override with `SOROBOX_DESKTOP_DATA`). The backup directory must be outside the workspace.
- **Coverage:** projects, environments, scenarios, fixtures, suites, pinned artifacts, reports and SQLite databases. Temporary worker runs, profile locks, SQLite sidecars and browser Files/local calculations are excluded. Browser Files and local calculations require a separate project export.
- **Restore:** desktop validation checks every digest and SQLite integrity before writing. Restore never modifies the active profile: it creates a new sibling profile directory named `<dataDir>-restored-<timestamp>`, restores there and tells you to close the app and launch with `SOROBOX_DESKTOP_DATA=<new-profile>` to use it. Replacing an existing/active profile requires `backup restore ... --target <profile> --replace` from the CLI with SoroBox closed. The single-writer profile lock prevents two app instances on one profile, but closing the app is still required before replacement.

## Recovery playbooks

**Schema or application upgrade fails.** Stop SoroBox. Keep the failed data directory. Use the pre-migration `sessions.sqlite.pre-v<N>.bak` copy as a pre-upgrade snapshot (copy it aside and inspect/restore with the matching older release), or restore the last verified workspace backup into a new directory/profile. Do not hand-edit `PRAGMA user_version` or delete tables. If the database reports a future schema version, use a newer compatible build or restore a pre-upgrade backup.

**Backup validation fails.** Do not restore a corrupt copy. Run `backup validate`; use another verified backup. `backup list` and retention deliberately ignore corrupt or unrecognized directories, and retention does not delete extra files, so manual inspection is required. If the active workspace still opens, create a fresh backup and verify it before troubleshooting.

**Project data is damaged or you need to move to another machine.** Export the project while the workspace is healthy (include reports and local Files if appropriate), then **Import project** on the destination. It becomes a new project and the source project stays intact. Saved reports are past evidence; recreate workers, replay scenarios and expect public data/addresses to differ. For the desktop app, close it, restore a backup to a new profile, then start with `SOROBOX_DESKTOP_DATA=<new-profile>` after checking the restored copy.

**Durable checkpoints or a fixture are missing after import.** Durable checkpoints are local-only and intentionally excluded from project export; recreate them by replaying from a fresh worker. Fixtures, collections, suites and the contract/version registry are included when present in the project export. Keep standalone captured fixtures as separate reviewed files as well when they are important evidence.

**Bundled collections or presets show missing artifacts.** Collection installs reference the trusted local artifact catalog; restore missing checked-in files under `contracts/wasm/` or run the documented fixture preparation. The six newer collections (Blend, Soroswap, Aquarius, DeFindex, OpenZeppelin and Stellar Asset Contracts) are synthetic local fixtures modelling workflows, not upstream bytecode; public testnet flows stay disabled. Reflector live capture is read-only and Trustless Work's local fixture remains local with its public testnet lifecycle disabled.

**Update rollback.** `src/core/updates.ts` verifies signed metadata, rejects disposable `test-` trust roots in production mode, stages updates without activation and supports explicit activation plus rollback to the retained previous version. These paths are exercised with disposable test roots (`node ops/update-smoke.mjs`); production signing keys, publication and an installed update channel are absent. Back up the workspace before any manual application replacement and keep the previous compatible binary.

## Known recovery limits

Native Windows 11/WSL2 install, update and uninstall remain untested on a Windows host. Linux AppImage and archive tests passed locally. Run the archive’s `rollback.sh` to return to a previous installed build. This leaves the database version unchanged. See [desktop setup](desktop.md). The [unsigned beta](https://github.com/r0bops/SoroBox/releases/tag/v0.1.0-beta.1) is public. Hosted checks on its commit failed during CLI installation. Validate the revised setup on GitHub before release. The private worker enforces expiry, explicit restoration and wallet callbacks. A local deployment of an archived matching code digest restores that code privately and records the change. A live checkpoint can still read testnet on a cache miss. Frozen checkpoints include validated inputs and fail closed on misses. Public Trustless Work writes remain disabled. See [current status](implementation-status.md).
