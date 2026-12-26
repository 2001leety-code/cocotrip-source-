/**
 * 하루 전 안내 메일 (2026-12-25). 기사님이 수락한 예약의 손님께 기사님 이름·연락처·차와 만날 곳을 알린다.
 *
 * 5분마다 돈다(vercel.json). 전날 저녁 6시(한국)부터 픽업 시각까지가 보내는 때다 — 6시 뒤에 수락하면 수락한 바로 뒤에 나간다(guestDayBeforeNow).
 * 🔒 guest_day_before_enabled 가 꺼져 있거나 못 읽으면 스위치만 읽고 끝난다. 손으로 넣은 예약은 manual_booking_mails_enabled 도 켜져야 한다.
 *
 * 규칙
 *   - 보내기 직전에 한 트랜잭션에서 예약과 기사님을 다시 읽고 선점한다. 그 사이 취소했으면 나가지 않고, 두 번 겹쳐 돌아도 한 통이다.
 *   - 무엇을 보냈는지는 내용의 해시(sentKey)로만 남긴다. 내용이 달라지면 "앞 메일을 대신합니다" 라고 적은 고친 메일을 보낸다. 세 번까지.
 *   - 확실히 안 간 실패만 다시 보낸다(세 번까지). 갔는지 모르면 다시 보내지 않고 운영자에게 알린다.
 *   - 손으로 넣은 예약은 주소가 그 손님 것이라는 기록이 있을 때만 보낸다(hand-entered-address.js).
 *   - 이름이나 전화번호가 없으면 반쪽 메일을 보내지 않고 운영자에게 예약마다 한 번 알린다.
 *     링크로 수락한 기사님의 번호는 수락할 때 이 스위치가 켜져 있었을 때만 있다(driver-offer.js driverPhone). 그 전에 수락했으면 이 경우에 든다.
 *   - 안내를 보낸 뒤 그 내용이 틀리게 됐는데 고친 메일이 갈 수 없으면(기사님이 빠짐·운영자가 이름만 적음·픽업 시각이 지남) 운영자에게 알린다.
 *   - 수락한 뒤 손님이 날짜나 항공편을 바꿨으면 보내지 않는다. 기사님이 옛 내용으로 알고 있을 수 있어 운영 화면이 먼저 알린다(dispatch-state.js).
 *
 * 수동: GET /api/cron-runner?job=guest-day-before&dryRun=1  (개수만, 쓰기·보내기 없음)
 */
import { createHash } from 'node:crypto';
import { sendEmail } from '../_send-email.js';
import { verifyCronRequest } from '../_shared/cron-auth.js';
import { initAdminDb } from '../_shared/firebase-admin.js';
import { getFailClosedRuntimeFlag } from '../_shared/runtime-flags.js';
import { emailSuppressedReceipt, isPreviewSuppressed } from '../_shared/preview-notification-policy.js';
import { notifyOperator } from '../_shared/operator-alerts.js';
import { captureError } from '../_shared/sentry.js';
import { escapeTelegram } from '../_shared/escape.js';
import { kstDatePlusDays } from '../_shared/calendar-date.js';
import { STEP_CLAIM_STALE_MS } from '../_shared/booking-idempotency.js';
import { isAmbiguousSendError } from '../_shared/processor-outcome.js';
import { dispatchState } from '../_shared/dispatch-state.js';
import { dispatchRefusal } from '../_shared/dispatch-eligibility.js';
import { asGuestSees } from '../_shared/refund-request.js';
import { isCancelledByAdmin } from '../_shared/admin-cancelled.js';
import { isKnownTestBooking } from '../_shared/booking-test-flags.js';
import { isAdminBypassBooking } from '../_shared/admin-bypass-detector.js';
import { isNoRideBooking } from '../_shared/booking-details.js';
import { bookingGuestName, cleanContactEmail } from '../_shared/booking-contact.js';
import { refundStartTime } from '../_shared/refund-start-time.js';
import { handEnteredMailTo, isHandEnteredBooking, isHandEnteredConfirmed } from '../_shared/manual-booking.js';
import { addressFacts, isGuestsOwnAddress } from '../_shared/hand-entered-address.js';
import { mobileOf, offerPhone } from '../_shared/driver-offer.js';
import { buildDayBeforeEmail, dayBeforeKey } from '../_shared/guest-trip-mails.js';
import { detectLanguage } from './review-request.js';

const HOUR = 3_600_000;
const MAX_PER_RUN = 10;
const MAX_FIXES = 3; // 처음 한 통 뒤의 고친 메일
const MAX_TRIES = 3; // 같은 내용이 확실히 안 갔을 때
const LATE_MS = 2 * HOUR; // 픽업이 지난 뒤에도 "고친 안내가 못 갔다" 고 알리는 동안
const SOON_MS = 45 * 60_000; // 픽업이 이만큼 가까우면 새 기사님의 답(10분)을 기다리지 않고 알린다
const START_BUDGET_MS = 30_000; // 한 통이 길면 20초라 이 뒤엔 새로 시작하지 않는다(cron-runner 한도 60초)

const lower = (value) => String(value || '').trim().toLowerCase();
const oneLine = (value) => (typeof value === 'string' ? value : '').replace(/\s+/g, ' ').trim();

/** 전날 18:00(한국)부터 픽업 시각까지. 시각을 모르는 예약은 환불 기한을 세는 시작 시각을 쓴다(늘 값이 있다). */
export function inWindow(booking, nowMs, lateMs = 0) {
  const from = Date.parse(`${booking.tourDate}T18:00:00+09:00`) - 24 * HOUR;
  return nowMs >= from && nowMs < Date.parse(`${booking.tourDate}T${refundStartTime(booking)}:00+09:00`) + lateMs;
}

/** 운행할 예약인가. 배차와 시각은 보지 않는다. */
function rides(id, b, { handEntered }) {
  if (lower(b.status) !== 'confirmed' || isCancelledByAdmin(b) || lower(b.adminStatus) === 'completed') return false;
  if (dispatchRefusal({}, b) || b.seatUnconfirmed === true || b.checksPending === true) return false; // 환불했거나 아직 확정하지 않은 예약
  if (asGuestSees(b).status !== b.status) return false; // 손님이 취소를 눌러 두고 환불을 기다린다
  if (isKnownTestBooking(id, b) || isAdminBypassBooking({ id, ...b }) || isNoRideBooking(b)) return false;
  // 사이트 결제 예약에는 늘 결제 번호가 있다(capturePaypalOrder · booking-confirm · cart-capture).
  if (isHandEnteredBooking(b) ? !(handEntered && isHandEnteredConfirmed(b) && handEnteredMailTo(b)) : !b.captureID) return false;
  return true;
}

/** 이 기사님을 손님께 알려도 되는가: 수락했고 그 뒤 바뀐 것이 없다. */
function driverSettled(b, nowMs) {
  const { state, changed } = dispatchState(b, nowMs);
  return state === 'accepted' && !(changed && changed.length);
}

/** 이 예약에 안내를 보내도 되는가. 문서 하나만 본다. */
export const qualifies = (id, b, { nowMs, handEntered }) => rides(id, b, { handEntered }) && driverSettled(b, nowMs) && inWindow(b, nowMs);

/** 안내를 보냈거나 보내려고 했는데 지금은 보낼 수 없는 예약. 손님이 틀린 안내를 들고 있거나 아무것도 못 받았을 수 있다. */
const mayBeStale = (id, b, { nowMs, handEntered }) => Boolean(memo(b).sentKey || memo(b).key) && rides(id, b, { handEntered })
  && inWindow(b, nowMs, LATE_MS) && !(driverSettled(b, nowMs) && inWindow(b, nowMs));

/** 받는 사람. 사이트 예약은 확인 메일이 간 곳(폼 메일, 없으면 PayPal 메일). 장바구니 자식에는 메일이 없어 부모에서 읽는다. */
async function recipient(b, read) {
  if (isHandEnteredBooking(b)) return handEnteredMailTo(b);
  const own = cleanContactEmail(b.bookerEmail) || cleanContactEmail(b.payerEmail) || cleanContactEmail(b.userEmail);
  if (own || !b.parentOrderID) return own;
  const cart = await read('carts', b.parentOrderID);
  return cart && lower(cart.status) === 'confirmed' ? cleanContactEmail(cart.payerEmail) || cleanContactEmail(cart.userEmail) : '';
}

/** 수락한 기사님. 번호는 링크로 수락하며 적은 것과 등록한 것(drivers/{chatId}) 가운데 나중에 적은 것. */
async function acceptedDriver(b, read, nowMs) {
  const chatId = b.dispatchedDriverId || b.driverChatId;
  const saved = (chatId && await read('drivers', String(chatId))) || {};
  const offer = b.dispatchOfferId ? await read('driver_offers', b.dispatchOfferId) : null;
  const typed = offerPhone(b, offer); // 기사님이 수락하며 적은 번호
  const known = mobileOf(saved.phone);
  const mobile = typed && !(known && saved.phoneAtMs > offer.respondedAtMs) ? typed : known; // '010…' 숫자만
  return {
    name: oneLine(dispatchState(b, nowMs).driver) || oneLine(saved.name),
    phone: mobile && `+82 ${mobile.slice(1, 3)}-${mobile.slice(3, -4)}-${mobile.slice(-4)}`,
    tel: mobile && `+82${mobile.slice(1)}`,
    vehicle: (b.dispatchOfferId && oneLine(b.driverVehicle)) || oneLine(saved.vehicle),
  };
}

/** 예약 문서의 guestDayBefore = { state, atMs, key, tries, sentKey, count, told, owe }. 손님 정보와 기사님 번호는 적지 않는다.
 *  told = 마지막으로 운영자에게 알린 것 '종류:내용'. 메일이 가면 지운다 — 예전에 알린 내용으로 되돌아가도 다시 알리려고.
 *  알리지 못했으면 told 를 앞의 것으로 되돌린다. 다음 실행이 그때 상황을 새로 보고 알리므로 낡은 알림이 메일을 막지 않는다.
 *  owe = "갔는지 모름" 을 알리지 못한 메일의 key. 이것만은 다음 실행이 다시 알아낼 수 없어 적어 둔다. */
const memo = (b) => (b.guestDayBefore && typeof b.guestDayBefore === 'object' ? b.guestDayBefore : {});

/**
 * 보낼 것이 있으면 선점한다. 읽기와 선점이 한 트랜잭션이라 겹친 실행 가운데 하나만 보낸다.
 * @returns {Promise<{ do: 'nothing' } | { do: 'tell', kind: string, booking: object } | { do: 'send', booking: object, driver: object, to: string, correction: boolean }>}
 */
async function claim({ db, id, nowMs, handEntered, own }) {
  return db.runTransaction(async (tx) => {
    const ref = db.collection('bookings').doc(id);
    const snap = await tx.get(ref);
    const b = snap.exists ? snap.data() : null;
    const stale = Boolean(b) && mayBeStale(id, b, { nowMs, handEntered });
    if (!b || !(stale || qualifies(id, b, { nowMs, handEntered }))) return { do: 'nothing' };
    const read = async (name, docId) => { const got = await tx.get(db.collection(name).doc(docId)); return got.exists ? got.data() : null; };
    const to = await recipient(b, read);
    const driver = await acceptedDriver(b, read, nowMs);

    const was = memo(b);
    const key = createHash('sha256').update(dayBeforeKey(b, driver)).digest('hex').slice(0, 24); // 지금 손님께 알려야 할 내용
    const save = (patch) => tx.update(ref, { guestDayBefore: { ...was, ...patch } });
    const tell = (kind, patch = {}) => {
      if (was.told === kind) return { do: 'nothing' };
      save({ ...patch, told: kind });
      return { do: 'tell', kind, booking: b, prev: was.told };
    };

    if (was.state === 'sending') {
      if (nowMs - was.atMs < STEP_CLAIM_STALE_MS) return { do: 'busy' };
      // 보내다가 끊겼다. 갔을 수 있으니 보낸 것으로 적고 사람에게 맡긴다.
      return tell(`unknown:${was.key}`, { state: '', sentKey: was.key, count: (was.count || 0) + 1 });
    }
    if (stale && !driverSettled(b, nowMs)) {
      if (!was.sentKey) return { do: 'nothing' }; // 받은 안내가 없으니 틀린 번호도 없다. 배차는 배차 알림이 맡는다.
      const { state } = dispatchState(b, nowMs);
      if (state === 'accepted') return tell(`changed:${(b.modifications || []).length}`); // 기사님은 그대로이고 손님이 날짜나 항공편을 바꿨다
      // 답을 기다리는 동안은 알리지 않는다. 10분 안에 수락(고친 메일)이나 답 없음(알림)으로 바뀐다. 픽업이 가까우면 기다리지 않는다.
      return state === 'waiting' && inWindow(b, nowMs, -SOON_MS) ? { do: 'nothing' } : tell(`stale:${state}`);
    }
    if (!to) return { do: 'nothing' };
    // 확인한 뒤에 주소나 이름, 날짜를 고쳤으면 확인하지 않은 것이다. 다음 실행이 다시 본다.
    if (isHandEnteredBooking(b) && own !== addressFacts(b)) return own ? { do: 'nothing' } : tell(`address:${key}`);
    if (!driver.name || !driver.phone) return tell(`${driver.phone ? 'no_name' : 'no_phone'}:${key}`);

    if (was.sentKey === key) {
      if (was.owe === key) return tell(`unknown:${key}`, { owe: '' });
      // 마지막으로 보낸 메일과 지금 내용이 같다. 그 사이 "직접 알려 주세요" 라고 했으면 손님이 다른 내용을 들었을 수 있다.
      // 어느 메일이 맞다고는 하지 않는다(갔는지 모르는 메일도 보낸 것으로 적는다) → 지금 예약 화면대로 알려 달라고 한다.
      return was.told && !was.told.endsWith(`:${key}`) ? tell(`back:${key}`) : { do: 'nothing' };
    }
    if (stale && was.told === `failed:${key}`) return { do: 'nothing' }; // 지금 내용이 못 갔다고 이미 알렸다
    if (stale) return tell(`${was.sentKey ? 'late' : 'missed'}:${key}`); // 픽업 시각이 지났다. 이제 메일은 늦다.
    const count = was.count || 0;
    if (count > MAX_FIXES) return tell(`too_many:${key}`);
    const tries = was.key === key ? was.tries || 0 : 0;
    if (tries >= MAX_TRIES) return tell(`failed:${key}`);
    save({ state: 'sending', atMs: nowMs, key, tries: tries + 1 });
    return { do: 'send', booking: b, driver, to, correction: count > 0 };
  });
}

/** 결과를 적는다. 이 실행이 선점한 것일 때만. 끝내 못 적으면 'sending' 으로 남아 다음 실행이 "모름" 으로 닫는다. */
async function settle({ db, id, atMs, make }) {
  for (let left = 3; left > 0; left--) {
    try {
      await db.runTransaction(async (tx) => {
        const ref = db.collection('bookings').doc(id);
        const snap = await tx.get(ref);
        const was = memo((snap.exists && snap.data()) || {});
        if (was.state !== 'sending' || was.atMs !== atMs) return;
        tx.update(ref, { guestDayBefore: { ...was, state: '', ...make(was) } });
      });
      return;
    } catch (err) {
      console.error('[guest-day-before] 결과 기록 실패:', id, err.message);
    }
  }
}

// 굵은 곳은 디스코드에도 그대로 나간다 — 고정된 말만 쓰고, 예약 번호와 날짜는 아래 줄에 적는다(discord-safe-text.js).
const TELL = {
  no_phone: '⚠️ <b>손님께 하루 전 안내 메일을 보내지 못했어요. 기사님 전화번호가 등록되어 있지 않아요.</b> 손님께 기사님 이름과 번호를 직접 알려 주세요. 텔레그램에 등록한 기사님이면 관리자 봇에 "기사연락처"로 번호를 넣으면 저절로 보냅니다.',
  address: '⚠️ <b>손님께 하루 전 안내 메일을 보내지 않았어요. 적어 둔 메일 주소가 그 손님 것인지 확인하지 못했어요.</b> 이름과 주소, 전화번호(나라 번호까지)가 모두 같은 사이트 문의가 있을 때만 저절로 보냅니다. 손님께 기사님 이름과 번호를 직접 알려 주세요.',
  stale: '⚠️ <b>손님께 이미 안내한 기사님이 바뀌었거나 빠졌어요. 손님은 앞 기사님 번호를 갖고 있어요.</b> 새 기사님이 배차를 수락하면 고친 메일이 저절로 갑니다. 아니면 손님께 직접 알려 주세요.',
  late: '⚠️ <b>픽업 시각까지 고친 안내 메일이 손님께 가지 못했어요. 손님은 앞 안내를 갖고 있어요.</b> 지금 기사님과 픽업 정보를 손님께 바로 알려 주세요.',
  changed: '⚠️ <b>하루 전 안내를 보낸 뒤 손님이 예약 내용을 바꿨어요. 고친 안내는 저절로 가지 않아요.</b> 기사님께 바뀐 내용을 알리고, 손님께 지금 기사님과 픽업 정보를 직접 알려 주세요.',
  missed: '⚠️ <b>픽업 시각까지 하루 전 안내 메일이 손님께 가지 못했어요. 손님은 기사님 번호를 모를 수 있어요.</b> 손님께 바로 알려 주세요.',
  back: '⚠️ <b>기사님이나 픽업 정보가 앞서 메일로 보낸 내용으로 돌아왔어요. 고친 메일은 따로 가지 않아요.</b> 지금 예약 화면에 있는 기사님과 픽업 시각, 장소를 손님께 직접 다시 알려 주세요.',
  no_name: '⚠️ <b>손님께 하루 전 안내 메일을 보내지 못했어요. 기사님 이름이 비어 있어요.</b> 손님께 기사님 이름과 번호를 직접 알려 주세요.',
  too_many: '⚠️ <b>손님께 고친 안내 메일을 세 번 보내서 이제 저절로 보내지 않아요. 그 뒤에 또 바뀌었어요.</b> 지금 기사님과 픽업 정보를 손님께 직접 알려 주세요.',
  failed: '⚠️ <b>손님께 하루 전 안내 메일을 세 번 보냈는데 모두 안 갔어요.</b> 손님께 기사님 이름과 번호를 직접 알려 주세요.',
  unknown: '⚠️ <b>손님께 보낸 하루 전 안내 메일이 갔는지 알 수 없어요. 두 번 갈까 봐 다시 보내지 않았어요.</b> 손님께 받으셨는지 직접 확인해 주세요.',
};

/** 운영자에게 알린다. 못 보냈으면 알리지 않은 것으로 되돌린다(prev = 앞서 알린 것). */
async function tellOwner({ db, id, kind, booking, prev = '' }) {
  const text = `${TELL[kind.split(':')[0]]}\n예약번호: <code>${escapeTelegram(booking.bookingRef || id)}</code>\n날짜: ${escapeTelegram(booking.tourDate)}`;
  const sent = await notifyOperator('todo', text, { skipPrefix: true }).catch((err) => ({ ok: false, error: err.message }));
  if (sent.ok) return;
  console.error('[guest-day-before] 운영자 알림 실패:', id, kind, sent.error);
  await db.runTransaction(async (tx) => {
    const ref = db.collection('bookings').doc(id);
    const snap = await tx.get(ref);
    const was = memo((snap.exists && snap.data()) || {});
    if (was.told === kind) tx.update(ref, { guestDayBefore: { ...was, told: prev, ...(kind.startsWith('unknown:') && { owe: was.sentKey }) } });
  }).catch(() => {});
}

/** 예약 하나. @returns {Promise<string>} 한 일 */
async function handleOne({ db, id, nowMs, handEntered }) {
  const seen = handEntered ? (await db.collection('bookings').doc(id).get()).data() : null;
  const own = seen && isHandEnteredBooking(seen) && await isGuestsOwnAddress(db, seen) ? addressFacts(seen) : '';
  const next = await claim({ db, id, nowMs, handEntered, own });
  if (next.do === 'nothing' || next.do === 'busy') return next.do;
  if (next.do === 'tell') { await tellOwner({ db, id, ...next }); return 'told'; }

  const { booking, driver, to, correction } = next;
  const name = bookingGuestName(booking);
  const language = ['ko', 'en', 'ja', 'zh'].includes(booking.language) ? booking.language : detectLanguage(to, name);
  try {
    await sendEmail({ to, ...buildDayBeforeEmail({ booking, name, driver, language, correction }) });
  } catch (err) {
    console.error('[guest-day-before] 발송 실패:', id, err && err.code);
    if (!isAmbiguousSendError(err)) { await settle({ db, id, atMs: nowMs, make: () => ({}) }); return 'not_sent'; }
    let kind = '';
    let prev = '';
    await settle({ db, id, atMs: nowMs, make: (was) => { kind = `unknown:${was.key}`; prev = was.told; return { sentKey: was.key, count: (was.count || 0) + 1, told: kind }; } });
    if (kind) await tellOwner({ db, id, kind, booking, prev });
    return 'unknown';
  }
  await settle({ db, id, atMs: nowMs, make: (was) => ({ sentKey: was.key, sentAtMs: nowMs, count: (was.count || 0) + 1, tries: 0, told: '', owe: '' }) });
  return correction ? 'corrected' : 'sent';
}

export async function guestDayBeforeTask({ db, dryRun = false, nowMs = Date.now() }) {
  if (isPreviewSuppressed('email')) return { ok: true, ...emailSuppressedReceipt() };
  if (!(await getFailClosedRuntimeFlag(db, 'guest_day_before_enabled'))) return { ok: true, enabled: false };
  const handEntered = await getFailClosedRuntimeFlag(db, 'manual_booking_mails_enabled');

  // 저녁 6시 뒤에는 내일 떠나는 예약도, 그 전에는 오늘 떠나는 예약만. 밤늦은 픽업은 자정이 지나도 LATE_MS 동안 본다.
  // tourDate 한 칸으로만 묻는다(색인 없이).
  const today = kstDatePlusDays(nowMs - LATE_MS, 0);
  const last = kstDatePlusDays(nowMs + 6 * HOUR, 0);
  let snap;
  try {
    snap = await db.collection('bookings').where('tourDate', '>=', today).where('tourDate', '<=', last).get();
  } catch (err) {
    // 조용히 실패하지 않게. 5분마다 울리지는 않게 저녁 6시 첫 실행에서만 알린다.
    const kst = new Date(nowMs + 9 * HOUR);
    if (!dryRun && kst.getUTCHours() === 18 && kst.getUTCMinutes() < 5) {
      await notifyOperator('todo', '⚠️ <b>내일 떠나는 손님께 보낼 기사님 안내 메일을 확인하지 못했어요.</b> 5분 뒤 다시 해 봅니다. 밤까지 메일이 안 가면 손님께 기사님 번호를 직접 알려 주세요.', { skipPrefix: true }).catch(() => {});
    }
    throw err;
  }
  const ids = snap.docs.filter((doc) => [qualifies, mayBeStale].some((is) => is(doc.id, doc.data(), { nowMs, handEntered }))).map((doc) => doc.id);
  const done = {};
  if (dryRun) return { ok: true, enabled: true, dryRun, matched: ids.length };

  const startedAt = Date.now();
  let acted = 0;
  for (const id of ids) {
    if (acted >= MAX_PER_RUN || Date.now() - startedAt > START_BUDGET_MS) { done.left_for_next_run = (done.left_for_next_run || 0) + 1; continue; }
    let what = 'error';
    try {
      what = await handleOne({ db, id, nowMs, handEntered });
    } catch (err) { // 한 예약의 오류가 다른 손님의 안내를 막지 않는다
      console.error('[guest-day-before] failed:', id, err.message);
      await captureError(err, { route: 'cron/guest-day-before' });
    }
    if (what !== 'nothing' && what !== 'busy') acted++;
    done[what] = (done[what] || 0) + 1;
  }
  return { ok: true, enabled: true, matched: ids.length, done };
}

/**
 * 기사님이 막 수락했다. 다음 실행(5분 간격)을 기다리면 픽업이 지날 수 있어 바로 한 번 본다 — 특히 떠나기 직전에 기사님이 바뀌었을 때.
 * 보내는 조건·선점·고친 메일 규칙은 크론과 같다(전날 저녁 6시 전이면 아무것도 하지 않는다). 절대 던지지 않는다: 수락은 이미 끝났다.
 */
export async function guestDayBeforeNow({ db, id, nowMs = Date.now() }) {
  if (isPreviewSuppressed('email') || !(await getFailClosedRuntimeFlag(db, 'guest_day_before_enabled').catch(() => false))) return 'off';
  let what = 'error';
  try {
    what = await handleOne({ db, id, nowMs, handEntered: await getFailClosedRuntimeFlag(db, 'manual_booking_mails_enabled') });
  } catch (err) {
    console.error('[guest-day-before] 수락 직후 안내 실패:', id, err.message);
    await captureError(err, { route: 'guest-day-before/accepted' }).catch(() => {});
  }
  // 다음 실행이 픽업 뒤일 수 있다. 못 보냈거나 앞 메일을 보내는 중이라 넘겼으면(busy) 그때를 기다리지 않고 알린다.
  if (['not_sent', 'error', 'busy'].includes(what)) {
    await notifyOperator('todo', `⚠️ <b>방금 수락한 기사님의 안내 메일을 손님께 아직 못 보냈어요.</b> 5분 안에 다시 해 봅니다. 픽업이 그보다 먼저면 손님께 기사님 이름과 번호를 직접 알려 주세요.\n예약번호: <code>${escapeTelegram(id)}</code>`, { skipPrefix: true }).catch(() => {});
  }
  return what;
}

export default async function handler(req, res) {
  const auth = await verifyCronRequest(req);
  if (!auth.ok) return res.status(auth.status).json({ ok: false, code: 'AUTH_REQUIRED', error: auth.error });
  try {
    const db = initAdminDb('cron/guest-day-before');
    if (!db) throw new Error('Firestore unavailable');
    const dryRun = req.query?.dryRun === '1' || req.query?.dryRun === 'true';
    return res.status(200).json(await guestDayBeforeTask({ db, dryRun }));
  } catch (err) {
    console.error('[guest-day-before] error:', err);
    await captureError(err, { route: 'cron/guest-day-before' });
    return res.status(500).json({ ok: false, error: 'guest day before failed' });
  }
}
