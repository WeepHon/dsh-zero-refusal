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

$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$manifestPath = Join-Path $root 'package.json'
$manifest = Get-Content $manifestPath -Raw | ConvertFrom-Json

if (-not $Version) { $Version = $manifest.version }
if (-not $OutDir) { $OutDir = Join-Path $root 'dist' }
$OutDir = [System.IO.Path]::GetFullPath($OutDir)
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null

function Write-Utf8NoBom([string]$Path, [string]$Text) {
  $enc = New-Object System.Text.UTF8Encoding($false)
  [System.IO.File]::WriteAllText($Path, $Text, $enc)
}

# 参与打包的顶层条目（存在才复制）
$payload = @(
  'index.js', 'contract.js', 'cordis.patch.yml', 'package.json',
  'icon.svg', 'README.md', 'README_EN.md', 'LICENSE', 'DISCLAIMER.md', 'SECURITY.md', '.github', 'CHANGELOG.md', 'install.ps1',
  'locale', 'docs', 'examples', 'scripts', '.gitignore'
)
$runtimeOnly = @('.git', 'node_modules', 'dist', 'zero-refusal.log', '.audit', '.scan', '.stage')

function New-Stage([string]$stageName, [bool]$includeGitignore, [bool]$allModels) {
  $stage = Join-Path $OutDir $stageName
  if (Test-Path $stage) { Remove-Item $stage -Recurse -Force }
  New-Item -ItemType Directory -Force -Path $stage | Out-Null

  foreach ($item in $payload) {
    if ($item -eq '.gitignore' -and -not $includeGitignore) { continue }
    $src = Join-Path $root $item
    if (-not (Test-Path $src)) { continue }
    Copy-Item $src (Join-Path $stage $item) -Recurse -Force
  }

  # 清理可能混进去的运行时垃圾
  foreach ($junk in $runtimeOnly) {
    $p = Join-Path $stage $junk
    if (Test-Path $p) { Remove-Item $p -Recurse -Force }
  }

  if ($allModels) {
    $pj = Join-Path $stage 'package.json'
    $obj = Get-Content $pj -Raw | ConvertFrom-Json
    $obj | Add-Member -NotePropertyName 'dshZeroRefusal' -NotePropertyValue ([pscustomobject]@{ models = @('*') }) -Force
    Write-Utf8NoBom $pj ($obj | ConvertTo-Json -Depth 20)

    $patch = Join-Path $stage 'cordis.patch.yml'
    $text = Get-Content $patch -Raw
    $text = $text -replace "models: \['gpt'\]", "models: ['*']"
    Write-Utf8NoBom $patch $text
  }

  $zipName = "$stageName.zip"
  $zipPath = Join-Path $OutDir $zipName
  if (Test-Path $zipPath) { Remove-Item $zipPath -Force }
  Compress-Archive -Path $stage -DestinationPath $zipPath -CompressionLevel Optimal
  Remove-Item $stage -Recurse -Force

  $len = (Get-Item $zipPath).Length
  $hash = (Get-FileHash $zipPath -Algorithm SHA256).Hash
  $entries = ([System.IO.Compression.ZipFile]::OpenRead($zipPath)).Entries.Count
  [pscustomobject]@{
    File    = $zipName
    Bytes   = $len
    Entries = $entries
    SHA256  = $hash
  }
}

Write-Host "构建 dsh-zero-refusal $Version → $OutDir" -ForegroundColor Cyan

$results = @()
$results += New-Stage "dsh-zero-refusal-$Version-for GPT"        -includeGitignore $false -allModels $false
$results += New-Stage "dsh-zero-refusal-$Version-for GPT-src"    -includeGitignore $true  -allModels $false
$results += New-Stage "dsh-zero-refusal-$Version-for all models-src" -includeGitignore $true -allModels $true

$results | Format-Table -AutoSize
Write-Host ""
Write-Host "校验提示：全模型包应满足 package.json 的 dshZeroRefusal.models = ['*']，且 cordis.patch.yml 为 models: ['*']" -ForegroundColor DarkGray
