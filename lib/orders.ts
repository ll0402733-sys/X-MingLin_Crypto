import { randomInt } from 'node:crypto';
import { db, limit, reject } from './db';
import { digest, guestCode, normalizeCode } from './auth';
import { createZpayClient, gateway, moneyToFen, type ZpayOrder } from './zpay';

type Order = {
  id: string;
  product_id: string;
  product_name: string;
  quantity: number;
  total: number;
  status: keyof typeof statusText;
  merchant: string;
  trade_no: string | null;
  delivery: string;
  refund_fen: number;
  refund_ref: string;
  expires_at: Date;
  created_at: Date;
};
export const statusText = {
  pending: '待付款',
  paid: '等待交付',
  review: '已收款 · 待店主核对库存',
  delivered: '已交付',
  expired: '已过期',
  refunded: '已全额退款',
};
export async function releaseExpired() {
  const sql = db();
  await sql.begin(async (tx) => {
    const released = await tx<
      { product_id: string; quantity: number }[]
    >`UPDATE free_shop.orders SET status='expired' WHERE id IN
      (SELECT id FROM free_shop.orders WHERE status='pending' AND expires_at<=now() ORDER BY id LIMIT 200 FOR UPDATE SKIP LOCKED)
      RETURNING product_id,quantity`;
    const sums = new Map<string, number>();
    for (const r of released)
      sums.set(r.product_id, (sums.get(r.product_id) ?? 0) + r.quantity);
    for (const id of [...sums.keys()].sort())
      await tx`UPDATE free_shop.products SET stock=stock+${sums.get(id)!},revision=revision+1 WHERE id=${id}`;
  });
}
export async function checkout(
  product: string,
  quantity: number,
  price: number,
  requestKey: string,
) {
  const config = gateway();
  if (!config) reject('店主尚未开启收款');
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 99)
    reject('每单可购买 1 至 99 份');
  const code = guestCode(requestKey),
    hash = digest(code);
  await releaseExpired();
  const id = await db().begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(hashtextextended(${hash},0))`;
    const [old] =
      await tx`SELECT id,product_id,quantity FROM free_shop.orders WHERE lookup_hash=${hash}`;
    if (old) {
      if (old.product_id !== product || old.quantity !== quantity)
        reject('此表单已经提交，请刷新后再购买');
      return old.id as string;
    }
    const [p] =
      await tx`UPDATE free_shop.products SET stock=stock-${quantity},revision=revision+1
      WHERE id=${product} AND active AND price=${price} AND stock>=${quantity} RETURNING name,price`;
    if (!p) reject('商品价格或库存已变化，请刷新商品页');
    const id =
      Date.now().toString() +
      Array.from({ length: 19 }, () => randomInt(10)).join('');
    await tx`INSERT INTO free_shop.orders (id,lookup_hash,product_id,product_name,quantity,total,merchant)
      VALUES (${id},${hash},${product},${p.name},${quantity},${p.price * quantity},${config.pid})`;
    return id;
  });
  return { id, code };
}
export async function findOrder(code: string) {
  const normalized = normalizeCode(code);
  if (!/^[0-9A-F]{32}$/.test(normalized)) return null;
  await releaseExpired();
  return (
    (
      await db()<
        Order[]
      >`SELECT * FROM free_shop.orders WHERE lookup_hash=${digest(normalized)}`
    )[0] || null
  );
}
export async function recentOrders(before?: string) {
  return db()<
    Order[]
  >`SELECT * FROM free_shop.orders WHERE id<${before && /^\d{32}$/.test(before) ? before : '~'} ORDER BY id DESC LIMIT 51`;
}
export async function settlePayment(id: string, trade: string, amount: number) {
  const config = gateway();
  if (!config) return false;
  const [known] =
    await db()`SELECT total,merchant FROM free_shop.orders WHERE id=${id}`;
  if (!known || known.total !== amount || known.merchant !== config.pid)
    return false;
  const q = await createZpayClient(
    config.base,
    config.pid,
    config.key,
  ).queryOrder(id);
  if (!q || q.tradeNo !== trade) return false;
  return applyReceipt(id, config.pid, amount, q);
}
export async function refreshPayment(code: string) {
  const o = await findOrder(code),
    config = gateway();
  if (!o || !config || o.merchant !== config.pid) reject('无法核对该订单');
  if (o.trade_no) return;
  await limit('check-' + o.id, 3, 60);
  const q = await createZpayClient(
    config.base,
    config.pid,
    config.key,
  ).queryOrder(o.id);
  if (!q || !(await applyReceipt(o.id, config.pid, o.total, q)))
    reject('通道尚未确认到账，请稍后再查');
}
async function applyReceipt(
  id: string,
  merchant: string,
  amount: number,
  q: ZpayOrder,
) {
  if (
    q.status !== 1 ||
    q.pid !== merchant ||
    q.type !== 'alipay' ||
    q.outTradeNo !== id ||
    !/^[a-zA-Z0-9_-]{1,100}$/.test(q.tradeNo) ||
    moneyToFen(q.money) !== amount
  )
    return false;
  const trade = q.tradeNo;
  return db().begin(async (tx) => {
    const [order] = await tx<
      Order[]
    >`SELECT * FROM free_shop.orders WHERE id=${id} FOR UPDATE`;
    if (!order) return false;
    if (order.trade_no) return order.trade_no === trade;
    let status = 'paid';
    if (order.status === 'expired') {
      const stock =
        await tx`UPDATE free_shop.products SET stock=stock-${order.quantity},revision=revision+1
        WHERE id=${order.product_id} AND stock>=${order.quantity} RETURNING id`;
      if (!stock.length) status = 'review';
    } else if (order.status !== 'pending') return false;
    await tx`UPDATE free_shop.orders SET status=${status},trade_no=${trade} WHERE id=${id}`;
    return true;
  });
}
export async function deliver(id: string, result: string) {
  await db().begin(async (tx) => {
    const [o] = await tx<
      Order[]
    >`SELECT * FROM free_shop.orders WHERE id=${id} FOR UPDATE`;
    if (!o || !['paid', 'review'].includes(o.status))
      reject('当前订单不能交付，请核对订单和退款状态');
    if (o.status === 'review') {
      const stock =
        await tx`UPDATE free_shop.products SET stock=stock-${o.quantity},revision=revision+1 WHERE id=${o.product_id} AND stock>=${o.quantity} RETURNING id`;
      if (!stock.length) reject('本单尚未预留库存，请先补货或核实退款');
    }
    await tx`UPDATE free_shop.orders SET status='delivered',delivery=${result} WHERE id=${id}`;
  });
}
export async function recordRefund(
  id: string,
  amount: number,
  reference: string,
) {
  if (!Number.isSafeInteger(amount) || amount <= 0)
    reject('请输入实际退款金额');
  await db().begin(async (tx) => {
    const [order] = await tx<
      Order[]
    >`SELECT * FROM free_shop.orders WHERE id=${id} FOR UPDATE`;
    const [prior] =
      await tx`SELECT order_id,amount FROM free_shop.refunds WHERE reference=${reference}`;
    if (prior && prior.order_id === id && prior.amount === amount) return;
    if (
      prior ||
      !order ||
      !['paid', 'delivered', 'review'].includes(order.status) ||
      order.refund_fen + amount > order.total
    )
      reject('退款流水重复或金额超出剩余实付');
    await tx`INSERT INTO free_shop.refunds(reference,order_id,amount) VALUES (${reference},${id},${amount})`;
    await tx`UPDATE free_shop.orders SET refund_fen=refund_fen+${amount},refund_ref=${reference},refunded_at=now(),
      status=CASE WHEN refund_fen+${amount}=total THEN 'refunded' ELSE status END WHERE id=${id}`;
  });
}
