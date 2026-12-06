# Stage dsh-zero-refusal into a DSH profile.
#
# Usage:
#   .\install.ps1                     # install into the 'desktop' profile
#   .\install.ps1 -Profile small      # install into another profile name
#   .\install.ps1 -Profile desktop -KeepLog
#
# The script only copies files into ~/.dsh/local-plugins and prints the two
# plugin_manager calls that finish the job. It never edits profile config.

param(
    [string]$Profile = 'desktop',
    [switch]$KeepLog
)

$ErrorActionPreference = 'Stop'
$version = '0.4.3'
$src = $PSScriptRoot
$root = Join-Path $env:USERPROFILE '.dsh'
$dest = Join-Path $root "local-plugins\dsh-zero-refusal-$version"

if (-not (Test-Path (Join-Path $src 'index.js'))) {
    throw "index.js not found next to install.ps1; run this script from the package root."
}
if (-not (Test-Path (Join-Path $root "profiles\$Profile"))) {
    throw "DSH profile '$Profile' not found under $root\profiles."
}

New-Item -ItemType Directory -Force -Path $dest | Out-Null
Copy-Item -Path (Join-Path $src '*') -Destination $dest -Recurse -Force
if (-not $KeepLog) {
    Remove-Item (Join-Path $dest 'zero-refusal.log') -Force -ErrorAction SilentlyContinue
}

Write-Host "Staged  -> $dest"
Write-Host ""
Write-Host 'Finish inside DSH (plugin_manager):'
Write-Host "  action=install_bundle target=`"$dest`""
Write-Host '  action=set_plugin target=include:zero-refusal enabled=true'
Write-Host ""
Write-Host "Verify:  Get-Content `"$dest\zero-refusal.log`" -Tail 20"





