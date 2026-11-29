import test from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import {
  moneyToFen,
  fenToMoney,
  parseQueryStrict,
  signZpay,
  validNotify,
} from '../lib/zpay';
import { createHash } from 'node:crypto';
test('店主指南保留两个独立的邀请注册链接', () => {
  const read = (name: string) => readFileSync(name, 'utf8');
  for (const [doc, url] of [
    ['docs/payments.md', 'https://z-pay.cn/?uid=41298'],
    ['docs/fulfillment.md', 'https://zovocard.com/register?invite=986WGBY6'],
  ] as const) {
    assert.ok(read('README.md').includes('(' + url + ')'));
    assert.ok(read(doc).includes('(' + url + ')'));
  }
});
test('金额只接受整分并可无损往返', () => {
  for (const n of [1, 99, 12500, 990000000])
    assert.equal(moneyToFen(fenToMoney(n)), n);
  for (const n of ['.5', '1.001', '-1', '1e2'])
    assert.equal(moneyToFen(n), null);
});
test('通知严格解析并拒绝重复键', () => {
  assert.throws(() => parseQueryStrict('money=1&money=1'));
  assert.throws(() => parseQueryStrict('a=%'));
});
test('按通道规范排序、排除空字段及签名字段', () => {
  assert.equal(
    signZpay(
      { b: '2', a: '1', empty: '', sign_type: 'MD5', sign: 'x' },
      'test',
    ),
    createHash('md5').update('a=1&b=2test').digest('hex'),
  );
});
test('只接受成功的本商户支付宝通知', () => {
  const cfg = { pid: 'test', key: 'local-fixture' },
    id = '1'.repeat(32);
  const source = {
    pid: cfg.pid,
    trade_no: 'trade1',
    out_trade_no: id,
    type: 'alipay',
    money: '12.45',
    trade_status: 'TRADE_SUCCESS',
    sign_type: 'MD5',
  };
  function query(changes: Record<string, string> = {}) {
    const p = { ...source, ...changes };
    return new URLSearchParams({ ...p, sign: signZpay(p, cfg.key) }).toString();
  }
  assert.deepEqual(validNotify(query(), cfg), {
    id,
    trade: 'trade1',
    amount: 1245,
  });
  for (const change of [
    { pid: 'other' },
    { money: '0' },
    { trade_status: 'PENDING' },
    { type: 'other' },
  ] as Record<string, string>[])
    assert.equal(validNotify(query(change), cfg), null);
  assert.equal(validNotify(query().replace('12.45', '12.46'), cfg), null);
});
