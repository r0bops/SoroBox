# Windows native test checklist

Native Windows execution is **not available in this Linux environment**. The
launcher argument construction, WSL discovery/decoding, path validation and IPC
rules are unit-tested on Linux; they do not replace an installed run on Windows.

Run this checklist on a Windows 11 machine with WSL2 and Docker Desktop Linux
containers enabled. Record the date, Windows build, Electron version, WSL
distribution, Node version and commit in the validation note.

1. Build the Linux checkout inside WSL with `npm ci`, `npm run setup` and
   `npm run build`. Confirm `pwd` and `command -v node`.
2. Build the Windows package from a clean Windows checkout with the published
   Windows Electron distribution zip verified by SHA-256 and run the installer.
3. Launch the app with `SOROBOX_WSL_DISTRO`, `SOROBOX_WSL_ROOT` (including a
   path with spaces and Unicode) and `SOROBOX_WSL_NODE` set. Confirm the
   first-run readiness screen reports WSL2, Docker integration, backend build
   and Node checks as ready.
4. Validate invalid paths, a missing distro, port 5194 already in use and an
   absent Docker engine produce copyable repair instructions without system
   changes.
5. Import a Linux-exported `.sorobox.json` project through the native dialog,
   verify a scenario, save a durable checkpoint, export a reproduction fixture,
   quit and relaunch. Confirm the profile lock is released and the data remains.
6. Start an installed upgrade and roll back to the previous signed build using
   the validated data backup. Confirm unrelated files and browser profiles are
   untouched.
