/** quote-pay.js 를 진짜 PayPal, Firestore, 알림에 잇는다. 규칙은 거기에 있다. */
import { FieldValue } from 'firebase-admin/firestore';
import { getPaypalAccessToken, resolveIsSandbox } from './paypal.js';
import { notify } from './notify.js';
import { startOwnerAlert } from './owner-alerts.js';
import { escapeTelegram as esc } from './escape.js';
import { createQuotePay } from './quote-pay.js';
import { usdText } from './deposit-quote.js';

const TIMEOUT_MS = 20_000;

/** 지금 배포가 쓰는 PayPal. 미리보기에서 시험 결제가 안 켜져 있으면 null = 결제하지 않는다. */
export function quotePayEnv() {
  try { return resolveIsSandbox() ? 'sandbox' : 'live'; } catch { return null; }
}

async function call(env, path, { method = 'GET', body, key } = {}) {
  const { accessToken, baseUrl } = await getPaypalAccessToken(env === 'sandbox');
  const res = await fetch(`${baseUrl}/v2/checkout/orders${path}`, {
    method,
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json', Prefer: 'return=representation', ...(key ? { 'PayPal-Request-Id': key } : {}) },
    ...(method === 'POST' ? { body: JSON.stringify(body || {}) } : {}),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const text = await res.text();
  let json = null;
  let parseError = false;
  try { json = JSON.parse(text); } catch { parseError = true; }
  return { status: res.status, body: json, parseError };
}

export const paypalFor = (env) => ({
  /** 같은 견적의 같은 차례(n)는 다시 불러도 같은 주문이다. */
  async create({ id, n, cents }) {
    const value = (cents / 100).toFixed(2);
    const { body } = await call(env, '', { method: 'POST', key: `quote-${id}-${n}`, body: { intent: 'CAPTURE', purchase_units: [{ amount: { currency_code: 'USD', value }, description: 'CocoTrip | Private car with a driver | Deposit', custom_id: id }] } });
    if (!body || !body.id) throw new Error('QUOTE_ORDER_FAILED');
    return body.id;
  },
  async lookup(orderID) {
    const { status, body } = await call(env, `/${encodeURIComponent(orderID)}`);
    return status >= 200 && status < 300 ? body : null;
  },
  capture: (orderID, tries) => call(env, `/${encodeURIComponent(orderID)}/capture`, { method: 'POST', key: `${orderID}-quote-cap-${tries}` }),
});

const NEWS = {
  paid: '✓ 견적 보증금이 들어왔어요',
  review: '🔴 견적 보증금을 확인해 주세요. 그만뒀거나 이미 받은 견적에 돈이 들어왔거나, 금액이 다르거나, PayPal 이 여섯 시간 넘게 답하지 않았어요. PayPal 을 열어 봐 주세요',
  returned: '견적 보증금을 모두 돌려줬어요. 이 견적의 예약과 손님 링크가 닫혔어요',
  returnedKept: '견적 보증금을 모두 돌려줬어요. 현장에서 받은 돈이 있어서 예약은 그대로 뒀어요',
  returnedPart: '견적 보증금의 일부를 돌려줬어요',
  refused: '견적 보증금을 PayPal 이 받지 않았어요. 손님이 다시 내야 해요',
};
async function tell(kind, quote) {
  const days = quote.days.map((day) => day.date.slice(5).replace('-', '/')).join(', ');
  const text = `${NEWS[kind]}\n${esc(quote.guestName)} ${quote.pax}명, ${days}\n보증금 ${quote.depositKRW.toLocaleString('ko-KR')}원 (${usdText(quote.depositUsdCents)})${quote.pay && quote.pay.refundedCents ? `\n돌려준 돈 ${usdText(quote.pay.refundedCents)}` : ''}\n컨트롤 > 견적과 보증금`;
  // 들어온 돈은 컨트롤 앱이 이름과 금액까지 알린다. 앱이 못 알리면 이 글이 텔레그램으로 간다(owner-app-first.js).
  const options = kind === 'paid' ? { app: startOwnerAlert('deposit_paid', { once: quote.id, ref: quote.id }) } : { ownerAlert: kind.startsWith('returned') ? 'refund' : 'payment_issue' };
  await notify(kind === 'paid' ? 'booking' : 'admin', text, options).catch((error) => console.warn('[quote-pay] notify 실패:', error.message));
}

/** @returns {ReturnType<typeof createQuotePay> | null} */
export function liveQuotePay(db) {
  const env = quotePayEnv();
  return db && env ? createQuotePay({ db, env, paypal: paypalFor(env), tell, stamp: () => FieldValue.serverTimestamp() }) : null;
}
