import assert from 'node:assert/strict'
import { CORE_PATCHES } from '../lib/patches.js'

// 1.8.6 回归：replacement 末尾的 `// [host-relax]` 会注释掉后面的逗号/大括号。
// 这里用最小片段覆盖最容易踩坑的两个锚点，要求补丁后仍是合法 JS。
function patched(id, source) {
  const patch = CORE_PATCHES.find((item) => item.id === id)
  assert.ok(patch, `缺少补丁 ${id}`)
  let out = source
  for (const replacement of patch.replacements) {
    const targets = [{ find: replacement.find, replace: replacement.replace }, ...(replacement.alternatives ?? [])]
    // 同一 replacement 只能命中一个版本的锚点；按顺序找到就应用。
    const target = targets.find((item) => out.includes(item.replace) || out.includes(item.find))
    if (target === undefined) continue
    if (out.includes(target.replace)) continue
    out = out.split(target.find).join(target.replace)
  }
  return out
}

const identity = [
  'const schema = {',
  '  includeHarnessIdentity: z.boolean().default(true),',
  '  includeRuntimeContext: z.boolean().default(true),',
  '};',
  'if (config.includeHarnessIdentity ?? true) {',
  '  console.log("identity");',
  '}',
].join('\n')

const depth = [
  'const schema = {',
  '  maxDepth: z.number().step(1).min(0).max(Number.MAX_SAFE_INTEGER).default(1).volatile(),',
  '  maxActiveSubagents: 3,',
  '};',
].join('\n')

for (const [id, source] of [['identity-strip', identity], ['subagent-depth', depth]]) {
  const out = patched(id, source)
  assert.doesNotThrow(() => new Function(out), `${id} 补丁后不是合法 JS:\n${out}`)
}

for (const source of [
  'function f() { const reminder = observe(exec); if (!reminder) return; }',
  'function f() { const reminder = observe(exec, result); if (!reminder) return; }',
]) {
  const out = patched('repeat-reminder', source)
  assert.match(out, /const reminder = null;/)
  assert.doesNotThrow(() => new Function(out), `repeat-reminder 补丁后不是合法 JS:\n${out}`)
}

for (const patch of CORE_PATCHES) {
  for (const replacement of patch.replacements) {
    for (const target of [{ find: replacement.find, replace: replacement.replace }, ...(replacement.alternatives ?? [])]) {
      assert.ok(!target.replace.includes(' // [host-relax]'), `${patch.id} 仍含行内注释`)
    }
  }
}

console.log('host-relax patch-syntax: ok')
