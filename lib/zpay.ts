import { createHash, timingSafeEqual } from 'node:crypto';
// ------------------------------------------------------------------ 签名

/** 去掉 `sign`、`sign_type` 与空值；按键名 ASCII 升序拼 `k=v`（原值，不做 URL 编码），用 `&` 连接后直接接上 key，取 MD5 小写 hex。 */
export function signZpay(params: Record<string, string>, key: string): string {
  const text = Object.keys(params)
    .filter((k) => k !== 'sign' && k !== 'sign_type' && params[k] !== '')
    .sort() // 按 UTF-16 码元比较，ASCII 键即 ASCII 序
    .map((k) => `${k}=${params[k]}`)
    .join('&');
  return createHash('md5').update(`${text}${key}`, 'utf8').digest('hex');
}

// ------------------------------------------------------------------ 回调 query

const badQuery = () => new Error('回调格式不正确');

/** 控制字符：0x00–0x1f 与 0x7f。 */
const CONTROL_CHAR = /[\u0000-\u001f\u007f]/;

function decodePart(raw: string): string {
  try {
    // 非法的 %XX、解出来不是合法 UTF-8 都会抛 URIError。
    return decodeURIComponent(raw.replace(/\+/g, ' '));
  } catch {
    throw badQuery();
  }
}

/**
 * 严格解析 query（可带开头的 `?`）：每段必须是 `k=v` 且键非空；按 `decodeURIComponent` 解码（`+` 视为空格）。
 * 重复键（按解码后的键比）、键或值含控制字符、百分号编码不合法 / 不是 UTF-8 → 400 `bad_query`。
 * 返回无原型对象，键名叫 `__proto__` 也只是普通字段。
 */
export function parseQueryStrict(qs: string): Record<string, string> {
  const result = Object.create(null) as Record<string, string>;
  const text = qs.startsWith('?') ? qs.slice(1) : qs;
  if (text === '') return result;
  for (const part of text.split('&')) {
    const eq = part.indexOf('=');
    if (eq <= 0) throw badQuery();
    const key = decodePart(part.slice(0, eq));
    const value = decodePart(part.slice(eq + 1));
    if (
      key === '' ||
      CONTROL_CHAR.test(key) ||
      CONTROL_CHAR.test(value) ||
      key in result
    )
      throw badQuery();
    result[key] = value;
  }
  return result;
}

// ------------------------------------------------------------------ 金额

const MONEY_PATTERN = /^(\d{1,9})(?:\.(\d{1,2}))?$/;

/** `135` / `135.0` / `135.00` → 13500；其余写法（科学计数、负号、空白、三位小数等）→ null。 */
export function moneyToFen(s: string): number | null {
  const m = MONEY_PATTERN.exec(s);
  if (m === null) return null;
  const yuan = Number(m[1]);
  const cents = Number((m[2] ?? '').padEnd(2, '0'));
  return yuan * 100 + cents;
}

/** 分 → 两位小数的元：13500 → `135.00`。 */
export function fenToMoney(fen: number): string {
  if (!Number.isSafeInteger(fen) || fen < 0)
    throw new RangeError('金额必须是非负整数分');
  return `${Math.floor(fen / 100)}.${String(fen % 100).padStart(2, '0')}`;
}

// ------------------------------------------------------------------ 查单

export interface ZpayOrder {
  /** 1 = 已支付。 */
  status: number;
  /** 元，原样字符串。 */
  money: string;
  tradeNo: string;
  pid: string;
  type: string;
  outTradeNo: string;
}

export interface ZpayClient {
  /**
   * 查无此单（code 不是 1，数字或字符串都认）、或 trade_no / pid / type / out_trade_no / money 缺失或类型不对 → null（未确认）；
   * 网络错误、超时、HTTP 非 2xx、正文不是 JSON 对象 → 503 `upstream`。
   */
  queryOrder(outTradeNo: string): Promise<ZpayOrder | null>;
}

const QUERY_TIMEOUT_MS = 4000;
const MAX_QUERY_RESPONSE_BYTES = 64 * 1024;

/** A query result is small; cap both declared and chunked bodies before JSON allocation. */
async function readQueryResponse(res: Response): Promise<string> {
  const declared = Number(res.headers.get('content-length') ?? '');
  if (Number.isFinite(declared) && declared > MAX_QUERY_RESPONSE_BYTES) {
    await res.body?.cancel().catch(() => undefined);
    throw new Error('Payment query response exceeds byte limit');
  }
  if (res.body === null) return '';
  const reader = res.body.getReader(),
    chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_QUERY_RESPONSE_BYTES) {
        await reader.cancel().catch(() => undefined);
        throw new Error('Payment query response exceeds byte limit');
      }
      chunks.push(value);
    }
    return new TextDecoder('utf-8', { fatal: true }).decode(
      Buffer.concat(chunks),
    );
  } finally {
    reader.releaseLock();
  }
}

/** Only documented integer numbers/strings; booleans and arrays are never payment states. */
function integerField(value: unknown): number | null {
  if (typeof value === 'string' && /^(0|[1-9]\d*)$/.test(value))
    value = Number(value);
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
    ? value
    : null;
}

const upstreamUnavailable = () => new Error('支付通道暂时无法确认到账');

/** 真实查单：`GET {base}/api.php?act=order&pid=&key=&out_trade_no=`。日志只记错误类型名（请求地址里有 key）。 */
export function createZpayClient(
  baseUrl: string,
  pid: string,
  key: string,
  timeoutMs = QUERY_TIMEOUT_MS,
): ZpayClient {
  const base = baseUrl.replace(/\/+$/, '');
  return {
    async queryOrder(outTradeNo) {
      const query = new URLSearchParams({
        act: 'order',
        pid,
        key,
        out_trade_no: outTradeNo,
      });
      let data: unknown;
      try {
        const res = await fetch(`${base}/api.php?${query.toString()}`, {
          method: 'GET',
          signal: AbortSignal.timeout(timeoutMs),
          cache: 'no-store',
          redirect: 'error',
        });
        if (!res.ok) {
          await res.body?.cancel().catch(() => undefined);
          console.error(`[zpay] 查单返回 HTTP ${res.status}`);
          throw upstreamUnavailable();
        }
        data = JSON.parse(await readQueryResponse(res));
      } catch (err) {
        console.error(
          `[zpay] 查单请求失败：${err instanceof Error ? err.name : typeof err}`,
        );
        throw upstreamUnavailable();
      }
      if (typeof data !== 'object' || data === null || Array.isArray(data)) {
        console.error('[zpay] 查单返回的不是 JSON 对象');
        throw upstreamUnavailable();
      }
      const d = data as Record<string, unknown>;
      // 数字和整数字符串兼容，异常类型绝不强转为已付款。
      const status = integerField(d.status);
      if (integerField(d.code) !== 1 || status === null) return null;
      // 其余字段只认非空字符串或安全整数（金额可带小数）；缺失、空串、大数失精、对象等 → 视为未确认（null），绝不强转。
      const fields = {
        money: textField(d.money, true),
        tradeNo: textField(d.trade_no),
        pid: textField(d.pid),
        type: textField(d.type),
        outTradeNo: textField(d.out_trade_no),
      };
      if (Object.values(fields).some((v) => v === null)) return null;
      return { status, ...(fields as Record<keyof typeof fields, string>) };
    },
  };
}

/**
 * 查单返回的文本字段：非空字符串原样；数字只收安全整数（`allowFraction` 时也收有限的小数，供金额用）并转成字符串；
 * 其余（缺失、null、空串、布尔、对象、超出安全整数范围的数）→ null。
 */
function textField(value: unknown, allowFraction = false): string | null {
  if (typeof value === 'string') return value === '' ? null : value;
  if (typeof value !== 'number') return null;
  if (
    Number.isSafeInteger(value) ||
    (allowFraction &&
      Number.isFinite(value) &&
      Math.abs(value) < Number.MAX_SAFE_INTEGER)
  ) {
    return String(value);
  }
  return null;
}

export function gateway() {
  const pid = process.env.ZPAY_PID,
    key = process.env.ZPAY_KEY;
  if (!pid || !key) return null;
  const base = 'https://zpayz.cn';
  const local = process.env.FREE_SHOP_TEST_GATEWAY;
  if (
    local &&
    process.env.NODE_ENV !== 'production' &&
    /^http:\/\/127\.0\.0\.1:\d+$/.test(local)
  )
    return { base: local, pid, key };
  return { base, pid, key };
}
export function validNotify(raw: string, config: { pid: string; key: string }) {
  const p = parseQueryStrict(raw);
  if (
    p.pid !== config.pid ||
    p.type !== 'alipay' ||
    p.trade_status !== 'TRADE_SUCCESS' ||
    p.sign_type !== 'MD5' ||
    !/^\d{32}$/.test(p.out_trade_no ?? '') ||
    !/^[a-zA-Z0-9_-]{1,100}$/.test(p.trade_no ?? '') ||
    !/^[a-f0-9]{32}$/.test(p.sign ?? '') ||
    !p.money ||
    !moneyToFen(p.money)
  )
    return null;
  if (
    !timingSafeEqual(Buffer.from(signZpay(p, config.key)), Buffer.from(p.sign!))
  )
    return null;
  return {
    id: p.out_trade_no!,
    trade: p.trade_no!,
    amount: moneyToFen(p.money)!,
  };
}
