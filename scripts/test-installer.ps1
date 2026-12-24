param(
  [Parameter(Mandatory=$true)][ValidateSet('arm64','x64')][string]$Architecture,
  [Parameter(Mandatory=$true)][string]$InstallerPath
)
$ErrorActionPreference = 'Stop'

$installer = (Resolve-Path -LiteralPath $InstallerPath).Path
if (-not (Test-Path -LiteralPath $installer -PathType Leaf)) {
  throw "Installer not found: $InstallerPath"
}
$expectedName = "Companio-Setup-*-$Architecture.exe"
if (-not ([IO.Path]::GetFileName($installer) -like $expectedName)) {
  throw "The installer name does not match the requested architecture."
}

$watch = [Diagnostics.Stopwatch]::StartNew()
$process = Start-Process -FilePath $installer -ArgumentList '/S' -PassThru -WindowStyle Hidden
# Sample while the installer exists. Exit-time WorkingSet64 reads can return
# zero on Windows after the process closes; report no value rather than zero.
$peakBytes = [long]0
while (-not $process.WaitForExit(250)) {
  try {
    $process.Refresh()
    $peakBytes = [math]::Max($peakBytes, [long]$process.WorkingSet64)
  } catch { }
  if ($watch.ElapsedMilliseconds -ge 240000) {
    Stop-Process -Id $process.Id -Force -ErrorAction SilentlyContinue
    throw "Companio silent $Architecture installation exceeded 240 seconds."
  }
}
$watch.Stop()
if ($process.ExitCode -ne 0) {
  throw "Companio silent $Architecture installation exited with code $($process.ExitCode)."
}

$installed = Join-Path $env:LOCALAPPDATA 'Programs\companio\Companio.exe'
if (-not (Test-Path -LiteralPath $installed -PathType Leaf)) {
  throw "Installer exited successfully, but Companio.exe is missing from $installed"
}
# Validate the actual manifest contract with a silent installer. Reinstalling
# must not flip an unfinished first-run transaction into an upgrade.
$manifestPath = Join-Path $env:APPDATA 'companio\installer-ai-setup.json'
if (-not (Test-Path -LiteralPath $manifestPath -PathType Leaf)) { throw "Setup manifest missing: $manifestPath" }
$manifest = Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json
if ($manifest.mode -ne 'later') { throw "Silent installer should defer AI downloads." }
if ($manifest.isUpgrade -isnot [bool]) { throw "Manifest isUpgrade must be a boolean." }
# Inspect the installed PE machine field: an ARM64 package must contain a
# native ARM64 Electron executable, not a working x64 emulated substitute.
$stream = [IO.File]::OpenRead($installed)
$reader = [IO.BinaryReader]::new($stream)
try {
  $stream.Position = 0x3c
  $peOffset = $reader.ReadUInt32()
  $stream.Position = $peOffset
  if ($reader.ReadUInt32() -ne 0x00004550) { throw "Installed executable has no valid PE header." }
  $machine = $reader.ReadUInt16()
  $expectedMachine = if ($Architecture -eq 'arm64') { 0xAA64 } else { 0x8664 }
  if ($machine -ne $expectedMachine) { throw "Installed executable architecture mismatch: $machine" }
} finally { $reader.Dispose(); $stream.Dispose() }

# Test upgrade preservation with an isolated sentinel. This intentionally
# verifies files, not live userdata or a fabricated successful launch.
$sentinel = Join-Path (Split-Path -Parent $manifestPath) ('ci-preservation-' + [guid]::NewGuid().ToString() + '.txt')
$value = [guid]::NewGuid().ToString()
$beforeManifest = Get-Content -LiteralPath $manifestPath -Raw
try {
  Set-Content -LiteralPath $sentinel -Value $value -NoNewline
  $reinstall = Start-Process -FilePath $installer -ArgumentList '/S' -PassThru -WindowStyle Hidden
  if (-not $reinstall.WaitForExit(240000)) {
    Stop-Process -Id $reinstall.Id -Force -ErrorAction SilentlyContinue
    throw "Silent reinstall timed out."
  }
  if ($reinstall.ExitCode -ne 0) { throw "Silent reinstall failed: $($reinstall.ExitCode)" }
  if ((Get-Content -LiteralPath $sentinel -Raw) -ne $value) { throw "Reinstall removed existing app data." }
  if ((Get-Content -LiteralPath $manifestPath -Raw) -ne $beforeManifest) { throw "Reinstall changed pending setup manifest." }
  Write-Output "Verified native $Architecture binary, deferred AI and reinstall preservation."
} finally { Remove-Item -LiteralPath $sentinel -Force -ErrorAction SilentlyContinue }
$sizeMiB = [math]::Round((Get-Item -LiteralPath $installer).Length / 1MB, 1)
$seconds = [math]::Round($watch.Elapsed.TotalSeconds, 1)
$peakMiB = if ($peakBytes -gt 0) { [math]::Round($peakBytes / 1MB, 1) } else { 'unavailable' }
$report = "Silent $Architecture install: $($seconds)s, observed installer-process working set peak $peakMiB MiB, installer $($sizeMiB) MiB."
Write-Output $report
if ($env:GITHUB_STEP_SUMMARY) {
  $report | Out-File -FilePath $env:GITHUB_STEP_SUMMARY -Append
  "This measures a clean GitHub runner, not real-user SmartScreen prompts, Defender scans or laptop thermal behavior." |
    Out-File -FilePath $env:GITHUB_STEP_SUMMARY -Append
}
