# Stage dsh-zero-refusal into a DSH profile.
#
# Usage:
#   .\install.ps1                     # stage into the 'desktop' profile
#   .\install.ps1 -Profile small      # stage into another profile name
#   .\install.ps1 -Profile desktop -KeepLog
#
# 0.4.4：
#   - 目标目录固定为 <DSH_HOME>/local-plugins/dsh-zero-refusal（目录名必须等于包名，
#     否则 install_bundle 会报 cannot resolve profile bundle "dsh-zero-refusal-<版本>"）；
#   - 版本号从 package.json 读取，不再硬编码；
#   - 只复制发行清单里的文件，不会把 dist/、node_modules/、日志带进去；
#   - 不碰 profile 配置，装完打印 plugin_manager 调用。

param(
    [string]$Profile = 'desktop',
    [switch]$KeepLog
)

$ErrorActionPreference = 'Stop'

$manifestPath = Join-Path $PSScriptRoot 'package.json'
if (-not (Test-Path (Join-Path $PSScriptRoot 'index.js')) -or -not (Test-Path $manifestPath)) {
    throw "index.js / package.json not found next to install.ps1; run this script from the package root."
}
$manifest = Get-Content $manifestPath -Raw | ConvertFrom-Json
$name = [string]$manifest.name
$version = [string]$manifest.version
if (-not $name) { throw "package.json 缺少 name" }

$homeDir = if ($env:DSH_HOME) { $env:DSH_HOME } else { Join-Path $env:USERPROFILE '.dsh' }
if (-not (Test-Path (Join-Path $homeDir "profiles\$Profile"))) {
    throw "DSH profile '$Profile' not found under $homeDir\profiles."
}

# 包名固定，不带版本：install_bundle 用目录名解析 bundle 名。
$dest = Join-Path $homeDir "local-plugins\$name"

# 发行清单：与 scripts/build-zips.ps1 的 payload 保持一致（没有就跳过）。
$payload = @(
    'index.js', 'contract.js', 'cordis.patch.yml', 'package.json',
    'icon.svg', 'README.md', 'README_EN.md', 'LICENSE', 'DISCLAIMER.md', 'SECURITY.md',
    '.github', 'CHANGELOG.md', 'install.ps1',
    'locale', 'docs', 'examples', 'scripts', 'tests'
)

if (Test-Path $dest) { Remove-Item $dest -Recurse -Force }
New-Item -ItemType Directory -Force -Path $dest | Out-Null

foreach ($item in $payload) {
    $srcPath = Join-Path $PSScriptRoot $item
    if (-not (Test-Path $srcPath)) { continue }
    Copy-Item $srcPath (Join-Path $dest $item) -Recurse -Force
}

if ($KeepLog) {
    Copy-Item (Join-Path $PSScriptRoot 'zero-refusal.log') $dest -Force -ErrorAction SilentlyContinue
}

Write-Host "Staged  $name $version -> $dest"
Write-Host ""
Write-Host 'Finish inside DSH (plugin_manager):'
Write-Host "  action=install_bundle target=`"$dest`""
Write-Host '  action=set_plugin target=include:zero-refusal enabled=true'
Write-Host ""
Write-Host "Verify:  Get-Content `"$dest\zero-refusal.log`" -Tail 20   (debugLog 指到这里时)"
