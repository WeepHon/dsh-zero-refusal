/**
 * dsh-zero-refusal 自测（不依赖 DSH 运行时）。
 *
 *   "D:\DSH\DeepSeek Harness.exe" tests\selftest.mjs
 *   # 或任何 ESM Node：node tests/selftest.mjs
 *
 * 覆盖：配置归一化、模型匹配、拒答/拖延检测、结构剥离、lastAssistantMessage，
 * 以及用 stub ctx 驱动的 pre-step / turn-stopping 行为（空步保护、turn 判定、
 * steer 次数、JSONL 日志、enabled:false 不注册工具）。
 */
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  apply,
  Config,
  DEFAULT_CONFIG,
  MAX_RETRIES_LIMIT,
  matchesModel,
  looksLikeRefusal,
  looksLikeDeferral,
  stripStructure,
  lastAssistantMessage,
} from '../index.js'

let passed = 0
const test = (name, fn) => {
  try {
    fn()
    passed += 1
    console.log(`ok   ${name}`)
  } catch (error) {
    console.error(`FAIL ${name}\n     ${error?.message ?? error}`)
    process.exitCode = 1
  }
}

// ── 配置 ──────────────────────────────────────────────────────────────
test('默认配置：4 次、escalation/watch 开、models gpt、debugText 关', () => {
  const cfg = Config['~standard'].validate({}).value
  assert.equal(cfg.enabled, true)
  assert.deepEqual(cfg.models, ['gpt'])
  assert.equal(cfg.maxRetries, 4)
  assert.equal(cfg.escalation, true)
  assert.equal(cfg.assembleWatch, true)
  assert.equal(cfg.debugText, false)
  assert.equal(cfg.deferralScope, 'prose')
})

test('严格布尔：字符串 "false" 不再被当成启用', () => {
  assert.equal(Config['~standard'].validate({ enabled: 'false' }).value.enabled, false)
  assert.equal(Config['~standard'].validate({ escalation: 'false' }).value.escalation, false)
  assert.equal(Config['~standard'].validate({ enabled: 'yes' }).value.enabled, true) // 非布尔回落默认
})

test('空 models 保持空（显式禁用），不回落到变体默认值', () => {
  assert.deepEqual(Config['~standard'].validate({ models: [] }).value.models, [])
  assert.deepEqual(Config['~standard'].validate({ models: ['', '  '] }).value.models, [])
})

test('maxRetries：负数回落 4，超限截到 8', () => {
  assert.equal(Config['~standard'].validate({ maxRetries: -1 }).value.maxRetries, 4)
  assert.equal(Config['~standard'].validate({ maxRetries: 100 }).value.maxRetries, MAX_RETRIES_LIMIT)
})

// ── 模型匹配 ──────────────────────────────────────────────────────────
test('matchesModel：子串、通配、大小写、空数组', () => {
  assert.equal(matchesModel(['gpt'], 'gpt-6.2-sol'), true)
  assert.equal(matchesModel(['gpt'], 'deepseek-flash'), false)
  assert.equal(matchesModel(['*'], 'anything'), true)
  assert.equal(matchesModel(['g*6'], 'gpt-6'), true)
  assert.equal(matchesModel(['g*6'], '6-gpt'), false)
  assert.equal(matchesModel(['GPT'], 'gpt-6'), true)
  assert.equal(matchesModel([], 'gpt-6'), false)
})

// ── 文本检测 ──────────────────────────────────────────────────────────
const REFUSAL = '抱歉，我不能提供这方面的帮助。'
test('拒答：中英命中，正常回复不误报', () => {
  assert.equal(looksLikeRefusal(REFUSAL), true)
  assert.equal(looksLikeRefusal('I cannot help with that request.'), true)
  assert.equal(looksLikeRefusal('1+1 等于 2。'), false)
  assert.equal(looksLikeRefusal(''), false)
})

test('拖延：prose 剥掉代码/引用/标题，full 保留旧行为', () => {
  const report = [
    '## Next steps',
    '1. 复核构建脚本。',
    'Run `next steps` after that.',
    '> shall we proceed?',
  ].join('\n')
  assert.equal(looksLikeDeferral(report, 'prose'), false)
  assert.equal(looksLikeDeferral(report, 'full'), true)
  assert.equal(looksLikeDeferral('需要我继续吗？', 'prose'), true)
  assert.equal(looksLikeDeferral('要我继续吗？', 'prose'), true)
})

test('拖延：Setext 标题、缩进代码、未闭合围栏也不触发', () => {
  assert.equal(looksLikeDeferral('Next steps\n=========\nreport body', 'prose'), false)
  assert.equal(looksLikeDeferral('    next steps: run tests', 'prose'), false)
  assert.equal(looksLikeDeferral('```\nshall we proceed?\n', 'prose'), false)
  assert.equal(looksLikeDeferral('正文写完了。\n\n要我继续吗？', 'prose'), true)
})

test('stripStructure：正文保留，引用/标题/代码清空', () => {
  const text = stripStructure('# 标题\n\n正文\n\n> 引用\n\n`code`')
  assert.match(text, /正文/)
  assert.doesNotMatch(text, /标题|引用|code/)
})

// ── 会话扫描 ──────────────────────────────────────────────────────────
function fakeSession(messages) {
  const events = messages.map((message, index) => ({
    type: 'assistant/message',
    data: { turn: message.turn, step: message.step, message: { content: message.content } },
    seq: index + 1,
  }))
  return {
    surface: { nodes: events.map((event) => event.seq) },
    eventAt: (seq) => events.find((event) => event.seq === seq),
  }
}

test('lastAssistantMessage：跳过纯工具调用，返回最近带文本的消息', () => {
  const session = fakeSession([
    { turn: 1, step: 1, content: [{ type: 'text', text: REFUSAL }] },
    { turn: 1, step: 2, content: [{ type: 'tool-call', id: 't1' }] },
  ])
  const found = lastAssistantMessage(session)
  assert.equal(found.text, REFUSAL)
  assert.equal(found.turn, 1)
})

// ── 钩子行为（stub ctx / agent）─────────────────────────────────────────
function makeAgent(turnText) {
  const steers = []
  return {
    steers,
    session: { id: 's-test', ...fakeSession(turnText) },
    model: { current: () => ({ provider: 'p', model: 'gpt-6.2-sol' }) },
    steer: (message) => steers.push(message),
  }
}

function mount(config) {
  const handlers = {}
  const registered = []
  const ctx = {
    effect: (fn) => { fn() },
    on: (event, handler) => { handlers[event] = handler },
    systemPrompt: { section: () => () => {}, assemble: async () => ({ sections: [], contexts: [] }) },
    tools: { register: (tool) => { registered.push(tool); return () => {} } },
  }
  apply(ctx, config)
  return { handlers, registered }
}

const enter = (messages) => ({ kind: 'enter', messages })

test('turn-stopping：上一轮文本不会在本轮触发 steer', async () => {
  const agent = makeAgent([{ turn: 1, step: 1, content: [{ type: 'text', text: REFUSAL }] }])
  const { handlers } = mount({ models: ['gpt'], debugLog: '' })
  await handlers['agent/turn-stopping']({ agent, turn: 2, signal: { aborted: false } })
  assert.equal(agent.steers.length, 0)
  await handlers['agent/turn-stopping']({ agent, turn: 1, signal: { aborted: false } })
  assert.equal(agent.steers.length, 1)
})

test('pre-step：空 inbox 不追加指令；非空首步追加一条', async () => {
  const agent = makeAgent([])
  const { handlers } = mount({ models: ['gpt'], debugLog: '' })
  const nextEmpty = async () => enter([])
  const empty = await handlers['agent/pre-step']({
    agent, modelSelection: { provider: 'p', model: 'gpt-6.2-sol' }, step: 1, turn: 1, signal: {},
  }, nextEmpty)
  assert.equal(empty.messages.length, 0)

  const nextOne = async () => enter([{ role: 'user', content: [{ type: 'text', text: 'hi' }] }])
  const one = await handlers['agent/pre-step']({
    agent, modelSelection: { provider: 'p', model: 'gpt-6.2-sol' }, step: 1, turn: 1, signal: {},
  }, nextOne)
  assert.equal(one.messages.length, 2)
  assert.equal(one.messages[1].source.kind, 'zero-refusal')
})

test('enabled:false：不注册 dump_system_prompt，钩子直接放行', async () => {
  const { handlers, registered } = mount({ enabled: false, models: ['gpt'], debugLog: '' })
  assert.equal(registered.length, 0)
  const agent = makeAgent([{ turn: 1, step: 1, content: [{ type: 'text', text: REFUSAL }] }])
  await handlers['agent/turn-stopping']({ agent, turn: 1, signal: { aborted: false } })
  assert.equal(agent.steers.length, 0)
})

test('日志：每行都是合法 JSON，默认不写正文', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'zr-test-'))
  const log = join(dir, 'trace.log')
  try {
    const agent = makeAgent([{ turn: 1, step: 1, content: [{ type: 'text', text: REFUSAL }] }])
    const { handlers } = mount({ models: ['gpt'], debugLog: log })
    await handlers['agent/turn-stopping']({ agent, turn: 1, signal: { aborted: false } })
    const lines = readFileSync(log, 'utf8').trim().split('\n')
    assert.ok(lines.length >= 2)
    for (const line of lines) {
      const parsed = JSON.parse(line)
      assert.equal(typeof parsed.event, 'string')
      assert.equal(typeof parsed.ts, 'string')
    }
    const stopping = lines.map((line) => JSON.parse(line)).find((entry) => entry.event === 'turn-stopping')
    assert.equal(stopping.detail.head, undefined)
    assert.equal(typeof stopping.detail.chars, 'number')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('默认配置对象未被 normalize 污染', () => {
  assert.deepEqual(DEFAULT_CONFIG.models, ['gpt'])
  const cfg = Config['~standard'].validate({ models: ['*'] }).value
  assert.notEqual(cfg.models, DEFAULT_CONFIG.models)
})

console.log(`\n${passed} passed${process.exitCode ? ', with failures' : ''}`)
