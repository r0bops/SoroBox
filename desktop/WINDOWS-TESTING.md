# Windows release checks

Use an isolated Windows 11 x64 account with no existing SoroBox installation or launcher overrides. Put the setup EXE and matching .sha256 file in the same directory. Run from PowerShell.

```powershell
.\desktop\windows-test.ps1 -Installer .\artifacts\desktop\SoroBox-0.1.0-win32-x64-Setup.exe
```

The test installs twice, inspects the Vault contract using the bundled Windows CLI, uses the native Node backend with a disposable profile, checks the sandboxed renderer, theme and saved environment after restart, then uninstalls and checks profile retention. It refuses to replace an existing installation. The hosted workflow tests this path on a Windows runner. Wine on Linux passed a separate installer check and a sandboxed Electron create/restore check. It cannot certify a native release.

## WSL2 and Docker acceptance

1. Install the package again. Start **SoroBox** without WSL. Inspect a bundled contract, export the project, and close the app. Verify the workspace remains available with Docker stopped.
2. Enable Docker integration for a Linux distribution in WSL2. Confirm `wsl.exe --distribution Ubuntu --exec docker info` succeeds, substituting the installed distribution. Set `SOROBOX_WSL_DISTRO` when using a non-default distribution.
3. Open **SoroBox (WSL2)**. The installed app includes Linux Node, Stellar and the worker. Confirm localhost forwarding on port 5194, a separate Linux workspace and working diagnostics without an external checkout.
4. Import the exported project. Start a worker, deploy a contract, simulate, apply and read back a value. Verify a checkpoint, then close the app. Check that its Docker containers stopped. Reopen to verify the saved environment.
5. Repeat from a path containing spaces and Unicode. Try an invalid distribution and verify that the offline shortcut still works after closing the failed launch. Test portable ZIP extraction separately on a local drive.
6. Record Windows build, WSL distribution, Docker version, package SHA-256 and results. Exclude tokens, private project files and secrets. Keep this gate open until tested on native Windows 11 with Docker.
