/**
 * POST /api/quote-pay : 견적 손님의 보증금 결제 화면(/quote#t=<payToken>)이 부른다. 규칙은 _shared/quote-pay.js.
 *   { payToken, action: 'view' }                → 금액과 날짜
 *   { payToken, action: 'order', agreed: true } → PayPal 주문 번호
 *   { payToken, action: 'capture', orderID }    → 청구
 * payToken 은 주소의 # 뒤에서만 오고 본문으로만 받는다. 답의 state: open · agree · checking · busy · declined · paid · refunded · closed.
 * 새로 만드는 것과 청구는 두 스위치(견적과 보증금, 링크로 받기)가 모두 켜져 있을 때만. 이미 낸 손님이 보는 것은 꺼도 된다.
 */
import { initAdminDb } from './_shared/firebase-admin.js';
import { getFailClosedRuntimeFlag } from './_shared/runtime-flags.js';
import { captureError } from './_shared/sentry.js';
import { DEPOSIT_QUOTE_FLAG } from './_shared/deposit-quote.js';
import { QUOTE_PAY_FLAG } from './_shared/quote-pay.js';
import { liveQuotePay } from './_shared/quote-pay-live.js';

export const maxDuration = 60;
export const config = { runtime: 'nodejs' };

const HEADERS = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff' };
const send = (res, status, body) => { res.writeHead(status, HEADERS); return res.end(JSON.stringify(body)); };

async function defaultLoad() {
  const db = initAdminDb('quote-pay');
  return db ? { pay: liveQuotePay(db), on: async () => await getFailClosedRuntimeFlag(db, DEPOSIT_QUOTE_FLAG) && getFailClosedRuntimeFlag(db, QUOTE_PAY_FLAG) } : null;
}

export function createQuotePayHandler({ load = defaultLoad } = {}) {
  return async (req, res) => {
    if (req.method !== 'POST') return send(res, 405, { ok: false, code: 'METHOD_NOT_ALLOWED' });
    let body = req.body;
    if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = null; } }
    const { payToken, action, agreed, orderID } = body && typeof body === 'object' ? body : {};
    if (!['view', 'order', 'capture'].includes(action) || (action === 'capture' && !/^[A-Z0-9]{10,40}$/.test(String(orderID || '')))) return send(res, 400, { ok: false, code: 'BAD_REQUEST' });
    try {
      const { pay, on } = await load() || {};
      if (!pay) return send(res, 503, { ok: false, code: 'UNAVAILABLE' });
      const enabled = await on();
      let data = null;
      if (action === 'view') {
        data = await pay.view(payToken);
        if (data && data.state === 'open' && !enabled) data = { state: 'closed' };
      } else if (!enabled) return send(res, 200, { ok: true, data: { state: 'closed' } });
      else data = action === 'order' ? await pay.order(payToken, agreed) : await pay.capture(payToken, String(orderID));
      return data ? send(res, 200, { ok: true, data }) : send(res, 404, { ok: false, code: 'NOT_FOUND' });
    } catch (error) {
      console.error('[quote-pay] failed:', action, error && error.message); // 링크와 손님 정보는 남기지 않는다
      await captureError(error, { route: '/api/quote-pay', method: 'POST' }).catch(() => undefined);
      return send(res, 500, { ok: false, code: 'UNKNOWN' });
    }
  };
}

export default createQuotePayHandler();
