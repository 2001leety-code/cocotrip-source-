/**
 * 못 간 예약 확인 메일을 나중에 다시 보내기 (2026-12-25, 스위치 confirm_mail_auto_resend_enabled, 기본 꺼짐).
 *
 * 이미 있는 것: processor-retry-sweep 이 5분마다 5번(약 25분) 다시 하고 포기한다. 메일 하루 한도가 찬 날이나 메일 서버가
 * 오래 아픈 날은 25분으로 모자라고, 주소가 틀린 메일은 다섯 번 다 헛수고다. 여기서는 그 빈자리만 맡는다.
 *   - 포기한 뒤 1시간·6시간·24시간에 한 번씩, 많아야 3번. 여행이 끝났거나 취소·환불됐으면 멈춘다.
 *   - 받는 주소를 메일 서버가 아예 거절했으면 다시 보내지 않고 운영자에게 알린다.
 *   - 확실히 안 갔다고 적힌 메일만 다시 보낸다. 갔는지 모르는 메일과 기록이 없는 메일은 절대 다시 보내지 않는다.
 *
 * 보내는 일은 booking-processor 가 그대로 한다(예약마다 메일 단계를 선점하고, 결과를 모르면 스스로 막는다).
 * 여기의 일정은 재시도 문서의 mailResend 칸에만 적는다. 손님 정보는 적지 않는다.
 */
import { FieldValue } from 'firebase-admin/firestore';
import { notify } from './notify.js';
import { paymentAlertText } from './payment-alert-text.js';
import { getFailClosedRuntimeFlag } from './runtime-flags.js';
import { isCancelledByAdmin } from './admin-cancelled.js';
import { isKnownTestBooking } from './booking-test-flags.js';
import { BOOKING_STEP_MARKERS, STEP_CLAIM_STALE_MS, isStepCompleted, stepStateField } from './booking-idempotency.js';
import { classifyBookingNotificationState, wouldMailPastTrip } from './booking-notification-state.js';
import { kstYmd } from './privacy-retention.js';
import { REQUIRED_STEPS, STEP } from './processor-outcome.js';

const RETRIES = 'pending_processor_retries';
const HOUR_MS = 60 * 60 * 1000;
const STOPPED = 'manual-intervention';
/** 포기한 시각부터 잰다. 개수 = 다시 보내는 횟수. */
export const RESEND_AFTER_MS = Object.freeze([1 * HOUR_MS, 6 * HOUR_MS, 24 * HOUR_MS]);
/** 마지막 발송을 하다 함수가 끊겼을 때 다시 들여다보는 시각. 보내지는 않고 운영자에게 넘긴다. */
const LAST_CHECK_MS = 15 * 60 * 1000;
/** 처리기 한 번이 25초까지 걸린다. cron 한 번은 60초다. */
const MAX_PER_RUN = 1;

/**
 * voucherError 가 "확실히 안 갔다"는 글인가(processor-outcome.js 의 확실한 실패 코드가 남기는 nodemailer 글 + 보내기 전 실패).
 * 연결 끊김·시간 초과, 번호 없는 'Message failed', 모르는 글은 갔을 수도 있다 → false.
 */
const NOT_SENT = new RegExp(`^(?:${[
  'GMAIL_QUOTA_EXCEEDED', 'GMAIL_USER 또는 GMAIL_APP_PASSWORD', // 보내기 전(_send-email.js)
  'Missing credentials for ', 'Unknown authentication method ', 'Invalid login', // EAUTH
  "Can't send mail", '(?:Mail|Recipient|Data) command failed', 'No recipients defined', 'Invalid (?:sender|recipient|DSN) ', 'Internationalized mailbox name', // EENVELOPE
  'getaddrinfo ', 'query[A-Z]', // EDNS
  'Message failed: [45]\\d\\d', 'Empty message', 'Message size larger ', // EMESSAGE: 본문을 받고 안 받겠다고 답함
].join('|')})`);
export const isCertainlyNotSent = (message) => NOT_SENT.test(String(message || ''));

/** 주소 문제가 아닌 거절: 보내는 쪽(발신자·중계·로그인·평판)과 잠깐인 일(가득 참·한도). */
const NOT_THE_ADDRESS = /sender|relay|authenti|authoriz|denied|quota|limit|\brate\b|too (?:many|quickly)|\bfull\b|spam|block|black|polic|reputation|\b(?:spf|dkim|dmarc)\b/i;
/** 자세한 번호가 없을 때 "그런 받는 사람이 없다"는 말. */
const NO_SUCH_ADDRESS = /(?:no such|unknown|invalid) (?:local )?(?:user|recipient|mailbox|address|account)|(?:user|recipient|mailbox|address|account)\b.{0,30}\b(?:unknown|not found|invalid|disabled|(?:not|n't) exist)/i;

/**
 * 메일 서버가 **받는 주소**를 영영 못 받는다고 했는가. 글은 nodemailer 가 만든다(voucherError 칸에 남아 있다).
 * 보내는 쪽 문제(로그인·보내기 한도·본문 거절)와 4xx(잠깐 거절)는 여기 들지 않는다.
 */
export function isBadAddressError(message) {
  const text = String(message || '');
  if (/^(No recipients defined|Invalid recipient )/.test(text)) return true;
  const answer = /^(?:Can't send mail - all recipients were rejected|Recipient command failed): 5\d\d[ -](.*)$/s.exec(text);
  if (!answer) return false;
  const reply = answer[1].replace(/\S+@\S+/g, ''); // 주소 속 글자(sender@…)로 가르지 않게
  if (NOT_THE_ADDRESS.test(reply)) return false;
  // 받는 주소 번호와 닫힌 우편함(5.2.1)만. 5.1.7·5.1.8 은 보내는 주소 문제이고 5.1.0 은 어느 쪽인지 모른다.
  const detail = /\b5\.(\d{1,3}\.\d{1,3})\b/.exec(reply);
  return detail ? ['1.1', '1.2', '1.3', '1.6', '1.10', '2.1'].includes(detail[1]) : NO_SUCH_ADDRESS.test(reply);
}

/**
 * 이 예약의 확인 메일을 다시 보내도 되는가.
 * @returns {'send'|'sent'|'bad_address'|'stopped'|'busy'|'unknown'}
 *   stopped = 취소·환불·시험·여행 끝(할 일 없음) · busy = 다른 실행이 지금 보내는 중 · unknown = 갔는지 모르거나 확실히 못 갔다는 기록이 없음
 */
export function confirmMailVerdict(orderID, booking, nowMs) {
  if (!booking) return 'unknown';
  if (isKnownTestBooking(orderID, booking) || String(booking.status || '').toUpperCase() !== 'CONFIRMED'
    || isCancelledByAdmin(booking) || wouldMailPastTrip(booking, ['email'], nowMs)) return 'stopped';
  const field = BOOKING_STEP_MARKERS.voucher;
  if (booking.replayedAt || isStepCompleted(booking, field)) return 'sent';
  const state = stepStateField(field);
  if (booking[state] === 'in_progress' && nowMs - Number(booking[`${state}At`]) < STEP_CLAIM_STALE_MS) return 'busy';
  if (booking[state] || !booking.voucherFailedAt || !isCertainlyNotSent(booking.voucherError)) return 'unknown';
  return isBadAddressError(booking.voucherError) ? 'bad_address' : 'send';
}

async function readBooking(db, orderID) {
  const snap = await db.collection('bookings').doc(orderID).get();
  return snap.exists ? snap.data() || {} : null;
}

const tell = (name, info) => notify('booking', paymentAlertText(name, info), { ownerAlert: 'payment_issue' }).catch(() => {});
// 주소는 알림에 적지 않는다(예약번호로 찾는다). 서버 답에도 주소가 들어 있어 번호만 뽑는다.
const tellBadAddress = (orderID, booking) => tell('guestMailBadAddress', {
  ref: booking.bookingRef || orderID, trip: booking,
  tech: [orderID, (/: (5\d\d(?:[ -]5\.\d{1,3}\.\d{1,3})?)/.exec(String(booking.voucherError || '')) || [])[1]],
});
const tellUnknown = (orderID, booking, ...tech) => tell('afterPaymentUnknown', {
  ref: (booking && booking.bookingRef) || orderID, trip: booking, tech: [orderID, ...tech],
});
const tellGaveUp = (orderID, booking, reason) => tell('afterPaymentGaveUp', {
  ref: (booking && booking.bookingRef) || orderID, trip: booking, tech: ['확인 메일 늦게 다시 보내기', reason, `${RETRIES}/${orderID}`],
});

/**
 * processor-retry-sweep 이 한 번 더 실패했을 때 부른다. 스위치가 꺼져 있거나 맡을 일이 아니면 null = 지금까지와 똑같이.
 * @param {{ db: object, orderID: string, data: object, result: object, givingUp: boolean, nowMs?: number }} args
 * @returns {Promise<null|{ patch: object, alert: () => Promise<unknown> }>}
 *   null 이 아니면 5분 재시도를 멈추고(주소가 틀렸으면 남은 횟수도 쓰지 않는다) patch 를 재시도 문서에 함께 적은 뒤 alert 를 부른다
 */
export async function planLateConfirmMail({ db, orderID, data, result, givingUp, nowMs = Date.now() }) {
  const steps = (result && result.stepStatus) || {};
  const othersFailing = REQUIRED_STEPS.some((name) => name !== 'email' && steps[name] === STEP.RETRYABLE);
  if (!givingUp && (steps.email !== STEP.RETRYABLE || othersFailing)) return null;
  try {
    if (!(await getFailClosedRuntimeFlag(db, 'confirm_mail_auto_resend_enabled'))) return null;
    const booking = await readBooking(db, orderID);
    const verdict = confirmMailVerdict(orderID, booking, nowMs);
    if (verdict === 'bad_address') {
      return { patch: { mailResend: { attempts: Number(data.mailResend?.attempts) || 0, nextAtMs: null, state: 'bad_address' } },
        alert: async () => {
          await tellBadAddress(orderID, booking);
          if (othersFailing) await tellGaveUp(orderID, booking, result.reason); // 메일 말고 다른 뒷일도 안 됐다
        } };
    }
    if (givingUp && verdict === 'unknown' && booking && booking.voucherFailedAt) {
      // 실패했다고 적혀 있지만 안 갔다는 증거가 약하다: "다시 보내 주세요" 대신 갔는지 먼저 봐 달라고 한다.
      return { patch: { mailResend: { attempts: Number(data.mailResend?.attempts) || 0, nextAtMs: null, state: 'unknown' } },
        alert: () => tellUnknown(orderID, booking, result.reason) };
    }
    if (!givingUp || verdict !== 'send') return null;
    // 운영자가 화면에서 다시 돌려 또 포기한 문서: 앞서 잡은 일정을 이어 간다(횟수를 새로 세지 않는다).
    if (data.mailResend) return Number(data.mailResend.nextAtMs) > 0 ? { patch: {}, alert: async () => {} } : null;
    const soon = booking.tourDate && booking.tourDate <= kstYmd(nowMs + 24 * HOUR_MS);
    return {
      patch: { mailResend: { attempts: 0, gaveUpAtMs: nowMs, nextAtMs: nowMs + RESEND_AFTER_MS[0], state: 'waiting' } },
      // 먼 여행이면 조용히 다시 해 보고, 오늘·내일 떠나는 손님이면 운영자가 먼저 알려야 한다.
      alert: async () => (soon ? tell('confirmMailLateSoon', { ref: booking.bookingRef || orderID, trip: booking, tech: [orderID] }) : undefined),
    };
  } catch (error) {
    console.error('[confirm-mail-resend] plan failed:', error && error.message);
    return null; // 못 정했으면 지금까지와 똑같이 포기 알림이 간다.
  }
}

/**
 * 5분 재시도가 처리기를 부르기 **전에**: 지난번에 메일만 남았고 주소가 틀렸다고 이미 적혀 있으면 또 보내 볼 것 없이 멈춘다.
 * 한 번 알린 뒤 누가 다시 'pending' 으로 돌렸으면(주소를 고쳤을 수 있다) 막지 않는다.
 */
export async function stopKnownBadAddress({ db, orderID, data }) {
  if (data.mailResend?.state === 'bad_address') return null;
  return planLateConfirmMail({ db, orderID, data, result: { stepStatus: data.stepStatus }, givingUp: false });
}

/** 한 번의 차례를 트랜잭션으로 선점한다. 두 cron 이 겹쳐도 하나만 받는다. */
async function claimDue(db, docId, nowMs) {
  const ref = db.collection(RETRIES).doc(docId);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const data = snap.exists ? snap.data() || {} : {};
    const plan = data.mailResend || {};
    if (!(Number(plan.nextAtMs) > 0 && Number(plan.nextAtMs) <= nowMs)) return null;
    if (data.status === 'pending') return null; // 운영자가 다시 돌린 직후: 5분 재시도가 먼저 맡는다.
    const orderID = data.orderID || docId;
    const bookingSnap = await tx.get(db.collection('bookings').doc(orderID));
    const booking = bookingSnap.exists ? bookingSnap.data() || {} : null;
    const close = (state) => {
      tx.update(ref, { mailResend: { ...plan, nextAtMs: null, state } });
      return { kind: state, orderID, booking };
    };
    if (data.status !== STOPPED || !data.payload) return close('closed');
    const verdict = confirmMailVerdict(orderID, booking, nowMs);
    if (verdict === 'busy') return null;
    if (verdict !== 'send' && verdict !== 'sent') return close(verdict);
    if (verdict === 'sent' && classifyBookingNotificationState(booking, nowMs, orderID).state === 'complete') {
      // 지난 차례의 답은 못 받았지만 예약 기록을 보면 다 끝났다.
      tx.update(ref, { status: 'done', outcome: 'completed', sweptAt: FieldValue.serverTimestamp(), mailResend: { ...plan, nextAtMs: null, state: 'sent' } });
      return { kind: 'closed', orderID, booking };
    }
    const attempts = (Number(plan.attempts) || 0) + 1;
    if (attempts > RESEND_AFTER_MS.length) return close('gave_up');
    const nextAtMs = attempts < RESEND_AFTER_MS.length
      ? Math.max(Number(plan.gaveUpAtMs) + RESEND_AFTER_MS[attempts], nowMs + HOUR_MS)
      : nowMs + LAST_CHECK_MS;
    tx.update(ref, { mailResend: { ...plan, attempts, nextAtMs, state: 'sending', claimedAtMs: nowMs } });
    return { kind: 'send', ref, orderID, booking, payload: data.payload, attempts, claimedAtMs: nowMs };
  });
}

/** 결과 적기. 그 사이 운영자가 끝냈거나 다른 차례가 시작됐으면 덮지 않는다. */
async function record(db, claim, patch, mailPatch) {
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(claim.ref);
    const data = snap.exists ? snap.data() || {} : {};
    if (data.status !== STOPPED || !data.mailResend || data.mailResend.claimedAtMs !== claim.claimedAtMs) return false;
    tx.update(claim.ref, { ...patch, mailResend: { ...data.mailResend, ...mailPatch } });
    return true;
  });
}

/**
 * 차례가 된 확인 메일을 다시 보낸다(processor-retry-sweep 끝에서 부른다).
 * @param {{ db: object, siteUrl: string, trigger: Function, nowMs?: number }} args trigger = triggerBookingProcessor
 * @returns {Promise<null|{ due: number, sent: number, waiting: number, closed: number }>} 꺼져 있으면 null
 */
export async function sweepLateConfirmMails({ db, siteUrl, trigger, nowMs = Date.now() }) {
  if (!(await getFailClosedRuntimeFlag(db, 'confirm_mail_auto_resend_enabled'))) return null;
  const snap = await db.collection(RETRIES)
    .where('mailResend.nextAtMs', '<=', nowMs)
    .orderBy('mailResend.nextAtMs')
    .limit(10)
    .get();
  const out = { due: snap.size, sent: 0, waiting: 0, closed: 0 };
  let calls = 0;
  for (const doc of snap.docs) {
    if (calls >= MAX_PER_RUN) break;
    const claim = await claimDue(db, doc.id, nowMs);
    if (!claim) continue;
    if (claim.kind !== 'send') {
      out.closed += 1;
      if (claim.kind === 'bad_address') await tellBadAddress(claim.orderID, claim.booking);
      else if (claim.kind === 'unknown') await tellUnknown(claim.orderID, claim.booking);
      else if (claim.kind === 'gave_up') await tellGaveUp(claim.orderID, claim.booking, '마지막 결과를 못 적음');
      continue;
    }
    calls += 1;
    const result = await trigger({ db: null, siteUrl, payload: claim.payload, source: 'confirm-mail-resend' });
    if (result.ok) {
      await record(db, claim, { status: 'done', outcome: result.outcome || 'completed', sweptAt: FieldValue.serverTimestamp() }, { nextAtMs: null, state: 'sent' });
      out.sent += 1;
      continue;
    }
    const failure = {
      ...(result.stepStatus ? { stepStatus: result.stepStatus } : {}),
      lastFailureAt: FieldValue.serverTimestamp(), lastFailureReason: result.reason,
    };
    if (result.manual) {
      // 결과 미상이거나 자료가 틀렸다: 다시 하지 않는다.
      const wrote = await record(db, claim, { ...failure, status: result.docStatus || STOPPED, outcome: result.outcome }, { nextAtMs: null, state: 'unknown' });
      out.closed += 1;
      if (wrote) {
        await tell(result.docStatus === 'permanent-failure' ? 'afterPaymentWrongData' : 'afterPaymentUnknown',
          { ref: claim.booking.bookingRef || claim.orderID, trip: claim.booking, tech: [claim.orderID, result.outcome, result.bodyExcerpt] });
      }
      continue;
    }
    const after = await readBooking(db, claim.orderID).catch(() => null);
    const badAddress = result.stepStatus?.email === STEP.RETRYABLE && confirmMailVerdict(claim.orderID, after, nowMs) === 'bad_address';
    // 답을 못 받은 마지막 차례(시간 초과)는 아직 보내는 중일 수 있다: 15분 뒤에 한 번 더 들여다보고 알린다.
    const last = claim.attempts >= RESEND_AFTER_MS.length && Boolean(result.stepStatus);
    const wrote = await record(db, claim, failure, badAddress ? { nextAtMs: null, state: 'bad_address' } : last ? { nextAtMs: null, state: 'gave_up' } : { state: 'waiting' });
    if (badAddress || last) out.closed += 1; else out.waiting += 1;
    if (wrote && badAddress) await tellBadAddress(claim.orderID, after);
    else if (wrote && last) await tellGaveUp(claim.orderID, after || claim.booking, result.reason);
  }
  return out;
}
