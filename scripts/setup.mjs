import { readFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import postgres from 'postgres';
if (process.argv.includes('--secrets')) {
  console.log('ADMIN_PASSWORD=' + randomBytes(24).toString('base64url'));
  console.log('SHOP_SECRET=' + randomBytes(32).toString('base64url'));
} else {
  if (
    !process.env.DATABASE_URL ||
    (process.env.ADMIN_PASSWORD || '').length < 20 ||
    (process.env.SHOP_SECRET || '').length < 43
  )
    throw new Error('请先填写 DATABASE_URL，并生成管理密码和 SHOP_SECRET');
  const origin = new URL(process.env.SHOP_ORIGIN || '');
  if (
    origin.origin !== process.env.SHOP_ORIGIN ||
    (origin.protocol !== 'https:' &&
      !(
        origin.protocol === 'http:' &&
        ['localhost', '127.0.0.1'].includes(origin.hostname)
      ))
  )
    throw new Error(
      'SHOP_ORIGIN 请填写不带路径的 HTTPS 站点地址，本机可用 HTTP',
    );
  if (Boolean(process.env.ZPAY_PID) !== Boolean(process.env.ZPAY_KEY))
    throw new Error('请同时填写 ZPAY_PID 和 ZPAY_KEY，或同时留空');
  const sql = postgres(process.env.DATABASE_URL, {
    max: 1,
    onnotice: () => {},
  });
  try {
    const migration = await readFile(
      new URL('../drizzle/0001_free.sql', import.meta.url),
      'utf8',
    );
    await sql.begin(async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(hashtextextended('free-shop-setup',0))`;
      const [other] =
        await tx`SELECT EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
        WHERE c.relkind IN ('r','p') AND n.nspname NOT IN ('pg_catalog','information_schema','free_shop')
        AND n.nspname NOT LIKE 'pg_%') AS found`;
      if (other.found)
        throw new Error('请使用专用数据库，当前数据库含其他业务表');
      await tx.unsafe(migration);
    });
    console.log('单店数据库已就绪');
  } finally {
    await sql.end();
  }
}
