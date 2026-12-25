/**
 * 결제·환불을 처리하다 난 뜻밖의 오류를 운영자에게 알린다 (2026-12-25).
 *
 * 이전엔 서버 기록에만 남아, 손님은 "결제를 처리하지 못했다"는 글을 보는데 운영자는 몰랐다.
 * Sentry(오류 이름·코드와 난 자리)와 텔레그램(주문번호·오류 이름·코드)으로 함께 보낸다.
 * 오류 원문에는 손님 메일·전화가 섞일 수 있어 둘 다에 넣지 않는다 — 원문은 서버 기록(Vercel 로그)에만 있다.
 */
import { captureError } from './sentry.js';
import { throttledTelegramAlert } from './telegram-throttle.js';
import { settleAlert } from './after-response.js';
import { escapeTelegram } from './escape.js';

/** PayPal 주문·우리 예약 번호 꼴만 묶음 key 와 글에 쓴다 — 아무 글자나 보내 알림을 쏟아지게 하지 못하게. */
const REF_PATTERN = /^[A-Z0-9][A-Z0-9-]{7,39}$/;

/** 오류 이름·코드 꼴(글자·숫자 묶음 하나)만 — 문장이나 메일·전화가 들어 있으면 버린다. */
const LABEL_PATTERN = /^(?:\d{1,5}|[A-Za-z][A-Za-z0-9_./-]{0,59})$/;
const label = (value) => (['string', 'number'].includes(typeof value) && LABEL_PATTERN.test(String(value)) ? String(value) : '');

/** 우리 코드가 글 대신 던지는 코드(SLOT_LOCK_FAILED 등). 첫 낱말을 정해 두어 사람 이름 같은 대문자 글은 안 읽는다. */
const OWN_CODE_TEXT = /^(?:SLOT|DATE|ORDER|PAYMENT|PAYPAL|CAPTURE|REFUND|BOOKING|COUPON|PROMO|PREPAY|PLANNER|INTENT|ATTEMPT|PRICE|FIRESTORE)(?:_[A-Z]+){1,6}$/;

/** 오류 코드. 코드가 없으면 우리가 던진 글 중 뜻이 정해진 것만 코드로 읽는다. */
function codeOf(err) {
  const message = err && typeof err.message === 'string' ? err.message : '';
  return label(err && err.code) || (OWN_CODE_TEXT.test(message) ? message : '') || (message.startsWith('Firestore unavailable') ? 'FIRESTORE_UNAVAILABLE' : '');
}

/** Sentry 로 보낼 오류: 이름·코드와 스택의 자리 줄만 옮긴 새 오류. 원문·cause·붙은 값은 옮기지 않는다. */
function withoutText(err, name) {
  const safe = new Error(name);
  safe.name = label(err && err.name) || 'Error';
  const stack = err && typeof err.stack === 'string' ? err.stack : '';
  const message = err && typeof err.message === 'string' ? err.message : '';
  const at = message ? stack.indexOf(message) : -1;
  const frames = stack.slice(at < 0 ? 0 : at + message.length).split('\n')
    .filter((line) => /^\s+at (?:[^@]|\/@[a-z])*(?::\d+:\d+\)?|<anonymous>\)?)$/.test(line)).slice(0, 30);
  safe.stack = [`${safe.name}: ${name}`, ...frames].join('\n');
  return safe;
}

/**
 * 절대 throw 하지 않는다.
 * @param {unknown} err
 * @param {{ source: string, step: string, ref?: unknown, beforeMoney?: boolean, next: string }} info
 *   source = 처리기 이름, step = 운영자가 읽을 단계 이름(코드에 적힌 고정 글만 — 제목 줄은 디스코드에도 그대로 나간다).
 *   ref = 주문·예약 번호. 돈이 움직였을 수 있으면 번호마다 따로 알린다.
 *   beforeMoney = 돈이 움직이기 전 — 처리기마다 5분에 한 번으로 묶는다(저장소 장애 때 쏟아지지 않게). 뒤이은 돈 문제 알림을 가리지 않도록 key 도 다르다.
 *   next = 운영자가 볼 것 한 줄.
 */
export async function alertPaymentError(err, info) {
  try {
    await sendPaymentError(err, info);
  } catch (e) {
    console.error('[payment-error-alert] failed:', e && e.name); // 알림을 만들다 난 오류로 손님 응답이 막히지 않게
  }
}

async function sendPaymentError(err, { source, step, ref, beforeMoney = false, next }) {
  const known = typeof ref === 'string' && REF_PATTERN.test(ref) ? ref : '';
  const name = [label(err && err.name), codeOf(err)].filter(Boolean).join(' ') || 'Error';
  await settleAlert(Promise.allSettled([
    captureError(withoutText(err, name), { route: `/api/${source}`, ...(known ? { orderID: known } : {}) }),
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
