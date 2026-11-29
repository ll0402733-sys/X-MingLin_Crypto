import {
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';
import { cookies } from 'next/headers';
import { db, reject } from './db';

export function origin() {
  const url = new URL(process.env.SHOP_ORIGIN || '');
  if (
    url.origin !== process.env.SHOP_ORIGIN ||
    (url.protocol !== 'https:' &&
      !(
        url.protocol === 'http:' &&
        ['localhost', '127.0.0.1'].includes(url.hostname)
      ))
  ) {
    throw new Error('SHOP_ORIGIN 应为 HTTPS 站点地址，本机可用 HTTP');
  }
  return url.origin;
}
function secret() {
  const value = process.env.SHOP_SECRET;
  if (!value || value.length < 43) throw new Error('请生成 SHOP_SECRET');
  return value;
}
export function digest(text: string) {
  return createHash('sha256').update(text).digest('hex');
}
export function guestCode(requestKey: string) {
  if (!/^[a-f0-9]{32}$/.test(requestKey))
    reject('订单页面已失效，请返回商品页');
  return createHmac('sha256', secret())
    .update('order:' + requestKey)
    .digest('hex')
    .slice(0, 32)
    .toUpperCase();
}
export function normalizeCode(raw: string) {
  return raw.trim().replace(/[-\s]/g, '').toUpperCase();
}
const cookieOptions = () => ({
  httpOnly: true,
  secure: origin().startsWith('https:'),
  sameSite: 'lax' as const,
  path: '/',
});
export async function rememberOrder(code: string) {
  (await cookies()).set('free_order', code, {
    ...cookieOptions(),
    maxAge: 60 * 60 * 24 * 30,
  });
}
export async function currentCode() {
  return (await cookies()).get('free_order')?.value || '';
}
export async function login(password: string) {
  const configured = process.env.ADMIN_PASSWORD || '';
  if (
    configured.length < 20 ||
    !timingSafeEqual(
      Buffer.from(digest(password)),
      Buffer.from(digest(configured)),
    )
  )
    reject('登录信息有误');
  const token = randomBytes(32).toString('hex');
  const hash = sessionHash(token);
  const sql = db();
  await sql`DELETE FROM free_shop.sessions WHERE expires_at<=now()`;
  await sql`INSERT INTO free_shop.sessions VALUES (${hash},now()+interval '8 hours')`;
  (await cookies()).set('free_owner', token, {
    ...cookieOptions(),
    maxAge: 28800,
  });
}
function sessionHash(token: string) {
  return createHmac('sha256', secret())
    .update('owner:' + process.env.ADMIN_PASSWORD + ':' + token)
    .digest('hex');
}
export async function owner() {
  const token = (await cookies()).get('free_owner')?.value;
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return false;
  return (
    (
      await db()`SELECT 1 FROM free_shop.sessions WHERE hash=${sessionHash(token)} AND expires_at>now()`
    ).length === 1
  );
}
export async function requireOwner() {
  if (!(await owner())) reject('请重新登录后台');
}
export async function logout() {
  const jar = await cookies(),
    token = jar.get('free_owner')?.value;
  if (token)
    await db()`DELETE FROM free_shop.sessions WHERE hash=${sessionHash(token)}`;
  jar.delete('free_owner');
}
