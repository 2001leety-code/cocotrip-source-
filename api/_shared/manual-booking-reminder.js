/**
 * 손으로 넣은 예약의 4일 전 안내 (2026-12-25). refund-reminder 크론이 하루 한 번 부른다.
 * 🔒 manual_booking_mails_enabled 가 꺼져 있거나 못 읽으면 아무것도 읽지도 쓰지도 보내지도 않는다.
 *
 * 대상: 직접 연락한 손님(salesChannel 'direct')의 확정 예약 + 메일 주소 있음. 사이트 결제 예약은 refund-reminder 가 따로 보낸다.
 * 주소가 그 손님 것이라는 기록이 없으면 보내지 않고 운영자에게 알린다(hand-entered-address.js).
 * 보낸 기록은 같은 칸(freeCancelReminderSent)에 남긴다. 보내기 전에 선점하고, 갔는지 모르면 다시 보내지 않는다(booking-idempotency.js).
 */
import { sendEmail } from '../_send-email.js';
import { claimStepSafe, finalizeStep, markOutcomeUnknown, stepStateField } from './booking-idempotency.js';
import { isAmbiguousSendError } from './processor-outcome.js';
import { isPreviewSuppressed } from './preview-notification-policy.js';
import { getFailClosedRuntimeFlag } from './runtime-flags.js';
import { isKnownTestBooking } from './booking-test-flags.js';
import { isAdminBypassBooking } from './admin-bypass-detector.js';
import { isNoRideBooking } from './booking-details.js';
import { bookingGuestName } from './booking-contact.js';
import { handEnteredMailTo, isHandEnteredConfirmed } from './manual-booking.js';
import { addressFacts, isGuestsOwnAddress } from './hand-entered-address.js';
import { buildHandEnteredReminderEmail } from './guest-trip-mails.js';
import { notifyOperator } from './operator-alerts.js';
import { escapeTelegram } from './escape.js';

const FIELD = 'freeCancelReminderSent';
const MAX_PER_RUN = 20;
// 굵은 곳은 디스코드에도 그대로 나간다 — 고정된 말만(discord-safe-text.js).
const NOT_SENT = '⚠️ <b>4일 뒤 떠나는 손님께 안내 메일을 보내지 못했어요.</b> 손님께 직접 한 번 연락해 주세요.';
const NOT_PROVEN = '⚠️ <b>4일 뒤 떠나는 손님께 안내 메일을 보내지 않았어요. 적어 둔 메일 주소가 그 손님 것인지 확인하지 못했어요.</b> 이름과 주소, 전화번호가 모두 같은 사이트 문의가 있을 때만 저절로 보냅니다. 손님께 직접 한 번 연락해 주세요.';
const UNKNOWN = '⚠️ <b>4일 뒤 떠나는 손님께 보낸 안내 메일이 갔는지 알 수 없어요.</b> 손님께 직접 한 번 연락해 주세요.';

function mailable(id, b) {
  return isHandEnteredConfirmed(b)
    && !b[FIELD] && !b.payerEmail
    && !isKnownTestBooking(id, b) && !isAdminBypassBooking({ id, ...b }) && !isNoRideBooking(b)
    && Boolean(handEnteredMailTo(b));
}

/**
 * @param {{ db: any, FieldValue: any, targetDate: string, languageOf: (email: string, name: string) => string, dryRun?: boolean }} args
 * @returns {Promise<null | { matched: number, sent: number, failed: number, unknown: number }>} null = 꺼져 있다
 */
export async function sendHandEnteredReminders({ db, FieldValue, targetDate, languageOf, dryRun = false }) {
  if (isPreviewSuppressed('email') || !(await getFailClosedRuntimeFlag(db, 'manual_booking_mails_enabled'))) return null;
  const snap = await db.collection('bookings').where('tourDate', '==', targetDate).get();
  const docs = snap.docs.filter((doc) => mailable(doc.id, doc.data()));
  const out = { matched: docs.length, sent: 0, failed: 0, unknown: 0 };
  if (dryRun) return out;

  const tell = (b, what) => notifyOperator('todo', `${what}\n예약번호: <code>${escapeTelegram(b.bookingRef || '')}</code>\n날짜: ${escapeTelegram(b.tourDate)}`, { skipPrefix: true }).catch(() => {});
  for (const doc of docs.slice(0, MAX_PER_RUN)) {
    if (!(await claimStepSafe({ db, orderID: doc.id, field: FIELD })).claimed) continue;
    // 선점한 뒤에 다시 읽는다 — 그 사이 취소했거나 날짜를 바꿨으면 보내지 않는다.
    let b = (await doc.ref.get()).data() || {};
    const release = (state) => doc.ref.update({ [stepStateField(FIELD)]: state });
    const still = () => mailable(doc.id, b) && b.tourDate === targetDate;
    if (!still()) { await release(FieldValue.delete()); continue; }
    // 주소를 확인하는 사이에도 취소하거나 고칠 수 있다. 확인한 뒤 다시 읽어 그대로일 때만 보내고, 고쳤으면 고친 값으로 다시 확인한다.
    let own = false;
    for (let left = 3; left > 0; left--) {
      const checked = addressFacts(b);
      const same = await isGuestsOwnAddress(db, b).catch((err) => { console.error('[manual-booking-reminder] 주소 확인 실패:', doc.id, err.message); return false; });
      b = (await doc.ref.get()).data() || {};
      if (!still()) break;
      if (addressFacts(b) === checked) { own = same; break; }
    }
    if (!still()) { await release(FieldValue.delete()); continue; }
    if (!own) {
      await release('failed').catch(() => {});
      out.failed++;
      await tell(b, NOT_PROVEN);
      continue;
    }
    const to = handEnteredMailTo(b);
    const name = bookingGuestName(b);
    const language = ['ko', 'en', 'ja', 'zh'].includes(b.language) ? b.language : languageOf(to, name);
    try {
      await sendEmail({ to, ...buildHandEnteredReminderEmail({ booking: b, name, language }) });
    } catch (err) {
      const unknown = isAmbiguousSendError(err);
      console.error('[manual-booking-reminder] 발송 실패:', doc.id, unknown ? 'unknown' : 'not_sent', err && err.code);
      if (unknown) await markOutcomeUnknown({ db, orderID: doc.id, field: FIELD, reason: 'send_result_unknown' });
      else await release('failed').catch(() => {});
      out[unknown ? 'unknown' : 'failed']++;
      await tell(b, unknown ? UNKNOWN : NOT_SENT);
      continue;
    }
    out.sent++;
    await finalizeStep({ db, FieldValue, orderID: doc.id, field: FIELD, detail: { kind: 'hand_entered', language } });
  }
  return out;
}
