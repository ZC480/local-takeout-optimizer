// Phase 2 adapter contract for controlled read-only mobile UI price probing.
// Phase 1 ships with the safe no-op implementation that falls back to screenshot pricing.

export const FORBIDDEN_UI_ACTION_KEYWORDS = Object.freeze([
  '提交订单',
  '去支付',
  '确认付款',
  '立即支付',
  '立即购买',
  '确认支付',
  '免密支付',
  '付款',
  '下单',
])

export function isForbiddenUiActionText(text) {
  if (typeof text !== 'string' || !text.trim()) return false
  return FORBIDDEN_UI_ACTION_KEYWORDS.some((kw) => text.includes(kw))
}

export function createNoopProber() {
  return {
    name: 'noop',
    available: false,
    async probe() {
      return {
        status: 'unavailable',
        fallback: 'screenshot',
        quotes: [],
        issues: [
          {
            channel: 'all',
            code: 'UNAVAILABLE',
            message: 'Phase 2 手机端受控自动查价尚未启用，请使用 Phase 1 结算页截图比价。',
          },
        ],
      }
    },
  }
}

/**
 * Wraps a future Phase 2 mobile automation driver (Shizuku / ADB / Accessibility)
 * with hard read-only guardrails, timeouts, and per-channel failure isolation.
 */
export function createGuardedProber(driver, { maxTotalMs = 60_000, maxPerChannelMs = 20_000 } = {}) {
  if (!driver || typeof driver.probeChannel !== 'function') {
    return createNoopProber()
  }

  return {
    name: driver.name || 'custom-driver',
    available: true,
    async probe({ item, shop = '', channels = ['meituan', 'eleme_taobao', 'jd'], signal, timeoutMs } = {}) {
      const totalBudget = Math.min(
        maxTotalMs,
        typeof timeoutMs === 'number' && Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : maxTotalMs,
      )
      const totalSignal = signal
        ? AbortSignal.any([signal, AbortSignal.timeout(totalBudget)])
        : AbortSignal.timeout(totalBudget)

      const quotes = []
      const issues = []

      for (const channel of channels) {
        if (totalSignal.aborted) {
          issues.push({ channel, code: 'TIMEOUT', message: '总查价超时或已取消，剩余渠道请截图补全。' })
          continue
        }
        const perChannelSignal = AbortSignal.any([totalSignal, AbortSignal.timeout(maxPerChannelMs)])
        try {
          const res = await driver.probeChannel({
            item,
            shop,
            channel,
            signal: perChannelSignal,
            assertSafeAction(actionLabel) {
              if (isForbiddenUiActionText(actionLabel)) {
                const err = new Error(`拦截危险动作「${actionLabel}」：Phase 2 严格禁止下单或支付。`)
                err.code = 'FORBIDDEN_ACTION'
                throw err
              }
            },
          })
          if (Array.isArray(res?.quotes)) quotes.push(...res.quotes)
          if (res?.issue) issues.push({ channel, ...res.issue })
        } catch (error) {
          const code =
            error?.code === 'CAPTCHA_REQUIRED' ||
            error?.code === 'LOGIN_REQUIRED' ||
            error?.code === 'UI_CHANGED' ||
            error?.code === 'FORBIDDEN_ACTION'
              ? error.code
              : perChannelSignal.aborted
                ? 'TIMEOUT'
                : 'PROBE_FAILED'
          issues.push({
            channel,
            code,
            message: error?.message || '自动查价失败，请截图补全该渠道。',
          })
        }
      }

      return {
        status: quotes.length > 0 ? (issues.length > 0 ? 'partial' : 'ok') : 'fallback',
        fallback: issues.length > 0 ? 'screenshot' : 'none',
        quotes,
        issues,
      }
    },
  }
}
