import Link from 'next/link';
import { owner } from '@/lib/auth';
import { products, settings, type Product } from '@/lib/catalog';
import { recentOrders, releaseExpired, statusText } from '@/lib/orders';
import { fenToMoney } from '@/lib/zpay';
import {
  editProduct,
  editShop,
  fulfill,
  refund,
  signIn,
  signOut,
} from './actions';

function ProductForm({ p }: { p?: Product }) {
  return (
    <form className="fields" action={editProduct}>
      <input type="hidden" name="id" value={p?.id || ''} />
      <input type="hidden" name="revision" value={p?.revision || ''} />
      <label>
        商品名称
        <input name="name" defaultValue={p?.name} maxLength={100} required />
      </label>
      <label>
        分类
        <input
          name="category"
          defaultValue={p?.category}
          required
          maxLength={60}
        />
      </label>
      <label>
        零售价（元）
        <input
          name="price"
          type="number"
          step="0.01"
          min="0.01"
          max="100000"
          defaultValue={p && fenToMoney(p.price)}
          required
        />
      </label>
      <label>
        可售库存
        <input
          name="stock"
          type="number"
          min="0"
          defaultValue={p?.stock ?? 0}
          required
        />
      </label>
      <label>
        排序
        <input
          name="rank"
          type="number"
          min="0"
          defaultValue={p?.rank ?? 0}
          required
        />
      </label>
      <label>
        图片地址
        <input
          type="url"
          name="image"
          placeholder="https://"
          defaultValue={p?.image}
        />
      </label>
      <label>
        商品介绍
        <textarea
          name="description"
          maxLength={1800}
          defaultValue={p?.description}
        />
      </label>
      <label>
        <input
          type="checkbox"
          name="active"
          defaultChecked={p?.active ?? true}
        />{' '}
        上架销售
      </label>
      <button>保存商品</button>
    </form>
  );
}
export default async function Admin({
  searchParams,
}: {
  searchParams: Promise<{ notice?: string; error?: string; before?: string }>;
}) {
  const query = await searchParams;
  const feedback = query.error ? (
    <p role="alert">{query.error}</p>
  ) : query.notice ? (
    <p role="status">{query.notice}</p>
  ) : null;
  if (!(await owner()))
    return (
      <section className="narrow">
        <h1>店主登录</h1>
        {feedback}
        <form action={signIn} className="panel">
          <label>
            管理密码
            <input
              type="password"
              name="password"
              autoComplete="current-password"
              required
            />
          </label>
          <button>登录</button>
        </form>
      </section>
    );
  await releaseExpired();
  const [shop, catalog, orders] = await Promise.all([
    settings(),
    products(true),
    recentOrders(query.before),
  ]);
  return (
    <>
      <div className="titlebar">
        <h1>店铺管理</h1>
        <form action={signOut}>
          <button className="secondary">退出登录</button>
        </form>
      </div>
      {feedback}
      <details className="panel">
        <summary>店铺设置</summary>
        <p>
          收款开户 ·{' '}
          <a
            href="https://z-pay.cn/?uid=41298"
            rel="sponsored noopener noreferrer"
            target="_blank"
          >
            注册 ZPAY 商户
          </a>
          。已有商户号可直接填写服务端配置。
        </p>
        <p>
          交付用卡 ·{' '}
          <a
            href="https://zovocard.com/register?invite=986WGBY6"
            rel="sponsored noopener noreferrer"
            target="_blank"
          >
            注册 ZovoCard 卡台
          </a>
          。
        </p>
        <small>
          以上为项目邀请链接，通过链接注册，项目方可能获得平台返利。
        </small>
        <form action={editShop} className="fields">
          <label>
            店名
            <input name="name" defaultValue={shop.name} required />
          </label>
          <label>
            Logo 地址
            <input type="url" name="logo" defaultValue={shop.logo} />
          </label>
          <label>
            公告
            <textarea name="notice" defaultValue={shop.notice} />
          </label>
          <label>
            客服联系方式
            <input name="contact" defaultValue={shop.contact} />
          </label>
          <button>保存店铺</button>
        </form>
      </details>
      <section>
        <h2>商品</h2>
        <details className="panel">
          <summary>添加商品</summary>
          <ProductForm />
        </details>
        {catalog.map((p) => (
          <details className="panel" key={p.id}>
            <summary>
              {p.name} · ¥{fenToMoney(p.price)} ·{' '}
              {p.active ? '已上架' : '已下架'} · 可售 {p.stock}
            </summary>
            <ProductForm p={p} />
          </details>
        ))}
      </section>
      <section>
        <h2>订单</h2>
        {!orders.length && <p>暂无订单。</p>}
        {orders.slice(0, 50).map((o) => (
          <article key={o.id}>
            <small>
              {statusText[o.status]} · {o.id}
            </small>
            <h3>
              {o.product_name} × {o.quantity}
            </h3>
            <p>
              ¥{fenToMoney(o.total)}
              {o.refund_fen > 0 && ' · 已退 ¥' + fenToMoney(o.refund_fen)}
            </p>
            {o.delivery && <p className="preserve">{o.delivery}</p>}
            {['paid', 'review'].includes(o.status) && (
              <form action={fulfill}>
                <input type="hidden" name="id" value={o.id} />
                <label>
                  交付结果
                  <textarea name="delivery" maxLength={2000} required />
                </label>
                <button>确认交付</button>
              </form>
            )}
            {['paid', 'delivered', 'review'].includes(o.status) && (
              <details>
                <summary>登记已完成的渠道退款</summary>
                <form action={refund} className="fields">
                  <input type="hidden" name="id" value={o.id} />
                  <label>
                    本次实际退款（元）
                    <input
                      type="number"
                      name="amount"
                      step="0.01"
                      min="0.01"
                      max={fenToMoney(o.total - o.refund_fen)}
                      required
                    />
                  </label>
                  <label>
                    渠道退款流水号
                    <input name="reference" maxLength={120} required />
                  </label>
                  <p>请先通过收款渠道完成退款，再登记流水。</p>
                  <button>登记退款</button>
                </form>
              </details>
            )}
          </article>
        ))}
        {orders.length > 50 && (
          <Link href={'/admin?before=' + orders[49]!.id}>更早订单 →</Link>
        )}
      </section>
    </>
  );
}
