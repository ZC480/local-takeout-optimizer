import { formatChannelLabel, planItemChannels } from './brands.js'
import { filterCouponsData, normalizeCouponPlatformFilter } from './coupons.js'
import { centsToYuanString, matchActivePaymentPerks, yuanToCents } from './rules.js'

const VALID_CHANNELS = new Set(['meituan', 'eleme_taobao', 'jd', 'douyin', 'miniapp'])

function toSafeNonNegCents(val) {
  if (typeof val !== 'number' || !Number.isFinite(val) || val < 0) return 0
  return yuanToCents(val)
}

function toOptionalNonNegCents(val) {
  if (typeof val !== 'number' || !Number.isFinite(val) || val < 0) return null
  return yuanToCents(val)
}

function cleanShort(val, max = 60) {
  if (typeof val !== 'string') return ''
  return val.replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max)
}

function normalizeNextThreshold(raw) {
  if (!raw || typeof raw !== 'object') return null
  const minSpendCents = toSafeNonNegCents(raw.minSpendYuan)
  const currentQualifiedCents = toSafeNonNegCents(raw.currentQualifiedYuan)
  const currentDiscountCents = toSafeNonNegCents(raw.currentDiscountYuan)
  const nextDiscountCents = toSafeNonNegCents(raw.nextDiscountYuan)
  if (minSpendCents <= 0 || nextDiscountCents <= currentDiscountCents) return null
  return {
    minSpendCents,
    currentQualifiedCents,
    currentDiscountCents,
    nextDiscountCents,
  }
}

export function computeAddonAdvice(nextThreshold, { baseEffectivePayCents, maxAddonBudgetCents = 500, allowAddon = true } = {}) {
  if (!allowAddon || !nextThreshold) return null
  const gapCents = nextThreshold.minSpendCents - nextThreshold.currentQualifiedCents
  const extraDiscountCents = nextThreshold.nextDiscountCents - nextThreshold.currentDiscountCents

  if (gapCents <= 0) return null
  if (extraDiscountCents <= gapCents) {
    return {
      recommended: false,
      gapCents,
      extraDiscountCents,
      reason: `还差 ${centsToYuanString(gapCents)} 达下一档满减，但仅多减 ${centsToYuanString(extraDiscountCents)}，不值得凑单`,
    }
  }
  if (gapCents > maxAddonBudgetCents) {
    return {
      recommended: false,
      gapCents,
      extraDiscountCents,
      reason: `还差 ${centsToYuanString(gapCents)} 达下一档满减，超过你设置的凑单上限 ${centsToYuanString(maxAddonBudgetCents)}`,
    }
  }

  const maxWorthwhileAddonCents = Math.min(extraDiscountCents - 1, maxAddonBudgetCents)
  const maxNetSavingCents = extraDiscountCents - gapCents
  const bestPossiblePayCents = Math.max(0, baseEffectivePayCents - maxNetSavingCents)

  return {
    recommended: true,
    gapCents,
    extraDiscountCents,
    maxWorthwhileAddonCents,
    maxNetSavingCents,
    bestPossiblePayCents,
    summary: `差 ${centsToYuanString(gapCents)} 享满 ${centsToYuanString(nextThreshold.minSpendCents)} 减 ${centsToYuanString(nextThreshold.nextDiscountCents)}（多减 ${centsToYuanString(extraDiscountCents)}）；凑 ${centsToYuanString(gapCents)}~${centsToYuanString(maxWorthwhileAddonCents)} 小食最高可再净省 ${centsToYuanString(maxNetSavingCents)}（预计实付 ${centsToYuanString(bestPossiblePayCents)}）`,
  }
}

function detectMissedOpportunitiesForQuote(quote, { profile, couponsData }) {
  const missed = []
  const usedJoined = (quote.usedCoupons ?? []).join(' ').toLowerCase()
  const memberships = profile?.memberships ?? {}

  if (quote.channel === 'meituan' && quote.subChannel !== 'pinhaofan') {
    if (memberships.meituanShenhuiyuan && !/(神会员|膨胀)/.test(usedJoined)) {
      missed.push('已配置美团神会员，但未见使用记录——建议先膨胀神会员券再核对实付价')
    }
  }
  if (quote.channel === 'eleme_taobao') {
    if (memberships.elemeChihuoka && !/(吃货卡|超级吃货)/.test(usedJoined)) {
      missed.push('已配置饿了么吃货卡，建议核对是否可叠加吃货卡/叠红包')
    }
  }
  if (quote.channel === 'jd') {
    if (memberships.jdPlus && !/(plus|免运)/i.test(usedJoined)) {
      missed.push('已配置京东 Plus，建议核对免运费券或 Plus 外卖补贴')
    }
  }

  const couponPlatform = normalizeCouponPlatformFilter(quote.channel)
  if (couponsData && couponPlatform !== 'none' && quote.platformCouponCents === 0) {
    const available = filterCouponsData(couponsData, couponPlatform)
    if (available.coupons.length > 0) {
      missed.push(`通用券池当前有 ${available.coupons.length} 条${formatChannelLabel(quote.channel)}隐藏口令，领完可能再减`)
    }
  }

  return missed
}

export function evaluateQuote(raw, {
  profile = {},
  customPaymentPerks = [],
  couponsData = null,
  applyProfilePerks = true,
  now = new Date(),
} = {}) {
  if (!raw || typeof raw !== 'object') return null
  const channel = typeof raw.channel === 'string' ? raw.channel.trim() : ''
  if (!VALID_CHANNELS.has(channel)) return null

  const subChannel =
    typeof raw.subChannel === 'string' && raw.subChannel.trim()
      ? raw.subChannel.trim()
      : channel === 'douyin'
        ? 'suixintuan'
        : 'delivery'

  const requiresPickup =
    typeof raw.requiresPickup === 'boolean'
      ? raw.requiresPickup
      : subChannel === 'pickup' || subChannel === 'tuangou'

  const itemsTotalCents = toSafeNonNegCents(raw.itemsTotalYuan)
  const packingFeeCents = toSafeNonNegCents(raw.packingFeeYuan)
  const deliveryFeeCents = toSafeNonNegCents(raw.deliveryFeeYuan)
  const storeDiscountCents = toSafeNonNegCents(raw.storeDiscountYuan)
  const platformCouponCents = toSafeNonNegCents(raw.platformCouponYuan)
  const paymentDiscountCents = toSafeNonNegCents(raw.paymentDiscountYuan)
  const finalQuotedCents = toOptionalNonNegCents(raw.finalQuotedYuan)

  const computedCents = Math.max(
    0,
    itemsTotalCents + packingFeeCents + deliveryFeeCents - storeDiscountCents - platformCouponCents - paymentDiscountCents,
  )

  let basePayCents = computedCents
  let quoteDiscrepancyCents = 0
  const notes = []

  if (finalQuotedCents !== null) {
    basePayCents = finalQuotedCents
    const diff = finalQuotedCents - computedCents
    if (itemsTotalCents > 0 && Math.abs(diff) > 10) {
      quoteDiscrepancyCents = diff
      notes.push(`结算页实付与明细合计存在差额 ${centsToYuanString(diff)}，已按结算页实付为准`)
    }
  }

  let appliedAutoPerk = null
  let effectivePayCents = basePayCents
  if (applyProfilePerks && paymentDiscountCents === 0) {
    const allPerks = [...(profile?.paymentPerks ?? []), ...(customPaymentPerks ?? [])]
    const matchedPerks = matchActivePaymentPerks(allPerks, {
      channel,
      spendCents: basePayCents,
      now,
    })
    if (matchedPerks.length > 0) {
      const bestPerk = matchedPerks[0]
      appliedAutoPerk = {
        name: bestPerk.name,
        discountCents: bestPerk.discountCents,
      }
      effectivePayCents = Math.max(0, basePayCents - bestPerk.discountCents)
      notes.push(`可叠加今日支付优惠「${bestPerk.name}」再减 ${centsToYuanString(bestPerk.discountCents)}`)
    }
  }

  const nextThreshold = normalizeNextThreshold(raw.nextThreshold)
  const allowAddon = profile?.preferences?.allowAddonForThreshold !== false
  const maxAddonBudgetCents = yuanToCents(
    typeof profile?.preferences?.maxAddonBudget === 'number' ? profile.preferences.maxAddonBudget : 5,
  )
  const addonAdvice = computeAddonAdvice(nextThreshold, {
    baseEffectivePayCents: effectivePayCents,
    maxAddonBudgetCents,
    allowAddon,
  })

  const usedCoupons = Array.isArray(raw.usedCoupons)
    ? raw.usedCoupons.filter((s) => typeof s === 'string' && s.trim()).map((s) => cleanShort(s, 40))
    : []

  const evaluated = {
    channel,
    subChannel,
    channelLabel: formatChannelLabel(channel, subChannel),
    shopName: cleanShort(raw.shopName, 50),
    itemSummary: cleanShort(raw.itemSummary, 80),
    requiresPickup,
    itemsTotalCents,
    packingFeeCents,
    deliveryFeeCents,
    storeDiscountCents,
    platformCouponCents,
    paymentDiscountCents,
    computedCents,
    finalQuotedCents,
    basePayCents,
    effectivePayCents,
    quoteDiscrepancyCents,
    appliedAutoPerk,
    addonAdvice,
    etaMinutes:
      typeof raw.etaMinutes === 'number' && Number.isFinite(raw.etaMinutes) && raw.etaMinutes > 0
        ? Math.round(raw.etaMinutes)
        : null,
    usedCoupons,
    source: cleanShort(raw.source || 'manual', 24),
    notes,
    missedOpportunities: [],
  }

  evaluated.missedOpportunities = detectMissedOpportunitiesForQuote(evaluated, {
    profile,
    couponsData,
  })

  return evaluated
}

function compareEvaluatedQuotes(a, b) {
  if (a.effectivePayCents !== b.effectivePayCents) {
    return a.effectivePayCents - b.effectivePayCents
  }
  const aAddon = a.addonAdvice?.recommended ? a.addonAdvice.bestPossiblePayCents : a.effectivePayCents
  const bAddon = b.addonAdvice?.recommended ? b.addonAdvice.bestPossiblePayCents : b.effectivePayCents
  if (aAddon !== bAddon) return aAddon - bAddon
  const aEta = a.etaMinutes ?? 999
  const bEta = b.etaMinutes ?? 999
  return aEta - bEta
}

export function optimizeTakeoutOrder({
  item,
  shop = '',
  quotes = [],
  profile = {},
  customRules = {},
  couponsData = null,
  applyProfilePerks = true,
  now = new Date(),
} = {}) {
  const cleanItem = cleanShort(item, 80) || '外卖商品'
  const cleanShop = cleanShort(shop, 60)
  const evaluatedAll = (Array.isArray(quotes) ? quotes : [])
    .map((q) =>
      evaluateQuote(q, {
        profile,
        customPaymentPerks: customRules?.paymentPerks ?? [],
        couponsData,
        applyProfilePerks,
        now,
      }),
    )
    .filter(Boolean)

  if (evaluatedAll.length === 0) {
    const err = new Error('未收到有效的平台报价数据，至少需要提供 1 条包含合法 channel 的报价。')
    err.code = 'NO_VALID_QUOTES'
    throw err
  }

  const allowPickup = profile?.preferences?.allowPickup === true
  const deliveryQuotes = evaluatedAll.filter((q) => !q.requiresPickup)
  const pickupQuotes = evaluatedAll.filter((q) => q.requiresPickup)

  let ranked
  let pickupReference = []
  if (allowPickup || deliveryQuotes.length === 0) {
    ranked = [...evaluatedAll].sort(compareEvaluatedQuotes)
  } else {
    ranked = [...deliveryQuotes].sort(compareEvaluatedQuotes)
    pickupReference = [...pickupQuotes].sort(compareEvaluatedQuotes)
  }

  const best = ranked[0]
  const highest = ranked[ranked.length - 1]
  const savingVsHighestCents = Math.max(0, highest.effectivePayCents - best.effectivePayCents)

  // Best option if addon-for-threshold is considered across ranked options
  let bestWithAddon = null
  for (const q of ranked) {
    if (!q.addonAdvice?.recommended) continue
    if (
      !bestWithAddon ||
      q.addonAdvice.bestPossiblePayCents < bestWithAddon.addonAdvice.bestPossiblePayCents
    ) {
      bestWithAddon = q
    }
  }
  if (bestWithAddon && bestWithAddon.addonAdvice.bestPossiblePayCents >= best.effectivePayCents) {
    // Only highlight addon winner if it actually beats or ties the non-addon winner meaningfully
    if (bestWithAddon !== best) bestWithAddon = null
  }

  // Channel blind spot check against brand / local plan
  const plan = planItemChannels({
    item: cleanItem,
    shop: cleanShop,
    customBrands: customRules?.brands ?? [],
    profile,
    now,
  })
  const coveredChannels = new Set(evaluatedAll.map((q) => q.channel))
  const blindSpots = []
  for (const rec of plan.recommendedChannels) {
    if (!allowPickup && (rec.subChannel === 'pickup' || rec.subChannel === 'tuangou')) continue
    if (!coveredChannels.has(rec.channel)) {
      blindSpots.push(`尚未核查「${rec.label}」：${rec.reason}`)
    }
  }

  const evaluatedAt = now.getTime()
  const savingPart = savingVsHighestCents > 0 ? ` · 省${centsToYuanString(savingVsHighestCents)}` : ''
  const stripSummary = `最优 ${best.channelLabel} ${centsToYuanString(best.effectivePayCents)}${savingPart}`

  return {
    item: cleanItem,
    shop: cleanShop,
    kind: plan.kind,
    brandName: plan.brand?.name ?? null,
    evaluatedAt,
    best,
    bestWithAddon,
    ranked,
    pickupReference,
    savingVsHighestCents,
    blindSpots: blindSpots.slice(0, 4),
    stripSummary,
    panelSummary: {
      item: cleanItem,
      evaluatedAt,
      bestChannel: best.channel,
      bestLabel: best.channelLabel,
      bestPriceText: centsToYuanString(best.effectivePayCents),
      savingText: savingVsHighestCents > 0 ? centsToYuanString(savingVsHighestCents) : '',
      stripSummary,
      topItems: ranked.slice(0, 3).map((q, i) => ({
        rank: i + 1,
        channel: q.channel,
        channelLabel: q.channelLabel,
        priceText: centsToYuanString(q.effectivePayCents),
        addonHint: q.addonAdvice?.recommended ? q.addonAdvice.summary : '',
        requiresPickup: q.requiresPickup,
      })),
    },
  }
}

export function formatOptimizationText(result) {
  const lines = []
  lines.push(`【${result.item} · 全网最优价分析】`)

  const best = result.best
  const savingText =
    result.savingVsHighestCents > 0
      ? `（比最高价渠道省 ${centsToYuanString(result.savingVsHighestCents)}）`
      : ''
  lines.push(
    `最优方案：${best.channelLabel}${best.shopName ? `（${best.shopName}）` : ''} → 实付 ${centsToYuanString(best.effectivePayCents)}${savingText}`,
  )
  if (best.requiresPickup) {
    lines.push('提示：当前最优项需到店自取/核销。')
  }

  if (result.bestWithAddon?.addonAdvice?.recommended) {
    const q = result.bestWithAddon
    lines.push(`凑单更省：${q.channelLabel} ${q.addonAdvice.summary}`)
  }

  lines.push('', '【各渠道实付对比】')
  result.ranked.forEach((q, idx) => {
    const perkTag = q.appliedAutoPerk ? `，含「${q.appliedAutoPerk.name}」` : ''
    const etaTag = q.etaMinutes ? `，约 ${q.etaMinutes} 分钟` : ''
    const pickupTag = q.requiresPickup ? '，需到店自取' : ''
    lines.push(
      `${idx + 1}. ${q.channelLabel}：实付 ${centsToYuanString(q.effectivePayCents)}（商品 ${centsToYuanString(q.itemsTotalCents)} + 打包 ${centsToYuanString(q.packingFeeCents)} + 配送 ${centsToYuanString(q.deliveryFeeCents)} - 店铺满减 ${centsToYuanString(q.storeDiscountCents)} - 平台券 ${centsToYuanString(q.platformCouponCents)}${perkTag}${etaTag}${pickupTag}）`,
    )
    if (q.addonAdvice?.recommended) {
      lines.push(`   凑单建议：${q.addonAdvice.summary}`)
    }
    for (const note of q.notes) lines.push(`   说明：${note}`)
    for (const m of q.missedOpportunities) lines.push(`   漏券提醒：${m}`)
  })

  if (result.pickupReference.length > 0) {
    lines.push('', '【到店自取 / 到店团购参考（因你默认偏好外卖配送未排入主榜）】')
    for (const q of result.pickupReference) {
      lines.push(`- ${q.channelLabel}：${centsToYuanString(q.effectivePayCents)}${q.shopName ? `（${q.shopName}）` : ''}`)
    }
  }

  if (result.blindSpots.length > 0) {
    lines.push('', '【尚未核查的高性价比渠道】')
    for (const b of result.blindSpots) lines.push(`- ${b}`)
  }

  lines.push('', '提醒：以上按你提供的实际结算数据精确计算，最终价格与库存以对应 App 结算页为准；不自动下单、不代付。')
  return lines.join('\n')
}

/**
 * Build a pure v1 dsh-go/view tool card for presentationMeta.
 * Strictly static (no data bindings, no actions/confirm), <= 8000 UTF-8 bytes, <= 40 nodes, depth <= 6.
 */
export function buildOptimizationToolCard(result) {
  try {
    if (!result || !result.best) return {}
    const best = result.best
    const children = [
      {
        type: 'metric',
        label: `最优 · ${best.channelLabel}`,
        value: centsToYuanString(best.effectivePayCents),
        tone: 'good',
        ...(result.savingVsHighestCents > 0
          ? { caption: `比最贵渠道省 ${centsToYuanString(result.savingVsHighestCents)}` }
          : {}),
      },
    ]

    if (result.bestWithAddon?.addonAdvice?.recommended) {
      children.push({
        type: 'callout',
        tone: 'info',
        text: `凑单优化：${result.bestWithAddon.channelLabel} ${result.bestWithAddon.addonAdvice.summary}`.slice(0, 140),
      })
    }

    const topQuotes = result.ranked.slice(0, 4)
    if (topQuotes.length >= 2) {
      children.push({
        type: 'compare',
        items: topQuotes.map((q, idx) => ({
          title: q.channelLabel.slice(0, 24),
          ...(idx === 0 ? { badge: '最低价' } : {}),
          rows: [
            ['实付', centsToYuanString(q.effectivePayCents)],
            ['配送+打包', centsToYuanString(q.deliveryFeeCents + q.packingFeeCents)],
            ['已减', centsToYuanString(q.storeDiscountCents + q.platformCouponCents + q.paymentDiscountCents + (q.appliedAutoPerk?.discountCents ?? 0))],
          ],
        })),
      })
    } else if (topQuotes.length === 1) {
      const q = topQuotes[0]
      children.push({
        type: 'keyValue',
        items: [
          ['商品小计', centsToYuanString(q.itemsTotalCents)],
          ['打包+配送', centsToYuanString(q.packingFeeCents + q.deliveryFeeCents)],
          ['优惠合计', centsToYuanString(q.storeDiscountCents + q.platformCouponCents + q.paymentDiscountCents + (q.appliedAutoPerk?.discountCents ?? 0))],
        ],
      })
    }

    if (result.blindSpots.length > 0) {
      children.push({
        type: 'text',
        text: `未核查：${result.blindSpots[0]}`.slice(0, 100),
        tone: 'muted',
      })
    }

    const view = {
      type: 'stack',
      title: `${result.item} · 比价结果`.slice(0, 60),
      children,
    }

    const serialized = JSON.stringify(view)
    if (Buffer.byteLength(serialized, 'utf8') >= 7800) {
      // Fallback ultra-compact card
      const compact = {
        type: 'stack',
        title: `${result.item} · 最优价`.slice(0, 60),
        children: [children[0]],
      }
      return { 'dsh-go/view': compact }
    }
    return { 'dsh-go/view': view }
  } catch {
    return {}
  }
}
