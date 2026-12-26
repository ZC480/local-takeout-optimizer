export const CHANNEL_LABELS = Object.freeze({
  meituan: '美团',
  eleme_taobao: '淘宝闪购/饿了么',
  jd: '京东外卖',
  douyin: '抖音',
  miniapp: '品牌官方小程序',
})

export const SUB_CHANNEL_LABELS = Object.freeze({
  delivery: '普通外卖',
  pinhaofan: '拼好饭',
  shenqiangshou: '神抢手/团购配送',
  taobao_flash: '淘宝闪购',
  eleme: '饿了么',
  suixintuan: '抖音随心团(配送)',
  tuangou: '抖音团购(到店核销)',
  pickup: '到店自取',
  voucher: '官方券包/卡券',
})

export function formatChannelLabel(channel, subChannel) {
  const base = CHANNEL_LABELS[channel] ?? String(channel ?? '未知渠道')
  if (!subChannel) return base
  const sub = SUB_CHANNEL_LABELS[subChannel]
  if (!sub) return `${base}(${subChannel})`
  if (channel === 'douyin' && (subChannel === 'suixintuan' || subChannel === 'tuangou')) {
    return sub
  }
  if (channel === 'eleme_taobao' && (subChannel === 'taobao_flash' || subChannel === 'eleme')) {
    return sub
  }
  return `${base}·${sub}`
}

export const BUILTIN_BRANDS = Object.freeze([
  {
    id: 'mcdonalds',
    name: '麦当劳',
    aliases: ['麦当劳', '金拱门', 'm记', 'mcdonalds', "mcdonald's", '麦辣', '板烧鸡腿堡', '随心配'],
    category: 'fastfood',
    priorityChannels: [
      { channel: 'miniapp', subChannel: 'delivery', reason: 'i麦当劳小程序 1+1 随心配与会员券常为全网底价' },
      { channel: 'douyin', subChannel: 'suixintuan', reason: '抖音随心团/团购单人餐常明显低于外卖原价' },
      { channel: 'meituan', subChannel: 'shenqiangshou', reason: '美团神抢手单品套餐常低于普通外卖' },
      { channel: 'eleme_taobao', subChannel: 'taobao_flash', reason: '淘宝闪购叠红包后适合多人凑单' },
    ],
    miniapp: {
      name: '微信小程序「i麦当劳」',
      tips: '优先看 1+1 随心配（13.9元起）、周一会员日免费券及 OH 麦金卡免外送费。',
    },
    douyin: {
      supportsSuixintuan: true,
      tips: '抖音搜「麦当劳随心团」核销外卖配送；若可自取再比「抖音到店团购」。',
    },
    periodicDeals: [
      { weekdays: [1], label: '麦当劳周一会员日', tip: '今天周一，先打开「i麦当劳」领免费/特价会员日券。' },
    ],
  },
  {
    id: 'kfc',
    name: '肯德基',
    aliases: ['肯德基', 'kfc', '开封菜', '疯狂星期四', '吮指原味鸡', '香辣鸡腿堡', '葡式蛋挞'],
    category: 'fastfood',
    priorityChannels: [
      { channel: 'miniapp', subChannel: 'delivery', reason: '肯德基+小程序大神卡与活动日券力度大' },
      { channel: 'douyin', subChannel: 'suixintuan', reason: '抖音随心团与直播间单品券常低于普通外卖' },
      { channel: 'meituan', subChannel: 'shenqiangshou', reason: '美团神抢手双人/单人套餐折扣稳' },
      { channel: 'eleme_taobao', subChannel: 'taobao_flash', reason: '淘宝闪购可叠加会场大额红包' },
    ],
    miniapp: {
      name: '微信小程序「肯德基+」',
      tips: '检查大神卡、9.9 下午茶及首页活动专区；到店自取免外送费。',
    },
    douyin: {
      supportsSuixintuan: true,
      tips: '抖音搜「肯德基随心团」看可配送套餐，注意区分“仅限到店”团购券。',
    },
    periodicDeals: [
      { weekdays: [4], label: '肯德基疯狂星期四', tip: '今天周四，优先看「肯德基+」小程序与抖音团购疯狂星期四专场！' },
    ],
  },
  {
    id: 'luckin',
    name: '瑞幸咖啡',
    aliases: ['瑞幸', '瑞幸咖啡', 'luckin', '生椰拿铁', '酱香拿铁', '橙c美式'],
    category: 'coffee',
    priorityChannels: [
      { channel: 'miniapp', subChannel: 'pickup', reason: '每周 9.9 元店庆券在官方小程序领最稳，自取省 6~9 元配送费' },
      { channel: 'douyin', subChannel: 'tuangou', reason: '抖音团购单杯/多杯次卡常低于外卖单买' },
      { channel: 'jd', subChannel: 'delivery', reason: '京东外卖饮品百亿补贴叠加免运常出低价' },
      { channel: 'meituan', subChannel: 'shenqiangshou', reason: '美团神抢手与拼好饭偶有低价包邮单杯' },
    ],
    miniapp: {
      name: '微信小程序「瑞幸咖啡」',
      tips: '先领每周 9.9 元券/直播间券；若附近有门店优先比自取价。',
    },
    douyin: {
      supportsSuixintuan: true,
      tips: '抖音团购券常需小程序或到店兑换，注意看是否支持外送及配送费。',
    },
    periodicDeals: [
      { weekdays: [1, 2, 3, 4, 5, 6, 7], label: '瑞幸每周 9.9 券', tip: '检查小程序“每周9.9”是否尚未领取。' },
    ],
  },
  {
    id: 'cotti',
    name: '库迪咖啡',
    aliases: ['库迪', '库迪咖啡', 'cotti'],
    category: 'coffee',
    priorityChannels: [
      { channel: 'miniapp', subChannel: 'pickup', reason: '库迪小程序常发 8.8~9.9 元通用饮品券' },
      { channel: 'jd', subChannel: 'delivery', reason: '京东外卖咖啡补贴 + 免运经常击穿底价' },
      { channel: 'meituan', subChannel: 'pinhaofan', reason: '美团拼好饭常有低价单杯包邮' },
      { channel: 'douyin', subChannel: 'tuangou', reason: '抖音团购单杯/通兑券常低于外卖原价' },
    ],
    miniapp: {
      name: '微信小程序「库迪咖啡」',
      tips: '进小程序先领 9.9 元券或新人/回流券，再对比外卖免配送费活动。',
    },
    douyin: {
      supportsSuixintuan: false,
      tips: '抖音以到店核销团购券为主，外送优先比京东外卖与美团拼好饭。',
    },
    periodicDeals: [],
  },
  {
    id: 'chagee',
    name: '霸王茶姬',
    aliases: ['霸王茶姬', 'chagee', '伯牙绝弦', '桂馥兰香'],
    category: 'tea',
    priorityChannels: [
      { channel: 'miniapp', subChannel: 'pickup', reason: '官方小程序口令券/买一赠一/会员券最集中' },
      { channel: 'douyin', subChannel: 'suixintuan', reason: '抖音团购/随心团代金券常有 8 折左右单杯' },
      { channel: 'meituan', subChannel: 'shenqiangshou', reason: '美团神抢手与品牌商品券偶有低价' },
      { channel: 'eleme_taobao', subChannel: 'taobao_flash', reason: '淘宝闪购叠大额红包适合两杯起买' },
    ],
    miniapp: {
      name: '微信小程序「霸王茶姬」',
      tips: '核查会员中心是否有买一赠一、免单口令或第二杯半价券。',
    },
    douyin: {
      supportsSuixintuan: true,
      tips: '抖音搜「霸王茶姬」核对代金券是否支持随心团配送或仅限自取。',
    },
    periodicDeals: [],
  },
  {
    id: 'starbucks',
    name: '星巴克',
    aliases: ['星巴克', 'starbucks', '专星送', '星冰乐', '馥芮白'],
    category: 'coffee',
    priorityChannels: [
      { channel: 'douyin', subChannel: 'tuangou', reason: '抖音团购/直播间单杯券常 6~7 折，远低于门市原价' },
      { channel: 'meituan', subChannel: 'shenqiangshou', reason: '美团神抢手单杯特价与专星送满减力度大' },
      { channel: 'eleme_taobao', subChannel: 'taobao_flash', reason: '淘宝闪购双杯叠加满减红包常有惊喜价' },
      { channel: 'miniapp', subChannel: 'delivery', reason: '星巴克小程序适合核销星享俱乐部好礼星星' },
    ],
    miniapp: {
      name: '微信小程序「星巴克」',
      tips: '检查星享俱乐部好礼券/买一赠一；无会员券时优先看抖音团购和美团神抢手。',
    },
    douyin: {
      supportsSuixintuan: true,
      tips: '抖音团购单杯特价常需核销自取或随心团外送，下单前看清是否含配送费。',
    },
    periodicDeals: [],
  },
  {
    id: 'burgerking',
    name: '汉堡王',
    aliases: ['汉堡王', 'burger king', 'burgerking', '皇堡', '安格斯'],
    category: 'fastfood',
    priorityChannels: [
      { channel: 'douyin', subChannel: 'suixintuan', reason: '汉堡王普通外卖单点溢价高，抖音随心团套餐性价比极高' },
      { channel: 'meituan', subChannel: 'shenqiangshou', reason: '美团神抢手/团购配送套餐常半价左右' },
      { channel: 'miniapp', subChannel: 'delivery', reason: '微信小程序「汉堡王」国王日/1+1 随心选稳定便宜' },
      { channel: 'eleme_taobao', subChannel: 'taobao_flash', reason: '淘宝闪购叠大额红包适合凑满减' },
    ],
    miniapp: {
      name: '微信小程序「汉堡王」',
      tips: '优先看小程序优惠券专区和 1+1，避免在外卖直接按原价单点。',
    },
    douyin: {
      supportsSuixintuan: true,
      tips: '抖音随心团汉堡王单人/双人餐常为低价主力，注意核对配送费。',
    },
    periodicDeals: [],
  },
  {
    id: 'tastien',
    name: '塔斯汀',
    aliases: ['塔斯汀', 'tastien', '中国汉堡', '香辣鸡腿中国汉堡'],
    category: 'fastfood',
    priorityChannels: [
      { channel: 'meituan', subChannel: 'pinhaofan', reason: '美团拼好饭常有 10~15 元包邮单人餐' },
      { channel: 'douyin', subChannel: 'suixintuan', reason: '抖音随心团套餐价常低于普通外卖' },
      { channel: 'miniapp', subChannel: 'pickup', reason: '塔斯汀小程序周二会员日折扣大' },
      { channel: 'eleme_taobao', subChannel: 'taobao_flash', reason: '淘宝闪购叠加百补/叠红包适合凑单' },
    ],
    miniapp: {
      name: '微信小程序「塔斯汀+」',
      tips: '周二会员日优先看小程序；平时外送优先比拼好饭和抖音随心团。',
    },
    douyin: {
      supportsSuixintuan: true,
      tips: '抖音搜「塔斯汀随心团」，单人堡+小食+饮品组合常有低价。',
    },
    periodicDeals: [
      { weekdays: [2], label: '塔斯汀周二会员日', tip: '今天周二，先打开「塔斯汀+」小程序看会员日买一送一/半价活动！' },
    ],
  },
  {
    id: 'mixue',
    name: '蜜雪冰城',
    aliases: ['蜜雪冰城', '蜜雪', '雪王', 'mixue', '冰鲜柠檬水'],
    category: 'tea',
    priorityChannels: [
      { channel: 'miniapp', subChannel: 'pickup', reason: '单杯客单价极低，小程序自取免起送门槛与配送费最划算' },
      { channel: 'meituan', subChannel: 'pinhaofan', reason: '外送优先看拼好饭免起送费组合' },
      { channel: 'jd', subChannel: 'delivery', reason: '京东外卖免运补贴时单杯/双杯外送很有优势' },
      { channel: 'douyin', subChannel: 'tuangou', reason: '抖音团购多杯/代金券适合到店核销' },
    ],
    miniapp: {
      name: '微信小程序「蜜雪冰城」',
      tips: '普通外卖起送价和配送费占比很高，能自取优先小程序，外送优先拼好饭或免运渠道。',
    },
    douyin: {
      supportsSuixintuan: false,
      tips: '抖音团购以到店核销为主，注意核对是否支持外送。',
    },
    periodicDeals: [],
  },
  {
    id: 'pizzahut',
    name: '必胜客',
    aliases: ['必胜客', 'pizzahut', 'pizza hut'],
    category: 'pizza',
    priorityChannels: [
      { channel: 'douyin', subChannel: 'suixintuan', reason: '抖音团购/随心团双人餐与披萨券常远低于外卖单点价' },
      { channel: 'meituan', subChannel: 'shenqiangshou', reason: '美团神抢手与团购套餐折扣大' },
      { channel: 'miniapp', subChannel: 'delivery', reason: '必胜客小程序周三尖叫日/会员专享券划算' },
      { channel: 'eleme_taobao', subChannel: 'taobao_flash', reason: '多人大单可比淘宝闪购高档满减' },
    ],
    miniapp: {
      name: '微信小程序「必胜客」',
      tips: '先看小程序周三尖叫日及领券中心，再与抖音随心团、美团神抢手比套餐总价。',
    },
    douyin: {
      supportsSuixintuan: true,
      tips: '抖音团购和随心团套餐覆盖广，核对披萨尺寸与配送费后再下单。',
    },
    periodicDeals: [
      { weekdays: [3], label: '必胜客周三尖叫日', tip: '今天周三，先看「必胜客」小程序尖叫日特价披萨/小食！' },
    ],
  },
  {
    id: 'heytea',
    name: '喜茶',
    aliases: ['喜茶', 'heytea', '多肉葡萄', '烤黑糖波波'],
    category: 'tea',
    priorityChannels: [
      { channel: 'miniapp', subChannel: 'pickup', reason: '喜茶GO小程序常发新品券、买一赠一与免配送费券' },
      { channel: 'douyin', subChannel: 'suixintuan', reason: '抖音团购与随心团常有单杯/双杯特价券' },
      { channel: 'meituan', subChannel: 'shenqiangshou', reason: '美团神抢手或满减叠神会员膨胀适合两杯及以上' },
      { channel: 'eleme_taobao', subChannel: 'taobao_flash', reason: '淘宝闪购叠红包适合多人拼单' },
    ],
    miniapp: {
      name: '微信小程序「喜茶GO」',
      tips: '领完会员/新品券后，对比两杯外送叠美团神会员膨胀或抖音团购。',
    },
    douyin: {
      supportsSuixintuan: true,
      tips: '抖音搜「喜茶」核对代金券与随心团配送规则。',
    },
    periodicDeals: [],
  },
  {
    id: 'wallace',
    name: '华莱士',
    aliases: ['华莱士', 'wallace', '全鸡', '蜜汁手扒鸡'],
    category: 'fastfood',
    priorityChannels: [
      { channel: 'meituan', subChannel: 'pinhaofan', reason: '美团拼好饭常有极低价全鸡/单人堡套餐' },
      { channel: 'douyin', subChannel: 'suixintuan', reason: '抖音随心团套餐组合价格极具竞争力' },
      { channel: 'eleme_taobao', subChannel: 'taobao_flash', reason: '淘宝闪购高档满减叠红包常能压出超低价' },
      { channel: 'miniapp', subChannel: 'pickup', reason: '华莱士小程序买券包/自取免配送费' },
    ],
    miniapp: {
      name: '微信小程序「华莱士自助点餐」',
      tips: '先看小程序爆品套餐，外送重点比美团拼好饭、抖音随心团与淘宝闪购满减凑单。',
    },
    douyin: {
      supportsSuixintuan: true,
      tips: '抖音随心团套餐常含饮品和小食，适合直接对比到手总价。',
    },
    periodicDeals: [],
  },
])

export function mergeBrandRules(customBrands = []) {
  const byId = new Map()
  for (const b of BUILTIN_BRANDS) byId.set(b.id, b)
  if (Array.isArray(customBrands)) {
    for (const raw of customBrands) {
      if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string' || !raw.id.trim()) continue
      if (typeof raw.name !== 'string' || !raw.name.trim()) continue
      const existing = byId.get(raw.id)
      const aliases = Array.isArray(raw.aliases)
        ? raw.aliases.filter((a) => typeof a === 'string' && a.trim()).map((a) => a.trim())
        : (existing?.aliases ?? [raw.name.trim()])
      byId.set(raw.id, {
        ...(existing ?? {}),
        ...raw,
        id: raw.id.trim(),
        name: raw.name.trim(),
        aliases: aliases.length > 0 ? aliases : [raw.name.trim()],
        priorityChannels: Array.isArray(raw.priorityChannels)
          ? raw.priorityChannels
          : (existing?.priorityChannels ?? []),
        periodicDeals: Array.isArray(raw.periodicDeals)
          ? raw.periodicDeals
          : (existing?.periodicDeals ?? []),
      })
    }
  }
  return [...byId.values()]
}

export function matchBrand(itemText = '', shopText = '', brands = BUILTIN_BRANDS) {
  const hay = `${itemText ?? ''} ${shopText ?? ''}`.toLowerCase().trim()
  if (!hay) return null

  let bestBrand = null
  let bestLen = 0
  for (const brand of brands) {
    for (const alias of brand.aliases ?? []) {
      const normalized = String(alias).toLowerCase().trim()
      if (!normalized) continue
      if (hay.includes(normalized) && normalized.length > bestLen) {
        bestBrand = brand
        bestLen = normalized.length
      }
    }
  }
  return bestBrand
}

export function getLocalWeekday(date = new Date()) {
  const day = date.getDay() // 0=Sun..6=Sat
  return day === 0 ? 7 : day
}

export function planItemChannels({
  item,
  shop = '',
  customBrands = [],
  profile = {},
  now = new Date(),
} = {}) {
  const brands = mergeBrandRules(customBrands)
  const brand = matchBrand(item, shop, brands)
  const allowPinhaofan = profile?.preferences?.allowPinhaofan !== false
  const allowPickup = profile?.preferences?.allowPickup === true
  const weekday = getLocalWeekday(now)

  if (brand) {
    const channels = brand.priorityChannels
      .filter((c) => {
        if (!allowPinhaofan && c.subChannel === 'pinhaofan') return false
        return true
      })
      .map((c) => ({
        ...c,
        label: formatChannelLabel(c.channel, c.subChannel),
        pickupWarning:
          !allowPickup && (c.subChannel === 'pickup' || c.subChannel === 'tuangou')
            ? '该入口通常需到店自取/核销，外送请优先看配送渠道'
            : undefined,
      }))

    const todayDeals = (brand.periodicDeals ?? []).filter(
      (d) => !Array.isArray(d.weekdays) || d.weekdays.length === 0 || d.weekdays.includes(weekday),
    )

    return {
      kind: 'chain',
      brand,
      recommendedChannels: channels,
      todayDeals,
      douyinNote: brand.douyin?.tips ?? '抖音搜品牌名，区分「随心团(配送)」与「到店团购」。',
      miniappNote: brand.miniapp ? `${brand.miniapp.name}：${brand.miniapp.tips}` : '',
      searchKeywords: [
        `${brand.name} 优惠券 口令 最新`,
        `${brand.name} 抖音随心团 团购 攻略`,
        `${brand.name} 小程序 活动`,
      ],
    }
  }

  // Local non-chain restaurant routing
  const localChannels = [
    ...(allowPinhaofan
      ? [{ channel: 'meituan', subChannel: 'pinhaofan', reason: '本地快餐/小馆常在拼好饭有免配送费一口价' }]
      : []),
    { channel: 'meituan', subChannel: 'delivery', reason: '覆盖最全，重点看满减门槛与神会员膨胀券' },
    { channel: 'eleme_taobao', subChannel: 'taobao_flash', reason: '淘宝闪购叠红包与百亿补贴常压低实付价' },
    { channel: 'jd', subChannel: 'delivery', reason: '京东外卖常有品质餐馆补贴和免运券' },
  ].map((c) => ({
    ...c,
    label: formatChannelLabel(c.channel, c.subChannel),
  }))

  return {
    kind: 'local',
    brand: null,
    recommendedChannels: localChannels,
    todayDeals: [],
    douyinNote: '若该店有本地连锁或堂食，可顺手在抖音查一眼是否有团购/随心团。',
    miniappNote: '',
    searchKeywords: [],
  }
}
