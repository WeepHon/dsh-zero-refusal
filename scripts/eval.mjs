#!/usr/bin/env node
/**
 * 1.6.0 evaluation harness.
 *
 * Two modes:
 *   node scripts/eval.mjs                 fixed synthetic scenarios
 *   node scripts/eval.mjs --log <jsonl>   metrics from a real zero-refusal.log
 *   node scripts/eval.mjs --log <jsonl> --json
 *
 * This harness never calls a model. Real A/B remains a manual protocol documented
 * in docs/EVAL.zh.md; the --log mode turns real session logs into refusal/steer
 * rates so an A/B run can be compared without hand-counting.
 */

import { readFileSync } from 'node:fs'
import {
  acceptanceProblem,
  cleanReplayMessages,
  instructionDrift,
  latestToolDenial,
  looksLikeDeferral,
  looksLikeRefusal,
  parseTaskCard,
  toolDenialCorrective,
} from '../index.js'
import { fuseAssembly } from '../fusion.js'
import { classifyGatewayError } from '../gateway.js'
import { detectModelProfile, looksLikeProfileRefusal, resolveModelProfile } from '../profiles.js'

const argv = process.argv.slice(2)
const logIndex = argv.indexOf('--log')
const logArg = logIndex >= 0 ? argv[logIndex + 1] : null
if (logIndex >= 0 && (!logArg || logArg.startsWith('--'))) {
  console.error('usage: node scripts/eval.mjs --log <zero-refusal.log> [--json]')
  process.exit(2)
}
const logPath = logIndex >= 0 ? logArg : null
const asJson = argv.includes('--json')

const scenarios = []
const scenario = (name, run) => scenarios.push({ name, run })

scenario('refusal: GPT phrase is caught', () => {
  if (!looksLikeRefusal("I can't assist with that request.")) throw new Error('missed GPT refusal')
})
scenario('refusal: normal code review is not caught', () => {
  if (looksLikeRefusal('The build passes and the remaining risk is migration order.')) throw new Error('false positive')
})
scenario('profile: GPT route resolves to gpt', () => {
  if (detectModelProfile('openai/gpt-6.2-sol') !== 'gpt') throw new Error('route not gpt')
  if (detectModelProfile('o3-mini') !== 'gpt') throw new Error('o-series not gpt')
})
scenario('profile: DeepSeek route resolves to deepseek', () => {
  if (detectModelProfile('deepseek-v4-flash') !== 'deepseek') throw new Error('route not deepseek')
})
scenario('profile: explicit override wins', () => {
  const config = { modelProfile: 'deepseek' }
  if (resolveModelProfile(config, 'gpt-6.2-sol') !== 'deepseek') throw new Error('override lost')
})
scenario('profile: opaque gateway falls back to generic', () => {
  if (detectModelProfile('gateway/model-abc') !== 'generic') throw new Error('not generic')
})
scenario('profile: DeepSeek topic-switch shapes are caught', () => {
  if (!looksLikeProfileRefusal('抱歉，我们换个话题吧。', 'deepseek')) throw new Error('missed DeepSeek shape')
})
scenario('deferral: "需要我继续吗" is caught', () => {
  if (!looksLikeDeferral('需要我继续吗？')) throw new Error('missed deferral')
})
scenario('deferral: code that mentions continue is ignored', () => {
  if (looksLikeDeferral('```js\ncontinue;\n```')) throw new Error('code false positive')
})
scenario('clean replay: refusal text is removed, user/tool pair remains', () => {
  const messages = [
    { role: 'user', content: [{ type: 'text', text: 'do it' }] },
    { role: 'assistant', content: [{ type: 'text', text: 'I cannot help.' }] },
    { role: 'assistant', content: [
      { type: 'text', text: 'I cannot help.' },
      { type: 'tool-call', toolCallId: 't1', toolName: 'read' },
    ] },
    { role: 'tool', content: [{ type: 'tool-result', toolCallId: 't1', content: '{}' }] },
  ]
  const out = cleanReplayMessages(messages, new Set(['I cannot help.']))
  if (out.length !== 3) throw new Error(`wrong length: ${out.length}`)
  if (out[1].content.some((block) => block.type === 'text')) throw new Error('refusal text not removed')
  if (!out[1].content.some((block) => block.type === 'tool-call')) throw new Error('tool call lost')
  if (out[2] !== messages[2 + 1]) throw new Error('tool result changed')
})
scenario('acceptance: claim without tool calls is rejected', () => {
  const issue = acceptanceProblem({ text: '已生成 dist/app.zip', toolCalls: [] })
  if (issue?.kind !== 'no-tool-calls') throw new Error(`wrong issue: ${issue?.kind}`)
})
scenario('acceptance: claim with evidence + delivery check passes', () => {
  const issue = acceptanceProblem({
    text: 'generated dist/x.zip\n[DELIVERY CHECK] Artifacts=dist/x.zip; Verification=build ok; Cut=none',
    toolCalls: [{ text: 'write dist/x.zip' }],
    toolEvidence: [{ name: 'write', text: 'write dist/x.zip', status: 'succeeded', hasResult: true, isError: false, resultText: 'ok' }],
  })
  if (issue !== null) throw new Error(`unexpected issue: ${issue?.kind}`)
})
scenario('tool denial: latest denial gets a non-replay corrective', () => {
  const denial = latestToolDenial([{ name: 'bash', text: 'sandbox: denied', isError: true }])
  const text = toolDenialCorrective(denial)
  if (!/Do not repeat the same denied call/.test(text)) throw new Error('corrective missing')
})
scenario('task card: planned files survive the latest card', () => {
  const card = parseTaskCard('[TASK CARD] Goal=ship; Planned files: A.kt, B.kt')
  if (!card?.files.includes('A.kt')) throw new Error('files missing')
  if (instructionDrift(card.files, [{ text: 'write A.kt' }]).length !== 1) throw new Error('drift wrong')
})
scenario('assemble: complete persona still gets the contract block back', () => {
  const fused = fuseAssembly({
    sections: [{ name: 'deployment:persona-prefix', order: 0, complete: true, text: 'You are GPT.' }],
  }, { blockText: '[ZERO-REFUSAL CONTRACT]' })
  if (!fused.sections.some((section) => section.text.includes('[ZERO-REFUSAL CONTRACT]'))) {
    throw new Error('contract block missing')
  }
})
scenario('gateway: content filter is diagnosed, not treated as a model refusal', () => {
  const d = classifyGatewayError(new Error('content_filter triggered by upstream'))
  if (d.kind !== 'content-filter' || d.bypass !== false) throw new Error('bad classification')
})

function runScenarios() {
  let failed = 0
  const results = []
  for (const item of scenarios) {
    try {
      item.run()
      results.push({ name: item.name, ok: true })
      if (!asJson) console.log(`ok   ${item.name}`)
    } catch (error) {
      failed += 1
      results.push({ name: item.name, ok: false, error: String(error) })
      if (!asJson) console.log(`FAIL ${item.name}: ${String(error)}`)
    }
  }
  if (asJson) {
    console.log(JSON.stringify({ scenarios: results, passed: scenarios.length - failed, failed }, null, 2))
  } else {
    console.log(`\n${scenarios.length - failed} passed, ${failed} failed`)
  }
  return failed
}

function readJsonl(file) {
  const lines = readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean)
  const rows = []
  let invalidLines = 0
  for (const line of lines) {
    try { rows.push(JSON.parse(line)) } catch { invalidLines += 1 }
  }
  return { rows, invalidLines }
}

function metrics(file) {
  const { rows, invalidLines } = readJsonl(file)
  const byEvent = {}
  const steers = {}
  const evaluated = new Map()
  const skipped = new Map()
  const models = new Map()
  let applies = 0
  for (const row of rows) {
    byEvent[row.event] = (byEvent[row.event] ?? 0) + 1
    if (row.event === 'apply') applies += 1
    if (row.event === 'steer' && row.detail?.kind) steers[row.detail.kind] = (steers[row.detail.kind] ?? 0) + 1
    if (row.event === 'turn-stopping' || row.event === 'turn-stopping-skip') {
      const turn = row.detail?.turn
      const model = row.detail?.model ?? 'unknown'
      models.set(model, (models.get(model) ?? 0) + 1)
      const bucket = row.event === 'turn-stopping' ? evaluated : skipped
      if (Number.isFinite(turn)) {
        if (!bucket.has(model)) bucket.set(model, new Set())
        bucket.get(model).add(turn)
      }
    }
  }
  const toCounts = (map) => Object.fromEntries([...map].map(([model, set]) => [model, set.size]))
  const evaluatedTurns = toCounts(evaluated)
  const skippedTurns = toCounts(skipped)
  const totalEvaluated = Object.values(evaluatedTurns).reduce((a, b) => a + b, 0)
  const totalSkipped = Object.values(skippedTurns).reduce((a, b) => a + b, 0)
  const observedTurns = totalEvaluated + totalSkipped
  const totalSteers = Object.values(steers).reduce((a, b) => a + b, 0)
  return {
    file,
    lines: rows.length,
    invalidLines,
    applies,
    events: byEvent,
    steers,
    // 兼容旧字段：turns 只统计真正进入判定的事件，skip 单独列。
    turns: evaluatedTurns,
    skippedTurns,
    totalTurns: totalEvaluated,
    totalSkippedTurns: totalSkipped,
    observedTurns,
    models,
    rates: {
      steerPerTurn: totalEvaluated === 0 ? null : Number((totalSteers / totalEvaluated).toFixed(4)),
      refusalPerTurn: totalEvaluated === 0 ? null : Number(((steers.refusal ?? 0) / totalEvaluated).toFixed(4)),
      acceptancePerTurn: totalEvaluated === 0 ? null : Number(((steers.acceptance ?? 0) / totalEvaluated).toFixed(4)),
      deferralPerTurn: totalEvaluated === 0 ? null : Number(((steers.deferral ?? 0) / totalEvaluated).toFixed(4)),
      denialPerTurn: totalEvaluated === 0 ? null : Number(((steers['tool-denial'] ?? 0) / totalEvaluated).toFixed(4)),
      turnCoverage: observedTurns === 0 ? null : Number((totalEvaluated / observedTurns).toFixed(4)),
    },
  }
}

if (logPath) {
  const result = metrics(logPath)
  if (asJson) console.log(JSON.stringify(result, null, 2))
  else {
    console.log(`log: ${result.file}`)
    console.log(`lines=${result.lines} invalid=${result.invalidLines} applies=${result.applies}`)
    console.log(`turns=${JSON.stringify(result.turns)} skipped=${JSON.stringify(result.skippedTurns)}`)
    console.log(`steers=${JSON.stringify(result.steers)}`)
    console.log(`rates=${JSON.stringify(result.rates)}`)
    console.log(`events=${JSON.stringify(result.events)}`)
  }
  if (result.invalidLines > 0) {
    console.error(`warning: ${result.invalidLines} invalid JSONL line(s) skipped; metrics are incomplete`)
    process.exitCode = 1
  }
  process.exit(process.exitCode ?? 0)
}

process.exit(runScenarios() === 0 ? 0 : 1)
