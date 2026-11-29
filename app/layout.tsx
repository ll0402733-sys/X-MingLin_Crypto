import Link from 'next/link';
import type { Metadata } from 'next';
import { settings } from '@/lib/catalog';
import './globals.css';
export const dynamic = 'force-dynamic';
export async function generateMetadata(): Promise<Metadata> {
  return { title: (await settings()).name };
}
export default async function Layout({
  children,
}: {
  children: React.ReactNode;
}) {
  const shop = await settings();
  return (
    <html lang="zh-CN">
      <body>
        <header>
          <div className="bar">
            <Link className="brand" href="/">
              {shop.logo && (
                <img src={shop.logo} alt="" width="32" height="32" />
              )}
              {shop.name}
            </Link>
            <nav>
              <Link href="/">商品</Link>
              <Link href="/orders">查订单</Link>
            </nav>
          </div>
        </header>
        <main>{children}</main>
        <footer>
          <span>{shop.name}</span>
          {shop.contact && <span>客服 · {shop.contact}</span>}
        </footer>
      </body>
    </html>
  );
}
