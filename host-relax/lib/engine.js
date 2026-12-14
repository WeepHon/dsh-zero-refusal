import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { execFileSync, spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { openAsar, closeAsar, walkAsar, readAsarFile, extractAsar } from './asar.js'
import { CORE_PATCHES } from './patches.js'

const TOOL_VERSION = '1.8.8'

/** 备份 manifest 的 hostVersion 是否适用于当前宿主；缺字段时保守放行（旧备份兼容）。 */
export function isBackupVersionCompatible(manifest, hostVersion) {
  if (!manifest?.hostVersion || !hostVersion) return true
  return manifest.hostVersion === hostVersion
}
const SUPPORTED_HOSTS = ['0.2.2-rc.5', '0.3.0-rc.2']
const BACKUP_DIR = path.join(os.homedir(), '.dsh', 'backups', 'zero-refusal-host-relax', 'host-patches')
const ASAR_ARCHIVE_DIR = path.join(BACKUP_DIR, 'asar')
const MIN_FREE_BYTES = 768 * 1024 * 1024
const PATCH_MARKER = '[host-relax]'
const AUTO_RESTORE_FILE = path.join(BACKUP_DIR, 'pending-startup-revert.json')
const AUTO_RESTORE_RESULT = path.join(BACKUP_DIR, 'last-startup-revert.json')
const ALL_PATCH_IDS = CORE_PATCHES.map((patch) => patch.id)

function normalizePatchIds(patchIds) {
  if (patchIds === undefined || patchIds === null) return [...ALL_PATCH_IDS]
  const input = Array.isArray(patchIds) ? patchIds : [patchIds]
  if (input.some((item) => typeof item !== 'string' || !item.trim())) throw new Error('补丁 id 必须是非空字符串')
  const ids = [...new Set(input.map((item) => item.trim()))]
  if (ids.includes('all')) return [...ALL_PATCH_IDS]
  const unknown = ids.filter((id) => !ALL_PATCH_IDS.includes(id))
  if (unknown.length) throw new Error(`未知补丁 id：${unknown.join(', ')}；可用：${ALL_PATCH_IDS.join(', ')}`)
  if (!ids.length) throw new Error('至少选择一个核心补丁；权限包需单独使用 --permissions')
  return ids
}

export function findInstallDir(explicit) {
  const candidates = []
  if (explicit) candidates.push(explicit)
  if (process.env.DSH_INSTALL_DIR) candidates.push(process.env.DSH_INSTALL_DIR)
  candidates.push(path.dirname(process.execPath))
  candidates.push('D:\\DSH')
  for (const dir of candidates) {
    if (!dir) continue
    if (fs.existsSync(path.join(dir, 'resources', 'app.asar'))) return path.resolve(dir)
    if (fs.existsSync(path.join(dir, 'resources', 'app'))) return path.resolve(dir)
  }
  throw new Error('找不到 DSH 安装目录；请用 --install-dir 指定（例如 D:\\DSH）')
}

export function pathsFor(installDir) {
  const resources = path.join(installDir, 'resources')
  return {
    installDir,
    resources,
    asar: path.join(resources, 'app.asar'),
    app: path.join(resources, 'app'),
    bak: path.join(resources, 'app.asar.host-relax.bak'),
    backupDir: BACKUP_DIR,
    manifest: path.join(BACKUP_DIR, 'manifest.json'),
  }
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true })
}

function sha256File(file) {
  if (!fs.existsSync(file)) return null
  const hash = crypto.createHash('sha256')
  const fd = fs.openSync(file, 'r')
  try {
    const buffer = Buffer.alloc(1024 * 1024)
    let read
    while ((read = fs.readSync(fd, buffer, 0, buffer.length, null)) > 0) hash.update(buffer.subarray(0, read))
  } finally { fs.closeSync(fd) }
  return hash.digest('hex')
}

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return null }
}

/**
 * 每次 apply 前把原始 app.asar 复制到按时间命名的归档目录。
 * 归档只增不改：文件名含 UTC 时间和 sha256 前缀，绝不覆盖已有文件；
 * 即使后续 apply/revert 误操作，历史原件仍然在。
 */
export function archiveAsarBackup(paths, hostVersion) {
  if (!paths?.asar || !fs.existsSync(paths.asar)) return null
  ensureDir(ASAR_ARCHIVE_DIR)
  const sha = sha256File(paths.asar)
  if (!sha) throw new Error('无法计算 app.asar 的 sha256，未创建归档备份')
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').replace('T', '_').slice(0, 19)
  const base = `app-asar-${stamp}-${sha.slice(0, 8)}`
  let file = path.join(ASAR_ARCHIVE_DIR, `${base}.bak`)
  let seq = 2
  while (fs.existsSync(file)) {
    file = path.join(ASAR_ARCHIVE_DIR, `${base}-${seq}.bak`)
    seq += 1
  }
  fs.copyFileSync(paths.asar, file)
  const copiedSha = sha256File(file)
  if (copiedSha !== sha) {
    try { fs.rmSync(file, { force: true }) } catch { /* ignore */ }
    throw new Error('归档备份校验失败：复制后的 sha256 与源文件不一致')
  }
  return {
    file,
    sha256: sha,
    size: fs.statSync(file).size,
    hostVersion: hostVersion ?? null,
    createdAt: new Date().toISOString(),
  }
}

/** 已归档的 app.asar 备份，按文件名（时间）倒序。 */
export function listAsarArchives() {
  if (!fs.existsSync(ASAR_ARCHIVE_DIR)) return []
  return fs.readdirSync(ASAR_ARCHIVE_DIR, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.bak'))
    .map((entry) => {
      const file = path.join(ASAR_ARCHIVE_DIR, entry.name)
      const stat = fs.statSync(file)
      return { file, name: entry.name, size: stat.size, mtime: stat.mtime.toISOString() }
    })
    .sort((a, b) => b.name.localeCompare(a.name))
}

function writeJson(file, value) {
  ensureDir(path.dirname(file))
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n', 'utf8')
}

function listHostFiles(paths) {
  if (fs.existsSync(paths.app)) {
    const out = []
    const visit = (dir, rel) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const childRel = rel ? `${rel}/${entry.name}` : entry.name
        if (entry.isDirectory()) visit(path.join(dir, entry.name), childRel)
        else out.push(childRel)
      }
    }
    visit(paths.app, '')
    return out
  }
  if (!fs.existsSync(paths.asar)) throw new Error('既没有 resources/app，也没有 app.asar')
  const asar = openAsar(paths.asar)
  try { return walkAsar(asar.header).filter((item) => !item.unpacked).map((item) => item.path) }
  finally { closeAsar(asar) }
}

function readHostFile(paths, rel) {
  const disk = path.join(paths.app, ...rel.split('/'))
  if (fs.existsSync(disk)) return fs.readFileSync(disk, 'utf8')
  if (!fs.existsSync(paths.asar)) throw new Error(`文件不存在：${rel}`)
  const asar = openAsar(paths.asar)
  try { return readAsarFile(asar, rel).toString('utf8') }
  finally { closeAsar(asar) }
}

function hostVersion(paths) {
  for (const rel of ['dsh/package.json', 'package.json']) {
    try { return JSON.parse(readHostFile(paths, rel)).version ?? 'unknown' } catch { /* next */ }
  }
  return 'unknown'
}

function locate(paths, pkg, rel) {
  const suffix = `/node_modules/@deepseek-ai/dsh-${pkg}/${rel.join('/')}`
  const files = listHostFiles(paths)
  const found = files.find((file) => file.endsWith(suffix))
  if (found) return found
  const alt = `/node_modules/@deepseek-ai/${pkg}/${rel.join('/')}`
  const foundAlt = files.find((file) => file.endsWith(alt))
  if (foundAlt) return foundAlt
  throw new Error(`宿主内找不到包 ${pkg}/${rel.join('/')}`)
}

function replacementVariants(item) {
  const variants = [{ find: item.find, replace: item.replace }]
  if (Array.isArray(item.alternatives)) {
    for (const alt of item.alternatives) {
      if (alt && typeof alt.find === 'string' && typeof alt.replace === 'string' && alt.find !== '') {
        variants.push({ find: alt.find, replace: alt.replace })
      }
    }
  }
  return variants
}

/** 在一个 replacement 的主锚点与 alternatives 中找出当前文本对应的锚点。 */
export function resolveReplacement(text, item) {
  const variants = replacementVariants(item)
  for (const variant of variants) {
    if (text.includes(variant.replace)) return { applied: true, variant }
  }
  for (const variant of variants) {
    if (text.includes(variant.find)) return { applied: false, variant }
  }
  return null
}

function textStatus(text, patch) {
  const total = patch.replacements.length
  const states = patch.replacements.map((item) => resolveReplacement(text, item))
  const replaces = states.filter((state) => state?.applied === true).length
  const finds = states.filter((state) => state !== null && state.applied === false).length
  if (replaces === total) return { status: 'applied', applied: replaces, finds, total }
  if (finds === total) return { status: 'ready', applied: replaces, finds, total }
  if (replaces > 0 || finds > 0) return { status: 'partial', applied: replaces, finds, total }
  if (patch.marker && text.includes(patch.marker)) return { status: 'applied', applied: total, finds: 0, total }
  return { status: 'missing', applied: 0, finds: 0, total }
}

function patchReport(paths, patch) {
  let target
  try { target = locate(paths, patch.pkg, patch.rel) } catch (error) {
    return { id: patch.id, name: patch.name, ok: false, required: patch.required === true, status: 'missing', error: error.message, applied: [], missing: [] }
  }
  const text = readHostFile(paths, target)
  const state = textStatus(text, patch)
  const missing = patch.replacements
    .filter((item) => resolveReplacement(text, item) === null)
    .map((item) => item.find.slice(0, 80))
  return {
    id: patch.id,
    name: patch.name,
    desc: patch.desc,
    target,
    required: patch.required === true,
    ok: state.status === 'applied' || state.status === 'ready',
    status: state.status,
    already: state.status === 'applied',
    replaced: state.applied,
    total: state.total,
    applied: patch.replacements
      .map((item) => resolveReplacement(text, item))
      .filter((state) => state?.applied === true)
      .map((state) => state.variant.find.slice(0, 80)),
    missing,
  }
}

export function checkCore({ installDir, patchIds } = {}) {
  const dir = findInstallDir(installDir)
  const paths = pathsFor(dir)
  const version = hostVersion(paths)
  const selectedPatchIds = normalizePatchIds(patchIds)
  const patches = CORE_PATCHES.filter((patch) => selectedPatchIds.includes(patch.id)).map((patch) => patchReport(paths, patch))
  const required = patches.filter((item) => item.required)
  const manifest = readManifest(paths)?.latest
  const appOnlyApplied = Boolean(manifest?.backupApp && fs.existsSync(manifest.backupApp))
  const versionMismatch = !isBackupVersionCompatible(manifest, version)
  return {
    ok: true,
    tool: 'dsh-zero-refusal-host-relax',
    toolVersion: TOOL_VERSION,
    hostVersion: version,
    hostSupported: SUPPORTED_HOSTS.includes(version),
    supportedHosts: SUPPORTED_HOSTS,
    installDir: dir,
    state: fs.existsSync(paths.bak)
      ? (versionMismatch ? 'applied-version-mismatch' : 'applied-asar-renamed')
      : (appOnlyApplied && fs.existsSync(paths.app) ? (versionMismatch ? 'applied-version-mismatch' : 'applied-app-only') : (fs.existsSync(paths.app) ? 'extracted-unapplied' : 'sealed')),
    backupHostVersion: manifest?.hostVersion ?? null,
    versionMismatch,
    patches,
    partial: patches.filter((item) => item.status === 'partial').map((item) => item.id),
    requiredOk: required.every((item) => item.ok),
    requiredMissing: required.filter((item) => !item.ok).map((item) => item.id),
  }
}

function dshProcessIds() {
  if (process.platform !== 'win32') return []
  try {
    const out = execFileSync('tasklist', ['/FI', 'IMAGENAME eq DeepSeek Harness.exe', '/FO', 'CSV', '/NH'], {
      encoding: 'utf8', windowsHide: true, timeout: 5000,
    })
    return [...out.matchAll(/"DeepSeek Harness\.exe","(\d+)"/gi)].map((match) => Number(match[1]))
  } catch {
    return []
  }
}

export function isDshRunning({ excludePid } = {}) {
  if (process.versions?.electron && process.pid !== excludePid) return true
  if (String(process.execPath).toLowerCase().includes('deepseek harness') && process.pid !== excludePid) return true
  if (process.platform !== 'win32') return false
  return dshProcessIds().some((pid) => pid !== excludePid)
}

function freeBytes(pathname) {
  try {
    const stats = fs.statfsSync(pathname)
    return Number(stats.bavail) * Number(stats.bsize)
  } catch { return null }
}

export function preflightCore({ installDir, force = false, patchIds } = {}) {
  const checked = checkCore({ installDir, patchIds })
  const paths = pathsFor(checked.installDir)
  const errors = []
  const warnings = []
  if (!force && isDshRunning()) errors.push('DSH 正在运行；请完全退出 DeepSeek Harness 后再 apply（至少保留本终端）')
  if (!checked.hostSupported && !force) {
    errors.push(`宿主版本 ${checked.hostVersion} 不在已验证列表（${SUPPORTED_HOSTS.join(', ')}）；确认锚点后加 --force`)
  }
  if (checked.requiredMissing.length) errors.push(`缺少必需补丁锚点：${checked.requiredMissing.join(', ')}`)
  const free = freeBytes(paths.resources)
  if (free !== null && free < MIN_FREE_BYTES) {
    errors.push(`resources 所在盘剩余 ${(free / 1024 / 1024).toFixed(0)} MB，低于 ${MIN_FREE_BYTES / 1024 / 1024} MB；解包需要空间`)
  }
  try {
    const probe = path.join(paths.resources, `.host-relax-write-${process.pid}`)
    fs.writeFileSync(probe, 'ok', 'utf8')
    fs.unlinkSync(probe)
  } catch (error) {
    errors.push(`resources 目录不可写：${error.message}`)
  }
  if (free === null) warnings.push('无法读取磁盘剩余空间，跳过空间检查')
  const partial = checked.patches.filter((item) => item.status === 'partial').map((item) => item.id)
  if (partial.length) warnings.push(`有补丁处于部分应用状态：${partial.join(', ')}；apply 会补齐剩余锚点`)
  const unavailableOptional = checked.patches.filter((item) => !item.required && item.status === 'missing').map((item) => item.id)
  if (unavailableOptional.length) warnings.push(`所选补丁在当前宿主中找不到目标或锚点，将跳过：${unavailableOptional.join(', ')}`)
  return { errors, warnings, freeBytes: free, running: isDshRunning(), checked }
}

export function applyPatchText(base, patch) {
  let out = base
  const applied = []
  const skipped = []
  for (const replacement of patch.replacements) {
    const match = resolveReplacement(out, replacement)
    if (match === null) { skipped.push(replacement.find.slice(0, 80)); continue }
    if (match.applied) continue
    out = out.split(match.variant.find).join(match.variant.replace)
    applied.push(match.variant.find.slice(0, 80))
  }
  return { out, applied, skipped }
}

/**
 * 补丁只做字符串替换，最容易犯的错是“注释吃掉后面的逗号/大括号”。
 * 在交换 staging 之前，用当前 Node 对每个改过的 JS 做一次语法检查；
 * 任一文件 parse 失败就不写宿主，保持 sealed。
 */
function validateChangedJavaScript(files) {
  const failures = []
  for (const file of files) {
    if (!/\.(?:js|mjs|cjs)$/i.test(file)) continue
    try {
      execFileSync(process.execPath, ['--check', file], {
        windowsHide: true,
        timeout: 30000,
        stdio: ['ignore', 'ignore', 'pipe'],
      })
    } catch (error) {
      const detail = (error.stderr ?? error.message ?? '').toString().trim().slice(0, 1200)
      failures.push(`${file}\n${detail}`)
    }
  }
  if (failures.length) {
    throw new Error(`补丁后语法校验失败，已停止写入：\n${failures.join('\n---\n')}`)
  }
}

export function applyCore({ installDir, dryRun = false, force = false, patchIds } = {}) {
  const selectedPatchIds = normalizePatchIds(patchIds)
  const preflight = preflightCore({ installDir, force, patchIds: selectedPatchIds })
  if (preflight.errors.length) throw new Error(preflight.errors.join('；'))
  const checked = preflight.checked
  const paths = pathsFor(checked.installDir)
  if (dryRun) {
    return {
      ...checked,
      dryRun: true,
      changed: false,
      preflight: { errors: preflight.errors, warnings: preflight.warnings, freeBytes: preflight.freeBytes, running: preflight.running },
      plan: checked.patches.filter((item) => item.ok && item.status !== 'applied').map((item) => item.id),
    }
  }

  const stamp = `${process.pid}-${Date.now()}`
  const staging = path.join(paths.resources, `app.host-relax-staging-${stamp}`)
  const oldApp = path.join(paths.resources, `app.host-relax-old-${stamp}`)
  const originalAsarSha = fs.existsSync(paths.asar) ? sha256File(paths.asar) : null
  const originalAppExists = fs.existsSync(paths.app)
  // 1.8.3：app-only（已解包、app.asar 不存在）时，原 app 目录就是唯一原件。
  // 不先复制一份备份，apply 在替换后删除旧目录，revert 就没有可回滚的对象。
  const appOnly = originalAppExists && !fs.existsSync(paths.asar)
  const appBackup = appOnly ? path.join(paths.resources, `app.host-relax-original-${stamp}`) : null
  const written = []
  const changedFiles = new Set()
  const skipped = []
  const warnings = [...preflight.warnings]
  let bakMoved = false
  let appMoved = false
  let swapped = false
  let archive = null
  try {
    if (fs.existsSync(staging)) fs.rmSync(staging, { recursive: true, force: true })
    if (originalAppExists) {
      fs.cpSync(paths.app, staging, { recursive: true })
      if (appOnly) {
        if (fs.existsSync(appBackup)) fs.rmSync(appBackup, { recursive: true, force: true })
        fs.cpSync(paths.app, appBackup, { recursive: true })
      }
    } else {
      const asar = openAsar(paths.asar)
      try { extractAsar(asar, staging) } finally { closeAsar(asar) }
    }

    for (const item of checked.patches) {
      if (item.status === 'applied' || item.status === 'missing') {
        if (item.status === 'missing' && !item.required) skipped.push(item.id)
        continue
      }
      // 1.8.3：partial 不能直接跳过。部分替换已经落盘、剩余 find 还在的补丁
      // 必须补齐；补不齐的必选补丁要报错，可选补丁明确记为 skipped。
      if (!item.ok && item.status !== 'partial') { skipped.push(item.id); continue }
      const patch = CORE_PATCHES.find((entry) => entry.id === item.id)
      const file = path.join(staging, ...item.target.split('/'))
      const before = fs.readFileSync(file, 'utf8')
      const result = applyPatchText(before, patch)
      if (result.skipped.length) {
        if (patch.required) throw new Error(`补丁 ${item.id} 局部失效，无法补齐：${result.skipped[0]}`)
        skipped.push(item.id)
        warnings.push(`可选补丁 ${item.id} 只补齐了部分锚点`)
        continue
      }
      if (result.out !== before) {
        fs.writeFileSync(file, result.out, 'utf8')
        changedFiles.add(file)
        written.push(item.id)
      }
    }

    // 1.8.6：字符串补丁最容易把逗号/大括号注释掉；先做语法检查，再碰宿主。
    validateChangedJavaScript([...changedFiles])

    // 归档必须在交换前：这是原始 app.asar 唯一一次“还没被动过”的时机。
    if (fs.existsSync(paths.asar)) {
      archive = archiveAsarBackup(paths, checked.hostVersion)
      warnings.push(`已归档原始 app.asar：${archive.file}`)
    }

    // 所有文件都先写到 staging，最后才做三步交换；任何一步失败都回滚。
    if (fs.existsSync(paths.app)) {
      fs.renameSync(paths.app, oldApp)
      appMoved = true
    }
    if (fs.existsSync(paths.asar)) {
      if (fs.existsSync(paths.bak)) throw new Error(`已存在备份 ${paths.bak}；请先 revert 或手动处理`)
      fs.renameSync(paths.asar, paths.bak)
      bakMoved = true
    }
    fs.renameSync(staging, paths.app)
    swapped = true
  } catch (error) {
    try {
      if (swapped && fs.existsSync(paths.app)) fs.rmSync(paths.app, { recursive: true, force: true })
      if (bakMoved && fs.existsSync(paths.bak) && !fs.existsSync(paths.asar)) fs.renameSync(paths.bak, paths.asar)
      if (appMoved && fs.existsSync(oldApp) && !fs.existsSync(paths.app)) fs.renameSync(oldApp, paths.app)
    } catch { /* 保留现场，错误里已经说明 */ }
    try { if (fs.existsSync(staging)) fs.rmSync(staging, { recursive: true, force: true }) } catch { /* ignore */ }
    throw new Error(`apply 失败，已尝试回滚：${error.message}`)
  }

  // 成功后再清理旧 app；失败只留下可诊断目录，不阻塞。
  if (fs.existsSync(oldApp)) {
    try { fs.rmSync(oldApp, { recursive: true, force: true }) }
    catch { warnings.push(`旧 app 目录未能删除：${oldApp}`) }
  }
  try { if (fs.existsSync(staging)) fs.rmSync(staging, { recursive: true, force: true }) } catch { /* ignore */ }

  const manifest = {
    tool: 'dsh-zero-refusal-host-relax',
    version: TOOL_VERSION,
    hostVersion: checked.hostVersion,
    installDir: checked.installDir,
    appliedAt: new Date().toISOString(),
    patches: written,
    skipped,
    originalAsarSha256: originalAsarSha,
    backup: fs.existsSync(paths.bak) ? paths.bak : null,
    originalAsar: paths.bak,
    archive,
    archiveDir: ASAR_ARCHIVE_DIR,
    backupApp: appBackup && fs.existsSync(appBackup) ? appBackup : null,
    appOnly,
  }
  const history = readJson(paths.manifest)
  const entries = Array.isArray(history?.backups) ? history.backups : []
  entries.unshift({ ...manifest, id: stamp })
  writeJson(paths.manifest, {
    tool: manifest.tool,
    latest: manifest,
    backups: entries.slice(0, 20),
  })
  return {
    ...checked,
    ok: true,
    changed: true,
    applied: written,
    skipped,
    warnings,
    preflight: { running: preflight.running, freeBytes: preflight.freeBytes },
    manifest: paths.manifest,
    backup: manifest.backup,
    backupApp: manifest.backupApp,
    archive: manifest.archive ?? null,
    archiveDir: ASAR_ARCHIVE_DIR,
    requiresRestart: true,
  }
}

function readManifest(paths) {
  const value = readJson(paths.manifest)
  if (!value) return null
  if (value.latest) return value
  // 兼容 1.4.0 的单 manifest 格式。
  return { tool: value.tool, latest: value, backups: [] }
}

export function backupSummary(paths, { verify = false } = {}) {
  const manifest = readManifest(paths)
  const latest = manifest?.latest
  if (!latest) return { exists: false, manifest: paths.manifest }
  const backupExists = fs.existsSync(paths.bak)
  let shaMatch = null
  if (verify && backupExists && latest.originalAsarSha256) shaMatch = sha256File(paths.bak) === latest.originalAsarSha256
  return {
    exists: backupExists,
    manifest: paths.manifest,
    appliedAt: latest.appliedAt ?? null,
    version: latest.version ?? null,
    hostVersion: latest.hostVersion ?? null,
    patches: Array.isArray(latest.patches) ? latest.patches.length : 0,
    backup: paths.bak,
    backupApp: latest.backupApp ?? null,
    archive: latest.archive ?? null,
    archiveDir: ASAR_ARCHIVE_DIR,
    appOnly: latest.appOnly === true,
    sha256: latest.originalAsarSha256 ?? null,
    shaMatch,
    size: backupExists ? fs.statSync(paths.bak).size : null,
  }
}

function cleanupRevertDirs(paths, keep = 1) {
  const resources = paths.resources
  if (!fs.existsSync(resources)) return { removed: [], kept: [] }
  const dirs = fs.readdirSync(resources, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && /^app\.host-relax-(revert|old|staging)-/.test(entry.name))
    .map((entry) => ({ name: entry.name, time: fs.statSync(path.join(resources, entry.name)).mtimeMs }))
    .sort((a, b) => b.time - a.time)
  const removed = []
  for (const dir of dirs.slice(keep)) {
    fs.rmSync(path.join(resources, dir.name), { recursive: true, force: true })
    removed.push(dir.name)
  }
  return { removed, kept: dirs.slice(0, keep).map((dir) => dir.name) }
}

export function cleanupCore({ installDir, keep = 1 } = {}) {
  const checked = checkCore({ installDir })
  const paths = pathsFor(checked.installDir)
  const result = cleanupRevertDirs(paths, keep)
  return { ok: true, toolVersion: TOOL_VERSION, installDir: checked.installDir, ...result }
}

export function listBackupsCore({ installDir } = {}) {
  const checked = checkCore({ installDir })
  const paths = pathsFor(checked.installDir)
  const manifest = readManifest(paths)
  return {
    ok: true,
    toolVersion: TOOL_VERSION,
    manifest: paths.manifest,
    latest: manifest?.latest ?? null,
    backups: Array.isArray(manifest?.backups) ? manifest.backups : [],
    archiveDir: ASAR_ARCHIVE_DIR,
    archives: listAsarArchives(),
    current: backupSummary(paths, { verify: true }),
  }
}

function restoreFromBak(paths, checked, { force = false, allowVersionMismatch = false } = {}) {
  const summary = backupSummary(paths, { verify: true })
  const manifest = readManifest(paths)?.latest
  const backupVersion = manifest?.hostVersion ?? null
  if (!isBackupVersionCompatible(manifest, checked.hostVersion) && !allowVersionMismatch) {
    throw new Error(
      `备份来自 DSH ${backupVersion}，当前 DSH 是 ${checked.hostVersion}；` +
        '不能用旧备份回滚新宿主。请先重装当前版本 DSH，或确认后加 --allow-version-mismatch。'
    )
  }
  if (!fs.existsSync(paths.bak)) {
    // 1.8.3：app-only 模式下没有 asar 备份，原件是 app.host-relax-original-*。
    const appBackup = manifest?.backupApp
    if (!appBackup || !fs.existsSync(appBackup)) throw new Error('没有 app.asar.host-relax.bak 或 app 备份；无法还原')
    let aside = null
    if (fs.existsSync(paths.app)) {
      aside = path.join(paths.resources, `app.host-relax-revert-${Date.now()}`)
      fs.renameSync(paths.app, aside)
    }
    fs.renameSync(appBackup, paths.app)
    return {
      ok: true,
      tool: 'dsh-zero-refusal-host-relax',
      toolVersion: TOOL_VERSION,
      installDir: checked.installDir,
      changed: true,
      backup: manifest,
      backupApp: appBackup,
      note: '已用 app 备份恢复原目录；当前 app 目录留作旁路备份',
      requiresRestart: true,
    }
  }
  if (summary.shaMatch === false && !force) {
    throw new Error('备份 asar 的 sha256 与 manifest 不一致；确认后加 --force')
  }
  let changed = false
  if (fs.existsSync(paths.app)) {
    const aside = path.join(paths.resources, `app.host-relax-revert-${Date.now()}`)
    fs.renameSync(paths.app, aside)
    changed = true
  }
  fs.renameSync(paths.bak, paths.asar)
  const cleanup = cleanupRevertDirs(paths, 1)
  return {
    ok: true,
    tool: 'dsh-zero-refusal-host-relax',
    toolVersion: TOOL_VERSION,
    installDir: checked.installDir,
    changed: true,
    backup: summary,
    cleaned: cleanup.removed,
    note: '已恢复原 app.asar；最近一次解开的 app 目录留作旁路备份，可用 cleanup 清理',
    requiresRestart: true,
  }
}

export function revertCore({ installDir, force = false, allowVersionMismatch = false } = {}) {
  const dir = findInstallDir(installDir)
  const paths = pathsFor(dir)
  if (isDshRunning() && !force) throw new Error('DSH 正在运行；完全退出后再 revert（或加 --force）')
  const checked = checkCore({ installDir: dir })
  const backup = backupSummary(paths, { verify: true })
  if (fs.existsSync(paths.bak) || backup.appOnly === true) return restoreFromBak(paths, checked, { force, allowVersionMismatch })
  if (fs.existsSync(paths.app) && fs.existsSync(paths.asar)) {
    return { ok: true, toolVersion: TOOL_VERSION, installDir: dir, changed: false, note: 'app.asar 仍在，app 目录未生效；无需还原' }
  }
  return { ok: true, toolVersion: TOOL_VERSION, installDir: dir, changed: false, note: '没有可还原的 host-relax 补丁' }
}

export function restoreCore(options = {}) {
  return revertCore(options)
}

export function statusCore({ installDir } = {}) {
  const checked = checkCore({ installDir })
  const paths = pathsFor(checked.installDir)
  const installed = checked.state !== 'sealed'
  return {
    ok: true,
    tool: checked.tool,
    toolVersion: checked.toolVersion,
    hostVersion: checked.hostVersion,
    hostSupported: checked.hostSupported,
    installDir: checked.installDir,
    state: checked.state,
    installed,
    applied: checked.patches.filter((item) => item.status === 'applied').map((item) => item.id),
    available: checked.patches.filter((item) => item.status === 'ready').map((item) => item.id),
    partial: checked.patches.filter((item) => item.status === 'partial').map((item) => item.id),
    missing: checked.patches.filter((item) => item.status === 'missing' && item.required).map((item) => item.id),
    backup: installed ? backupSummary(paths, { verify: true }) : null,
    archiveDir: ASAR_ARCHIVE_DIR,
    archives: listAsarArchives(),
    patches: checked.patches.map(({ target, applied, missing, ...rest }) => rest),
  }
}

export function verifyCore({ installDir } = {}) {
  const checked = checkCore({ installDir })
  const paths = pathsFor(checked.installDir)
  const backup = backupSummary(paths, { verify: true })
  const manifest = readManifest(paths)
  const problems = []
  if (checked.state === 'applied-asar-renamed' || checked.state === 'applied-app-only') {
    if (!backup.exists && backup.appOnly !== true) problems.push('已应用但找不到 app.asar.host-relax.bak 或 app 备份')
    if (backup.exists && backup.shaMatch === false) problems.push('备份 asar 的 sha256 与 manifest 不一致')
    if (!manifest?.latest) problems.push('缺少 manifest.json')
    if (manifest?.latest && checked.state === 'applied-asar-renamed' && !manifest.latest.originalAsarSha256) problems.push('manifest 缺少 originalAsarSha256')
  }
  if (checked.partial.length) problems.push(`部分应用：${checked.partial.join(', ')}`)
  if (checked.requiredMissing.length) problems.push(`缺少必需补丁：${checked.requiredMissing.join(', ')}`)
  return {
    ok: problems.length === 0,
    toolVersion: TOOL_VERSION,
    installDir: checked.installDir,
    state: checked.state,
    backup,
    problems,
    checked,
  }
}

export function doctorCore({ installDir } = {}) {
  const status = statusCore({ installDir })
  const paths = pathsFor(status.installDir)
  const warnings = []
  if (!status.hostSupported) warnings.push(`宿主版本 ${status.hostVersion} 不在已验证列表；锚点可能变化`)
  if (isDshRunning()) warnings.push('DSH 正在运行；apply/revert 会拒绝执行')
  if (status.partial.length) warnings.push(`部分应用：${status.partial.join(', ')}`)
  if (status.missing.length) warnings.push(`缺少必需补丁：${status.missing.join(', ')}`)
  if (status.backup?.shaMatch === false) warnings.push('备份 asar 校验失败；还原前需要 --force')
  const leftovers = cleanupRevertDirs(paths, 99).kept
  if (leftovers.length > 1) warnings.push(`有 ${leftovers.length} 个旧 app 备份目录；可运行 cleanup --keep 1`)
  return { ok: status.missing.length === 0, ...status, warnings }
}

export { TOOL_VERSION, SUPPORTED_HOSTS }



