# local-takeout-optimizer

面向 **DSH Go 手机 App**（DSH `0.3.0-rc.2` / dsh-go bridge `0.5.0`）的外卖具体物品比价与找券插件（Phase 1 完整版 + Phase 2 只读自动查价适配契约）。

## 核心能力

- **全渠道寻价分流（`takeout_plan_search`）**：输入想点的具体物品/门店，自动区分「全国连锁标品」与「本地非标店」，覆盖美团（含拼好饭/神抢手）、淘宝闪购/饿了么、京东外卖、**抖音团购/随心团**与 **12 个高频连锁品牌官方小程序**规则。
- **通用隐藏券池（`lib/coupons.js`）**：聚合公开外卖隐藏口令与 H5 领券页；口令全程零改动（不 trim、不截断、不清洗），支持单飞刷新、10 分钟按需新鲜期、30 分钟后台刷新与 24 小时动态过期。
- **确定性比价、多券叠加求解与凑单引擎（`takeout_optimize_price`）**：内部全部以整数“分”运算，支持传入多张候选券（`candidateCoupons`）自动求解最优叠加组合（处理互斥组、独占不可叠加券、配送费券封顶、折扣券封顶以及**券后支付满减门槛联动反推**），同时支持满减凑单净省计算与原生比价工具卡（`dsh-go/view`）渲染。
- **本机省钱画像（`takeout_profile`）**：纯本机保存会员状态、银行卡/支付满减日历与拼好饭/自取/凑单偏好，不上传任何隐私数据。
- **DSH Go 原生界面**：输入框上方状态条（`takeout-strip`）+ 原生面板（`takeout-panel`），严格对齐 `dsh-go bridge 0.5.0` 的 `list ≤ 50`、`patch ≤ 16 KiB`、`pending + result` 与 `dataHz ≤ 4` 限制。

## 安装与校验（手机端 DSH Go）

将本目录复制到 `$DSH_HOME/dsh-go/plugins/local-takeout-optimizer` 后执行：

```sh
# 1. 官方自检
node "$DSH_HOME/skills/dsh-go-plugin/kit/bin/check.mjs" \
  "$DSH_HOME/dsh-go/plugins/local-takeout-optimizer" --load --lang zh --budget strip
node "$DSH_HOME/skills/dsh-go-plugin/kit/bin/check.mjs" \
  "$DSH_HOME/dsh-go/plugins/local-takeout-optimizer" --load --lang zh --budget panel

# 2. 安装
dsh plugin --profile web add "$DSH_HOME/dsh-go/plugins/local-takeout-optimizer"
```

卸载：

```sh
dsh plugin --profile web remove local-takeout-optimizer
```

## 运行单元测试

```sh
node --test test/*.test.mjs
```

## 隐私与限制说明

- 通用口令与 H5 链接来自第三方公开接口（`agskills.moontai.top`，MIT-0 上游项目 `moooai/takeout-coupon`），可能含推广属性；最终价格与券可用性以对应 App 结算页为准。
- 本插件**不登录第三方账号、不自动领券、不自动下单、不自动付款**。
- 缓存与画像仅保存在 `$DSH_HOME/cache/local-takeout-optimizer/` 与 `$DSH_HOME/data/local-takeout-optimizer/`。
