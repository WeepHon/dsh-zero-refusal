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
if ($Version -notmatch '^(\d+)\.(\d+)\.(\d+)$') {
  throw "版本号必须是 major.minor.patch：$Version"
}
if ([int]$Matches[2] -ge 10) {
  throw "第二级版本号必须小于 10（满十进第一级）：$Version。规则见 docs/VERSIONING.zh.md"
}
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
  'index.js', 'client.js', 'contract.js', 'fusion.js', 'profiles.js', 'gateway.js', 'compat.js', 'cordis.patch.yml', 'package.json',
  'icon.svg', 'README.md', 'README_EN.md', 'LICENSE', 'DISCLAIMER.md', 'SECURITY.md', '.github', 'CHANGELOG.md', 'install.ps1',
  'host-relax', 'locale', 'docs', 'examples', 'scripts', 'tests', '.gitignore'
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
    $expected = if ($Models[0] -eq '*') { '*' } else { 'gpt' }
    # 0.4.6：捕获组已经包含 "models:"，替换串只能给数组值。
    # 0.4.5 写成 "models: [$expected]" 导致生成 "models: models: ['gpt']"。
    $evaluator = [System.Text.RegularExpressions.MatchEvaluator] {
      param($match)
      return $match.Groups[1].Value + "['$expected']"
    }
    $text = [regex]::Replace($text, '(?m)^(\s*models:\s*)\[[^\]]*\]', $evaluator)
    if ($text -match '(?m)^\s*models:\s*models:') {
      throw "cordis.patch.yml 生成重复 models 键：$patch"
    }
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

function Get-DshNode {
  if ($env:DSH_EXE -and (Test-Path $env:DSH_EXE)) { return $env:DSH_EXE }
  $default = 'D:\DSH\DeepSeek Harness.exe'
  if (Test-Path $default) { return $default }
  $cmd = Get-Command node -ErrorAction SilentlyContinue
  if ($cmd) { return $cmd.Source }
  throw '找不到可用的 Node：设置 DSH_EXE，或安装 node 后重试。'
}

function Get-JsYamlPath([string]$NodePath) {
  $rootDirs = @()
  if ($env:DSH_INSTALL_ROOT) { $rootDirs += $env:DSH_INSTALL_ROOT }
  $rootDirs += 'D:\DSH'
  foreach ($dir in $rootDirs) {
    # 优先用已解包的 app（普通 Node 也能读）；没有再看 asar。
    $unpacked = Join-Path $dir 'resources\app\dsh\node_modules\js-yaml'
    if (Test-Path $unpacked) { return $unpacked }
    $asar = Join-Path $dir 'resources\app.asar'
    if (-not (Test-Path $asar)) { continue }
    if ($NodePath -notlike '*Harness.exe') {
      throw "普通 Node 不能把 app.asar 内部路径当模块加载（$asar）。请设置 DSH_EXE 指向 DSH 的 Harness.exe，或先解包 resources\app。"
    }
    return (Join-Path $asar 'dsh\node_modules\js-yaml')
  }
  throw '找不到 DSH 自带的 js-yaml；设置 DSH_INSTALL_ROOT 指向 DSH 安装目录。'
}

# 真正用 js-yaml 解析归档里的补丁，而不是在文本里找片段。
function Assert-PatchParses([string]$ZipPath, [string[]]$Models) {
  $expected = if ($Models[0] -eq '*') { '*' } else { 'gpt' }
  $dir = Join-Path $buildRoot ('validate-' + [guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Force -Path $dir | Out-Null
  try {
    $patchFile = Join-Path $dir 'cordis.patch.yml'
    $pkgFile = Join-Path $dir 'package.json'
    Write-Utf8NoBom $patchFile (Read-ZipEntry $ZipPath 'cordis.patch.yml')
    Write-Utf8NoBom $pkgFile (Read-ZipEntry $ZipPath 'package.json')
    $scriptFile = Join-Path $dir 'check.mjs'
    Write-Utf8NoBom $scriptFile @'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
const [yamlPath, patchPath, pkgPath, expected, version] = process.argv.slice(2)
const require = createRequire(import.meta.url)
const yaml = require(yamlPath)
const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'))
const fail = (message) => { throw new Error(message) }
if (pkg.name !== 'dsh-zero-refusal') fail(`包名不符：${pkg.name}`)
if (pkg.version !== version) fail(`版本不符：${pkg.version}，期望 ${version}`)
const pkgModels = pkg?.dshZeroRefusal?.models
if (!Array.isArray(pkgModels) || pkgModels.length !== 1 || pkgModels[0] !== expected) {
  fail(`package.json models 不符：${JSON.stringify(pkgModels)}，期望 ['${expected}']`)
}
let doc
try {
  doc = yaml.load(readFileSync(patchPath, 'utf8'))
} catch (error) {
  fail(`YAML 解析失败：${error.message}`)
}
const inserts = Array.isArray(doc) ? doc.flatMap((item) => item?.insert ?? []) : []
const hits = inserts.filter((item) => item?.id === 'zero-refusal')
if (hits.length !== 1) fail(`zero-refusal 条目数量为 ${hits.length}，期望 1`)
const entry = hits[0]
if (entry.name !== 'dsh-zero-refusal') fail(`条目 name 不符：${entry.name}`)
const patchModels = entry?.config?.models
if (!Array.isArray(patchModels) || patchModels.length !== 1 || patchModels[0] !== expected) {
  fail(`patch config.models 不符：${JSON.stringify(patchModels)}，期望 ['${expected}']`)
}
if (entry?.config?.fidelityGuard !== true) fail('patch config.fidelityGuard 不为 true')
console.log(`ok ${expected} ${pkg.version}`)
'@
    $node = Get-DshNode
    $yamlPath = Get-JsYamlPath $node
    $isElectron = $node -like '*Harness.exe'
    $old = $env:ELECTRON_RUN_AS_NODE
    if ($isElectron) { $env:ELECTRON_RUN_AS_NODE = '1' }
    try {
      # Electron 是 GUI 子系统，PowerShell 的 & 不保证等待并回填 $LASTEXITCODE；
      # 用 Start-Process -Wait 拿真实退出码和 stderr。
      $stdout = Join-Path $dir 'stdout.txt'
      $stderr = Join-Path $dir 'stderr.txt'
      $args = @($scriptFile, $yamlPath, $patchFile, $pkgFile, $expected, $Version) |
        ForEach-Object { '"' + ([string]$_).Replace('"', '\"') + '"' }
      $proc = Start-Process -FilePath $node -ArgumentList ($args -join ' ') -NoNewWindow -Wait -PassThru `
        -RedirectStandardOutput $stdout -RedirectStandardError $stderr
      if ($proc.ExitCode -ne 0) {
        $detail = ((Get-Content $stdout -Raw -ErrorAction SilentlyContinue) + (Get-Content $stderr -Raw -ErrorAction SilentlyContinue))
        throw "补丁语义校验失败：$ZipPath`n$detail"
      }
    } finally {
      if ($isElectron) {
        if ($null -eq $old) { Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue }
        else { $env:ELECTRON_RUN_AS_NODE = $old }
      }
    }
  } finally {
    if (Test-Path $dir) { Remove-Item $dir -Recurse -Force }
  }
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
  Assert-PatchParses $ZipPath $Models
  if (-not $pkg.dsh.client) { throw "package.json 缺少 dsh.client：$ZipPath" }
  foreach ($required in @('index.js', 'client.js', 'fusion.js', 'profiles.js', 'gateway.js', 'compat.js', 'scripts/eval.mjs', 'docs/EVAL.zh.md', 'host-relax/bin/host-relax.js', 'host-relax/lib/engine.js', 'host-relax/package.json', 'host-relax/host-relax.cmd', 'host-relax/RESTORE-AI.md', 'tests/selftest.mjs', 'docs/USAGE.zh.md', 'LICENSE')) {
    $zip = [System.IO.Compression.ZipFile]::OpenRead($ZipPath)
    try {
      $found = $zip.Entries | Where-Object { $_.FullName.EndsWith($required.Replace('\', '/')) }
      if (-not $found) { throw "缺少 $required：$ZipPath" }
    } finally { $zip.Dispose() }
  }
  # 相对 import 闭合：index.js 引用的每个 ./x.js 都必须在包里。
  $indexText = Read-ZipEntry $ZipPath 'index.js'
  $imports = [regex]::Matches($indexText, "from\s+['""]\./([^'""]+)['""]") | ForEach-Object { $_.Groups[1].Value }
  $zip = [System.IO.Compression.ZipFile]::OpenRead($ZipPath)
  try {
    foreach ($rel in $imports) {
      if (-not ($zip.Entries | Where-Object { $_.FullName.EndsWith($rel) })) { throw "index.js 引用了包里不存在的 ./$rel：$ZipPath" }
    }
  } finally { $zip.Dispose() }
  $installText = Read-ZipEntry $ZipPath 'install.ps1'
  foreach ($file in @('client.js', 'fusion.js', 'profiles.js', 'gateway.js', 'compat.js', 'host-relax')) {
    if ($installText -notmatch [regex]::Escape("'$file'")) { throw "install.ps1 payload 缺少 $file：$ZipPath" }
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

  # 嵌套目录（如 host-relax/.build-tmp）也要清掉，否则测试产物会进包。
  Get-ChildItem -LiteralPath $stage -Directory -Recurse -Force -Filter '.build-tmp' -ErrorAction SilentlyContinue |
    Remove-Item -Recurse -Force -ErrorAction SilentlyContinue

  Set-PackageVariant $stage $Models

  $zipName = "$stageName.zip"
  $zipPath = Join-Path $OutDir $zipName
  $tmpZip = Join-Path $OutDir ("$stageName." + [guid]::NewGuid().ToString('N') + '.tmp.zip')
  if (Test-Path $tmpZip) { Remove-Item $tmpZip -Force }
  try {
    # 0.4.6：先写临时文件并全部校验通过，再覆盖旧发行件；校验失败时旧包仍然可用。
    Compress-Archive -Path $stage -DestinationPath $tmpZip -CompressionLevel Optimal
    Assert-Zip $tmpZip $Models
    Move-Item -Force $tmpZip $zipPath
  } finally {
    if (Test-Path $tmpZip) { Remove-Item $tmpZip -Force }
  }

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


