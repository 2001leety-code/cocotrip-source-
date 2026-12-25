/**
 * 응답 뒤에 마칠 일(운영자 알림·Sentry 전송)을 Vercel 에 맡긴다.
 *
 * 서버리스 함수는 응답을 보낸 뒤 멈출 수 있다 — 던져 두기만 한 알림은 중간에 끊긴다.
 * 요청 문맥의 waitUntil(@vercel/functions 의 waitUntil 과 같은 길, 패키지는 안 들임:
 * vercel/vercel packages/functions/src/get-context.ts · wait-until.ts)에 맡기면 손님 응답은 그대로 나가고 함수는 그 일이 끝난 뒤 멈춘다.
 * 맡긴 일은 함수 한도(maxDuration)를 넘으면 취소된다.
 */

let warnedNoRequestContext = false;

/**
 * 맡겼으면 true. 문맥이 없거나(시험·로컬) 읽다가 던지면 false — 부르는 쪽이 기다릴지 정한다.
 * Vercel 인데 문맥이 없으면 인스턴스당 경고 1번(문맥 읽기가 틀렸다는 것이 로그에 보이게).
 */
export function handToWaitUntil(promise) {
  try {
    const store = globalThis[Symbol.for('@vercel/request-context')];
    const ctx = store && typeof store.get === 'function' ? store.get() : null;
    if (ctx && typeof ctx.waitUntil === 'function') {
      ctx.waitUntil(promise);
      return true;
    }
  } catch { /* 문맥 없음으로 본다 */ }
  if (process.env.VERCEL && !warnedNoRequestContext) {
    warnedNoRequestContext = true;
    console.warn('[after-response] no Vercel request context — after-response work (operator alert) is not handed to waitUntil');
  }
  return false;
}

/** 하던 일을 그대로 돌려주면서 Vercel 에도 맡긴다. 실패는 원래 부른 쪽이 본다. */
export function keepAlive(promise) {
  handToWaitUntil(promise.catch(() => {}));
  return promise;
}

/**
 * 결제·환불 응답 바로 앞에서 부른다. 맡겼으면 손님을 기다리게 하지 않고, 못 맡겼으면 waitMs 까지만 기다린다.
 * 절대 throw 하지 않는다 — 알림 실패가 결제·환불 결과를 바꾸면 안 된다.
 */
export async function settleAlert(work, waitMs = 3000) {
  const done = Promise.resolve(work).catch((err) => { console.error('[after-response] alert failed:', err && err.message); });
  if (handToWaitUntil(done)) return;
  let timer;
  await Promise.race([done, new Promise((resolve) => { timer = setTimeout(resolve, waitMs); })]);
  clearTimeout(timer);
}
