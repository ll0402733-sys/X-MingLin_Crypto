'use server';
import { redirect } from 'next/navigation';
import { sameSite } from '../actions';
import { login, logout, requireOwner } from '@/lib/auth';
import { limit, field, ShopError } from '@/lib/db';
import { saveProduct, saveSettings } from '@/lib/catalog';
import { deliver, recordRefund } from '@/lib/orders';
import { moneyToFen } from '@/lib/zpay';

async function completed(
  action: () => Promise<void>,
  message: string,
  protectedAction = true,
) {
  await sameSite();
  try {
    if (protectedAction) await requireOwner();
    await action();
  } catch (e) {
    if (e instanceof ShopError)
      redirect('/admin?error=' + encodeURIComponent(e.message));
    throw e;
  }
  redirect('/admin?notice=' + encodeURIComponent(message));
}
export async function signIn(data: FormData) {
  await completed(
    async () => {
      await limit('owner-login', 25, 300);
      await login(field(data, 'password', 160));
    },
    '已登录',
    false,
  );
}
export async function signOut() {
  await completed(logout, '已退出');
}
export async function editShop(data: FormData) {
  await completed(() => saveSettings(data), '店铺设置已保存');
}
export async function editProduct(data: FormData) {
  await completed(() => saveProduct(data), '商品已保存');
}
export async function fulfill(data: FormData) {
  await completed(
    () => deliver(field(data, 'id', 32), field(data, 'delivery', 2000)),
    '已交付，买家可查收',
  );
}
export async function refund(data: FormData) {
  await completed(
    () =>
      recordRefund(
        field(data, 'id', 32),
        moneyToFen(field(data, 'amount', 15)) || 0,
        field(data, 'reference', 120),
      ),
    '退款记录已保存',
  );
}
