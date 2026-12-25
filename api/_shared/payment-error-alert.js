/**
 * 결제·환불을 처리하다 난 뜻밖의 오류를 운영자에게 알린다 (2026-12-25).
 *
 * 이전엔 서버 기록에만 남아, 손님은 "결제를 처리하지 못했다"는 글을 보는데 운영자는 몰랐다.
 * Sentry(자세한 오류)와 텔레그램(주문번호·오류 이름만)으로 함께 보낸다. 손님 정보와 오류 원문은 텔레그램에 넣지 않는다.
 */
import { captureError } from './sentry.js';
import { throttledTelegramAlert } from './telegram-throttle.js';
import { settleAlert } from './after-response.js';
import { escapeTelegram } from './escape.js';

/** PayPal 주문·우리 예약 번호 꼴만 묶음 key 와 글에 쓴다 — 아무 글자나 보내 알림을 쏟아지게 하지 못하게. */
const REF_PATTERN = /^[A-Z0-9][A-Z0-9-]{7,39}$/;

/**
 * 절대 throw 하지 않는다.
 * @param {unknown} err
 * @param {{ source: string, step: string, ref?: unknown, beforeMoney?: boolean, next: string }} info
 *   source = 처리기 이름, step = 운영자가 읽을 단계 이름(코드에 적힌 고정 글만 — 제목 줄은 디스코드에도 그대로 나간다).
 *   ref = 주문·예약 번호. 돈이 움직였을 수 있으면 번호마다 따로 알린다.
 *   beforeMoney = 돈이 움직이기 전 — 처리기마다 5분에 한 번으로 묶는다(저장소 장애 때 쏟아지지 않게). 뒤이은 돈 문제 알림을 가리지 않도록 key 도 다르다.
 *   next = 운영자가 볼 것 한 줄.
 */
export async function alertPaymentError(err, { source, step, ref, beforeMoney = false, next }) {
  const known = typeof ref === 'string' && REF_PATTERN.test(ref) ? ref : '';
  const name = [err && err.name, err && err.code].filter(Boolean).join(' ').slice(0, 80) || 'Error';
  await settleAlert(Promise.allSettled([
    captureError(err, { route: `/api/${source}`, ...(known ? { orderID: known } : {}) }),
    throttledTelegramAlert({
      key: `payment-error-${source}${beforeMoney ? '-before' : known ? `-${known}` : ''}`,
      channel: 'admin',
      severity: 'critical',
      message: [
        `🚨 <b>뜻밖의 오류 — ${step}</b>`,
        ...(known ? [`<b>OrderID:</b> <code>${known}</code>`] : []),
        `<b>오류:</b> ${escapeTelegram(name)}`,
        `→ ${next}`,
      ].join('\n'),
      context: { ...(known ? { orderID: known } : {}), route: `/api/${source}`, errorCode: name },
    }),
  ]));
}
