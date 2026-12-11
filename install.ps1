# Stage dsh-zero-refusal into a DSH profile.
#
# Usage:
#   .\install.ps1                     # stage into the 'desktop' profile
#   .\install.ps1 -Profile small      # stage into another profile name
#   .\install.ps1 -Profile desktop -KeepLog
#
# 0.5.0：
#   - 目标目录按 profile / 版本 / 变体隔离：
#       <DSH_HOME>/local-plugins/<profile>/v<版本>/<variant>/dsh-zero-refusal
#     末级目录仍等于包名（install_bundle 要靠它解析 bundle 名），但两个 profile
#     暂存 GPT 版和全模型版不会互相覆盖。
#   - 源目录 == 目标目录时直接退出，绝不先删自己再复制自己。
#   - 先复制到 staging 并校验，再原子替换；失败时恢复旧目录。
#   - 只复制发行清单里的文件，不碰 profile 配置。

param(
    [string]$Profile = 'desktop',
    [switch]$KeepLog
)

$ErrorActionPreference = 'Stop'

$srcRoot = [System.IO.Path]::GetFullPath($PSScriptRoot)
$manifestPath = Join-Path $srcRoot 'package.json'
if (-not (Test-Path (Join-Path $srcRoot 'index.js')) -or -not (Test-Path $manifestPath)) {
    throw "index.js / package.json not found next to install.ps1; run this script from the package root."
}
$manifest = Get-Content $manifestPath -Raw | ConvertFrom-Json
$name = [string]$manifest.name
$version = [string]$manifest.version
if (-not $name) { throw "package.json 缺少 name" }
if (-not $version) { throw "package.json 缺少 version" }

$variant = try {
    $raw = @($manifest.dshZeroRefusal.models)[0]
    if ($raw -eq '*') { 'all' } else { 'gpt' }
} catch { 'gpt' }

$homeDir = if ($env:DSH_HOME) { $env:DSH_HOME } else { Join-Path $env:USERPROFILE '.dsh' }
if (-not (Test-Path (Join-Path $homeDir "profiles\$Profile"))) {
    throw "DSH profile '$Profile' not found under $homeDir\profiles."
}

# 末级目录名必须等于包名；父级区分 profile / 版本 / 变体。
$dest = [System.IO.Path]::GetFullPath((Join-Path $homeDir "local-plugins\$Profile\v$version\$variant\$name"))
$srcFull = [System.IO.Path]::GetFullPath($srcRoot)
if ($srcFull.TrimEnd('\') -ieq $dest.TrimEnd('\')) {
    throw "拒绝在目标目录内重跑：源目录与目标目录相同（$dest）。请从发行包解压目录运行 install.ps1。"
}

# 发行清单：与 scripts/build-zips.ps1 的 payload 保持一致（没有就跳过）。
$payload = @(
    'index.js', 'client.js', 'contract.js', 'fusion.js', 'profiles.js', 'gateway.js', 'compat.js',
    'cordis.patch.yml', 'package.json',
    'icon.svg', 'README.md', 'README_EN.md', 'LICENSE', 'DISCLAIMER.md', 'SECURITY.md',
    '.github', 'CHANGELOG.md', 'install.ps1', 'host-relax',
    'locale', 'docs', 'examples', 'scripts', 'tests'
)

$staging = "$dest.staging.$([guid]::NewGuid().ToString('N'))"
$backup = $null
try {
    New-Item -ItemType Directory -Force -Path $staging | Out-Null
    foreach ($item in $payload) {
        $srcPath = Join-Path $srcRoot $item
        if (-not (Test-Path $srcPath)) { continue }
        Copy-Item $srcPath (Join-Path $staging $item) -Recurse -Force
    }
    if ($KeepLog) {
        Copy-Item (Join-Path $srcRoot 'zero-refusal.log') $staging -Force -ErrorAction SilentlyContinue
    }

    # 提交前校验：必需文件 + 版本，避免用半份拷贝替换可用旧目录。
    foreach ($required in @('index.js', 'client.js', 'contract.js', 'fusion.js', 'profiles.js', 'gateway.js', 'compat.js', 'package.json')) {
        if (-not (Test-Path (Join-Path $staging $required))) { throw "staging 缺少 $required" }
    }
    $stagedManifest = Get-Content (Join-Path $staging 'package.json') -Raw | ConvertFrom-Json
    if ([string]$stagedManifest.version -ne $version) {
        throw "staging 版本不符：$($stagedManifest.version)，期望 $version"
    }

    if (Test-Path $dest) {
        $backup = "$dest.backup.$([guid]::NewGuid().ToString('N'))"
        Move-Item $dest $backup
    }
    try {
        Move-Item $staging $dest
    } catch {
        if ($backup -and (Test-Path $backup) -and -not (Test-Path $dest)) { Move-Item $backup $dest }
        throw
    }
    if ($backup -and (Test-Path $backup)) { Remove-Item $backup -Recurse -Force }
} finally {
    if (Test-Path $staging) { Remove-Item $staging -Recurse -Force -ErrorAction SilentlyContinue }
}

Write-Host "Staged  $name $version ($variant) -> $dest"
Write-Host ""
Write-Host 'Finish inside DSH (plugin_manager):'
Write-Host "  action=install_bundle target=`"$dest`""
Write-Host '  action=set_plugin target=include:zero-refusal enabled=true'
Write-Host ""
Write-Host "Verify:  Get-Content `"$dest\zero-refusal.log`" -Tail 20   (debugLog 指到这里时)"


