# 单店商城社区版

免费单店商城，店主用自己的支付宝商户通道收款，在后台人工交付商品。游客可以凭查询码换设备查收结果。自研代码使用 Apache-2.0 许可，可自行部署和商用。

## 从零启动

准备 Node.js 22.13 或更高版本、pnpm 10.33.0 和一个**独立的空 PostgreSQL 数据库**（已用 PostgreSQL 17 验证）。数据库账号要能在该库创建表和 schema。在仓库根目录运行：

    pnpm install --frozen-lockfile
    node scripts/setup.mjs --secrets

复制 `.env.example` 为 `.env.local`。私下保存上一步生成的管理密码和站点密钥，填入对应字段。将 `DATABASE_URL` 设为自己的数据库连接串，如 `postgresql://USER:PASSWORD@HOST:5432/DBNAME`。本机体验使用 `SHOP_ORIGIN=http://localhost:3000`。

    pnpm db:setup
    pnpm dev

打开 [店主后台](http://localhost:3000/admin)，用生成的管理密码登录。「店铺设置」可以改店名、Logo、公告和客服联系方式。「添加商品」可设置分类、图片 HTTPS 地址、介绍、人民币价格、库存、排序和上架状态。打开 [商城首页](http://localhost:3000) 检查效果。

## 店主接入

1. 在自己的主机准备相同的服务端环境变量，把 `SHOP_ORIGIN` 设为对外 HTTPS 来源（例如 `https://shop.example.com`，末尾无斜线）。首次上线执行 `pnpm db:setup`。保管数据库备份和站点密钥。
2. 填好自己的 [支付宝商户配置](docs/payments.md)。运行 `pnpm build`、`pnpm start`，用 HTTPS 反向代理到应用，并保留外部 Host 和 Origin。公开站点应在可信代理层按客户端 IP 为登录和下单配置限流。
3. 游客选择商品和数量，下单后先保存本单的查询码，再进入支付宝付款。查询码是该单的访问凭证，请只交给购买人。付款金额以下单时的人民币价格为准。
4. 店主在后台看到「等待交付」后填写交付结果。买家在同一店铺的「查订单」输入查询码即可查收。到货异常或退款按[交付与售后说明](docs/fulfillment.md)处理。

## 店主注册入口

下列链接供店主开户使用，通过邀请注册，项目方可能获得平台返利。已有商户号或适用卡片可直接使用。

- 支付宝收款开户：[注册 ZPAY 商户](https://z-pay.cn/?uid=41298)。
- 准备交付用卡：[注册 ZovoCard 卡台](https://zovocard.com/register?invite=986WGBY6)。

## 开发验证

    pnpm typecheck
    pnpm test
    pnpm exec playwright install chromium
    pnpm test:e2e

端到端测试以普通系统用户启动临时本地 PostgreSQL、模拟支付网关和浏览器，全程使用临时凭据。正式商户的二维码和真实到账需在自己的 HTTPS 域名上核验。本项目不含商业版白标、代理结算或站内钱包。
