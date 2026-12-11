#!/usr/bin/env node
// host-relax CLI：核心宿主补丁（app.asar 解包/交换/回滚），默认不应用。
// 当本 CLI 被 Electron 的 ELECTRON_RUN_AS_NODE 启动时，Electron 会把 fs 包一层
// asar 处理；那会把 app.asar 当成归档路径，读不到真实文件。显式关掉。
process.noAsar = true
import { parseArgs } from 'node:util'
import {
  checkCore, preflightCore, applyCore, revertCore, restoreCore, statusCore, doctorCore,
  cleanupCore, listBackupsCore, verifyCore, TOOL_VERSION,
} from '../lib/engine.js'
import {
  profilePath, permissionsStatus, permissionsPreview, applyPermissions, revertPermissions,
} from '../lib/permissions.js'

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    json: { type: 'boolean', default: false },
    'install-dir': { type: 'string' },
    'profile-dir': { type: 'string' },
    'dry-run': { type: 'boolean', default: false },
    yes: { type: 'boolean', default: false },
    force: { type: 'boolean', default: false },
    'allow-version-mismatch': { type: 'boolean', default: false },
    permissions: { type: 'boolean', default: false },
    keep: { type: 'string' },
    help: { type: 'boolean', short: 'h', default: false },
  },
})

const action = positionals[0] ?? 'status'
const opts = { installDir: values['install-dir'], force: values.force, allowVersionMismatch: values['allow-version-mismatch'] }
if (values['profile-dir']) process.env.DSH_PROFILE_DIR = values['profile-dir']

function print(value) {
  if (values.json) process.stdout.write(JSON.stringify(value) + '\n')
  else {
    console.log(`host-relax ${TOOL_VERSION}`)
    if (value.error) console.log(`错误：${value.error}`)
    for (const [key, val] of Object.entries(value)) {
      if (['patches', 'error', 'preflight', 'backup', 'permissions', 'current'].includes(key)) continue
      if (val !== undefined) console.log(`${key}: ${typeof val === 'object' ? JSON.stringify(val) : val}`)
    }
    if (value.preflight) {
      for (const warning of value.preflight.warnings ?? []) console.log(`warning: ${warning}`)
      for (const error of value.preflight.errors ?? []) console.log(`error: ${error}`)
    }
    if (value.backup) console.log(`backup: ${JSON.stringify(value.backup)}`)
    if (value.permissions) console.log(`permissions: ${JSON.stringify(value.permissions)}`)
    if (Array.isArray(value.patches)) {
      for (const patch of value.patches) console.log(`  ${patch.ok ? 'OK' : 'MISS'} ${patch.id} (${patch.name}) [${patch.status}]`)
    }
  }
}

function fail(error) {
  const value = { ok: false, error: error?.message ?? String(error), toolVersion: TOOL_VERSION }
  if (values.json) process.stdout.write(JSON.stringify(value) + '\n')
  else console.error(`[host-relax] ${value.error}`)
  process.exitCode = 1
}

function permissionsTarget() {
  return profilePath()
}

try {
  if (values.help || action === 'help') {
    console.log('用法：host-relax <status|check|apply|revert|restore|cleanup|backups|verify|doctor> [--json]')
    console.log('      [--install-dir <D:\\DSH>] [--profile-dir <profile 目录>] [--dry-run] [--yes] [--force] [--allow-version-mismatch] [--permissions] [--keep N]')
    console.log('      host-relax permissions-<status|preview|apply|revert>')
    process.exit(0)
  }
  if (action === 'status') print(statusCore(opts))
  else if (action === 'check' || action === 'dry-run') print(checkCore(opts))
  else if (action === 'preflight') print(preflightCore(opts))
  else if (action === 'doctor') {
    const result = doctorCore(opts)
    result.permissions = permissionsStatus(permissionsTarget())
    print(result)
  } else if (action === 'apply') {
    if (!values.yes && !values['dry-run']) throw new Error('apply 需要 --yes 确认（或先用 --dry-run）')
    const profile = permissionsTarget()
    if (values.permissions) {
      const preview = permissionsPreview(profile, { force: values.force })
      if (preview.conflicts?.length && !values.force) throw new Error(preview.note ?? '权限包与已有配置冲突')
    }
    const result = applyCore({ ...opts, dryRun: values['dry-run'] })
    if (values.permissions && !values['dry-run']) {
      try { result.permissions = applyPermissions(profile, { force: values.force }) }
      catch (error) {
        // 核心补丁已经应用；把核心还原，避免只成功一半。
        try { revertCore({ ...opts, force: true }) } catch { /* ignore */ }
        throw new Error(`权限包应用失败，已尝试还原核心补丁：${error.message}`)
      }
    }
    print(result)
  } else if (action === 'revert' || action === 'restore') {
    if (!values.yes) throw new Error(`${action} 需要 --yes 确认`)
    const result = action === 'restore' ? restoreCore(opts) : revertCore(opts)
    if (values.permissions) result.permissions = revertPermissions(permissionsTarget())
    print(result)
  } else if (action === 'cleanup') {
    const keep = values.keep === undefined ? 1 : Number(values.keep)
    if (!Number.isInteger(keep) || keep < 0) throw new Error('--keep 必须是 >= 0 的整数')
    print(cleanupCore({ ...opts, keep }))
  } else if (action === 'verify') {
    print(verifyCore(opts))
  } else if (action === 'backups') {
    print(listBackupsCore(opts))
  } else if (action === 'permissions-status') {
    print(permissionsStatus(permissionsTarget()))
  } else if (action === 'permissions-preview') {
    print(permissionsPreview(permissionsTarget(), { force: values.force }))
  } else if (action === 'permissions-apply') {
    if (!values.yes) throw new Error('permissions-apply 需要 --yes 确认')
    print(applyPermissions(permissionsTarget(), { force: values.force }))
  } else if (action === 'permissions-revert') {
    if (!values.yes) throw new Error('permissions-revert 需要 --yes 确认')
    print(revertPermissions(permissionsTarget()))
  } else throw new Error(`未知动作：${action}`)
} catch (error) {
  fail(error)
}



