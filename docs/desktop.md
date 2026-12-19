# Desktop development on Linux and Windows

The development app opens the built SoroBox workspace in Electron. It starts a local backend, waits for it to become ready and shuts down its workers when the last window closes. The Playground uses the same CLI, Docker relay and Protocol 30 worker as the web app. The Stage 1 acceptance probe still runs from the terminal.

This checkout contains source for a development shell. Distributable installers, signing and updates are future release work.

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
- Private projects, verified WASM, run reports and audit logs use `$XDG_DATA_HOME/sorobox/workspace` or `~/.local/share/sorobox/workspace` on the Linux backend. Set `SOROBOX_DESKTOP_DATA` in the backend environment for a different location. Use **Export project** in the web workspace and **Import project** in the app to transfer saved work. Recreate live workers after transfer.
- The parent supplies a fresh launch token through a pipe. Electron adds it to requests to the local origin. The renderer runs with sandboxing, context isolation and no Node integration. The server retains the same local origin and session checks as the web app. See [Electron security recommendations](https://www.electronjs.org/docs/latest/tutorial/security).
- Close the app normally to release workers. If a backend crashes, the next launch checks for abandoned resources. Use `npm run cleanup` from the same Linux checkout to inspect and clean managed orphans.
