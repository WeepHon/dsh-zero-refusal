# 构建 dsh-zero-refusal-host-relax 的独立 zip。
[CmdletBinding()]
param(
  [string]$OutDir = (Join-Path $PSScriptRoot '..\dist')
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem

$pkg = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'package.json') -Raw | ConvertFrom-Json
$version = $pkg.version
$OutDir = [System.IO.Path]::GetFullPath($OutDir)
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null

$zipPath = Join-Path $OutDir "dsh-zero-refusal-host-relax-$version.zip"
$stageRoot = Join-Path $env:TEMP ('host-relax-build-' + [guid]::NewGuid().ToString('N'))
$stage = Join-Path $stageRoot 'host-relax'
$tmp = Join-Path $env:TEMP ('host-relax-build-' + [guid]::NewGuid().ToString('N') + '.zip')
try {
  New-Item -ItemType Directory -Force -Path $stage | Out-Null
  foreach ($item in @('host-relax.cmd', 'README.md', 'RESTORE-AI.md', 'package.json', 'build.ps1', 'lib', 'bin')) {
    $src = Join-Path $PSScriptRoot $item
    if (Test-Path -LiteralPath $src) { Copy-Item -LiteralPath $src -Destination (Join-Path $stage $item) -Recurse -Force }
  }
  if (Test-Path -LiteralPath $tmp) { Remove-Item -LiteralPath $tmp -Force }
  Compress-Archive -Path $stage -DestinationPath $tmp -CompressionLevel Optimal
  Move-Item -Force $tmp $zipPath

  $zip = [System.IO.Compression.ZipFile]::OpenRead($zipPath)
  try {
    foreach ($required in @('host-relax/host-relax.cmd', 'host-relax/README.md', 'host-relax/RESTORE-AI.md', 'host-relax/package.json', 'host-relax/lib/engine.js', 'host-relax/bin/host-relax.js')) {
      if (-not ($zip.Entries | Where-Object { $_.FullName -eq $required })) {
        throw "zip 内缺少 $required：$zipPath"
      }
    }
    $entries = $zip.Entries.Count
  } finally { $zip.Dispose() }

  [pscustomobject]@{
    File    = (Split-Path $zipPath -Leaf)
    Bytes   = (Get-Item -LiteralPath $zipPath).Length
    Entries = $entries
    SHA256  = (Get-FileHash -LiteralPath $zipPath -Algorithm SHA256).Hash.ToLowerInvariant()
  } | Format-List
} finally {
  if (Test-Path -LiteralPath $stageRoot) { Remove-Item -LiteralPath $stageRoot -Recurse -Force }
  if (Test-Path -LiteralPath $tmp) { Remove-Item -LiteralPath $tmp -Force }
}




