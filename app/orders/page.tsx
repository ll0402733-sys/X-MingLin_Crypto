import Link from 'next/link';
import { currentCode } from '@/lib/auth';
import { findOrder, statusText } from '@/lib/orders';
import { fenToMoney } from '@/lib/zpay';
import { checkPayment, lookup } from '../actions';
export default async function Orders({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; notice?: string }>;
}) {
  const { error, notice } = await searchParams,
    code = await currentCode();
  const o = error ? null : await findOrder(code);
  return (
    <section className="narrow">
      <h1>查询订单</h1>
      <form action={lookup} className="panel">
        <label>
          游客查询码
          <input
            autoComplete="off"
            name="code"
            required
            maxLength={48}
            placeholder="粘贴下单时保存的查询码"
          />
        </label>
        <button>查询</button>
        {error && <p role="alert">{error}</p>}
      </form>
      {notice && <p role="status">{notice}</p>}
      {o && (
        <article>
          <small>{statusText[o.status]}</small>
          <h2>{o.product_name}</h2>
          <p>
            {o.quantity} 份 · ¥{fenToMoney(o.total)}
          </p>
          <small>订单号 {o.id}</small>
          {o.delivery && (
            <>
              <h3>交付结果</h3>
              <p className="preserve">{o.delivery}</p>
            </>
          )}
          {o.refund_fen > 0 && (
            <p>已登记退款 ¥{fenToMoney(o.refund_fen)}，原支付渠道处理。</p>
          )}
          {o.status === 'pending' && (
            <Link href={'/pay/' + o.id}>继续付款 →</Link>
          )}
          {!o.trade_no && (
            <form action={checkPayment}>
              <button className="secondary">核对支付结果</button>
            </form>
          )}
          <details>
            <summary>查看本单查询码</summary>
            <code>{code}</code>
          </details>
        </article>
      )}
    </section>
  );
}
