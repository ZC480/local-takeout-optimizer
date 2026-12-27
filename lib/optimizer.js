import { formatChannelLabel, planItemChannels } from './brands.js'
import { filterCouponsData, normalizeCouponPlatformFilter } from './coupons.js'
import { centsToYuanString, getDailyPaymentReminders, matchActivePaymentPerks, yuanToCents } from './rules.js'

const VALID_CHANNELS = new Set(['meituan', 'eleme_taobao', 'jd', 'douyin', 'miniapp'])
const VALID_COUPON_KINDS = new Set(['store', 'platform', 'delivery', 'points', 'payment'])
const VALID_THRESHOLD_BASES = new Set(['items', 'items_and_packing', 'gross', 'after_store', 'before_payment'])
const COUPON_KIND_LABELS = Object.freeze({
  store: '店铺满减/券',
  platform: '平台/会员红包',
  delivery: '配送费券',
  points: '积分/金币抵扣',
  payment: '支付立减',
})
const MAX_CANDIDATE_COUPONS = 16
const MAX_STACK_EVALUATIONS = 8192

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

function defaultThresholdBasisForKind(kind) {
  if (kind === 'store') return 'items_and_packing'
  if (kind === 'payment') return 'before_payment'
  return 'after_store'
}

export function normalizeCandidateCoupon(raw, idx = 0) {
  if (!raw || typeof raw !== 'object') return null
  const name = cleanShort(raw.name, 40)
  if (!name) return null
  const kind = VALID_COUPON_KINDS.has(raw.kind) ? raw.kind : 'platform'
  const discountCents = toSafeNonNegCents(raw.discountYuan)
  const discountRate =
    typeof raw.discountRate === 'number' && Number.isFinite(raw.discountRate) && raw.discountRate > 0 && raw.discountRate < 1
      ? raw.discountRate
      : null
  if (discountCents <= 0 && discountRate === null) return null

  const maxDiscountCents = toOptionalNonNegCents(raw.maxDiscountYuan)
  const minSpendCents = toSafeNonNegCents(raw.minSpendYuan)
  const thresholdBasis = VALID_THRESHOLD_BASES.has(raw.thresholdBasis)
    ? raw.thresholdBasis
    : defaultThresholdBasisForKind(kind)
  const stackable = raw.stackable !== false
  const rawGroup = typeof raw.exclusiveGroup === 'string' ? raw.exclusiveGroup.trim().slice(0, 40) : ''
  const exclusiveGroup = rawGroup || (kind === 'payment' ? '__payment__' : null)

  return {
    id: `c${idx}`,
    name,
    kind,
    discountCents,
    discountRate,
    maxDiscountCents,
    minSpendCents,
    thresholdBasis,
    stackable,
    exclusiveGroup,
    fromProfilePerk: raw.fromProfilePerk === true,
  }
}

function basisAmountFor(basis, state) {
  switch (basis) {
    case 'items':
      return state.itemsTotalCents
    case 'items_and_packing':
      return state.itemsAndPackingCents
    case 'gross':
      return state.grossCents
    case 'after_store':
      return state.afterStoreCents
    case 'before_payment':
      return state.beforePaymentCents
    default:
      return state.afterStoreCents
  }
}

function computeSingleCouponDiscount(coupon, basisCents) {
  if (coupon.discountRate !== null) {
    let off = Math.round(basisCents * (1 - coupon.discountRate))
    if (coupon.maxDiscountCents !== null) off = Math.min(off, coupon.maxDiscountCents)
    if (coupon.discountCents > 0) off = Math.min(off, coupon.discountCents)
    return Math.max(0, off)
  }
  return coupon.discountCents
}

function evaluateCouponSubset(subset, { itemsTotalCents, packingFeeCents, deliveryFeeCents }) {
  const itemsAndPackingCents = itemsTotalCents + packingFeeCents
  const grossCents = itemsAndPackingCents + deliveryFeeCents
  const state = {
    itemsTotalCents,
    itemsAndPackingCents,
    grossCents,
    afterStoreCents: itemsAndPackingCents,
    beforePaymentCents: grossCents,
  }

  const byKind = { store: [], platform: [], delivery: [], points: [], payment: [] }
  for (const c of subset) byKind[c.kind].push(c)

  const appliedDetails = []

  // Layer 1: store discounts (capped at items + packing)
  let rawStoreSum = 0
  for (const c of byKind.store) {
    const basis = basisAmountFor(c.thresholdBasis, state)
    if (basis < c.minSpendCents) return null
    const off = computeSingleCouponDiscount(c, basis)
    rawStoreSum += off
    appliedDetails.push({ coupon: c, effectiveDiscountCents: off })
  }
  const storeDiscountCents = Math.min(itemsAndPackingCents, rawStoreSum)
  state.afterStoreCents = Math.max(0, itemsAndPackingCents - storeDiscountCents)

  // Layer 2: platform / membership redpackets (cannot make food+delivery negative)
  let rawPlatformSum = 0
  for (const c of byKind.platform) {
    const basis = basisAmountFor(c.thresholdBasis, state)
    if (basis < c.minSpendCents) return null
    const off = computeSingleCouponDiscount(c, basis)
    rawPlatformSum += off
    appliedDetails.push({ coupon: c, effectiveDiscountCents: off })
  }
  const platformDiscountCents = Math.min(state.afterStoreCents + deliveryFeeCents, rawPlatformSum)

  // Layer 3: delivery fee coupons (strictly capped at deliveryFeeCents)
  let rawDeliverySum = 0
  for (const c of byKind.delivery) {
    const basis = basisAmountFor(c.thresholdBasis, state)
    if (basis < c.minSpendCents) return null
    const off = Math.min(deliveryFeeCents, computeSingleCouponDiscount(c, basis))
    rawDeliverySum += off
    appliedDetails.push({ coupon: c, effectiveDiscountCents: off })
  }
  const deliveryDiscountCents = Math.min(deliveryFeeCents, rawDeliverySum)
  const remainingDeliveryCents = deliveryFeeCents - deliveryDiscountCents

  // Layer 4: points / coins deduction
  const remainingBeforePoints = Math.max(0, state.afterStoreCents + remainingDeliveryCents - platformDiscountCents)
  let rawPointsSum = 0
  for (const c of byKind.points) {
    const basis = basisAmountFor(c.thresholdBasis, state)
    if (basis < c.minSpendCents) return null
    const off = computeSingleCouponDiscount(c, basis)
    rawPointsSum += off
    appliedDetails.push({ coupon: c, effectiveDiscountCents: off })
  }
  const pointsDiscountCents = Math.min(remainingBeforePoints, rawPointsSum)

  // Layer 5: payment perks (evaluated against remaining amount right before paying)
  state.beforePaymentCents = Math.max(0, remainingBeforePoints - pointsDiscountCents)
  let rawPaymentSum = 0
  for (const c of byKind.payment) {
    const basis = basisAmountFor(c.thresholdBasis, state)
    if (basis < c.minSpendCents) return null
    const off = computeSingleCouponDiscount(c, basis)
    rawPaymentSum += off
    appliedDetails.push({ coupon: c, effectiveDiscountCents: off })
  }
  const paymentDiscountCents = Math.min(state.beforePaymentCents, rawPaymentSum)
  const finalPayCents = Math.max(0, state.beforePaymentCents - paymentDiscountCents)
  const totalDiscountCents = Math.max(0, grossCents - finalPayCents)

  return {
    selected: appliedDetails.map((d) => ({
      name: d.coupon.name,
      kind: d.coupon.kind,
      kindLabel: COUPON_KIND_LABELS[d.coupon.kind] ?? d.coupon.kind,
      discountCents: d.effectiveDiscountCents,
      fromProfilePerk: d.coupon.fromProfilePerk,
      id: d.coupon.id,
    })),
    storeDiscountCents,
    platformDiscountCents,
    deliveryDiscountCents,
    pointsDiscountCents,
    paymentDiscountCents,
    beforePaymentCents: state.beforePaymentCents,
    finalPayCents,
    totalDiscountCents,
    couponCount: subset.length,
  }
}

function isBetterStack(candidate, currentBest) {
  if (!currentBest) return true
  if (candidate.finalPayCents !== currentBest.finalPayCents) {
    return candidate.finalPayCents < currentBest.finalPayCents
  }
  // Same final price: prefer fewer coupons so user doesn't waste an extra voucher
  if (candidate.couponCount !== currentBest.couponCount) {
    return candidate.couponCount < currentBest.couponCount
  }
  return candidate.totalDiscountCents > currentBest.totalDiscountCents
}

function evaluateGreedyBaseline(coupons, baseAmounts) {
  // Naive greedy: pick single largest-face-value stackable coupon per layer/group in order
  const order = ['store', 'platform', 'delivery', 'points', 'payment']
  const chosen = []
  const usedGroups = new Set()

  for (const kind of order) {
    const pool = coupons
      .filter((c) => c.stackable && c.kind === kind)
      .sort((a, b) => b.discountCents - a.discountCents)
    for (const c of pool) {
      if (c.exclusiveGroup && usedGroups.has(c.exclusiveGroup)) continue
      const trial = evaluateCouponSubset([...chosen, c], baseAmounts)
      if (!trial) continue
      const current = evaluateCouponSubset(chosen, baseAmounts)
      if (!current || trial.finalPayCents < current.finalPayCents) {
        chosen.push(c)
        if (c.exclusiveGroup) usedGroups.add(c.exclusiveGroup)
      }
    }
  }

  let best = evaluateCouponSubset(chosen, baseAmounts)
  for (const c of coupons.filter((x) => !x.stackable)) {
    const solo = evaluateCouponSubset([c], baseAmounts)
    if (solo && isBetterStack(solo, best)) best = solo
  }
  return best
}

/**
 * Deterministic multi-coupon stacking solver.
 * Handles exclusivity groups, non-stackable vouchers, delivery-fee caps, and
 * cross-layer threshold tradeoffs (e.g. picking a smaller platform redpacket
 * to keep post-coupon payable >= bank card minSpend).
 */
export function solveCouponStack({
  itemsTotalCents = 0,
  packingFeeCents = 0,
  deliveryFeeCents = 0,
  candidateCoupons = [],
} = {}) {
  const baseAmounts = { itemsTotalCents, packingFeeCents, deliveryFeeCents }
  const normalized = (Array.isArray(candidateCoupons) ? candidateCoupons : [])
    .map((c, idx) => normalizeCandidateCoupon(c, idx))
    .filter(Boolean)
    .slice(0, MAX_CANDIDATE_COUPONS)

  const emptyResult = evaluateCouponSubset([], baseAmounts)
  if (normalized.length === 0) {
    return {
      ...emptyResult,
      rejected: [],
      tradeoffNote: '',
      combinationsEvaluated: 1,
      truncatedSearch: false,
    }
  }

  let best = emptyResult
  let evaluated = 1
  let truncatedSearch = false

  // 1. Evaluate standalone non-stackable coupons
  const nonStackables = normalized.filter((c) => !c.stackable)
  for (const c of nonStackables) {
    evaluated += 1
    const res = evaluateCouponSubset([c], baseAmounts)
    if (res && isBetterStack(res, best)) best = res
  }

  // 2. Partition stackable coupons into exclusive-group choice slots
  const stackables = normalized.filter((c) => c.stackable)
  const grouped = new Map()
  const slots = []
  for (const c of stackables) {
    if (c.exclusiveGroup) {
      if (!grouped.has(c.exclusiveGroup)) grouped.set(c.exclusiveGroup, [])
      grouped.get(c.exclusiveGroup).push(c)
    } else {
      slots.push([null, c])
    }
  }
  for (const members of grouped.values()) {
    // Put larger discounts earlier so even if search cap hits, high-value combos run first
    members.sort((a, b) => b.discountCents - a.discountCents)
    slots.push([null, ...members])
  }

  const chosen = []
  function dfs(slotIdx) {
    if (evaluated >= MAX_STACK_EVALUATIONS) {
      truncatedSearch = true
      return
    }
    if (slotIdx >= slots.length) {
      if (chosen.length === 0) return
      evaluated += 1
      const res = evaluateCouponSubset(chosen, baseAmounts)
      if (res && isBetterStack(res, best)) best = res
      return
    }
    for (const option of slots[slotIdx]) {
      if (option !== null) chosen.push(option)
      dfs(slotIdx + 1)
      if (option !== null) chosen.pop()
      if (truncatedSearch) return
    }
  }
  dfs(0)

  const selectedIds = new Set(best.selected.map((s) => s.id))
  const rejected = normalized
    .filter((c) => !selectedIds.has(c.id))
    .map((c) => ({
      name: c.name,
      kind: c.kind,
      kindLabel: COUPON_KIND_LABELS[c.kind] ?? c.kind,
      discountCents: c.discountCents,
    }))

  // Detect counter-intuitive tradeoff win over naive greedy selection
  let tradeoffNote = ''
  const greedy = evaluateGreedyBaseline(normalized, baseAmounts)
  if (greedy && best.finalPayCents < greedy.finalPayCents) {
    const extraSaved = greedy.finalPayCents - best.finalPayCents
    const greedyNames = greedy.selected.map((s) => s.name)
    const bestNames = best.selected.map((s) => s.name)
    const dropped = greedyNames.filter((n) => !bestNames.includes(n))
    const pickedStr = bestNames.join(' + ') || '不使用券'
    const droppedStr = dropped.length > 0 ? `放弃「${dropped.join('、')}」，改用` : '采用'
    tradeoffNote = `反直觉最优叠加：${droppedStr}「${pickedStr}」比直觉选最大面额券反而多省 ${centsToYuanString(extraSaved)}`
  }

  return {
    ...best,
    rejected,
    tradeoffNote,
    combinationsEvaluated: evaluated,
    truncatedSearch,
  }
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
  let storeDiscountCents = toSafeNonNegCents(raw.storeDiscountYuan)
  let platformCouponCents = toSafeNonNegCents(raw.platformCouponYuan)
  let deliveryDiscountCents = Math.min(deliveryFeeCents, toSafeNonNegCents(raw.deliveryDiscountYuan))
  let pointsDiscountCents = toSafeNonNegCents(raw.pointsDiscountYuan)
  let paymentDiscountCents = toSafeNonNegCents(raw.paymentDiscountYuan)
  const finalQuotedCents = toOptionalNonNegCents(raw.finalQuotedYuan)

  const notes = []
  let appliedAutoPerk = null
  let couponStack = null
  let computedCents
  let basePayCents
  let effectivePayCents
  let quoteDiscrepancyCents = 0

  const hasCandidateCoupons = Array.isArray(raw.candidateCoupons) && raw.candidateCoupons.length > 0

  if (hasCandidateCoupons) {
    // Combine explicit candidateCoupons with active today profile payment perks (so cross-layer tradeoffs work!)
    const combinedCandidates = [...raw.candidateCoupons]
    if (applyProfilePerks) {
      const existingNames = new Set(
        combinedCandidates
          .filter((c) => c && typeof c.name === 'string')
          .map((c) => c.name.trim().toLowerCase()),
      )
      const allPerks = [...(profile?.paymentPerks ?? []), ...(customPaymentPerks ?? [])]
      const todayPerks = getDailyPaymentReminders(allPerks, now).filter(
        (p) => p.channel === 'all' || p.channel === channel,
      )
      for (const perk of todayPerks) {
        if (existingNames.has(perk.name.toLowerCase())) continue
        combinedCandidates.push({
          name: perk.name,
          kind: 'payment',
          discountYuan: perk.discount,
          minSpendYuan: perk.minSpend,
          thresholdBasis: 'before_payment',
          stackable: true,
          exclusiveGroup: '__payment__',
          fromProfilePerk: true,
        })
      }
    }

    couponStack = solveCouponStack({
      itemsTotalCents,
      packingFeeCents,
      deliveryFeeCents,
      candidateCoupons: combinedCandidates,
    })

    storeDiscountCents = couponStack.storeDiscountCents
    platformCouponCents = couponStack.platformDiscountCents
    deliveryDiscountCents = couponStack.deliveryDiscountCents
    pointsDiscountCents = couponStack.pointsDiscountCents
    paymentDiscountCents = couponStack.paymentDiscountCents
    computedCents = couponStack.finalPayCents
    basePayCents = couponStack.beforePaymentCents
    effectivePayCents = couponStack.finalPayCents

    const autoPerkSelected = couponStack.selected.find((s) => s.fromProfilePerk)
    if (autoPerkSelected) {
      appliedAutoPerk = {
        name: autoPerkSelected.name,
        discountCents: autoPerkSelected.discountCents,
      }
    }
    if (couponStack.selected.length > 0) {
      const stackNames = couponStack.selected.map((s) => `${s.name}(-${centsToYuanString(s.discountCents)})`).join(' + ')
      notes.push(`最优叠券组合：${stackNames}`)
    }
    if (couponStack.tradeoffNote) {
      notes.push(couponStack.tradeoffNote)
    }
  } else {
    computedCents = Math.max(
      0,
      itemsTotalCents +
        packingFeeCents +
        deliveryFeeCents -
        storeDiscountCents -
        platformCouponCents -
        deliveryDiscountCents -
        pointsDiscountCents -
        paymentDiscountCents,
    )

    basePayCents = computedCents
    if (finalQuotedCents !== null) {
      basePayCents = finalQuotedCents
      const diff = finalQuotedCents - computedCents
      if (itemsTotalCents > 0 && Math.abs(diff) > 10) {
        quoteDiscrepancyCents = diff
        notes.push(`结算页实付与明细合计存在差额 ${centsToYuanString(diff)}，已按结算页实付为准`)
      }
    }

    effectivePayCents = basePayCents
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

  const explicitUsed = Array.isArray(raw.usedCoupons)
    ? raw.usedCoupons.filter((s) => typeof s === 'string' && s.trim()).map((s) => cleanShort(s, 40))
    : []
  const stackUsed = couponStack ? couponStack.selected.map((s) => s.name) : []
  const usedCoupons = [...new Set([...explicitUsed, ...stackUsed])]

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
    deliveryDiscountCents,
    pointsDiscountCents,
    paymentDiscountCents,
    computedCents,
    finalQuotedCents,
    basePayCents,
    effectivePayCents,
    quoteDiscrepancyCents,
    appliedAutoPerk,
    couponStack,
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
    const extraDiscounts = []
    if (q.deliveryDiscountCents > 0) extraDiscounts.push(`- 配送券 ${centsToYuanString(q.deliveryDiscountCents)}`)
    if (q.pointsDiscountCents > 0) extraDiscounts.push(`- 积分 ${centsToYuanString(q.pointsDiscountCents)}`)
    if (q.paymentDiscountCents > 0) extraDiscounts.push(`- 支付立减 ${centsToYuanString(q.paymentDiscountCents)}`)
    const extraStr = extraDiscounts.length > 0 ? ` ${extraDiscounts.join(' ')}` : ''
    const perkTag = q.appliedAutoPerk && q.paymentDiscountCents === 0 ? `，含「${q.appliedAutoPerk.name}」` : ''
    const etaTag = q.etaMinutes ? `，约 ${q.etaMinutes} 分钟` : ''
    const pickupTag = q.requiresPickup ? '，需到店自取' : ''
    lines.push(
      `${idx + 1}. ${q.channelLabel}：实付 ${centsToYuanString(q.effectivePayCents)}（商品 ${centsToYuanString(q.itemsTotalCents)} + 打包 ${centsToYuanString(q.packingFeeCents)} + 配送 ${centsToYuanString(q.deliveryFeeCents)} - 店铺满减 ${centsToYuanString(q.storeDiscountCents)} - 平台券 ${centsToYuanString(q.platformCouponCents)}${extraStr}${perkTag}${etaTag}${pickupTag}）`,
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

    if (best.couponStack?.selected?.length > 0) {
      const stackText = best.couponStack.selected
        .map((s) => `${s.name}(-${centsToYuanString(s.discountCents)})`)
        .join(' + ')
      children.push({
        type: 'callout',
        tone: 'good',
        text: `最优叠券：${stackText}`.slice(0, 140),
      })
    }

    if (result.bestWithAddon?.addonAdvice?.recommended) {
      children.push({
        type: 'callout',
        tone: 'info',
        text: `凑单优化：${result.bestWithAddon.channelLabel} ${result.bestWithAddon.addonAdvice.summary}`.slice(0, 140),
      })
    }

    const totalSavedFor = (q) =>
      q.storeDiscountCents +
      q.platformCouponCents +
      (q.deliveryDiscountCents ?? 0) +
      (q.pointsDiscountCents ?? 0) +
      q.paymentDiscountCents +
      (q.paymentDiscountCents === 0 ? (q.appliedAutoPerk?.discountCents ?? 0) : 0)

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
            ['已减', centsToYuanString(totalSavedFor(q))],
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
          ['优惠合计', centsToYuanString(totalSavedFor(q))],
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
