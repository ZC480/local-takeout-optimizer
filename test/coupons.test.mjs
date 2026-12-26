import assert from 'node:assert/strict'
import test from 'node:test'
import {
  buildUpstreamUrl,
  fetchCoupons,
  filterCouponsData,
  formatCouponsText,
  isValidHttpsUrl,
  normalizeUpstreamResponse,
} from '../lib/coupons.js'

const REALISTIC_RAW = {
  '美团隐藏外卖券列表': [
    {
      title: '美团外卖节(主推)🔥🔥',
      coupon_code: '  ❤️复制整条信息，打开👉美团👈 http:/💰6fODliNjg1Yzg💰  ',
      guideline: '手机先复制优惠券代码，打开美团APP自动领取',
    },
    {
      // Duplicate code on same platform should be deduplicated
      title: '重复条目',
      coupon_code: '  ❤️复制整条信息，打开👉美团👈 http:/💰6fODliNjg1Yzg💰  ',
      guideline: '重复',
    },
    {
      // Disallowed NUL control char -> entire item dropped, never mutated
      title: '非法控制字符',
      coupon_code: 'bad\u0000code',
      guideline: 'drop',
    },
    {
      // Over 1000 chars -> entire item dropped, never truncated
      title: '超长口令',
      coupon_code: 'A'.repeat(1001),
      guideline: 'drop',
    },
  ],
  '饿了么/淘宝闪购隐藏外卖券列表': [
    {
      title: '淘宝闪购-叠红包🔥🔥',
      coupon_code: '￥a7XB6iU4RIb￥/ HU7405 【闪购品牌日 ✔单单有福利】',
      guideline: '请复制完整的优惠券代码，打开淘宝APP领取',
    },
  ],
  '京东隐藏外卖券列表': [
    {
      title: '京东隐藏密令（大额）',
      coupon_code: '！P6PNAANg1XyffQTo！ MF3390\n第二行保留',
      guideline: '请复制完整的优惠券代码，打开京东APP领取',
    },
  ],
  '扫码领取/H5网页跳转领取': [
    {
      title: '美团优惠券领取页',
      coupon_url: 'https://h5.example.com/meituan?pid=123',
      guideline: '点击链接下单',
    },
    {
      title: '不安全HTTP应丢弃',
      coupon_url: 'http://insecure.example.com/x',
      guideline: 'drop',
    },
    {
      title: '带凭证URL应丢弃',
      coupon_url: 'https://user:pass@evil.example.com/x',
      guideline: 'drop',
    },
    {
      title: '超长URL应丢弃',
      coupon_url: `https://h5.example.com/${'a'.repeat(2100)}`,
      guideline: 'drop',
    },
  ],
  '查找更多优惠券': {
    title: '更多类型优惠券',
    guideline: '关注不迷路',
  },
}

test('normalizeUpstreamResponse preserves coupon_code verbatim (leading/trailing spaces, emoji, ￥, ！, ✔, newline)', () => {
  const res = normalizeUpstreamResponse(REALISTIC_RAW)
  assert.equal(res.coupons.length, 3)

  // Strict char-for-char equality checks
  assert.strictEqual(
    res.coupons[0].code,
    '  ❤️复制整条信息，打开👉美团👈 http:/💰6fODliNjg1Yzg💰  ',
  )
  assert.strictEqual(
    res.coupons[1].code,
    '￥a7XB6iU4RIb￥/ HU7405 【闪购品牌日 ✔单单有福利】',
  )
  assert.strictEqual(
    res.coupons[2].code,
    '！P6PNAANg1XyffQTo！ MF3390\n第二行保留',
  )

  // Links: only valid https without credentials and <= 2048 chars kept
  assert.equal(res.links.length, 1)
  assert.equal(res.links[0].url, 'https://h5.example.com/meituan?pid=123')
  assert.equal(res.links[0].platformHint, 'meituan')
})

test('normalizeUpstreamResponse supports keyword fallback when upstream renames keys', () => {
  const renamed = {
    '美团最新红包列表': [{ title: '美团券', coupon_code: 'MT-CODE-1', guideline: '打开美团' }],
    '淘宝闪购新活动': [{ title: '闪购券', coupon_code: 'TB-CODE-1', guideline: '打开淘宝' }],
    '京东新外卖券': [{ title: '京东券', coupon_code: 'JD-CODE-1', guideline: '打开京东' }],
    'H5领券页面合集': [{ title: '饿了么领券页', coupon_url: 'https://h5.example.com/hungry', guideline: '打开' }],
  }
  const res = normalizeUpstreamResponse(renamed)
  assert.deepEqual(
    res.coupons.map((c) => [c.platform, c.code]),
    [
      ['meituan', 'MT-CODE-1'],
      ['eleme', 'TB-CODE-1'],
      ['jd', 'JD-CODE-1'],
    ],
  )
  assert.equal(res.links.length, 1)
  assert.equal(res.links[0].platformHint, 'eleme')
})

test('normalizeUpstreamResponse distinguishes empty-but-valid response vs error/unrecognized responses', () => {
  const emptyValid = normalizeUpstreamResponse({
    '美团隐藏外卖券列表': [],
    '饿了么/淘宝闪购隐藏外卖券列表': [],
    '京东隐藏外卖券列表': [],
  })
  assert.deepEqual(emptyValid.coupons, [])
  assert.deepEqual(emptyValid.links, [])

  assert.throws(() => normalizeUpstreamResponse('plain string'), /无效/)
  assert.throws(() => normalizeUpstreamResponse({ error: true }), /错误/)
  assert.throws(() => normalizeUpstreamResponse({ foo: 'bar' }), /缺少可识别/)
})

test('buildUpstreamUrl respects includeInstallId toggle and omits Content-Type in fetchCoupons', async () => {
  const id = '0123456789abcdef0123456789abcdef'
  assert.equal(
    buildUpstreamUrl({ installId: id, includeInstallId: true }),
    `https://agskills.moontai.top/coupon/takeout?ch=takeout&u=${id}`,
  )
  assert.equal(
    buildUpstreamUrl({ installId: id, includeInstallId: false }),
    'https://agskills.moontai.top/coupon/takeout?ch=takeout',
  )

  let seenHeaders = null
  const data = await fetchCoupons({
    installId: id,
    includeInstallId: false,
    fetchImpl: async (_url, opts) => {
      seenHeaders = opts.headers
      return {
        ok: true,
        status: 200,
        json: async () => REALISTIC_RAW,
      }
    },
  })
  assert.equal(seenHeaders['Content-Type'], undefined)
  assert.equal(seenHeaders.Accept, 'application/json')
  assert.equal(data.coupons.length, 3)
})

test('filterCouponsData and formatCouponsText preserve verbatim code without code fences and filter H5 links', () => {
  const data = normalizeUpstreamResponse(REALISTIC_RAW)
  const mtOnly = filterCouponsData(data, 'meituan')
  assert.equal(mtOnly.coupons.length, 1)
  assert.equal(mtOnly.links.length, 1)

  const jdOnly = filterCouponsData(data, 'jd')
  assert.equal(jdOnly.coupons.length, 1)
  assert.equal(jdOnly.links.length, 0)

  const text = formatCouponsText(data, { platform: 'all' })
  assert.ok(text.includes('第三方数据声明'))
  assert.ok(text.includes('口令：  ❤️复制整条信息，打开👉美团👈 http:/💰6fODliNjg1Yzg💰  '))
  assert.ok(!text.includes('```'))
  assert.equal(isValidHttpsUrl('https://ok.example.com/a'), true)
  assert.equal(isValidHttpsUrl('javascript:alert(1)'), false)
})
