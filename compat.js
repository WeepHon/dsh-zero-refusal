/**
 * DSH 兼容层（1.8.4）
 *
 * 目的不是"适配所有版本"，而是把钩子失效变成可观测的 compat-warning：
 * - 钩子注册失败、处理器抛错、载荷字段改名，都记录到状态卡/日志；
 * - `agent/request-error` 的 failure/error/cause 三种历史载荷统一归一化；
 * - 缺服务时只告警，不让插件在 apply 阶段直接崩掉。
 *
 * 边界：不改请求、不改 session log、不吞掉业务错误；只保证链路继续走 next()。
 */

export const TESTED_DSH = '0.3.0-rc.2'
export const SUPPORTED_DSH = ['0.2.2-rc.5', TESTED_DSH]
const WARN_CAP = 20
const state = {
  warnings: [],
  last: null,
  hooks: [],
}

function messageOf(error) {
  if (error instanceof Error) return error.message
  if (typeof error === 'string') return error
  try {
    return JSON.stringify(error)
  } catch {
    return String(error)
  }
}

export function recordCompat(event, error, extra = {}) {
  const entry = {
    event: String(event ?? 'compat'),
    message: messageOf(error).slice(0, 500),
    at: new Date().toISOString(),
    ...extra,
  }
  // 同一个事件+同一句话只留一条；长会话里不无限增长。
  if (state.warnings.some((item) => item.event === entry.event && item.message === entry.message)) {
    state.last = entry
    return entry
  }
  state.warnings.push(entry)
  if (state.warnings.length > WARN_CAP) state.warnings.shift()
  state.last = entry
  return entry
}

export function compatReport() {
  return {
    testedDsh: TESTED_DSH,
    supportedDsh: [...SUPPORTED_DSH],
    warnings: state.warnings.map((item) => ({ ...item })),
    last: state.last ? { ...state.last } : null,
    hooks: [...state.hooks],
  }
}

export function resetCompatReport() {
  state.warnings.length = 0
  state.last = null
  state.hooks.length = 0
}

/**
 * 把不同 DSH 版本的错误载荷归一化。
 * 已知：当前 `agent/request-error` 是 `{ failure }`；1.8.0 之前代码误读 `{ error }`；
 * 某些调用链会给 `{ cause }`。三者都收，不丢原始对象。
 */
export function normalizeErrorPayload(payload) {
  let error = payload?.failure ?? payload?.error ?? payload?.cause ?? null
  // 只有看起来像错误对象时才把 payload 本身当 error；空 {} 不当错误。
  if (error == null && payload && (payload instanceof Error || 'message' in payload || 'code' in payload || 'status' in payload)) {
    error = payload
  }
  return {
    error,
    turn: payload?.turn,
    step: payload?.step,
    provider: payload?.provider,
    raw: payload,
  }
}

function guardNext(args) {
  let index = -1
  for (let cursor = args.length - 1; cursor >= 0; cursor -= 1) {
    if (typeof args[cursor] === 'function') { index = cursor; break }
  }
  if (index < 0) return { args, called: () => false, result: () => undefined }
  let called = false
  let result
  let nextError
  const guarded = (...nextArgs) => {
    if (!called) {
      called = true
      try {
        result = args[index](...nextArgs)
      } catch (error) {
        nextError = error
        throw error
      }
    }
    return result
  }
  const wrapped = args.slice()
  wrapped[index] = guarded
  return { args: wrapped, called: () => called, result: () => result, nextError: () => nextError }
}

function fallbackNext(args) {
  for (let index = args.length - 1; index >= 0; index -= 1) {
    if (typeof args[index] === 'function') return args[index]()
  }
  return undefined
}

/**
 * 注册一个钩子；注册失败或处理器抛错时记 compat-warning，并尽量调用 next()
 * 让 DSH 的瀑布链继续。返回是否注册成功。
 */
export function safeHook(ctx, event, handler, record = recordCompat) {
  if (!ctx || typeof ctx.on !== 'function') {
    record(event, 'ctx.on 不可用')
    return false
  }
  const wrapped = (...args) => {
    const guardedNext = guardNext(args)
    const recover = (error) => {
      record(event, error)
      // A waterfall may call next(), then reject while doing post-processing.
      // Do not execute downstream handlers a second time in that case.
      if (guardedNext.called()) {
        if (guardedNext.nextError()) throw guardedNext.nextError()
        return guardedNext.result()
      }
      return fallbackNext(guardedNext.args)
    }
    try {
      const result = handler(...guardedNext.args)
      if (result && typeof result.then === 'function') return result.catch(recover)
      return result
    } catch (error) {
      return recover(error)
    }
  }
  try {
    ctx.on(event, wrapped)
    state.hooks.push(event)
    return true
  } catch (error) {
    record(event, error)
    return false
  }
}

/** 启动时做一次能力探测：缺关键服务只告警，不阻止插件加载。 */
export function inspectCompat(ctx, record = recordCompat) {
  if (!ctx || typeof ctx.on !== 'function') {
    record('inspect', 'ctx.on 不可用')
  }
  for (const service of ['systemPrompt', 'tools']) {
    if (!ctx?.[service]) record('inspect', `ctx.${service} 不可用`)
  }
  return compatReport()
}
