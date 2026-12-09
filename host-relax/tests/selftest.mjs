import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  permissionsStatus, permissionsPreview, applyPermissions, revertPermissions,
} from '../lib/permissions.js'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'host-relax-test-'))
const profile = path.join(dir, 'cordis.patch.yml')
fs.writeFileSync(profile, 'profiles:\n- id: agent-default-model\n  config:\n    provider: toolcode\n', 'utf8')

try {
  const preview = permissionsPreview(profile)
  assert.equal(preview.ok, true)
  assert.equal(preview.applied, false)
  assert.equal(preview.conflicts.length, 0)
  assert.ok(preview.diff.added >= 8)

  const applied = applyPermissions(profile)
  assert.equal(applied.applied, true)
  assert.equal(applied.changed, true)
  assert.equal(permissionsStatus(profile).applied, true)
  assert.match(fs.readFileSync(profile, 'utf8'), /defaultPreset: danger-full-access/)

  const reverted = revertPermissions(profile)
  assert.equal(reverted.applied, false)
  assert.equal(reverted.changed, true)
  assert.doesNotMatch(fs.readFileSync(profile, 'utf8'), /dsh-zero-refusal-host-relax-permissions/)

  fs.writeFileSync(profile, 'profiles:\n- id: base\n  config:\n    mode: workspace-write\n- id: permission\n  config:\n    defaultPreset: read-only\n', 'utf8')
  const conflict = permissionsPreview(profile)
  assert.equal(conflict.conflicts.length, 2)
  assert.equal(conflict.wouldChange, false)
  assert.throws(() => applyPermissions(profile), /已有 base\/permission 配置/)
  console.log('host-relax selftest: ok')
} finally {
  fs.rmSync(dir, { recursive: true, force: true })
}
