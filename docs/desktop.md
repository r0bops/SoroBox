# Desktop development on Linux and Windows

The development app opens the built SoroBox workspace in Electron. It starts a local backend, waits for it to become ready and shuts down its workers when the last window closes. The Playground uses the same CLI, Docker relay and Protocol 30 worker as the web app. The Stage 1 acceptance probe still runs from the terminal.

This checkout includes a development shell and an unsigned Linux `linux-x64` tar.gz archive. The Linux AppImage has not been built. Native Windows packaging, production signing and installed updates remain release work; native Windows 11/WSL2 install, update and uninstall are untested here. The workspace works offline by default; Docker, the pinned worker build and Stellar CLI are optional until contract inspection or a private worker needs them.

## Linux

Use the [repository prerequisites](../README.md#sandbox-backend--checkpoint-1) and a graphical desktop. Run these commands from the root.

```sh
npm ci
npm run setup
npm run desktop:install
npm run desktop
```

The desktop dependency has a separate lockfile. Web and CLI development only need the root dependencies. The desktop command rebuilds the backend and renderer each time. For a faster restart after a build, run `npm --prefix desktop start`.

If Docker cannot reach the public testnet RPC on a local Linux daemon, run `SOROBOX_RELAY_TRANSPORT=host npm run desktop`. If Electron cannot locate Node, set `SOROBOX_NODE` to the absolute path from `command -v node`.

Close the app and run `npm run desktop:smoke` to check both platform launch configurations, the loopback API, startup in a hidden window, the renderer sandbox and shutdown. A second launch verifies that the theme preference and a signed environment survive the restart. This uses disposable app and data directories.

## Windows with WSL2

Use the Windows version of Electron for the window. Keep the worker and server in a Linux checkout in WSL2 so the CLI, native Node modules, Unix sockets, SQLite files and Docker mounts use Linux paths. Enable Linux containers and Docker integration for the chosen distro. The Windows and WSL checkouts must have the same SoroBox changes. Keep their dependencies separate.

1. In WSL, install the Linux prerequisites. From the repository root, run `docker info`, `npm ci`, `npm run setup`, `pwd` and `command -v node`. Record the two paths. Make sure the Stellar CLI is available to a non-interactive WSL process. The launcher includes `~/.cargo/bin` and `~/.local/bin`.
2. In Windows PowerShell, install Node and npm and open the Windows checkout. Replace the paths below with your Linux paths. Omit the distro variable for the default distribution.

```powershell
npm ci --prefix desktop
$env:SOROBOX_WSL_DISTRO = 'Ubuntu'
$env:SOROBOX_WSL_ROOT = '/home/me/src/SoroBox'
$env:SOROBOX_WSL_NODE = '/usr/bin/node'
npm --prefix desktop start
```

3. Verify that the window opens Overview. Load the bundled example, save a draft, quit and reopen. Start a worker, apply a call and stop it. Confirm that the saved draft survives and that the Docker containers for the session are gone. Run `npm run build` inside WSL after changing the web or server code.

The automated check exercises Windows argument construction on Linux. The Windows window, WSL networking and Docker integration still need this native test. If the backend cannot be reached, check WSL localhost forwarding and port 5194. Keep the server bound to loopback.

## Data and boundaries

- The stable origin is `http://127.0.0.1:5194`. The desktop partition stores browser data and local files separately from your web browser. A normal browser request receives HTTP 403. If the port is occupied, close the other listener before starting the app.
- Private projects, verified WASM, run reports and audit logs use `$XDG_DATA_HOME/sorobox/workspace` or `~/.local/share/sorobox/workspace` on the Linux backend. Set `SOROBOX_DESKTOP_DATA` in the backend environment for a different location. Use **Export project** in the web workspace and **Import project** in the app to transfer saved work. Browser Files and local calculation records live in the Electron browser profile and are not part of workspace backups; export the project to include them. Recreate live workers after transfer.
- The parent supplies a fresh launch token through a pipe. Electron adds it to requests to the local origin. The renderer runs with sandboxing, context isolation and no Node integration. The server retains the same local origin and session checks as the web app. See [Electron security recommendations](https://www.electronjs.org/docs/latest/tutorial/security).
- A single-writer profile lock prevents two app/backend processes on one data directory; stale locks are cleared only after validating their format and confirming the PID is gone. Close the app normally to release workers. If a backend crashes, the next launch checks for abandoned resources. Use `npm run cleanup` from the same Linux checkout to inspect and clean managed orphans.
- The app starts in the **offline workspace** by default: readiness diagnostics report missing optional tools (Docker, pinned worker, Stellar CLI) as warnings/repair steps without installs or elevation, while drafting, calculations, files, saved projects and reports remain usable. Starting a private worker requires the missing prerequisites.
- **Folder grants and Rust builds:** the native folder picker creates a grant bound to a canonical Cargo workspace root. Discovery is read-only; process, build/watch IPC (`sorobox:grant-folder`, `list-grants`, `approve-grant`, `revoke-grant`, `forget-grant`, `read-grant-source`, `build-rust`, `cancel-build`, `watch-start`, `watch-stop`) validates sender origin, frame, grant ID, relative source paths, contract name and the reviewed configuration digest. A build or watcher runs only after explicit trust approval for that exact digest and stops on revocation or configuration change. Build scripts and procedural macros execute local code; targets live under the app's `userData/rust-builds/`. Imported projects cannot grant build privileges.
- **Scheduled backups and restore:** the backend creates backups every 6 hours and at startup when the latest backup is more than 24 hours old (when the workspace has data), retaining 7 in `<dataDir>-backups` by default or `SOROBOX_DESKTOP_BACKUPS`. `/api/desktop/backups*` lists, creates, validates and restores copies. Validation checks every file digest, size and SQLite integrity; restore always writes to a new sibling profile `<dataDir>-restored-<timestamp>` and leaves the active profile untouched. Replacement requires `sorobox backup restore <backup-dir> --target <profile> --replace` from the CLI with SoroBox closed. See [migration and recovery](migration-recovery.md).


## Desktop beta additions · 20 December 2026

- **First-run readiness and Settings diagnostics.** The app checks OS/arch,
  Node 24.16 backend, app/backend version agreement, profile directory, disk
  space, loopback port, pinned Fork worker build, Stellar CLI and Docker. Required
  checks block launch readiness; optional developer tools warn and leave the
  offline workspace usable. Diagnostics offer Retry, Show support report and
  Copy redacted support report, and never install software or request elevation.
- **Profile lifecycle.** A profile lock file enforces one writer per data
  directory; stale locks are cleared only after validating their schema and
  confirming the PID is gone. Project import/export use restricted native
  dialogs and the existing project validators; renderer IPC validates sender
  origin, webContents, main frame, project IDs, headers and paths. Durable
  checkpoints, fixtures, collections, suites, contract versions, debug bundles
  and SQLite migrations (v1→v6, with pre-vN backups and immutable scenario
  revisions) preserve existing records. Interactive checkpoints remain local.
- **Backups.** CLI commands under `sorobox backup` create, list, validate and
  restore workspace backups using SQLite `VACUUM INTO`, integrity checks,
  digest/size checks, atomic restore and retention pruning. The desktop backend
  additionally schedules backups every 6 hours and on startup when the newest
  is older than 24 hours, retains 7 copies in `<dataDir>-backups` (or
  `SOROBOX_DESKTOP_BACKUPS`), and exposes `/api/desktop/backups*`. Use a
  dedicated backup directory outside the profile. Retention only removes
  verified SoroBox copies with exactly the files in their manifests. Corrupt
  copies and folders with extra files stay in place for manual recovery. Desktop
  restore validates every digest and SQLite integrity check, then restores to a
  **new** `<dataDir>-restored-<timestamp>` profile and leaves the active profile
  untouched; replacing a profile requires the CLI `backup restore --replace`
  with SoroBox closed. Backups exclude temporary worker runs, locks, SQLite
  sidecars and browser Files/local calculations. User data in
  `~/.local/share/sorobox/workspace` is retained on uninstall.
- **Linux package.** `npm run desktop:package` produces
  `artifacts/desktop/SoroBox-<version>-linux-<arch>.tar.gz` with checksums,
  Electron runtime, production dependencies, in-bundle Fork worker, icons,
  desktop entry, install/uninstall scripts, licenses and release metadata.
  The prior `linux-x64` tar.gz archive exists; a Linux AppImage has **not** been
  built. `ops/desktop-package-smoke.mjs` verifies a clean extraction outside the
  source tree, loopback auth, diagnostics, empty first launch, project roundtrip,
  single-writer lock and lock release. It installs into a disposable home,
  launches the installed shortcut twice, checks the renderer sandbox and profile
  persistence, then verifies that uninstall keeps the profile. Use a graphical
  session or `xvfb-run -a`. The package is unsigned development software;
  production signing and publication are absent.
- **Windows and WSL2.** `desktop/wsl.cjs` adds WSL discovery/UTF-16LE decoding,
  distro selection, path validation (spaces/Unicode accepted, control chars and
  parent segments rejected), onboarding checks and argument arrays. Run
  `desktop/WINDOWS-TESTING.md` and `desktop/windows-test.ps1` on a native Windows
  11 + WSL2 host. Windows packaging and installed update/rollback remain
  untested on native Windows; this Linux environment records Windows only as
  blocked for native execution.
- **Updates.** The standalone helper `src/core/updates.ts` verifies signed
  metadata, rejects disposable `test-` trust roots in production mode, stages
  updates without activation, activates explicitly and rolls back to a retained
  previous version. `ops/update-smoke.mjs` exercises this with disposable test
  roots only. Production signing keys, authorized publication and installed
  update delivery are absent; see `docs/implementation-status.md` for the
  remaining gates.

### Local packaging and release checks

```sh
npm run desktop:package
node ops/desktop-package-smoke.mjs artifacts/desktop/SoroBox-0.1.0-linux-x64.tar.gz
```

Run the smoke on Linux with enough temporary storage to extract the archive.
For a full worker bundle, run `npm run setup` before packaging.
The manual signing job downloads the tested Linux archive from the same
workflow run and verifies its checksum. It reads `RELEASE_SIGNING_KEY_PEM`
and `RELEASE_KEY_ID` from the protected release environment. Keep secrets
out of the repository. The job signs update metadata only. It does not
publish a release or install updates in the running application. The hosted
workflow run is unverified from this checkout; the Linux AppImage is not built,
native Windows 11/WSL2 install/update remains untested, and no production
release has been published. See [migration and recovery](migration-recovery.md)
for backup/restore and upgrade rollback procedures.
