import Link from 'next/link';
import { randomBytes } from 'node:crypto';
import { products, settings } from '@/lib/catalog';
import { releaseExpired } from '@/lib/orders';
import { fenToMoney, gateway } from '@/lib/zpay';
import { buy } from './actions';
export default async function Store({
  searchParams,
}: {
  searchParams: Promise<{ category?: string; error?: string }>;
}) {
  const query = await searchParams;
  await releaseExpired();
  const [catalog, shop] = await Promise.all([products(), settings()]);
  const categories = [...new Set(catalog.map((p) => p.category))],
    active = query.category || '';
  return (
    <>
      <section className="intro">
        <h1>在售商品</h1>
        {shop.notice && <p className="preserve">{shop.notice}</p>}
      </section>
      {query.error && <p role="alert">{query.error}</p>}
      <nav className="filters" aria-label="商品分类">
        {['', ...categories].map((c) => (
          <Link
            key={c}
            aria-current={c === active ? 'page' : undefined}
            href={c ? '/?category=' + encodeURIComponent(c) : '/'}
          >
            {c || '全部商品'}
          </Link>
        ))}
      </nav>
      <div className="grid">
        {catalog
          .filter((p) => !active || p.category === active)
          .map((p) => (
            <article key={p.id}>
              {p.image && (
                <img className="product-image" alt={p.name} src={p.image} />
              )}
              <small>{p.category}</small>
              <h2>{p.name}</h2>
              <p className="preserve">{p.description}</p>
              <div className="price">¥{fenToMoney(p.price)}</div>
              <small>{p.stock ? '可售 ' + p.stock + ' 份' : '暂时售罄'}</small>
              <form action={buy} className="buy">
                <input type="hidden" name="product" value={p.id} />
                <input type="hidden" name="price" value={p.price} />
                <input
                  type="hidden"
                  name="request"
                  value={randomBytes(16).toString('hex')}
                />
                <label>
                  数量
                  <input
                    type="number"
                    name="quantity"
                    min="1"
                    max={Math.min(99, p.stock) || 1}
                    defaultValue="1"
                    required
                  />
                </label>
                <button disabled={!p.stock || !gateway()}>
                  {gateway() ? '下单' : '收款暂未开启'}
                </button>
              </form>
            </article>
          ))}
      </div>
      {!catalog.some((p) => !active || p.category === active) && (
        <p>暂无在售商品。</p>
      )}
    </>
  );
}
