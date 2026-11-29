import { cache } from 'react';
import { randomUUID } from 'node:crypto';
import { db, field, integer, reject } from './db';
import { moneyToFen } from './zpay';
export type Product = {
  id: string;
  name: string;
  category: string;
  description: string;
  image: string;
  price: number;
  stock: number;
  active: boolean;
  rank: number;
  revision: number;
};
export type Settings = {
  name: string;
  notice: string;
  logo: string;
  contact: string;
};
export const settings = cache(
  async () =>
    (await db()<Settings[]>`SELECT * FROM free_shop.settings WHERE id=1`)[0]!,
);
export async function products(all = false) {
  return db()<
    Product[]
  >`SELECT * FROM free_shop.products WHERE active OR ${all} ORDER BY rank,name,id`;
}
function imageUrl(value: string) {
  if (!value) return '';
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return reject('图片请填写完整的 HTTPS 地址');
  }
  if (url.protocol !== 'https:' || url.username || url.password)
    reject('图片须用 HTTPS 地址');
  return url.href;
}
export async function saveSettings(data: FormData) {
  await db()`UPDATE free_shop.settings SET name=${field(data, 'name', 60)}, logo=${imageUrl(field(data, 'logo', 1000, false))},
    notice=${field(data, 'notice', 600, false)},contact=${field(data, 'contact', 200, false)} WHERE id=1`;
}
export async function saveProduct(data: FormData) {
  const price = moneyToFen(field(data, 'price', 16));
  if (!price || price > 10000000) reject('零售价应在 ¥0.01 至 ¥100,000 之间');
  const row = {
    name: field(data, 'name', 100),
    category: field(data, 'category', 60),
    description: field(data, 'description', 1800, false),
    image: imageUrl(field(data, 'image', 1000, false)),
    price,
    stock: integer(field(data, 'stock', 10), 0, 10000000),
    rank: integer(field(data, 'rank', 8), 0, 1000000),
    active: data.get('active') === 'on',
  };
  const id = field(data, 'id', 36, false),
    sql = db();
  if (!id) {
    await sql`INSERT INTO free_shop.products ${sql({ id: randomUUID(), ...row })}`;
    return;
  }
  const revision = integer(field(data, 'revision', 12), 1, 2147483647);
  const updated =
    await sql`UPDATE free_shop.products SET ${sql(row)}, revision=revision+1 WHERE id=${id} AND revision=${revision} RETURNING id`;
  if (!updated.length) reject('库存或商品已变动，请刷新后重试');
}
