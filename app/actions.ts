'use server';
import { redirect } from 'next/navigation';
import { headers } from 'next/headers';
import { field, integer, limit, ShopError } from '@/lib/db';
import { currentCode, rememberOrder, normalizeCode, origin } from '@/lib/auth';
import { checkout, findOrder, refreshPayment } from '@/lib/orders';

export async function sameSite() {
  if ((await headers()).get('origin') !== origin())
    throw new ShopError('页面地址已变更，请重新打开商城');
}
export async function checkPayment() {
  await sameSite();
  try {
    await refreshPayment(await currentCode());
  } catch (e) {
    redirect(
      '/orders?notice=' +
        encodeURIComponent(
          e instanceof ShopError ? e.message : '通道暂时无法查单，请稍后再试',
        ),
    );
  }
  redirect('/orders');
}
export async function buy(data: FormData) {
  await sameSite();
  let id: string;
  try {
    await limit('new-orders', 120, 60);
    const order = await checkout(
      field(data, 'product', 36),
      integer(field(data, 'quantity', 3), 1, 99),
      integer(field(data, 'price', 10), 1, 10000000),
      field(data, 'request', 32),
    );
    await rememberOrder(order.code);
    id = order.id;
  } catch (error) {
    if (error instanceof ShopError)
      redirect('/?error=' + encodeURIComponent(error.message));
    throw error;
  }
  redirect('/pay/' + id);
}
export async function lookup(data: FormData) {
  await sameSite();
  const code = normalizeCode(String(data.get('code') || ''));
  try {
    await limit('guest-lookup', 240, 60);
    if (!(await findOrder(code)))
      throw new ShopError('没有找到订单，请核对完整查询码');
    await rememberOrder(code);
  } catch (error) {
    if (error instanceof ShopError)
      redirect('/orders?error=' + encodeURIComponent(error.message));
    throw error;
  }
  redirect('/orders');
}
