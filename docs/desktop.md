# SoroBox desktop for Linux and Windows

The x64 beta includes Electron, Node 24.16.0, Stellar CLI 26.1.0 and the sandbox UI. Full packages include the Protocol 30 Linux worker and 25 pinned examples. No checkout or system Node installation is needed to open a packaged workspace. Private runs require a Linux Docker engine and access to the required container images. A fresh live run also needs testnet reads. Rust builds require a local Rust toolchain.

Download the unsigned beta from [GitHub Releases](https://github.com/r0bops/SoroBox/releases). Verify each file against its accompanying `.sha256` from a trusted source before launching. A matching checksum detects changed bytes and does not establish publisher identity. Native Windows 11 and WSL2 acceptance and production signing are pending.

## Linux x64

Use the **AppImage** for a portable launch. In the download directory run the following commands, adjusting the version if needed.

```sh
sha256sum -c SoroBox-0.1.0-linux-x64.AppImage.sha256
chmod +x SoroBox-0.1.0-linux-x64.AppImage
./SoroBox-0.1.0-linux-x64.AppImage
```

If FUSE is unavailable, use `APPIMAGE_EXTRACT_AND_RUN=1 ./SoroBox-0.1.0-linux-x64.AppImage`. The AppImage stages its backend under the user cache while running so Docker can mount worker files. Allow 2 GiB of free space for extraction and temporary files. Keep the Chromium sandbox enabled.

Use the **tar.gz** to add the application to the desktop menu.

```sh
sha256sum -c SoroBox-0.1.0-linux-x64.tar.gz.sha256
tar -xzf SoroBox-0.1.0-linux-x64.tar.gz
cd SoroBox-0.1.0-linux-x64
./install.sh
~/.local/bin/sorobox-desktop
```

Quit before upgrading. Run the new archive's `install.sh` to verify its files and switch to the new version. `rollback.sh` switches to the previous verified application. Back up the workspace before upgrading because application rollback does not downgrade databases. `uninstall.sh` removes managed builds, the shortcut and the menu entry. It preserves workspace data and backups. For an AppImage, delete the downloaded file.

## Windows x64

Verify the installer from PowerShell. Replace the file name if needed.

```powershell
$file = 'SoroBox-0.1.0-win32-x64-Setup.exe'
$expected = ((Get-Content "$file.sha256" -Raw) -split '\s+')[0]
if ((Get-FileHash $file -Algorithm SHA256).Hash -ne $expected) { throw 'Checksum mismatch' }
Start-Process ".\$file" -Wait
```

Setup installs for the current user in `%LOCALAPPDATA%\Programs\SoroBox`. Select a Start menu shortcut based on the work you want to do.

- **SoroBox** opens the native Windows workspace. Inspect contracts, manage files, draft environments, and review reports offline. Workspace data lives in `%LOCALAPPDATA%\SoroBox\workspace`.
- **SoroBox (WSL2)** runs the packaged Linux backend and private workers using your default WSL2 distribution. Enable Linux containers, Docker integration and localhost forwarding. Use `SOROBOX_WSL_DISTRO` to select another distribution. Install the app on a local drive that WSL can access and execute files from. The Linux backend has its own data directory and browser partition.

Export a project, fully close the app, then open the other shortcut and import the project to transfer it. Each mode uses port 5194. If WSL fails, the ordinary shortcut still works. To upgrade, quit and run the next setup. To remove the app, use Windows Installed apps. Workspace data and backups are retained.

For a portable copy, verify and extract the entire ZIP and start `SoroBox.exe` or `SoroBox.exe --wsl`. The executable needs its neighboring runtime files. The portable copy uses the same per-user data locations. See [Windows acceptance checks](../desktop/WINDOWS-TESTING.md).

## First run

Open Settings and review diagnostics. Load a bundled example, save an environment and reopen the app to check persistence. On Linux or WSL2, start a private worker, deploy the contract, simulate a call, apply it, then stop the worker. If container networking cannot reach testnet on Linux, launch with `SOROBOX_RELAY_TRANSPORT=host`. The private worker and relay use the same network restrictions as the browser backend.

## Developing from source

Use the [repository prerequisites](../README.md#sandbox-backend--checkpoint-1) and a graphical desktop. Run these commands from the root.

```sh
npm ci
npm run setup
npm run desktop:install
npm run desktop
```

The desktop dependency has a separate lockfile. Web and CLI development only need the root dependencies. The desktop command rebuilds the backend and renderer each time. For a faster restart after a build, run `npm --prefix desktop start`.

The default live relay uses a dedicated Docker bridge with a 1280-byte MTU. If you set `SOROBOX_EGRESS_NETWORK` to an existing network, unset it to restore this default. If Docker still cannot reach the public testnet RPC on a local Linux daemon, run `SOROBOX_RELAY_TRANSPORT=host npm run desktop`. If Electron cannot locate Node, set `SOROBOX_NODE` to the absolute path from `command -v node`.

Close the app and run `npm run desktop:smoke` to check both platform launch configurations, the loopback API, startup in a hidden window, the renderer sandbox and shutdown. A second launch verifies that the theme preference and a signed environment survive the restart. This uses disposable app and data directories.

### Optional Windows development checkout with WSL2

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

The development launcher validates the checkout path and passes each WSL argument separately. If the backend cannot be reached, check WSL localhost forwarding and port 5194. Keep the server bound to loopback.

## Data and boundaries

- The stable origin is `http://127.0.0.1:5194`. The desktop partition stores browser data and local files separately from your web browser. A normal browser request receives HTTP 403. If the port is occupied, close the other listener before starting the app.
- Private projects, verified WASM, run reports and audit logs use `$XDG_DATA_HOME/sorobox/workspace` or `~/.local/share/sorobox/workspace` on the Linux backend. Set `SOROBOX_DESKTOP_DATA` in the backend environment for a different location. Use **Export project** in the web workspace and **Import project** in the app to transfer saved work. Browser Files and local calculation records live in the Electron browser profile and are not part of workspace backups; export the project to include them. Recreate live workers after transfer.
- The parent supplies a fresh launch token through a pipe. Electron adds it to requests to the local origin. The renderer runs with sandboxing, context isolation and no Node integration. The server retains the same local origin and session checks as the web app. See [Electron security recommendations](https://www.electronjs.org/docs/latest/tutorial/security).
- A single-writer profile lock prevents two app/backend processes on one data directory; stale locks are cleared only after validating their format and confirming the PID is gone. Close the app normally to release workers. If a backend crashes, the next launch checks for abandoned resources. Use `npm run cleanup` from the same Linux checkout to inspect and clean managed orphans.
- The app starts in the **offline workspace** by default. Its readiness diagnostics report missing optional tools (Docker, pinned worker, Stellar CLI) as warnings/repair steps without installs or elevation, while drafting, calculations, files, saved projects and reports remain usable. Starting a private worker requires the missing prerequisites.
- **Folder grants and Rust builds** use the following controls. The native folder picker creates a grant bound to a canonical Cargo workspace root. Discovery is read-only; process, build/watch IPC (`sorobox:grant-folder`, `list-grants`, `approve-grant`, `revoke-grant`, `forget-grant`, `read-grant-source`, `build-rust`, `cancel-build`, `watch-start`, `watch-stop`) validates sender origin, frame, grant ID, relative source paths, contract name and the reviewed configuration digest. A build or watcher runs only after explicit trust approval for that exact digest and stops on revocation or configuration change. Build scripts and procedural macros execute local code; targets live under the app's `userData/rust-builds/`. Imported projects cannot grant build privileges.
- **Scheduled backups and restore** run in the backend. The backend creates backups every 6 hours and at startup when the latest backup is more than 24 hours old (when the workspace has data), retaining 7 in `<dataDir>-backups` by default or `SOROBOX_DESKTOP_BACKUPS`. `/api/desktop/backups*` lists, creates, validates and restores copies. Validation checks every file digest, size and SQLite integrity; restore always writes to a new sibling profile `<dataDir>-restored-<timestamp>` and leaves the active profile untouched. Replacement requires `sorobox backup restore <backup-dir> --target <profile> --replace` from the CLI with SoroBox closed. See [migration and recovery](migration-recovery.md).



## Build and verify distributions

Build on Linux x64 with the repository prerequisites, a graphical session or Xvfb, and `curl`, `ar`, GNU tar, xz, zip, unzip, ImageMagick and squashfs-tools. Set `IMAGEMAGICK=convert` for ImageMagick 6. The packager caches pinned Node, Stellar, Electron, AppImage runtime and NSIS inputs in `.cache/distro`, verifying every download before use. The NSIS compiler is extracted locally without elevated permissions. Use `MAKENSIS` to select a system compiler explicitly.

```sh
npm ci
npm run desktop:install
npm run setup
npm run fixtures:compatibility
npm run desktop:dist
cd artifacts/desktop
for file in *.sha256; do sha256sum -c "$file"; done
cd ../..
SOROBOX_RELAY_TRANSPORT=host npm run desktop:package:smoke -- artifacts/desktop/SoroBox-0.1.0-linux-x64.tar.gz --worker
```

Use `npm run desktop:package` for Linux alone or `npm run desktop:package -- --platform win32` for Windows. After building, `node ops/package-desktop.mjs --platform all --workspace-only` creates explicitly labeled CI packages without the private worker or externally fetched example set. Stable builds reject this flag. A checksum mismatch stops packaging. If an upstream continuous runtime changes, provide the original pinned build via `SOROBOX_APPIMAGE_RUNTIME` or review and update its pin.

The Linux smoke uses a disposable profile outside the source tree. It checks the backend launch token, project round trip, single-writer lock, installation, renderer sandbox, restart, AppImage and uninstall. The optional `--worker` check deploys the bundled Statebox contract on Docker, simulates, applies and reads a value, and checks cleanup. The Windows runner exercises installation and profile persistence separately. Native WSL2 still needs its own manual acceptance run.

A protected manual workflow can sign update metadata for the tested Linux archive. Package checksums, signing metadata, OS code signing and publication are separate operations. These commands never publish or enable automatic updates. See [migration and recovery](migration-recovery.md).

## Local update verification

The published beta has no publisher key. Use its manual download instructions above. For future trusted builds, place the matching package and signed metadata side by side and select **Settings → Verify local update**. Select the metadata JSON, review the package name, version and publisher key ID, then confirm. Stop workers and create a backup first.

Linux archive updates run the verified archive installer and preserve the prior build for `rollback.sh`. In-place AppImage installation preserves the adjacent `.previous` file. Close SoroBox before renaming it back. Windows launches the verified Setup executable. Keep the prior installer for rollback. The portable ZIP remains a manual extraction. Rolling back application files leaves the workspace schema unchanged.

Maintainers configure repository variables `RELEASE_PUBLIC_KEY_PEM` and `RELEASE_KEY_ID` with the approved Ed25519 public key and key ID. Keep `RELEASE_SIGNING_KEY_PEM` in the protected release environment only. The package builder accepts the corresponding `SOROBOX_RELEASE_PUBLIC_KEY` and `SOROBOX_RELEASE_KEY_ID`. The metadata signing job checks the signing key against the bundled publisher identity and emits one signed manifest per package. This signs update metadata. OS code signing, publication and native Windows acceptance remain separate release steps.
