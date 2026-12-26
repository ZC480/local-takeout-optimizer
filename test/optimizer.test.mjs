import assert from 'node:assert/strict'
import test from 'node:test'
import {
  buildOptimizationToolCard,
  computeAddonAdvice,
  formatOptimizationText,
  optimizeTakeoutOrder,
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
