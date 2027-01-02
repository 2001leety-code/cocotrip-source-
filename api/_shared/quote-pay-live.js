/** quote-pay.js 를 진짜 PayPal, Firestore, 알림에 잇는다. 규칙은 거기에 있다. */
import { FieldValue } from 'firebase-admin/firestore';
import { getPaypalAccessToken, resolveIsSandbox } from './paypal.js';
import { notify, within } from './notify.js';
import { startOwnerAlert } from './owner-alerts.js';
import { escapeTelegram as esc } from './escape.js';
import { createQuotePay, ORDER_GONE } from './quote-pay.js';
import { bookedDays, listBlockedDays } from './day-blocks.js';
import { usdText } from './deposit-quote.js';

const TIMEOUT_MS = 20_000;
/** 웹훅은 30초 안에 답해야 한다. 견적의 돈인지 묻다가 운영자 알림을 못 보내는 일이 없게 짧게 묻는다. */
const LOOK_MS = 5_000;

/** 지금 배포가 쓰는 PayPal. 미리보기에서 시험 결제가 안 켜져 있으면 null = 결제하지 않는다. */
export function quotePayEnv() {
  try { return resolveIsSandbox() ? 'sandbox' : 'live'; } catch { return null; }
}

async function call(env, path, { base = '/v2/checkout/orders', method = 'GET', body, key } = {}) {
  const { accessToken, baseUrl } = await getPaypalAccessToken(env === 'sandbox');
  const res = await fetch(`${baseUrl}${base}${path}`, {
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
    if (status === 404 && body?.name === 'RESOURCE_NOT_FOUND') return ORDER_GONE;
    return status >= 200 && status < 300 ? body : null;
  },
  /** 이 돈이 어느 주문의 것인가. PayPal 이 모른다고 하면 null, 잠깐 답이 없으면 던진다(PayPal 이 소식을 다시 보낸다). */
  async captured(captureID) {
    const { status, body } = await within(LOOK_MS, call(env, `/captures/${encodeURIComponent(captureID)}`, { base: '/v2/payments' }), { status: 0 });
    if (status >= 400 && status < 500 && ![401, 403, 429].includes(status)) return null;
    if (status !== 200 || !body || typeof body !== 'object' || Array.isArray(body)) throw new Error(`CAPTURE_NOT_READABLE_${status}`);
    return { quoteID: body.custom_id || '', orderID: body.supplementary_data?.related_ids?.order_id || '', value: body.amount?.value };
  },
  async refund(refundID) {
    const { status, body } = await call(env, `/refunds/${encodeURIComponent(refundID)}`, { base: '/v2/payments' });
    return status === 200 && body ? body.status : '';
  },
  capture: (orderID, tries) => call(env, `/${encodeURIComponent(orderID)}/capture`, { method: 'POST', key: `${orderID}-quote-cap-${tries}` }),
});

const NEWS = {
  paid: '✓ 견적 보증금이 들어왔어요',
  review: '🔴 견적 보증금을 확인해 주세요. 그만뒀거나 이미 받은 견적에 돈이 들어왔거나, 금액이 다르거나, PayPal 이 여섯 시간 넘게 답하지 않았어요. PayPal 을 열어 봐 주세요',
  twice: '🔴 견적 보증금이 두 번 들어왔어요. 링크로 들어온 돈 가운데 한 번치를 PayPal 에서 돌려주세요. 예약은 그대로예요',
  returned: '견적 보증금을 모두 돌려줬어요. 이 견적의 예약과 손님 링크가 닫혔어요',
  returnedKept: '견적 보증금을 모두 돌려줬어요. 현장에서 받은 돈이 있어서 예약은 그대로 뒀어요',
  returnedOld: '견적 보증금을 모두 돌려줬어요. 이미 그만둔 견적이에요. 예약 캘린더에 남은 예약이 있는지 한 번 봐 주세요',
  returnedOpen: '손님이 앞서 낸 견적 보증금을 돌려줬어요. 손님은 링크로 다시 낼 수 있어요. 여행을 안 가면 컨트롤에서 그만두기를 눌러 주세요',
  returnedChecking: '앞 주문의 견적 보증금을 돌려줬어요. 새 주문의 결제 결과는 아직 확인 중이에요.',
  returnedPart: '견적 보증금의 일부를 돌려줬어요',
  returnedExtra: '두 번 들어온 견적 보증금 가운데 한 번치를 돌려줬어요. 남은 보증금과 예약은 그대로예요',
  returning: '견적 보증금 환불을 PayPal 이 처리하는 중이에요. 끝나면 다시 알려 드려요. 예약은 아직 그대로예요',
  refundFailed: '🔴 견적 보증금 환불이 실패했어요. 손님께 돈이 안 갔어요. 예약은 환불하기 전 그대로예요. PayPal 을 열어 다시 돌려주세요',
  refundFailedLook: '🔴 견적 보증금 환불이 실패했어요. 손님께 돈이 안 갔어요. 그 사이 예약을 고치거나 지우셔서 예약은 되돌리지 않았어요. PayPal 에서 다시 돌려주시거나, 여행을 그대로 가면 컨트롤에서 보증금을 받은 것으로 눌러 주세요',
  held: '🔴 손님이 보증금을 내려고 했는데, 링크를 보낸 뒤 그날이 차서 멈췄어요. 손님 화면에는 답장을 부탁하는 말이 나와요. 컨트롤에서 그날을 보고 손님께 답해 주세요. 받아도 되면 "그날 괜찮아요"를 눌러 주세요',
  refused: '견적 보증금을 PayPal 이 받지 않았어요. 손님이 다시 내야 해요',
};
/** @returns {Promise<boolean>} 갔는가 */
async function tell(kind, quote) {
  const days = quote.days.map((day) => day.date.slice(5).replace('-', '/')).join(', ');
  const text = `${NEWS[kind]}\n${esc(quote.guestName)} ${quote.pax}명, ${days}\n보증금 ${quote.depositKRW.toLocaleString('ko-KR')}원 (${usdText(quote.depositUsdCents)})${quote.pay && quote.pay.refundedCents ? `\n돌려준 돈 ${usdText(quote.pay.refundedCents)}` : ''}\n컨트롤 > 견적과 보증금`;
  // 들어온 돈은 컨트롤 앱이 이름과 금액까지 알린다. 앱이 못 알리면 이 글이 텔레그램으로 간다(owner-app-first.js).
  const options = kind === 'paid' ? { app: startOwnerAlert('deposit_paid', { once: quote.id, ref: quote.id }) } : { ownerAlert: kind.startsWith('return') ? 'refund' : 'payment_issue' };
  const sent = await notify(kind === 'paid' ? 'booking' : 'admin', text, options).catch((error) => { console.warn('[quote-pay] notify 실패:', error.message); return { ok: false }; });
  return !sent || sent.ok !== false || sent.suppressed === true; // 미리보기는 일부러 안 보낸다
}

/** 그날들이 막히지 않았고 다른 확정 예약이 없는가. 읽지 못하면 null. */
export async function daysFree(db, id, quote) {
  const dates = quote.days.map((day) => day.date);
  try {
    const [blocked, booked] = await Promise.all([listBlockedDays(db, { from: dates[0], to: dates.at(-1) }), bookedDays(db, dates)]);
    return !dates.some((date) => blocked.includes(date) || booked.includes(date));
  } catch { console.warn('[quote-pay] days not readable'); return null; }
}

/** @returns {ReturnType<typeof createQuotePay> | null} */
export function liveQuotePay(db) {
  const env = quotePayEnv();
  return db && env ? createQuotePay({ db, env, paypal: paypalFor(env), tell, daysFree: (id, quote) => daysFree(db, id, quote), stamp: () => FieldValue.serverTimestamp() }) : null;
}
