import postgres from 'postgres';
let pool: ReturnType<typeof postgres> | undefined;
export function db() {
  if (!process.env.DATABASE_URL) throw new Error('请先配置独立数据库');
  return (pool ??= postgres(process.env.DATABASE_URL, {
    max: 6,
    prepare: false,
    onnotice: () => {},
  }));
}
export class ShopError extends Error {}
export function reject(message: string): never {
  throw new ShopError(message);
}
export function field(
  data: FormData,
  key: string,
  limit: number,
  required = true,
) {
  const v = data.get(key);
  if (typeof v !== 'string' || v.length > limit || (required && !v.trim()))
    reject('请检查必填内容和长度');
  return v.trim();
}
export function integer(value: string, min: number, max: number) {
  const n = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(n) || n < min || n > max)
    reject('数量或金额超出允许范围');
  return n;
}
export async function limit(bucket: string, maximum: number, seconds: number) {
  const sql = db();
  const [row] =
    await sql`INSERT INTO free_shop.throttle AS t VALUES (${bucket},1,now()+${seconds}*interval '1 second')
    ON CONFLICT(bucket) DO UPDATE SET hits=CASE WHEN t.until_at<=now() THEN 1 ELSE least(t.hits+1,1000000) END,
    until_at=CASE WHEN t.until_at<=now() THEN excluded.until_at ELSE t.until_at END RETURNING hits`;
  if (!row || row.hits > maximum) reject('操作较频繁，请稍后再试');
}
