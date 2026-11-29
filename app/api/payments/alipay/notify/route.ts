import { gateway, validNotify } from '@/lib/zpay';
import { settlePayment } from '@/lib/orders';
export const dynamic = 'force-dynamic';
export async function GET(request: Request) {
  const config = gateway();
  const fail = (status: number) =>
    new Response('fail', { status, headers: { 'Cache-Control': 'no-store' } });
  if (!config) return fail(503);
  let callback;
  try {
    if (request.url.length > 8192) return fail(400);
    callback = validNotify(new URL(request.url).search, config);
  } catch {
    return fail(400);
  }
  if (!callback) return fail(400);
  try {
    if (!(await settlePayment(callback.id, callback.trade, callback.amount)))
      return fail(409);
    return new Response('success', {
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch {
    return fail(503);
  }
}
