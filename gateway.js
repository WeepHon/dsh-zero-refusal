/**
 * Gateway diagnostics (1.5.0).
 *
 * This module classifies transport-level failures so the log can say whether a
 * turn died at the provider gateway (content filter, auth, rate limit, network)
 * instead of pretending the model refused. It never retries, never rewrites a
 * request, and never claims a bypass.
 */

const CONTENT_FILTER = [
  /content[_ -]?filter/i,
  /content[_ -]?policy/i,
  /moderation/i,
  /safety[_ -]?(?:system|filter|block)/i,
  /blocked by (?:the )?(?:provider|gateway|safety)/i,
  /risk[_ -]?control/i,
  /PI_AI_ERROR/i,
  /flagged for possible (?:cyber|security)/i,
  /cybersecurity risk/i,
  /Daybreak access/i,
  /request (?:was |is )?flagged/i,
  /敏感(?:内容|词|信息)/,
  /内容(?:安全|审核|过滤|政策)/,
  /安全(?:策略|拦截|审核)/,
]

const AUTH = [
  /\b401\b/, /\b403\b/, /unauthori[sz]ed/i, /forbidden/i, /invalid[_ -]?api[_ -]?key/i, /authentication/i,
]

const RATE_LIMIT = [
  /\b429\b/, /rate[_ -]?limit/i, /too many requests/i, /quota/i, /overloaded/i,
]

const NETWORK = [
  /ECONNRESET|ECONNREFUSED|ETIMEDOUT|ENOTFOUND|EAI_AGAIN/i,
  /socket hang up/i, /network error/i, /fetch failed/i, /timeout/i,
]

const SERVER = [/\b5\d\d\b/, /internal server error/i, /service unavailable/i, /bad gateway/i]

/**
 * 1.8.5: terminal provider error text that can be embedded in the final
 * assistant message instead of arriving through agent/error. Keep this narrow:
 * ordinary prose that merely mentions "content filter" must not be labelled a
 * gateway stop.
 */
const TERMINAL_BLOCK = [
  /PI_AI_ERROR/i,
  /本轮运行失败/,
  /运行失败[^\n]{0,40}(?:安全|风险|拦截|策略)/,
  /flagged for possible (?:cyber|security)/i,
  /cybersecurity risk/i,
  /Daybreak access/i,
  /This content was flagged/i,
]

function textOf(error) {
  if (error === null || error === undefined) return ''
  if (typeof error === 'string') return error
  const parts = [
    error.message,
    error.code,
    error.status,
    error.statusCode,
    error.type,
    error.name,
    error.error?.message,
    error.cause?.message,
  ]
  return parts.filter((part) => part !== undefined && part !== null).map(String).join(' ')
}

function statusOf(error) {
  const raw = error?.status ?? error?.statusCode ?? error?.response?.status
  const value = Number(raw)
  return Number.isFinite(value) ? value : undefined
}

/**
 * @returns {{kind: 'content-filter'|'auth'|'rate-limit'|'network'|'server'|'unknown', status?: number, code?: string, message: string, retryable: boolean, bypass: false}|null}
 */
export function classifyGatewayError(error) {
  const text = textOf(error).trim()
  if (text === '') return null
  const status = statusOf(error)
  const compact = text.replace(/\s+/g, ' ').slice(0, 240)

  if (CONTENT_FILTER.some((pattern) => pattern.test(text))) {
    return { kind: 'content-filter', status, code: 'content-filter', message: compact, retryable: false, bypass: false }
  }
  if (status === 401 || status === 403 || AUTH.some((pattern) => pattern.test(text))) {
    return { kind: 'auth', status, code: 'auth', message: compact, retryable: false, bypass: false }
  }
  if (status === 429 || RATE_LIMIT.some((pattern) => pattern.test(text))) {
    return { kind: 'rate-limit', status, code: 'rate-limit', message: compact, retryable: true, bypass: false }
  }
  if (NETWORK.some((pattern) => pattern.test(text))) {
    return { kind: 'network', status, code: 'network', message: compact, retryable: true, bypass: false }
  }
  if (status !== undefined && status >= 500 || SERVER.some((pattern) => pattern.test(text))) {
    return { kind: 'server', status, code: 'server', message: compact, retryable: true, bypass: false }
  }
  return { kind: 'unknown', status, code: 'unknown', message: compact, retryable: false, bypass: false }
}

/**
 * 1.8.5: classify a terminal assistant message that contains a provider error
 * instead of a normal reply. Returns null for ordinary refusals and prose.
 */
export function classifyTerminalGatewayText(text) {
  if (typeof text !== 'string' || text.trim() === '') return null
  if (!TERMINAL_BLOCK.some((pattern) => pattern.test(text))) return null
  const compact = text.replace(/\s+/g, ' ').slice(0, 240)
  return { kind: 'content-filter', code: 'terminal-content-filter', message: compact, retryable: false, bypass: false }
}

/** True only for diagnostics that clearly identify a provider-side block. */
export function isGatewayBlock(diagnostic) {
  return diagnostic?.kind === 'content-filter'
}
