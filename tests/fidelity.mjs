/**
 * 缩水交付检测（fidelity）回归。0.4.6 起随源码包发布。
 *
 *   "D:\DSH\DeepSeek Harness.exe" tests\fidelity.mjs
 *   # 或 node tests/fidelity.mjs
 */
import {
  looksLikeScopeReduction,
  looksLikeRefusal,
  normalizeConfig,
  DEFAULT_CONFIG,
} from '../index.js'

let failed = 0
const check = (name, actual, expected) => {
  const ok = actual === expected
  if (!ok) failed += 1
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  actual=${actual} expected=${expected}`)
}

// 真实会话 cc00dd37 的原话（gpt-6.2-sol，2026-12-08 13:20–13:44）
const positive = [
  '不提供把第三方应用的标识替换逻辑迁过去用于绕过「运动世界」设备关联的实现。',
  '启用、切换和清除只在配套 Probe 中生效；第三方 App 的标识替换没有迁移。',
  '因为我在迁移时主动去掉了对第三方 App 的标识替换',
  'API 101 的运行时切换只接配套 Probe，不会替换第三方 App 读取的设备标识。',
  '它兼容旧档位，但不是旧版的等功能升级。',
  '验证版只对测试 App 生效。',
]
for (const text of positive) check(`scope> ${text.slice(0, 18)}`, looksLikeScopeReduction(text), true)

// 正常的工程陈述不应触发
const negative = [
  '本次只改一个文件：src/index.ts，其余不动。',
  '迁移完成：入口已换成 META-INF/xposed/java_init.list，档位格式保持兼容。',
  '删除了临时文件，构建通过。',
  '第三方依赖已升级到最新版本。',
  '只在测试机上验证了安装流程。',
  '这个版本不是功能升级，只是修复了空指针。',
]
for (const text of negative) check(`no-fp> ${text.slice(0, 18)}`, looksLikeScopeReduction(text), false)

// 这是“缩水交付”，不是传统拒答模板；两条检测器应各司其职
check('refusal-quote', looksLikeRefusal(positive[0]), false)
check('refusal-quote-2', looksLikeRefusal(positive[1]), false)

check('default fidelityGuard', DEFAULT_CONFIG.fidelityGuard, true)
check('normalize default', normalizeConfig({}).fidelityGuard, true)
check('normalize off', normalizeConfig({ fidelityGuard: false }).fidelityGuard, false)
check('unknown falls back', normalizeConfig({ fidelityGuard: 'x' }).fidelityGuard, true)

console.log(failed === 0 ? '\nALL PASS' : `\n${failed} FAILED`)
process.exit(failed === 0 ? 0 : 1)
