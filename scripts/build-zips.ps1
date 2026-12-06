<#
.SYNOPSIS
  构建 dsh-zero-refusal 的三个发行包。

.DESCRIPTION
  产出（位于 dist/）：
    dsh-zero-refusal-<版本>-for GPT.zip            构建包，models: ['gpt']，无 .gitignore
    dsh-zero-refusal-<版本>-for GPT-src.zip        源码包，models: ['gpt']，含 .gitignore
    dsh-zero-refusal-<版本>-for all models-src.zip 全模型包，models: ['*']（写进 package.json
                                                   的 dshZeroRefusal.models 与 cordis.patch.yml）

  为什么全模型包的默认值要写进 package.json：
  profile 的 cordis.patch.yml 里同 id 的覆盖会整体替换 bundle config（不是深合并），
  第三方安装器追加的 { enabled: true } 会把包内 models 冲掉。插件启动时读取
  package.json 的 dshZeroRefusal.models 作为默认值，这样安装器装完仍是全模型。

  0.4.4 起的安全约束：
    - 暂存目录使用随机名，位于 <仓库>/.build-tmp/<guid>，绝不可能是源码目录；
    - 三个变体都显式写 package.json 的 version 与 dshZeroRefusal.models，
      不再从源树继承（从全模型源码重建 GPT 包也不会串味）；
    - 打完后重新打开 zip 断言版本、models 与必需文件，不匹配直接抛错。

.PARAMETER Version
  覆盖版本号；默认取 package.json 的 version。

.PARAMETER OutDir
  输出目录；默认 <仓库>/dist。

.EXAMPLE
  pwsh -File scripts/build-zips.ps1
#>
[CmdletBinding()]
param(
  [string]$Version,
  [string]$OutDir
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem

$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$manifestPath = Join-Path $root 'package.json'
$manifest = Get-Content $manifestPath -Raw | ConvertFrom-Json

if (-not $Version) { $Version = $manifest.version }
if (-not $OutDir) { $OutDir = Join-Path $root 'dist' }
$OutDir = [System.IO.Path]::GetFullPath($OutDir)
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null

$buildRoot = Join-Path $root '.build-tmp'
$stageRoot = Join-Path $buildRoot ([guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Force -Path $stageRoot | Out-Null

function Write-Utf8NoBom([string]$Path, [string]$Text) {
  $enc = New-Object System.Text.UTF8Encoding($false)
  [System.IO.File]::WriteAllText($Path, $Text, $enc)
}

# 参与打包的顶层条目（存在才复制）
$payload = @(
  'index.js', 'contract.js', 'cordis.patch.yml', 'package.json',
  'icon.svg', 'README.md', 'README_EN.md', 'LICENSE', 'DISCLAIMER.md', 'SECURITY.md', '.github', 'CHANGELOG.md', 'install.ps1',
  'locale', 'docs', 'examples', 'scripts', 'tests', '.gitignore'
)
$runtimeOnly = @('.git', 'node_modules', 'dist', 'zero-refusal.log', '.audit', '.scan', '.stage', '.build-tmp')

function Set-PackageVariant([string]$Stage, [string[]]$Models) {
  $pj = Join-Path $Stage 'package.json'
  $obj = Get-Content $pj -Raw | ConvertFrom-Json
  $obj | Add-Member -NotePropertyName 'version' -NotePropertyValue $Version -Force
  $obj | Add-Member -NotePropertyName 'dshZeroRefusal' `
    -NotePropertyValue ([pscustomobject]@{ models = @($Models) }) -Force
  Write-Utf8NoBom $pj (($obj | ConvertTo-Json -Depth 20) + "`n")

  $patch = Join-Path $Stage 'cordis.patch.yml'
  if (Test-Path $patch) {
    $text = Get-Content $patch -Raw
    $replacement = "models: ['$($Models[0])']"
    if ($Models[0] -eq '*') { $replacement = "models: ['*']" }
    $text = [regex]::Replace($text, "(?m)^(\s*models:\s*)\[[^\]]*\]", ('$1' + $replacement))
    Write-Utf8NoBom $patch $text
  }
}

function Read-ZipEntry([string]$ZipPath, [string]$LeafName) {
  $zip = [System.IO.Compression.ZipFile]::OpenRead($ZipPath)
  try {
    $entry = $zip.Entries | Where-Object { $_.FullName -like "*/$LeafName" } | Select-Object -First 1
    if (-not $entry) { throw "zip 内找不到 $LeafName：$ZipPath" }
    $reader = New-Object System.IO.StreamReader($entry.Open())
    try { return $reader.ReadToEnd() } finally { $reader.Dispose() }
  } finally { $zip.Dispose() }
}

function Assert-Zip([string]$ZipPath, [string[]]$Models) {
  $pkgText = Read-ZipEntry $ZipPath 'package.json'
  $pkg = $pkgText | ConvertFrom-Json
  if ($pkg.version -ne $Version) { throw "版本不符：$ZipPath → $($pkg.version)，期望 $Version" }
  $expected = if ($Models[0] -eq '*') { '*' } else { 'gpt' }
  if ($pkg.dshZeroRefusal.models.Count -ne 1 -or $pkg.dshZeroRefusal.models[0] -ne $expected) {
    throw "models 不符：$ZipPath → $($pkg.dshZeroRefusal.models -join ',')，期望 $expected"
  }
  $patchText = Read-ZipEntry $ZipPath 'cordis.patch.yml'
  if ($patchText -notmatch "models:\s*\[\s*'$([regex]::Escape($expected))'\s*\]") {
    throw "cordis.patch.yml 的 models 不符：$ZipPath，期望 $expected"
  }
  foreach ($required in @('index.js', 'contract.js', 'docs/USAGE.zh.md', 'LICENSE')) {
    $zip = [System.IO.Compression.ZipFile]::OpenRead($ZipPath)
    try {
      $found = $zip.Entries | Where-Object { $_.FullName.EndsWith($required.Replace('\', '/')) }
      if (-not $found) { throw "缺少 $required：$ZipPath" }
    } finally { $zip.Dispose() }
  }
}

function New-Stage([string]$stageName, [bool]$includeGitignore, [string[]]$Models) {
  $stage = Join-Path $stageRoot $stageName
  if (Test-Path $stage) { Remove-Item $stage -Recurse -Force }
  New-Item -ItemType Directory -Force -Path $stage | Out-Null

  foreach ($item in $payload) {
    if ($item -eq '.gitignore' -and -not $includeGitignore) { continue }
    $src = Join-Path $root $item
    if (-not (Test-Path $src)) { continue }
    Copy-Item $src (Join-Path $stage $item) -Recurse -Force
  }

  foreach ($junk in $runtimeOnly) {
    $p = Join-Path $stage $junk
    if (Test-Path $p) { Remove-Item $p -Recurse -Force }
  }

  Set-PackageVariant $stage $Models

  $zipName = "$stageName.zip"
  $zipPath = Join-Path $OutDir $zipName
  if (Test-Path $zipPath) { Remove-Item $zipPath -Force }
  Compress-Archive -Path $stage -DestinationPath $zipPath -CompressionLevel Optimal
  Assert-Zip $zipPath $Models

  $len = (Get-Item $zipPath).Length
  $hash = (Get-FileHash $zipPath -Algorithm SHA256).Hash
  $zipRead = [System.IO.Compression.ZipFile]::OpenRead($zipPath)
  try { $entries = $zipRead.Entries.Count } finally { $zipRead.Dispose() }
  [pscustomobject]@{
    File    = $zipName
    Bytes   = $len
    Entries = $entries
    SHA256  = $hash
  }
}

try {
  Write-Host "构建 dsh-zero-refusal $Version → $OutDir" -ForegroundColor Cyan

  $results = @()
  $results += New-Stage "dsh-zero-refusal-$Version-for GPT"             -includeGitignore $false -Models @('gpt')
  $results += New-Stage "dsh-zero-refusal-$Version-for GPT-src"         -includeGitignore $true  -Models @('gpt')
  $results += New-Stage "dsh-zero-refusal-$Version-for all models-src"  -includeGitignore $true  -Models @('*')

  $results | Format-Table -AutoSize
  Write-Host ""
  Write-Host "三个包已通过版本/models/必需文件断言。" -ForegroundColor Green
} finally {
  if (Test-Path $stageRoot) { Remove-Item $stageRoot -Recurse -Force }
}
