import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { buildCopyAllText, buildPanelData, buildStripPayload, PANEL_LIST_MAX_ITEMS, PANEL_PATCH_BUDGET_BYTES } from '../lib/index.js'
import { createStore, FORCE_MIN_INTERVAL_MS, MAX_STALE_MS } from '../lib/store.js'

const SAMPLE_PAYLOAD = {
  '美团隐藏外卖券列表': [
    { title: '美团外卖节', coupon_code: 'MT-EXACT-CODE-1', guideline: '打开美团' },
  ],
  '饿了么/淘宝闪购隐藏外卖券列表': [
    { title: '淘宝闪购', coupon_code: 'TB-EXACT-CODE-1', guideline: '打开淘宝' },
  ],
  '京东隐藏外卖券列表': [],
  '扫码领取/H5网页跳转领取': [
    { title: '美团领券页', coupon_url: 'https://h5.example.com/mt', guideline: '打开' },
  ],
}

test('store enforces single-flight, force throttle, failure retention, and dynamic 24h expiry keeping installId', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'takeout-store-test-'))
  try {
    let now = 1_766_760_000_000
    let fetchCalls = 0
    let shouldFail = false

    const store = createStore({
      dshHome: dir,
      nowFn: () => now,
      fetchImpl: async () => {
        fetchCalls += 1
        await new Promise((r) => setTimeout(r, 25))
        if (shouldFail) throw new Error('boom')
        return { ok: true, status: 200, json: async () => SAMPLE_PAYLOAD }
      },
    })

    // 5 concurrent callers -> strictly 1 upstream fetch
    await Promise.all([
      store.ensureFresh({ force: false }),
      store.ensureFresh({ force: false }),
      store.ensureFresh({ force: false }),
      store.ensureFresh({ force: true }),
      store.ensureFresh({ force: false }),
    ])
    assert.equal(fetchCalls, 1)
    const originalInstallId = store.getSnapshot().installId

    // Force refresh within 5s throttle -> does NOT hit upstream again
    now += FORCE_MIN_INTERVAL_MS - 1000
    await store.ensureFresh({ force: true })
    assert.equal(fetchCalls, 1)

    // After throttle window, upstream fails -> retains old data + sets error
    now += 2000
    shouldFail = true
    await assert.rejects(() => store.ensureFresh({ force: true }))
    assert.equal(fetchCalls, 2)
    const afterFail = store.getSnapshot()
    assert.ok(afterFail.data)
    assert.equal(afterFail.data.coupons.length, 2)
    assert.ok(afterFail.error)

    // Advance clock past 24h -> dynamic expiry hides stale data, but preserves installId!
    now += MAX_STALE_MS + 1000
    const afterExpiry = store.getSnapshot()
    assert.equal(afterExpiry.data, null)
    assert.equal(afterExpiry.installId, originalInstallId)

    // Reload a fresh store instance from disk after expiry -> installId still preserved!
    store.dispose()
    const reloaded = createStore({ dshHome: dir, nowFn: () => now })
    await reloaded.ready
    assert.equal(reloaded.getSnapshot().installId, originalInstallId)
    assert.equal(reloaded.getSnapshot().data, null)
    reloaded.dispose()
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('store handles corrupted cache file gracefully and caller signal abort does not cancel shared fetch', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'takeout-corrupt-test-'))
  try {
    const store = createStore({
      dshHome: dir,
      fetchImpl: async () => {
        await new Promise((r) => setTimeout(r, 60))
        return { ok: true, status: 200, json: async () => SAMPLE_PAYLOAD }
      },
    })
    await store.ready
    // Corrupt cache manually and create a second store
    await writeFile(store.paths.cachePath, '{not valid json', 'utf8').catch(() => {})

    const ac = new AbortController()
    const waiterA = store.ensureFresh({ force: true, signal: ac.signal })
    const waiterB = store.ensureFresh({ force: true })
    ac.abort()

    await assert.rejects(() => waiterA, /取消/)
    const snapB = await waiterB
    assert.equal(snapB.data.coupons.length, 2)
    store.dispose()
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('panel data enforces <= 50 items and <= 14 KiB patch budget without ever truncating any coupon_code', () => {
  const bigCoupons = []
  for (let i = 0; i < 65; i += 1) {
    bigCoupons.push({
      platform: 'meituan',
      title: `美团超长标题测试条目 #${i}`,
      code: `CODE-${String(i).padStart(2, '0')}-${'美'.repeat(80)}`,
      guideline: '手机先复制优惠券代码，打开美团APP自动领取',
      key: `k${String(i).padStart(11, '0')}`,
    })
  }
  const snap = {
    fetchedAt: Date.now(),
    data: { coupons: bigCoupons, links: [], more: null },
    error: '',
    loading: false,
    lastOptimization: null,
  }

  const panel = buildPanelData(snap, 'zh-CN')
  assert.ok(panel.items.length <= PANEL_LIST_MAX_ITEMS)
  assert.ok(Buffer.byteLength(JSON.stringify(panel), 'utf8') <= PANEL_PATCH_BUDGET_BYTES)
  assert.ok(panel.hint.includes('仅显示前'))
  // Every kept item must contain its full untruncated code!
  panel.items.forEach((item, idx) => {
    assert.ok(item.subtitle.includes(bigCoupons[idx].code))
  })

  // Strip text always <= 24 code points
  const strip = buildStripPayload(snap, 'zh-CN')
  assert.ok([...strip.text].length <= 24)

  // copyAll text preserves verbatim codes
  const allText = buildCopyAllText({ coupons: bigCoupons.slice(0, 2) })
  assert.ok(allText.includes(bigCoupons[0].code))
  assert.ok(allText.includes(bigCoupons[1].code))
})
