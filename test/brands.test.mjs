import assert from 'node:assert/strict'
import test from 'node:test'
import { matchBrand, mergeBrandRules, planItemChannels } from '../lib/brands.js'
import { getDailyPaymentReminders, matchActivePaymentPerks, normalizeCustomRules } from '../lib/rules.js'

test('matchBrand identifies built-in chain brands via Chinese and English aliases', () => {
  assert.equal(matchBrand('麦当劳板烧鸡腿堡套餐')?.id, 'mcdonalds')
  assert.equal(matchBrand('我想吃M记随心配')?.id, 'mcdonalds')
  assert.equal(matchBrand('KFC疯狂星期四')?.id, 'kfc')
  assert.equal(matchBrand('生椰拿铁大杯')?.id, 'luckin')
  assert.equal(matchBrand('楼下老张黄焖鸡米饭'), null)
})

test('planItemChannels routes chain items with Douyin Suixintuan, official miniapp, and weekday deals', () => {
  // 2026-12-24 is Thursday (weekday 4)
  const thursday = new Date(2026, 11, 24, 12, 0, 0)
  const kfcPlan = planItemChannels({
    item: '肯德基吮指原味鸡',
    now: thursday,
    profile: { preferences: { allowPinhaofan: true, allowPickup: false } },
  })
  assert.equal(kfcPlan.kind, 'chain')
  assert.equal(kfcPlan.brand.id, 'kfc')
  assert.ok(kfcPlan.recommendedChannels.some((c) => c.channel === 'douyin' && c.subChannel === 'suixintuan'))
  assert.ok(kfcPlan.recommendedChannels.some((c) => c.channel === 'miniapp'))
  assert.equal(kfcPlan.todayDeals.length, 1)
  assert.ok(kfcPlan.todayDeals[0].label.includes('疯狂星期四'))
  assert.ok(kfcPlan.miniappNote.includes('肯德基+'))
  assert.ok(kfcPlan.douyinNote.includes('随心团'))
})

test('planItemChannels routes non-chain local shop and respects allowPinhaofan=false', () => {
  const localPlan = planItemChannels({
    item: '红烧牛肉面',
    shop: '兰州拉面馆',
    profile: { preferences: { allowPinhaofan: false, allowPickup: false } },
  })
  assert.equal(localPlan.kind, 'local')
  assert.equal(localPlan.brand, null)
  assert.ok(!localPlan.recommendedChannels.some((c) => c.subChannel === 'pinhaofan'))
  assert.deepEqual(
    localPlan.recommendedChannels.map((c) => c.channel),
    ['meituan', 'eleme_taobao', 'jd'],
  )
})

test('custom brand rules and payment perks merge and match by weekday', () => {
  const custom = normalizeCustomRules({
    brands: [
      {
        id: 'chabaidao',
        name: '茶百道',
        aliases: ['茶百道', '杨枝甘露'],
        priorityChannels: [{ channel: 'douyin', subChannel: 'suixintuan', reason: '抖音团购便宜' }],
      },
    ],
    paymentPerks: [
      { name: '招行周三满减', weekday: 3, minSpend: 20, discount: 5, channel: 'all' },
      { name: '建行周五满减', weekday: 5, minSpend: 15, discount: 3, channel: 'meituan' },
    ],
  })

  const merged = mergeBrandRules(custom.brands)
  assert.equal(matchBrand('来一杯茶百道', '', merged)?.id, 'chabaidao')

  // 2026-12-23 is Wednesday (weekday 3)
  const wednesday = new Date(2026, 11, 23, 18, 0, 0)
  const reminders = getDailyPaymentReminders(custom.paymentPerks, wednesday)
  assert.equal(reminders.length, 1)
  assert.equal(reminders[0].name, '招行周三满减')

  const matchedOk = matchActivePaymentPerks(custom.paymentPerks, {
    channel: 'meituan',
    spendCents: 2500,
    now: wednesday,
  })
  assert.equal(matchedOk.length, 1)
  assert.equal(matchedOk[0].discountCents, 500)

  const matchedTooLow = matchActivePaymentPerks(custom.paymentPerks, {
    channel: 'meituan',
    spendCents: 1500,
    now: wednesday,
  })
  assert.equal(matchedTooLow.length, 0)
})
