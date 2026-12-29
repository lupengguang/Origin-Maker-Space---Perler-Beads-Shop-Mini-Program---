# 原点创客空间 · 微信预约小程序

原生微信小程序 JavaScript / WXML / WXSS，后端使用微信云开发。默认运行**本机演示**，不会收款、不会向门店提交真实订单。演示数据存在当前设备本地，不与其他设备共享。

店铺事实：北京海淀区五道口；营业 10:00—22:00；8–12 个座位、3 名店员、4 台 3D 打印机（含一台配激光模块的 H2D），另有 xTool M1 Ultra。套餐和正式价格尚待确定。当前库存保守设为 8 座。

## 在线演示

<https://lupengguang.github.io/Origin-Maker-Space---Perler-Beads-Shop-Mini-Program---/>

由 [Pages 工作流](.github/workflows/pages.yml) 在每次推送 `main` 后自动发布 `preview` 目录，内容与本机预览一致，仅用于查看视觉和流程，不是微信小程序正式上线。

## 在电脑上看交互样式

双击 `preview/index.html` 或根目录 `打开原点预览.command`，即可在浏览器里体验。它是自包含文件，无需 npm、微信账号或启动服务器。桌面另放有同内容的 `原点创客空间-交互预览.html`，可直接双击打开。

左侧可切换首页、体验预约、加工询价、团建、订单和店员工作台。右上角“示例订单”可载入样例；“重置演示”只清空此预览的本机记录。不会收款或调用云端。使用说明见 [本机交互预览](preview/使用说明.md)。

预览从现有小程序的 WXML、WXSS 和页面逻辑生成，用于确认视觉和流程；浏览器桥接不代替微信真机运行。修改原生页面后执行 `npm run preview:build` 重新生成，再刷新浏览器。它不引入额外第三方依赖。

## 已搭建的首版

- 顾客：拼豆 / 3D 打印 / 激光体验预约；加工定制及学校 / 企业团体活动询价；订单和报价查询。
- 个人中心：改昵称、筛订单、从订单新建作品。每人最多 50 件私人作品，可记录类别、阶段、笔记，绘制 8×8 像素封面，每件可添加一张照片。免费会员可收藏三类项目模板并用于新建作品，也可导出 PNG 作品卡。
- 店员：查看订单、录入报价和制作进度、录入及释放线下 / 团建占位、人工退款核对记录。
- 云端：服务端计算价格、共享座位事务库存、幂等提交、订单归属隔离、管理员白名单。
- 支付适配：普通商户 API v3 公钥模式下单、响应及通知验签、通知解密、查单、关单；付款发起后保留占位直至微信结果核对，定时任务补查。
- 边界：加工询价的文件上传尚未开放；机器排产和团建方案人工确认；退款由店员先在微信支付商户平台完成，再在后台录入核对记录；预约条款与隐私页为待完善草稿。

**当前是可继续开发和验收的首版工程，尚未部署、审核或发布。没有真实 AppID、云环境或商户联调，不能作为已上线系统向顾客收款。订阅消息、平台订单履约接口及真机验收仍待账号和实际类目确定后接入、核实。**

## 先看业务准备

- [筹备清单](docs/筹备清单.md)：逐项填写套餐、材料范围、退款和团建采购规则。
- [首版业务规则](docs/首版业务规则.md)：区分已确认信息、暂定策略和上线验收项。

## 在本机打开演示

1. 安装官方[微信开发者工具](https://developers.weixin.qq.com/miniprogram/dev/devtools/download.html)，导入本目录（包含 `project.config.json` 的目录）。
2. 目前 AppID 为游客占位值 `touristappid`。若工具要求有效测试号，使用开发者工具提供的测试号；它不等于正式店铺小程序。
3. 保持 `miniprogram/app.config.js` 为 `{ mode: 'demo', cloudEnv: '' }`，编译后体验首页、预约、询价、订单及店员工作台。
4. 所有演示价格都明确标识为示例；提交预约后进入演示收银台，可点「模拟支付」把本机订单标记为「已付款」，全程不联网、不扣款。演示管理员仅操作本机演示数据。

5. 若本机同时运行门店后台（`D:\原点创客空间-含独立后台-完整源码-Trae` 的 `http://127.0.0.1:4318`），预览里的下单、模拟支付、取消与订单列表会直接读写该后台，新订单会通过 SSE 在后台「全部订单」里秒级出现；后台未启动时自动回退到本机演示。

切换到 `cloud` 后发生错误会直接报错，**不会自动回退演示数据**。开发环境不要输入无必要的真实客户资料。

## 目录与维护入口

```text
miniprogram/                  小程序界面
  app.config.js               演示 / 云环境切换
  utils/catalog.js            仅演示项目、价格和场次
  pages/                      首页、预约、询价、订单、个人中心、作品、会员、后台、条款
cloudfunctions/shop/          权限、预约、库存、询价、支付服务
  config.example.json         云端门店配置样例，默认禁止预约和收款
  domain.js                   校验与纯业务规则
  service.js                  事务库存与状态变更
  payment.js                  微信支付服务端适配
cloudfunctions/reconcile/     支付定时核对入口
docs/                         筹备与业务规则
tests/                        本机测试
```

云模式下，改 `utils/catalog.js` **不会**改变门店真实价格。正式资料来源为云数据库 `shop_config/main`。

## 注册与云端配置

目前公司尚无小程序账号和商户号。先使用公司主体在[微信公众平台](https://mp.weixin.qq.com/)注册小程序，完成相应认证、备案、服务类目与资质核对，再申请微信支付商户及小程序支付权限，绑定 AppID。主体、管理员和结算账户由店主掌握。具体类目依实际体验、加工及团体活动业务核对，不能只按“预约”二字选择。[微信支付官方接入要求](https://pay.wechatpay.cn/doc/v3/merchant/4015459512)、[工信部备案通知](https://www.miit.gov.cn/zwgk/zcwj/wjfb/tz/art/2023/art_920db564162e4312916a01bed6540ad8.html)。

1. 将真实 AppID 填入 `project.config.json`；为该小程序开通、关联云开发环境。
2. 新建集合 `shop_config`、`shop_orders`、`shop_inventory`、`shop_blocks`、`shop_makers`、`shop_work_photos`。每个集合的客户端安全规则设为 `{"read": false, "write": false}`，只能通过云函数读写。不要使用“所有人可读写”。
3. 在 `shop_config` 创建文档，**文档 ID 为 `main`**，内容参考 `cloudfunctions/shop/config.example.json`。填真实门牌、客服电话、服务说明；正式价格以整数“分”保存，待定用 `null`，不可用 0 表示待定。
4. 核对总座位、各项目人数上限、场次和闭店日期。首版只支持互不重叠的两小时场次；续时需人工占用后续场次。设备、教学人员及材料的可接待能力仍须人工核对。
5. 创建索引：`shop_orders(ownerOpenid 升序, createdAt 降序)`，`shop_orders(createdAt 降序)`，`shop_blocks(status 升序, createdAt 降序)`。支付待核对队列创建 `shop_orders(paymentIntent 升序, paidCents 升序, paymentClosed 升序, paymentAttemptedAt 升序)` 复合索引。
6. 右键 `cloudfunctions/shop` 上传并部署，选择云端安装依赖。SDK 固定为 `wx-server-sdk 4.0.2`，可在受支持的 Node.js 云函数运行时中部署。
7. 配好 `miniprogram/app.config.js` 中的环境 ID，改为 `mode: 'cloud'`。调用 `profile` 可取得当前微信用户的 OpenID；将店主 / 店员的实际 OpenID 填入云函数环境变量 `ADMIN_OPENIDS`（英文逗号分隔）。没有白名单时，所有管理操作拒绝。
8. 先保持 `paymentsEnabled: false`。正式预约开启前，确认真实规则和界面文案，再将 `store.isDemo` 改为 `false`、`bookingEnabled` 改为 `true`。未开支付时的预约仅待人工确认，不代表在线付款成功。

## 在 Trae 中维护个人中心

用 Trae 打开含 `project.config.json` 的 `wechat-booking` 文件夹。用 Node.js 20 或更高版本执行 `node scripts/build-preview.js`，再打开 `preview/index.html`。运行 `node --test` 可检查业务逻辑。

| 要改的功能 | 源码入口 |
|---|---|
| 我的、作品手账、会员权益 | `miniprogram/pages/me/`、`works/`、`membership/` |
| 作品照片的选择、预览、替换与删除 | `miniprogram/pages/work-photo/`、`miniprogram/utils/photo.js` |
| 云端作品、会员与照片规则 | `cloudfunctions/shop/maker.js`、`cloudfunctions/shop/service.js` |
| 电脑预览的侧边栏及手机底栏 | `preview/shell.html`、`preview/controller.js` |

照片仅在顾客确认保存后写入。每件作品一张 JPEG 缩略图，最长边 640 像素，压缩后最多 80 KiB。作品照片与询价附件使用不同的流程。发布前在微信后台配置选择或拍摄照片、保存图卡到相册的隐私说明，使用两台手机验证本人可重读、其他账号无法读取，以及替换、删除照片和删除整件作品。会员权益当前免费，包括收藏和套用设计模板、导出作品卡，未配置储值、折扣或积分抵现。

## 接通真实支付

本版仅面向**普通商户、新接入微信支付公钥模式**；不包含支付服务商进件或旧平台证书灰度迁移。价格未定和商户资料未齐备时保持关闭。

在 `shop` 云函数环境中填写：

| 环境变量 | 内容 |
| --- | --- |
| `WXPAY_APP_ID` | 实际支付小程序 AppID |
| `WXPAY_MCH_ID` | 普通商户号 |
| `WXPAY_MCH_SERIAL_NO` | 商户 API 证书序列号 |
| `WXPAY_MCH_PRIVATE_KEY_BASE64` | 商户 API 私钥 PEM 的完整 Base64 编码 |
| `WXPAY_PUBLIC_KEY_ID` | 微信支付公钥 ID |
| `WXPAY_PUBLIC_KEY_BASE64` | 微信支付公钥 PEM 的完整 Base64 编码 |
| `WXPAY_API_V3_KEY` | 32 字节 API v3 密钥 |
| `WXPAY_NOTIFY_URL` | 实际部署的 HTTPS 支付通知地址 |
| `RECONCILE_TOKEN` | 随机生成、至少 32 字节的服务端对账密钥 |

密钥仅保存在云端环境变量中，不填前端、不提交仓库。商户私钥和微信支付公钥用途不同。[微信支付公钥模式官方说明](https://pay.wechatpay.cn/doc/v3/merchant/4012154180)。

为 `shop` 配置 HTTPS HTTP 访问路径，将该 URL 填为通知地址。HTTP POST **只接收支付通知**，保留原始请求体供验签，不开放通用 action 路由。验证签名、解密、商户、AppID、订单、付款人和金额全部成功后才改付款状态。[CloudBase HTTP 访问说明](https://docs.cloudbase.net/service/access-cloud-function)。

部署 `reconcile` 云函数，并在它和 `shop` 的环境中配置相同 `RECONCILE_TOKEN`。右键云函数选择“上传触发器”，启用 `reconcile/config.json` 的每两分钟 Timer 触发器，不给这个函数配置 HTTP 入口；普通小程序用户调用会被拒绝。测试时用云端实际 Timer 事件验证，不能只测试客户端调用。队列结果含 `hasMore` 时继续处理并检查积压，不要忽略定时函数失败。[CloudBase 定时触发器](https://docs.cloudbase.net/cloud-function/timer-trigger)。

正式设 `paymentsEnabled: true` 前，需完成商户支付、重复通知、取消、超时关单、断网后查单、全额原路退款与人工核对记录的联调；并按实际类目接入或核实微信交易类小程序订单履约管理。当前代码没有完成这些真实账号验证，不能把单元测试等同商户联调。

退款处理：顾客发起后为 `refund_requested`，不会自行退钱。店员先在微信支付商户平台完成全额原路退款，核对后在后台录入退款流水号；`refund_recorded` 表示**人工已核对记录**，不表示本系统自动转账或调用退款查询接口。只有专用管理接口记录后才释放相应座位，原支付金额、流水与核对记录保留。

## 本机检查

安装 Node.js 20 或更新受支持版本后，在本目录执行：

```sh
npm test
npm run check
```

本机测试无需商户密钥、不联网收款。覆盖事务库存、权限、幂等、支付状态和验签等规则；静态检查只验证 JS / JSON 和页面配套，不代替微信开发者工具编译。

依赖已生成 `package-lock.json`。本次 `npm audit` 对云函数依赖报告 6 个受影响包（5 high、1 moderate，**不是 6 个独立漏洞**），来自官方 `wx-server-sdk 4.0.2` 的传递依赖：旧版 Axios 以及数据库 SDK 使用的 `lodash.set` / `lodash.unset`。已核实当时最新 CloudBase Node SDK 仍包含相关依赖；不以强制降级微信 SDK 或未经云端验证的跨大版本覆盖消除数字。当前代码不接受任意数据库路径或外部请求 URL，但这不代替依赖修复验证。**正式部署收款前需处理这些告警，当前不得据此工程直接上线。**

## 本版仍需完成的上线事项

- 微信开发者工具编译、iOS / Android 真机布局与交互验收；当前机器未安装微信开发者工具。
- 完成账号、认证、备案、实际服务类目与所需资质核对，以及真实云端部署和支付联调。
- 解决并复核上述上游依赖审计告警，验证兼容性后再部署正式云端服务。
- 设置正式价格、门牌、客服电话、材料白名单、取消退款政策；完善隐私与预约条款后保留顾客确认记录。
- 订阅消息模板与用户授权、微信平台订单履约管理；云端文件私有上传、归属校验及保存 / 删除流程。
- 确认资料保存期限和后台访问人员；订单列表当前为最近 100 条，长期经营需增加分页、导出、归档和数据删除流程。
- 设置云资源预算、备份、错误告警并定期检查支付对账积压。先试营业记录实际耗时和材料成本，再调整价格及场次。

首版不包含储值 / 次卡、自动切片报价、自动设备控制、复杂多门店或自动团建排程。
