import assert from 'node:assert/strict'
import test from 'node:test'
import {
  buildOptimizationToolCard,
  computeAddonAdvice,
  formatOptimizationText,
  optimizeTakeoutOrder,
  solveCouponStack,
} from '../lib/optimizer.js'
import { createGuardedProber, createNoopProber, isForbiddenUiActionText } from '../lib/prober.js'

test('computeAddonAdvice calculates exact net saving in cents and rejects wasteful addons', () => {
  // Gap 2.00, extra discount 7.00 -> net saving up to 5.00
  const good = computeAddonAdvice(
    {
      minSpendCents: 3000,
      currentQualifiedCents: 2800,
      currentDiscountCents: 500,
      nextDiscountCents: 1200,
    },
    { baseEffectivePayCents: 2500, maxAddonBudgetCents: 500, allowAddon: true },
  )
  assert.equal(good.recommended, true)
  assert.equal(good.gapCents, 200)
  assert.equal(good.extraDiscountCents, 700)
  assert.equal(good.maxNetSavingCents, 500)
  assert.equal(good.bestPossiblePayCents, 2000)

  // Gap 6.00, extra discount 5.00 -> wasteful, must not recommend
  const bad = computeAddonAdvice(
    {
      minSpendCents: 3000,
      currentQualifiedCents: 2400,
      currentDiscountCents: 500,
      nextDiscountCents: 1000,
    },
    { baseEffectivePayCents: 2500, maxAddonBudgetCents: 1000, allowAddon: true },
  )
  assert.equal(bad.recommended, false)
})

test('optimizeTakeoutOrder ranks delivery options, isolates pickup-only Douyin tuangou, applies perks, and flags blind spots', () => {
  // 2026-12-23 Wednesday
  const wednesday = new Date(2026, 11, 23, 12, 0, 0)
  const profile = {
    memberships: { meituanShenhuiyuan: true, elemeChihuoka: false, jdPlus: false },
    paymentPerks: [{ name: '招行周三立减', weekday: 3, minSpend: 20, discount: 5, channel: 'all' }],
    preferences: { allowPinhaofan: true, allowPickup: false, allowAddonForThreshold: true, maxAddonBudget: 5 },
  }

  const couponsData = {
    coupons: [{ platform: 'meituan', title: '美团外卖节', code: 'MT-1', guideline: '', key: 'k1' }],
    links: [],
  }

  const res = optimizeTakeoutOrder({
    item: '麦当劳板烧鸡腿堡套餐',
    now: wednesday,
    profile,
    couponsData,
    quotes: [
      {
        channel: 'meituan',
        subChannel: 'delivery',
        shopName: '麦当劳(演示店)',
        itemsTotalYuan: 32.0,
        packingFeeYuan: 2.0,
        deliveryFeeYuan: 4.5,
        storeDiscountYuan: 5.0,
        platformCouponYuan: 0,
        usedCoupons: [],
      },
      {
        channel: 'eleme_taobao',
        subChannel: 'taobao_flash',
        itemsTotalYuan: 28.0,
        packingFeeYuan: 2.0,
        deliveryFeeYuan: 2.0,
        storeDiscountYuan: 5.0,
        platformCouponYuan: 2.0,
        nextThreshold: {
          minSpendYuan: 30.0,
          currentQualifiedYuan: 28.0,
          currentDiscountYuan: 5.0,
          nextDiscountYuan: 12.0,
        },
      },
      {
        channel: 'douyin',
        subChannel: 'tuangou', // Pickup / in-store only!
        itemsTotalYuan: 16.9,
      },
    ],
  })

  // Because allowPickup=false, Douyin tuangou must go to pickupReference, NOT rank #1 for delivery
  assert.equal(res.pickupReference.length, 1)
  assert.equal(res.pickupReference[0].channel, 'douyin')

  // Delivery ranking:
  // Taobao Flash: 28+2+2-5-2 = 25.00 - 5.00(Wed perk) = 20.00 (2000 cents)
  // Meituan: 32+2+4.5-5 = 33.50 - 5.00(Wed perk) = 28.50 (2850 cents)
  assert.equal(res.best.channel, 'eleme_taobao')
  assert.equal(res.best.effectivePayCents, 2000)
  assert.equal(res.savingVsHighestCents, 850)

  // Meituan quote should warn about missed Shenhuiyuan AND general coupon pool
  const mt = res.ranked.find((q) => q.channel === 'meituan')
  assert.ok(mt.missedOpportunities.some((m) => m.includes('神会员')))
  assert.ok(mt.missedOpportunities.some((m) => m.includes('隐藏口令')))

  // Blind spots should remind about miniapp since user ordered McDonald's
  assert.ok(res.blindSpots.some((b) => b.includes('小程序')))

  // Text & v1 tool card sanity
  const text = formatOptimizationText(res)
  assert.ok(text.includes('¥20.00'))
  assert.ok(text.includes('凑单'))

  const card = buildOptimizationToolCard(res)
  assert.ok('dsh-go/view' in card)
  const cardJson = JSON.stringify(card['dsh-go/view'])
  assert.ok(Buffer.byteLength(cardJson, 'utf8') < 8000)
  assert.ok(!cardJson.includes('"$":')) // Tool cards must have zero bindings
})

test('Phase 2 prober blocks payment/submit actions and isolates channel failures', async () => {
  assert.equal(isForbiddenUiActionText('提交订单'), true)
  assert.equal(isForbiddenUiActionText('去支付 ¥20'), true)
  assert.equal(isForbiddenUiActionText('搜索商品'), false)

  const noop = createNoopProber()
  const noopRes = await noop.probe({ item: '瑞幸' })
  assert.equal(noopRes.status, 'unavailable')
  assert.equal(noopRes.fallback, 'screenshot')

  const guarded = createGuardedProber({
    name: 'mock-driver',
    async probeChannel({ channel, assertSafeAction }) {
      if (channel === 'meituan') {
        assertSafeAction('立即支付') // Must throw FORBIDDEN_ACTION
      }
      if (channel === 'eleme_taobao') {
        const err = new Error('遇到滑块验证码')
        err.code = 'CAPTCHA_REQUIRED'
        throw err
      }
      return { quotes: [{ channel, itemsTotalYuan: 19.9 }] }
    },
  })

  const out = await guarded.probe({
    item: '瑞幸',
    channels: ['meituan', 'eleme_taobao', 'jd'],
  })
  assert.equal(out.status, 'partial')
  assert.equal(out.quotes.length, 1)
  assert.equal(out.quotes[0].channel, 'jd')
  assert.equal(out.issues.find((i) => i.channel === 'meituan')?.code, 'FORBIDDEN_ACTION')
  assert.equal(out.issues.find((i) => i.channel === 'eleme_taobao')?.code, 'CAPTCHA_REQUIRED')
})

test('solveCouponStack handles 5-layer stacking, delivery-fee cap, exclusivity, and non-stackable vouchers', () => {
  // Items 30.00 + packing 2.00 + delivery 3.00 = gross 35.00
  const stack = solveCouponStack({
    itemsTotalCents: 3000,
    packingFeeCents: 200,
    deliveryFeeCents: 300,
    candidateCoupons: [
      { name: '店铺满30减6', kind: 'store', minSpendYuan: 30, discountYuan: 6 },
      { name: '神会员膨胀10元', kind: 'platform', minSpendYuan: 20, discountYuan: 10, exclusiveGroup: 'mt_rp' },
      { name: '品牌券8元', kind: 'platform', minSpendYuan: 20, discountYuan: 8, exclusiveGroup: 'mt_rp' },
      // Delivery coupon worth 8 yuan, but delivery fee is only 3 yuan -> MUST cap at 3.00!
      { name: '免配送费券(最高8元)', kind: 'delivery', discountYuan: 8 },
      { name: '美团豆抵扣', kind: 'points', discountYuan: 1.5 },
      { name: '银行卡满12减3', kind: 'payment', minSpendYuan: 12, discountYuan: 3 },
      // Non-stackable flat 15 yuan voucher -> 35 - 15 = 20 (worse than stacked 11.50)
      { name: '一口价直减15元(不可叠加)', kind: 'platform', discountYuan: 15, stackable: false },
    ],
  })

  // Store: 32 - 6 = 26 (afterStore)
  // Platform: 10 (beats 8 in same exclusiveGroup)
  // Delivery: min(3, 8) = 3 (remainingDelivery = 0)
  // Points: 1.50 -> beforePayment = 26 - 10 - 1.50 = 14.50 >= 12.00
  // Payment: 3.00 -> final = 11.50 (1150 cents)
  assert.equal(stack.storeDiscountCents, 600)
  assert.equal(stack.platformDiscountCents, 1000)
  assert.equal(stack.deliveryDiscountCents, 300)
  assert.equal(stack.pointsDiscountCents, 150)
  assert.equal(stack.paymentDiscountCents, 300)
  assert.equal(stack.finalPayCents, 1150)
  assert.ok(!stack.selected.some((s) => s.name === '品牌券8元'))
  assert.ok(!stack.selected.some((s) => s.name.includes('一口价')))
})

test('solveCouponStack discovers counter-intuitive threshold tradeoff (smaller redpacket + bank card beats larger redpacket)', () => {
  // Gross 28.00 (items 28, packing 0, delivery 0)
  // Greedy picks 12元红包 -> 28 - 12 = 16.00 (fails bank card minSpend 20 -> final 16.00)
  // Optimal picks 8元红包 -> 28 - 8 = 20.00 (hits bank card 20-5!) -> final 15.00!
  const stack = solveCouponStack({
    itemsTotalCents: 2800,
    packingFeeCents: 0,
    deliveryFeeCents: 0,
    candidateCoupons: [
      { name: '神会员12元红包', kind: 'platform', discountYuan: 12, exclusiveGroup: 'rp' },
      { name: '普通8元红包', kind: 'platform', discountYuan: 8, exclusiveGroup: 'rp' },
      { name: '招行满20减5', kind: 'payment', minSpendYuan: 20, discountYuan: 5 },
    ],
  })

  assert.equal(stack.finalPayCents, 1500)
  assert.deepEqual(
    stack.selected.map((s) => s.name),
    ['普通8元红包', '招行满20减5'],
  )
  assert.ok(stack.tradeoffNote.includes('反直觉最优叠加'))
  assert.ok(stack.tradeoffNote.includes('¥1.00'))
})

test('solveCouponStack supports percentage discount with cap and prefers fewer coupons on tie', () => {
  const stack = solveCouponStack({
    itemsTotalCents: 5000,
    packingFeeCents: 0,
    deliveryFeeCents: 0,
    candidateCoupons: [
      // 80% off = 20% discount = 10.00, capped at 8.00
      { name: '8折券(封顶8元)', kind: 'platform', discountRate: 0.8, maxDiscountYuan: 8, exclusiveGroup: 'g' },
      // Zero-extra-value delivery coupon when delivery fee is 0 -> must NOT be selected!
      { name: '无用配送券', kind: 'delivery', discountYuan: 5 },
    ],
  })

  assert.equal(stack.finalPayCents, 4200)
  assert.deepEqual(
    stack.selected.map((s) => s.name),
    ['8折券(封顶8元)'],
  )
})

test('optimizeTakeoutOrder integrates candidateCoupons with profile paymentPerks and renders stack in text & tool card', () => {
  const wednesday = new Date(2026, 11, 23, 12, 0, 0)
  const profile = {
    memberships: { meituanShenhuiyuan: true, elemeChihuoka: false, jdPlus: false },
    paymentPerks: [{ name: '招行周三满20减5', weekday: 3, minSpend: 20, discount: 5, channel: 'all' }],
    preferences: { allowPinhaofan: true, allowPickup: false, allowAddonForThreshold: true, maxAddonBudget: 5 },
  }

  const res = optimizeTakeoutOrder({
    item: '麦当劳板烧鸡腿堡套餐',
    now: wednesday,
    profile,
    quotes: [
      {
        channel: 'meituan',
        subChannel: 'delivery',
        itemsTotalYuan: 28,
        packingFeeYuan: 0,
        deliveryFeeYuan: 0,
        candidateCoupons: [
          { name: '神会员12元膨胀券', kind: 'platform', discountYuan: 12, exclusiveGroup: 'mt' },
          { name: '通用8元红包', kind: 'platform', discountYuan: 8, exclusiveGroup: 'mt' },
        ],
      },
      {
        channel: 'douyin',
        subChannel: 'suixintuan',
        itemsTotalYuan: 19.9,
      },
    ],
  })

  // Meituan optimal stack: 28 - 8 - 5(auto profile perk!) = 15.00 < Douyin 19.90
  assert.equal(res.best.channel, 'meituan')
  assert.equal(res.best.effectivePayCents, 1500)
  assert.ok(res.best.couponStack.tradeoffNote.includes('反直觉最优叠加'))

  const text = formatOptimizationText(res)
  assert.ok(text.includes('最优叠券组合'))
  assert.ok(text.includes('反直觉最优叠加'))

  const card = buildOptimizationToolCard(res)
  const cardStr = JSON.stringify(card['dsh-go/view'])
  assert.ok(cardStr.includes('最优叠券'))
  assert.ok(Buffer.byteLength(cardStr, 'utf8') < 8000)
})
