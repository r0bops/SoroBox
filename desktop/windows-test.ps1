# Run on a disposable Windows account. Refuse to touch an existing installation.
param([Parameter(Mandatory = $true)][string] $Installer)
$ErrorActionPreference = 'Stop'
$exe = (Resolve-Path -LiteralPath $Installer).Path
$expected = ((Get-Content -LiteralPath "$exe.sha256" -Raw) -split '\s+')[0]
if ($expected -ne (Get-FileHash -Algorithm SHA256 -LiteralPath $exe).Hash) { throw 'Installer checksum mismatch.' }
$install = Join-Path $env:LOCALAPPDATA 'Programs\SoroBox'
$programs = [Environment]::GetFolderPath('Programs')
$shortcuts = @("$programs\SoroBox.lnk", "$programs\SoroBox (WSL2).lnk")
$registration = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\SoroBox'
foreach ($path in (@($install, $registration) + $shortcuts)) {
  if (Test-Path -LiteralPath $path) { throw "Use a clean Windows account. Found $path" }
}
if ($env:SOROBOX_WSL_ROOT -or $env:SOROBOX_USE_WSL -or $env:SOROBOX_NODE) { throw 'Clear development launcher overrides first.' }
function Invoke-Checked([string] $File, [string[]] $Arguments) {
  $process = Start-Process -FilePath $File -ArgumentList $Arguments -Wait -PassThru
  if ($process.ExitCode -ne 0) { throw "$File exited with $($process.ExitCode)." }
}
function Test-Uninstall {
  $database = Join-Path $env:SOROBOX_DESKTOP_DATA 'sessions.sqlite'
  if (!(Test-Path -LiteralPath $database -PathType Leaf)) { throw "Missing before uninstall: $database" }
  $before = (Get-FileHash -Algorithm SHA256 -LiteralPath $database).Hash

  # NSIS normally starts a temporary copy and exits before removal finishes.
  # Run our own copy so the installed EXE can be deleted and we wait on the
  # process doing the work. NSIS requires _?= last and unquoted, even with spaces.
  $uninstaller = Join-Path $temp 'Uninstall.exe'
  Copy-Item -LiteralPath "$install\Uninstall.exe" -Destination $uninstaller
  Invoke-Checked $uninstaller @('/S', "_?=$install")

  $problems = @(
    foreach ($path in (@("$install\app", "$install\removing", "$install\Uninstall.exe", $registration) + $shortcuts)) {
      if (Test-Path -LiteralPath $path) { "Still present after uninstall: $path" }
    }
    if (!(Test-Path -LiteralPath $database -PathType Leaf)) {
      "Database removed by uninstall: $database"
    } elseif ((Get-FileHash -Algorithm SHA256 -LiteralPath $database).Hash -ne $before) {
      "Database changed during uninstall: $database"
    }
  )
  if ($problems.Count) { throw ($problems -join [Environment]::NewLine) }
}
$temp = Join-Path $env:TEMP ('SoroBox tests ' + [guid]::NewGuid())
$originalData = $env:SOROBOX_DESKTOP_DATA
$originalBackups = $env:SOROBOX_DESKTOP_BACKUPS
$originalProfile = $env:SOROBOX_SMOKE_PROFILE
try {
  $env:SOROBOX_DESKTOP_DATA = Join-Path $temp 'data'
  $env:SOROBOX_DESKTOP_BACKUPS = Join-Path $temp 'backups'
  $env:SOROBOX_SMOKE_PROFILE = Join-Path $temp 'profile'
  New-Item -ItemType Directory -Path $env:SOROBOX_SMOKE_PROFILE -Force | Out-Null
  foreach ($phase in @('create', 'restore')) {
    Invoke-Checked $exe @('/S')
    foreach ($path in ($shortcuts + $registration)) {
      if (!(Test-Path -LiteralPath $path)) { throw "Missing after installation: $path" }
    }
    if ($phase -eq 'create') {
      Push-Location -LiteralPath "$install\app\resources\app"
      try {
        # Exercise the installed Windows CLI, without relying on system Node or a checkout.
        @'
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { inspectWasmBytes } from './dist/core/playground-inspect.js';
const bytes = readFileSync('contracts/wasm/sorobox_vault.wasm');
const result = await inspectWasmBytes(bytes, {stellarBin: resolve('runtime/stellar.exe')});
if (!result.spec.functions.some(fn => fn.name === 'redeem')) throw Error('Missing vault interface.');
'@ | & .\runtime\node.exe --input-type=module -
        if ($LASTEXITCODE -ne 0) { throw 'Installed Vault inspection failed.' }
      } finally {
        Pop-Location
      }
    }
    Invoke-Checked "$install\app\SoroBox.exe" @('--smoke', "--$phase")
    $proof = Get-Content -LiteralPath "$env:SOROBOX_SMOKE_PROFILE\$phase.json" -Raw | ConvertFrom-Json
    if (!$proof.sandboxed -or !$proof.diagnosticsReady -or !$proof.backend) { throw "Failed $phase" }
    if (Test-Path "$env:SOROBOX_DESKTOP_DATA\backend.lock") { throw 'Profile is still locked.' }
  }
  Test-Uninstall
  Write-Host 'Windows install, native launch, reinstall, restore and uninstall passed.'
} finally {
  $env:SOROBOX_DESKTOP_DATA = $originalData
  $env:SOROBOX_SMOKE_PROFILE = $originalProfile
  $env:SOROBOX_DESKTOP_BACKUPS = $originalBackups
  if (Test-Path -LiteralPath $temp) { Remove-Item -LiteralPath $temp -Recurse -Force }
}
