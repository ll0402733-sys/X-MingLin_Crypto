import { test, expect } from '@playwright/test';
import { randomBytes, randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import type EmbeddedPostgres from 'embedded-postgres';
import postgres from 'postgres';
import {
  checkout,
  deliver,
  recordRefund,
  releaseExpired,
  refreshPayment,
} from '../lib/orders';
import { db } from '../lib/db';
import { signZpay } from '../lib/zpay';

const pid = 'fixture',
  key = randomBytes(32).toString('hex'),
  password = randomBytes(24).toString('hex');
let shop = '',
  gateway = '',
  pg: EmbeddedPostgres,
  sql: ReturnType<typeof postgres>,
  next: ChildProcess,
  mock: Server;
const receipts = new Map<string, Record<string, string>>();
async function listen(server: Server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return (server.address() as AddressInfo).port;
}
async function port() {
  const s = createServer();
  const n = await listen(s);
  await new Promise<void>((r) => s.close(() => r()));
  return n;
}
async function notify(id: string, changes: Record<string, string> = {}) {
  const receipt = receipts.get(id)!;
  const fields = {
    pid,
    type: 'alipay',
    name: '测试商品',
    out_trade_no: id,
    trade_no: receipt.trade_no!,
    money: receipt.money!,
    trade_status: 'TRADE_SUCCESS',
    ...changes,
  };
  return fetch(
    shop +
      '/api/payments/alipay/notify?' +
      new URLSearchParams({
        ...fields,
        sign: signZpay(fields, key),
        sign_type: 'MD5',
      }),
  );
}
test.beforeAll(async () => {
  test.setTimeout(180000);
  const before = new Set(process.listeners('beforeExit')),
    exit = new Set(process.listeners('exit'));
  const { default: PG } = await import('embedded-postgres');
  for (const fn of process.listeners('beforeExit'))
    if (!before.has(fn)) process.removeListener('beforeExit', fn);
  for (const fn of process.listeners('exit'))
    if (!exit.has(fn)) process.removeListener('exit', fn);
  const pgPort = await port(),
    pgPass = randomBytes(24).toString('hex');
  pg = new PG({
    databaseDir: await mkdtemp(path.join(tmpdir(), 'free-shop-test-')),
    user: 'free_fixture',
    password: pgPass,
    port: pgPort,
    authMethod: 'scram-sha-256',
    persistent: false,
    initdbFlags: ['--encoding=UTF8', '--locale=C'],
    postgresFlags: [
      '-c',
      'listen_addresses=127.0.0.1',
      '-c',
      'unix_socket_directories=',
    ],
    onLog: () => {},
    onError: () => {},
  });
  await pg.initialise();
  await pg.start();
  const url =
    'postgres://free_fixture:' + pgPass + '@127.0.0.1:' + pgPort + '/postgres';
  sql = postgres(url, { max: 3, onnotice: () => {} });
  const shopPort = await port();
  shop = 'http://127.0.0.1:' + shopPort;
  mock = createServer(async (req, res) => {
    const u = new URL(req.url || '/', gateway),
      id = u.searchParams.get('out_trade_no') || '';
    if (req.method === 'POST' && u.pathname === '/submit.php') {
      let text = '';
      for await (const chunk of req) text += chunk;
      const f = Object.fromEntries(new URLSearchParams(text));
      if (
        f.sign !== signZpay(f, key) ||
        f.pid !== pid ||
        f.notify_url !== shop + '/api/payments/alipay/notify' ||
        f.return_url !== shop + '/orders'
      ) {
        res.writeHead(400).end();
        return;
      }
      receipts.set(f.out_trade_no!, {
        ...f,
        status: '0',
        trade_no: 'TEST' + f.out_trade_no,
      });
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end('<h1>本机模拟收银台</h1>');
      return;
    }
    if (
      u.pathname === '/api.php' &&
      u.searchParams.get('pid') === pid &&
      u.searchParams.get('key') === key
    ) {
      res.setHeader('Content-Type', 'application/json');
      res.end(
        JSON.stringify(
          receipts.has(id) ? { code: 1, ...receipts.get(id) } : { code: 0 },
        ),
      );
      return;
    }
    res.writeHead(404).end();
  });
  gateway = 'http://127.0.0.1:' + (await listen(mock));
  const env = {
    ...process.env,
    DATABASE_URL: url,
    SHOP_ORIGIN: shop,
    ADMIN_PASSWORD: password,
    SHOP_SECRET: randomBytes(32).toString('hex'),
    ZPAY_PID: pid,
    ZPAY_KEY: key,
    FREE_SHOP_TEST_GATEWAY: gateway,
    NEXT_TELEMETRY_DISABLED: '1',
  };
  Object.assign(process.env, {
    DATABASE_URL: url,
    SHOP_SECRET: env.SHOP_SECRET,
    ZPAY_PID: pid,
    ZPAY_KEY: key,
    FREE_SHOP_TEST_GATEWAY: gateway,
  });
  for (let i = 0; i < 2; i++) {
    const setup = spawn(process.execPath, ['scripts/setup.mjs'], {
      env,
      stdio: 'inherit',
      windowsHide: true,
    });
    const [status] = await once(setup, 'exit');
    expect(status).toBe(0);
  }
  next = spawn(
    process.execPath,
    [
      'node_modules/next/dist/bin/next',
      'dev',
      '--hostname',
      '127.0.0.1',
      '--port',
      String(shopPort),
    ],
    { env, stdio: 'inherit', windowsHide: true },
  );
  for (let i = 0; i < 160; i++) {
    if (next.exitCode !== null) throw new Error('测试商城已停止');
    if (
      await fetch(shop)
        .then((r) => r.ok)
        .catch(() => false)
    )
      return;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error('本地商城启动超时');
});
test.afterAll(async () => {
  if (next && next.exitCode === null) {
    if (process.platform === 'win32') {
      const stop = spawn('taskkill', ['/PID', String(next.pid), '/T', '/F'], {
        stdio: 'ignore',
        windowsHide: true,
      });
      await once(stop, 'exit');
    } else next.kill('SIGTERM');
  }
  if (mock) {
    mock.closeAllConnections();
    await new Promise<void>((r) => mock.close(() => r()));
  }
  if (sql) {
    await db().end();
    await sql.end();
  }
  if (pg) await pg.stop();
});

test('店主上架，游客付款，交付，换设备查单，登记退款', async ({ browser }) => {
  const admin = await browser.newContext(),
    buyer = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const staff = await admin.newPage(),
    page = await buyer.newPage();
  await staff.goto(shop + '/admin');
  await staff.getByLabel('管理密码').fill(password);
  await staff.getByRole('button', { name: '登录', exact: true }).click();
  await staff.getByText('店铺设置', { exact: true }).click();
  await expect(
    staff.getByRole('link', { name: '注册 ZPAY 商户' }),
  ).toHaveAttribute('href', 'https://z-pay.cn/?uid=41298');
  await expect(
    staff.getByRole('link', { name: '注册 ZovoCard 卡台' }),
  ).toHaveAttribute('href', 'https://zovocard.com/register?invite=986WGBY6');
  await staff.getByLabel('店名').fill('测试单店');
  await staff.getByLabel('公告').fill('本地验收公告');
  await staff.getByLabel('客服联系方式').fill('站内测试客服');
  await staff.getByRole('button', { name: '保存店铺' }).click();
  await expect(
    staff.getByText('店铺设置已保存', { exact: true }),
  ).toBeVisible();
  await staff.getByText('添加商品', { exact: true }).click();
  await staff.getByLabel('商品名称').fill('测试商品');
  await staff.getByLabel('分类', { exact: true }).fill('手作');
  await staff.getByLabel('零售价').fill('12.50');
  await staff.getByLabel('可售库存').fill('4');
  await staff.getByRole('button', { name: '保存商品' }).click();
  await expect(staff.getByText(/已上架 · 可售 4/)).toBeVisible();
  await page.goto(shop);
  await expect(page.getByText('本地验收公告')).toBeVisible();
  await page.getByRole('link', { name: '手作' }).click();
  await page.getByLabel('数量').fill('2');
  await page.getByRole('button', { name: '下单' }).click();
  await expect(page.getByRole('heading', { name: '订单付款' })).toBeVisible();
  const code = await page.locator('code').innerText(),
    payPath = new URL(page.url()).pathname,
    id = payPath.split('/').pop()!;
  await expect(
    page.getByRole('button', { name: '支付宝付款 ¥25.00' }),
  ).toBeVisible();
  const other = await browser.newContext(),
    guest = await other.newPage();
  await guest.goto(shop + payPath);
  await expect(guest.getByText(code)).toHaveCount(0);
  await page.getByRole('button', { name: '支付宝付款 ¥25.00' }).click();
  await expect(
    page.getByRole('heading', { name: '本机模拟收银台' }),
  ).toBeVisible();
  expect((await notify(id)).ok).toBe(false);
  receipts.get(id)!.status = '1';
  expect((await notify(id, { money: '24.99' })).ok).toBe(false);
  const twice = await Promise.all([notify(id), notify(id)]);
  expect(await Promise.all(twice.map((r) => r.text()))).toEqual([
    'success',
    'success',
  ]);
  expect((await sql`SELECT stock FROM free_shop.products`)[0]?.stock).toBe(2);
  await staff.reload();
  await staff.getByLabel('交付结果').fill('测试交付已完成');
  await staff.getByRole('button', { name: '确认交付' }).click();
  await guest.goto(shop + '/orders');
  await guest.getByLabel('游客查询码').fill('F'.repeat(32));
  await guest.getByRole('button', { name: '查询', exact: true }).click();
  await expect(guest.getByRole('alert')).toBeVisible();
  await expect(guest.getByText('测试交付已完成')).toHaveCount(0);
  await guest.getByLabel('游客查询码').fill(code);
  await guest.getByRole('button', { name: '查询', exact: true }).click();
  await expect(guest.getByText('测试交付已完成')).toBeVisible();
  await staff.getByText('登记已完成的渠道退款').click();
  await staff.getByLabel('本次实际退款').fill('25.00');
  await staff.getByLabel('渠道退款流水号').fill('LOCAL-REFUND');
  await staff.getByRole('button', { name: '登记退款', exact: true }).click();
  await expect(
    staff.getByRole('status').filter({ hasText: '退款记录已保存' }),
  ).toBeVisible();
  expect(await (await notify(id)).text()).toBe('success');
  await guest.reload();
  await expect(guest.getByText(/已登记退款 ¥25.00/)).toBeVisible();
  expect(
    (await sql`SELECT count(*)::int AS n FROM free_shop.refunds`)[0]?.n,
  ).toBe(1);
  await Promise.all([admin.close(), buyer.close(), other.close()]);
});

test('重复提交、库存竞争、过期迟到款、漏回调核对与分次退款', async () => {
  const product = randomUUID(),
    req = randomBytes(16).toString('hex');
  await sql`INSERT INTO free_shop.products(id,name,category,description,image,price,stock,rank,active)
    VALUES(${product},'库存验收','测试','','',1200,1,1,true)`;
  const order = await checkout(product, 1, 1200, req);
  expect(await checkout(product, 1, 1200, req)).toEqual(order);
  await expect(
    checkout(product, 1, 1200, randomBytes(16).toString('hex')),
  ).rejects.toThrow();
  await sql`UPDATE free_shop.orders SET expires_at=now()-interval '1 minute' WHERE id=${order.id}`;
  await releaseExpired();
  await releaseExpired();
  const attempts = await Promise.allSettled(
    [1, 2].map(() =>
      checkout(product, 1, 1200, randomBytes(16).toString('hex')),
    ),
  );
  expect(attempts.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  receipts.set(order.id, {
    pid,
    type: 'alipay',
    trade_no: 'LATE' + order.id,
    out_trade_no: order.id,
    money: '12.00',
    status: '1',
  });
  await refreshPayment(order.code);
  expect(
    (await sql`SELECT status FROM free_shop.orders WHERE id=${order.id}`)[0]
      ?.status,
  ).toBe('review');
  await expect(deliver(order.id, '待核实')).rejects.toThrow();
  await Promise.all(
    [1, 2].map(() => recordRefund(order.id, 200, 'TEST-LATE-1')),
  );
  await expect(recordRefund(order.id, 1100, 'TEST-TOO-MUCH')).rejects.toThrow();
  await recordRefund(order.id, 1000, 'TEST-LATE-2');
  await refreshPayment(order.code);
  const [o] =
    await sql`SELECT status,refund_fen FROM free_shop.orders WHERE id=${order.id}`;
  expect(o).toEqual({ status: 'refunded', refund_fen: 1200 });
});
