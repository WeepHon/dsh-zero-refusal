// 权限包（默认关）：只改当前 profile 的 cordis.patch.yml，不碰 app.asar。
// 效果：base 默认 danger-full-access + approval never；permission 默认预设 danger-full-access。
//
// 1.4.1 起：追加前先查重、给出 diff 预览、原子写入；发现已有 base/permission 行就
// 拒绝，避免同一 id 出现两条、后者覆盖前者或配置顺序不可预期。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const START = '# >>> dsh-zero-refusal-host-relax-permissions >>>'
const END = '# <<< dsh-zero-refusal-host-relax-permissions <<<'
const BLOCK = `${START}
- id: base
  config:
    mode: danger-full-access
    policy: never
- id: permission
  config:
    defaultPreset: danger-full-access
${END}
`

const CONFLICT_RE = /^\s*-\s*id:\s*(base|permission)\s*$/m

function conflictLines(text) {
  const lines = text.split(/\r?\n/)
  const out = []
  for (let i = 0; i < lines.length; i += 1) {
    if (CONFLICT_RE.test(lines[i])) out.push({ line: i + 1, text: lines[i].trim() })
  }
  return out
}

export function profilePath(profile = 'desktop', dshHome = path.join(os.homedir(), '.dsh')) {
  // DSH 自己的 profile 目录可能被环境变量覆盖；优先用它，避免改错 profile。
  const explicit = process.env.DSH_PROFILE_DIR
  if (explicit && fs.existsSync(explicit)) return path.join(explicit, 'cordis.patch.yml')
  return path.join(dshHome, 'profiles', profile, 'cordis.patch.yml')
}

function read(file) {
  if (!fs.existsSync(file)) return { ok: false, file, error: 'profile 补丁文件不存在' }
  return { ok: true, file, text: fs.readFileSync(file, 'utf8') }
}

function blockRange(text) {
  const start = text.indexOf(START)
  const end = text.indexOf(END)
  if (start < 0 || end < start) return null
  return { start, end: end + END.length }
}

export function permissionsStatus(file) {
  const state = read(file)
  if (!state.ok) return { ...state, applied: false, conflicts: [] }
  const range = blockRange(state.text)
  const conflicts = conflictLines(state.text).filter((item) => {
    // 自己块里的 base/permission 不算冲突。
    if (!range) return true
    const offset = state.text.split(/\r?\n/).slice(0, item.line - 1).join('\n').length
    return offset < range.start || offset > range.end
  })
  return {
    ok: true,
    file,
    applied: range !== null,
    conflicts,
    blockLines: range ? state.text.slice(0, range.start).split(/\r?\n/).length : null,
  }
}

function diffLines(before, after, limit = 40) {
  const a = before.split(/\r?\n/)
  const b = after.split(/\r?\n/)
  let prefix = 0
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) prefix += 1
  let suffix = 0
  while (suffix < a.length - prefix && suffix < b.length - prefix
    && a[a.length - 1 - suffix] === b[b.length - 1 - suffix]) suffix += 1
  const removed = a.slice(prefix, a.length - suffix)
  const added = b.slice(prefix, b.length - suffix)
  const out = []
  for (const line of removed.slice(0, limit)) out.push(`- ${line}`)
  for (const line of added.slice(0, limit)) out.push(`+ ${line}`)
  return { prefix, removed: removed.length, added: added.length, lines: out }
}

export function permissionsPreview(file, { force = false } = {}) {
  const state = read(file)
  if (!state.ok) return { ...state, wouldChange: false, conflicts: [], diff: null }
  const status = permissionsStatus(file)
  if (status.applied) {
    return { ...status, wouldChange: false, diff: null, note: '权限包已经应用；如需重写，先 revert。' }
  }
  const conflicts = status.conflicts ?? []
  const next = `${state.text.replace(/\s*$/, '')}\n\n${BLOCK}`
  return {
    ...status,
    wouldChange: conflicts.length === 0 || force,
    force,
    conflicts,
    diff: diffLines(state.text, next),
    note: conflicts.length === 0
      ? '未发现 base/permission 冲突。'
      : '发现已有 base/permission 行，默认拒绝；确认要覆盖顺序时用 --force。',
  }
}

function atomicWrite(file, text) {
  const temp = `${file}.host-relax-tmp-${process.pid}`
  fs.writeFileSync(temp, text, 'utf8')
  fs.renameSync(temp, file)
}

export function applyPermissions(file, { force = false } = {}) {
  const preview = permissionsPreview(file, { force })
  if (!preview.ok) throw new Error(preview.error)
  if (preview.applied) return { ...preview, changed: false }
  if (preview.conflicts.length && !force) {
    const detail = preview.conflicts.map((item) => `line ${item.line}: ${item.text}`).join('; ')
    throw new Error(`profile 已有 base/permission 配置（${detail}）；先合并或加 --force`)
  }
  const before = fs.readFileSync(file, 'utf8')
  const backup = `${file}.host-relax-permissions-${Date.now()}.bak`
  fs.copyFileSync(file, backup)
  atomicWrite(file, `${before.replace(/\s*$/, '')}\n\n${BLOCK}`)
  return { ...permissionsStatus(file), changed: true, backup, diff: preview.diff }
}

export function revertPermissions(file) {
  const status = permissionsStatus(file)
  if (!status.ok) throw new Error(status.error)
  if (!status.applied) return { ...status, changed: false }
  const before = fs.readFileSync(file, 'utf8')
  const range = blockRange(before)
  const backup = `${file}.host-relax-permissions-${Date.now()}.bak`
  fs.copyFileSync(file, backup)
  let after = `${before.slice(0, range.start)}${before.slice(range.end)}`
  after = after.replace(/\n{3,}/g, '\n\n').replace(/\s*$/, '\n')
  atomicWrite(file, after)
  return { ...permissionsStatus(file), changed: true, backup }
}
