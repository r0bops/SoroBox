# Native Windows test script. Run from PowerShell on a Windows 11 host with WSL2.
param(
  [Parameter(Mandatory = $true)] [string]$WslRoot,
  [string]$Distro = "",
  [string]$NodePath = "node",
  [string]$PackageDir = ""
)
$ErrorActionPreference = "Stop"
if (-not (Test-Path -LiteralPath $WslRoot)) { throw "WSL root is a Linux path; this check must inspect it inside WSL." }
$wslArgs = @()
if ($Distro) { $wslArgs += @("--distribution", $Distro) }
$wslArgs += @("--cd", $WslRoot, "--exec", $NodePath, "--version")
$version = & wsl.exe @wslArgs
if ($LASTEXITCODE -ne 0) { throw "WSL Node check failed." }
if ($version -notmatch '^v24\.16\.') { throw "Expected Node 24.16.x in WSL, got $version" }
& wsl.exe @wslArgs.Replace("--version", "") "--version" | Out-Null
$docker = & wsl.exe @($wslArgs[0..($wslArgs.Length - 3)] + @("--exec", "docker", "info", "--format", "{{.ServerVersion}}"))
if ($LASTEXITCODE -ne 0) { throw "Docker Linux engine is not reachable inside the selected distribution." }
if ($PackageDir) {
  $env:SOROBOX_WSL_ROOT = $WslRoot
  if ($Distro) { $env:SOROBOX_WSL_DISTRO = $Distro }
  $env:SOROBOX_WSL_NODE = $NodePath
  $env:SOROBOX_DESKTOP_DATA = Join-Path $env:TEMP ("sorobox-windows-test-" + [guid]::NewGuid())
  $env:SOROBOX_SMOKE_PROFILE = Join-Path $env:TEMP ("sorobox-windows-profile-" + [guid]::NewGuid())
  Write-Host "Launch the installed application and complete desktop/WINDOWS-TESTING.md manually; automated Electron smoke is validated on Linux only."
}
Write-Host "Windows WSL2 prerequisites passed. Native installed-app evidence must still be recorded separately."
