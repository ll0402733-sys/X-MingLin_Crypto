import Link from 'next/link';
import { notFound } from 'next/navigation';
import { currentCode, origin } from '@/lib/auth';
import { findOrder, statusText } from '@/lib/orders';
import { fenToMoney, gateway, signZpay } from '@/lib/zpay';
export default async function Pay({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params,
    code = await currentCode(),
    o = await findOrder(code);
  if (!o || o.id !== id) notFound();
  const g = gateway(),
    canPay = o.status === 'pending' && g && o.merchant === g.pid;
  const fields = canPay
    ? {
        pid: g.pid,
        type: 'alipay',
        out_trade_no: id,
        notify_url: origin() + '/api/payments/alipay/notify',
        return_url: origin() + '/orders',
        name:
          o.product_name
            .replace(/[&=\u0000-\u001f]/g, ' ')
            .trim()
            .slice(0, 100) || '商城商品',
        money: fenToMoney(o.total),
      }
    : null;
  return (
    <section className="narrow">
      <h1>订单付款</h1>
      <article>
        <small>{statusText[o.status]}</small>
        <h2>{o.product_name}</h2>
        <p>{o.quantity} 份 · 应付</p>
        <div className="price">¥{fenToMoney(o.total)}</div>
        <h3>保存游客查询码</h3>
        <code>{code}</code>
        <p>换设备后可用这个码查收交付结果，请自行保管。</p>
        {fields && g && (
          <form method="post" action={g.base + '/submit.php'}>
            {Object.entries({
              ...fields,
              sign: signZpay(fields, g.key),
              sign_type: 'MD5',
            }).map(([k, v]) => (
              <input key={k} type="hidden" name={k} value={v} />
            ))}
            <button>支付宝付款 ¥{fields.money}</button>
          </form>
        )}
        <Link href="/orders">查看订单</Link>
      </article>
    </section>
  );
}
