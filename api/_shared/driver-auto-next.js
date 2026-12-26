/**
 * 기사님이 거절하거나 답이 없을 때 운영자가 정해 둔 순서의 다음 기사님께 묻는다 (2026-12-25, 스위치 driver_auto_next_enabled, 처음엔 꺼짐).
 *
 * 순서 = drivers/{chatId}.autoOrder (1, 2, 3 …). 텔레그램 관리자 봇의 "기사순서" 로 정하고, 순서가 없는 기사님께는 저절로 묻지 않는다.
 *
 * 두 걸음으로 나눈다.
 *   1) queueNextDriver: 거절(telegram-webhook-driver)이나 만료(dispatch-sweep)가 확정된 뒤 예약에 "다음 분께 물을 것"(autoNext)만 적는다.
 *      true 면 운영자 알림을 이쪽이 맡고, false 면 부른 곳이 전처럼 "재배차 필요" 를 알린다. 한 일에 알림은 하나만 간다.
 *   2) askNextDriver: 예약을 트랜잭션으로 잡고(askingId) 한 분께 보낸다. 거절은 바로, 만료와 밤에 미룬 것은 5분 점검이 부른다.
 *      잡은 채 함수가 끊기면 다시 보내지 않고, 점검이 보낸 기록을 보고 끝맺거나 운영자에게 묻는다.
 *
 * 회원인 손님은 자기 예약 문서를 읽을 수 있다(firestore.rules). 그래서 autoNext 에는 기사님 이름을 적지 않고 번호만 적는다.
 */
import { FieldValue } from 'firebase-admin/firestore';
import { isCancelledByAdmin } from './admin-cancelled.js';
import { isCalendarDate, kstDatePlusDays } from './calendar-date.js';
import { dispatchRefusal } from './dispatch-eligibility.js';
import { dispatchState } from './dispatch-state.js';
import { isOver } from './driver-change-notice.js';
import { escapeTelegram as esc } from './escape.js';
import { notify, within } from './notify.js';
import { isPreviewSuppressed } from './preview-notification-policy.js';
import { refundStartTime } from './refund-start-time.js';
import { getFailClosedRuntimeFlag } from './runtime-flags.js';

const FLAG = 'driver_auto_next_enabled';
const HOUR_MS = 60 * 60 * 1000;
const NIGHT_FROM = 22;
const NIGHT_UNTIL = 7;
/** 출발이 이만큼 안 남았으면 밤에도 묻는다. */
const URGENT_MS = 12 * HOUR_MS;
/** 글이 안 간(봇을 막은) 기사님을 한 번에 몇 분까지 건너뛰는가. */
const MAX_TRIES = 3;
const SEND_BUDGET_MS = 8000;
/** 잡은 채 이만큼 지나면 끊긴 것으로 본다. */
const STUCK_MS = 10 * 60 * 1000;
const MAX_TRIP_DAYS = 30;

const millis = (at) => (at && typeof at.toMillis === 'function' ? at.toMillis() : at instanceof Date ? at.getTime() : Number(at) || 0);
const day = (value) => String(value || '').slice(0, 10);
const startMs = (booking) => Date.parse(`${day(booking.tourDate)}T${refundStartTime(booking)}:00+09:00`);
const lastDay = (b) => (isCalendarDate(b.tourEndDate) && b.tourEndDate > day(b.tourDate) ? b.tourEndDate : day(b.tourDate));

/** 물어도 되는 때. 밤 10시부터 아침 7시 사이면 그 아침 7시, 아니면(또는 출발이 12시간 안이면) 지금. */
export function askTimeMs(booking, nowMs) {
  const hour = new Date(nowMs + 9 * HOUR_MS).getUTCHours();
  if ((hour < NIGHT_FROM && hour >= NIGHT_UNTIL) || startMs(booking) - nowMs <= URGENT_MS) return nowMs;
  return Date.parse(`${kstDatePlusDays(nowMs, hour >= NIGHT_FROM ? 1 : 0)}T0${NIGHT_UNTIL}:00:00+09:00`);
}

/**
 * 아직 기사님을 찾아야 하는 예약인가. 취소·전액 환불·운행 끝·지난 날짜·시험 예약·차가 없는 상품은 아니다(배차 알림과 같은 판정).
 * 일부만 환불한 예약은 운행한다. 상태가 REFUNDED 로 적히기도 해서 상태 글자가 아니라 기사님 수락과 같은 판정(dispatchRefusal)으로 가른다.
 */
async function stillNeedsDriver(orderID, booking, nowMs) {
  const { needsRide } = await import('../_crons/dispatch-reminder.js');
  if (booking.dispatchStatus === 'accepted' || dispatchRefusal(null, booking, nowMs)) return false;
  const partlyRefunded = /^(PARTIALLY_)?REFUNDED$/i.test(String(booking.status || '').trim()); // 전액 환불은 윗줄에서 걸렀다
  return needsRide(orderID, partlyRefunded ? { ...booking, status: 'CONFIRMED' } : booking, kstDatePlusDays(nowMs));
}

/** 환불이 실패했거나 결과를 몰라 운행할 수도 있는 예약. 저절로 묻지는 않지만 말없이 거두지도 않는다. */
const maybeRuns = (b) => b.dispatchStatus !== 'accepted' && !isCancelledByAdmin(b) && dispatchRefusal(null, b) === 'STOPPED' && !isOver(b);

/** 전 기사에게 한꺼번에 보낸 배차인가(dispatch-state.js 와 같은 판정). */
const askedEveryone = (b) => millis(b.dispatchBroadcast && b.dispatchBroadcast.attemptedAt) > 0 && millis(b.dispatchBroadcast.attemptedAt) >= millis(b.dispatchedAt);

const sentRows = async (db, orderID) => (await db.collection('dispatch_messages').where('orderID', '==', orderID).get()).docs.map((doc) => doc.data());
const sentLinks = async (db, orderID) => (await db.collection('driver_offers').where('orderID', '==', orderID).get()).docs.map((doc) => doc.data());

/** 그날 이미 가기로 한 운행이 있는 기사님인가를 답하는 함수. 끝나는 시각은 예약에 없어, 같은 날에 하나라도 있으면 겹친다고 본다. */
async function busyDrivers(db, orderID, booking) {
  const first = day(booking.tourDate);
  const from = new Date(Date.parse(first) - MAX_TRIP_DAYS * 24 * HOUR_MS).toISOString().slice(0, 10); // 그 전에 떠난 여러 날 운행까지
  const snap = await db.collection('bookings').where('tourDate', '>=', from).where('tourDate', '<=', lastDay(booking)).get();
  const ids = new Set();
  const names = new Set();
  for (const doc of snap.docs) {
    const b = doc.data();
    if (doc.id === orderID || lastDay(b) < first || isCancelledByAdmin(b) || dispatchRefusal(null, b) === 'STOPPED') continue;
    const { driver, assigned } = dispatchState(b);
    if (b.dispatchStatus === 'accepted' && b.dispatchedDriverId) ids.add(String(b.dispatchedDriverId));
    else if (driver && (b.dispatchStatus === 'accepted' || assigned)) names.add(driver); // 링크로 수락했거나 운영자가 이름만 적은 기사님은 번호가 없다
  }
  return (d) => ids.has(d.id) || names.has(String(d.name || '').trim());
}

/** 순서에 있고, 쉬지 않고, 이 예약으로 아직 묻지 않았고, 인원이 맞고, 그날 다른 운행이 없는 첫 기사님. */
async function pickNext(db, orderID, booking, drivers, rows) {
  const asked = new Set([...(booking.autoNextAsked || []), ...rows.map((r) => r.driverChatId)].map(String));
  const list = drivers
    .filter((d) => d.active !== false && Number(d.autoOrder) > 0 && /^\d+$/.test(d.id) && !asked.has(d.id))
    .filter((d) => !(d.autoMaxPax > 0 && Number(booking.paxCount) > d.autoMaxPax))
    .sort((a, b) => a.autoOrder - b.autoOrder);
  if (!list.length) return null;
  const busy = await busyDrivers(db, orderID, booking);
  return list.find((d) => !busy(d)) || null;
}

const allDrivers = async (db) => (await db.collection('drivers').get()).docs.map((doc) => ({ ...doc.data(), id: doc.id }));
const called = (name) => `${esc(name || '이름 없는')} 기사님`;
const REASON = { rejected: '거절해서', expired: '답이 없어서' };

/** 운영자에게 한 줄. 굵은 앞부분은 디스코드에도 그대로 가므로(discord-safe-text.js) 기사님 이름은 뒤에만 적는다. */
async function tell(line, orderID, needsPerson = false) {
  try {
    await notify('dispatch', `${line}\n<code>${esc(orderID)}</code>`, needsPerson ? { ownerAlert: 'driver_unassigned' } : {});
  } catch (err) {
    console.warn('[driver-auto-next] 운영자 알림 실패:', err.message);
  }
}
const skipped = (missed) => (missed.length ? ` ${missed.map(called).join(', ')}께는 글이 안 가서 건너뛰었어요.` : '');
const tellHeld = (name, why, orderID) => tell(`<b>아침 7시에 다음 기사님께 물을게요.</b> ${called(name)}이 ${REASON[why]} 이어서 물어야 하는데 지금은 밤이에요.`, orderID);
const tellAsked = (from, why, to, orderID, missed) => tell(`<b>다음 기사님께 물었어요.</b> ${called(from)}이 ${REASON[why]} ${called(to)}께 물었어요.${skipped(missed)}`, orderID);
const tellUnsure = (name, orderID) => tell(`<b>⚠️ 배차 요청이 갔는지 기사님께 직접 확인해 주세요.</b> ${called(name)}께 보냈는데 답을 못 받았어요.`, orderID, true);
const tellMaybeRuns = (orderID) => tell('<b>⚠️ 다음 기사님께 묻기를 멈췄어요. 운행하는 예약이면 다시 배차해 주세요.</b> 환불이 끝났는지 알 수 없는 예약이에요.', orderID, true);
const tellNobody = (missed, orderID) => tell(`<b>⚠️ 다시 배차해 주세요.</b> 저절로 물어볼 기사님이 더 없어요.${skipped(missed)}`, orderID, true);

/**
 * 거절이나 만료가 확정된 바로 뒤에 부른다. 아무에게도 보내지 않는다. 절대 throw 하지 않는다.
 * @param {{ db: any, orderID: string, driverChatId: string|number, driverName?: string, why: 'rejected'|'expired', nowMs?: number }} args
 * @returns {Promise<boolean>} true = 다음 기사님께 묻기로 했다(운영자 알림도 이쪽이 맡는다)
 */
export async function queueNextDriver({ db, orderID, driverChatId, driverName, why, nowMs = Date.now() }) {
  if (!(await getFailClosedRuntimeFlag(db, FLAG))) return false;
  let queued = false;
  let atMs = nowMs;
  try {
    if (isPreviewSuppressed('telegram') || !process.env.TELEGRAM_DRIVER_BOT_TOKEN) return false;
    const ref = db.collection('bookings').doc(orderID);
    const snap = await ref.get();
    const booking = snap.exists ? snap.data() : null;
    // 운영자가 이 기사님 한 분께 물은 배차(또는 여기서 이어 물은 배차)만. 첫 기사님은 늘 운영자가 고른다.
    const mine = (b) => String((b.dispatchedTo && b.dispatchedTo.chatId) || '') === String(driverChatId) && !askedEveryone(b);
    if (!booking || !mine(booking) || !(await stillNeedsDriver(orderID, booking, nowMs)) || startMs(booking) <= nowMs) return false;
    const [rows, links, drivers] = await Promise.all([sentRows(db, orderID), sentLinks(db, orderID), allDrivers(db)]);
    // 아직 답할 분이 남아 있으면(운영자가 다른 분께도 보냈거나 링크를 보냈으면) 끼어들지 않는다.
    if (rows.some((r) => r.status === 'sent' && String(r.driverChatId) !== String(driverChatId))) return false;
    if (links.some((o) => o.status === 'sent' && o.expiresAtMs > nowMs)) return false;
    if (!(await pickNext(db, orderID, booking, drivers, rows))) return false;
    atMs = askTimeMs(booking, nowMs);
    queued = await db.runTransaction(async (tx) => {
      const fresh = await tx.get(ref);
      if (!fresh.exists || fresh.data().dispatchStatus === 'accepted' || !mine(fresh.data())) return false;
      tx.update(ref, { autoNext: { atMs, queuedAtMs: nowMs, fromId: String(driverChatId), nowId: String(driverChatId), why, missed: [] } });
      return true;
    });
  } catch (err) {
    console.error('[driver-auto-next] 다음 기사님을 정하지 못함:', err.message);
    return false;
  }
  if (queued && atMs > nowMs) await tellHeld(driverName, why, orderID);
  return queued;
}

/** 우리가 읽은 그 대기(autoNext)일 때만 바꾼다. 그 사이 다른 점검이 잡았으면 false. */
function moveQueue(db, ref, seen, next) {
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const now = snap.exists ? snap.data().autoNext : null;
    if (!now || now.atMs !== seen.atMs || (now.askingId || '') !== (seen.askingId || '')) return false;
    tx.update(ref, { autoNext: next || FieldValue.delete() });
    return true;
  });
}

/**
 * 대기 중인 예약 하나를 다음 기사님께 묻는다. 절대 throw 하지 않는다.
 * @param {{ db: any, orderID: string, on?: boolean, now?: () => number }} args on=false 면 묻지 않고 운영자에게 돌려준다(그 사이 스위치를 끈 예약)
 */
export async function askNextDriver({ db, orderID, on = true, now = Date.now }) {
  try {
    if (isPreviewSuppressed('telegram')) return;
    const ref = db.collection('bookings').doc(orderID);
    for (let i = 0; i < MAX_TRIES; i++) {
      const again = await askOnce({ db, ref, orderID, on, nowMs: now() });
      if (!again) return;
    }
  } catch (err) {
    console.error('[driver-auto-next] 묻기 실패, 다음 점검에서 이어 함:', err.message);
  }
}

/** @returns {Promise<boolean>} true = 글이 안 간 것이 분명해 그다음 분께 이어서 묻는다 */
async function askOnce({ db, ref, orderID, on, nowMs }) {
  const snap = await ref.get();
  const booking = snap.exists ? snap.data() : null;
  const wait = booking && booking.autoNext;
  if (!wait || wait.atMs > nowMs || booking.status === 'CANCELING') return false; // 취소가 끝나거나 되돌아온 뒤에 다시 본다
  const [drivers, rows, links] = await Promise.all([allDrivers(db), sentRows(db, orderID), sentLinks(db, orderID)]);
  const nameOf = (id) => (drivers.find((d) => d.id === String(id)) || {}).name || '';
  const missed = (wait.missed || []).map(nameOf);

  // 그 사이 수락했거나 취소됐거나 운행할 일이 없어졌다 → 조용히 거둔다. 운행할 수도 있으면 운영자에게 알린다.
  if (!(await stillNeedsDriver(orderID, booking, nowMs))) {
    if (await moveQueue(db, ref, wait, null) && maybeRuns(booking)) await tellMaybeRuns(orderID);
    return false;
  }

  // 앞서 잡고 보내다가 끊겼다. 다시 보내면 두 번 갈 수 있으니 보낸 기록만 보고 끝맺는다.
  if (wait.askingId) {
    if (!(await moveQueue(db, ref, wait, null))) return false;
    const sent = rows.some((r) => String(r.driverChatId) === wait.askingId && millis(r.sentAt) >= wait.askedAtMs - 60_000);
    if (sent) await tellAsked(nameOf(wait.fromId), wait.why, nameOf(wait.askingId), orderID, missed);
    else await tellUnsure(nameOf(wait.askingId), orderID);
    return false;
  }

  // 그 사이 운영자가 직접 배차했다 → 끼어들지 않고 거둔다.
  const tookOver = String((booking.dispatchedTo && booking.dispatchedTo.chatId) || '') !== wait.nowId || askedEveryone(booking)
    || rows.some((r) => millis(r.sentAt) > wait.queuedAtMs) || links.some((o) => o.sentAtMs > wait.queuedAtMs);
  if (tookOver) {
    await moveQueue(db, ref, wait, null);
    return false;
  }
  const atMs = askTimeMs(booking, nowMs);
  if (on && atMs > nowMs) {
    if (await moveQueue(db, ref, wait, { ...wait, atMs })) await tellHeld(nameOf(wait.fromId), wait.why, orderID);
    return false;
  }
  const next = on && startMs(booking) > nowMs ? await pickNext(db, orderID, booking, drivers, rows) : null;
  if (!next) {
    if (await moveQueue(db, ref, wait, null)) await tellNobody(missed, orderID);
    return false;
  }

  // 보내기 전에 잡는다. 배차 칸은 운영자가 예약 캘린더에서 보냈을 때(admin-update-booking.js)와 같게 적는다.
  const driverRef = db.collection('drivers').doc(next.id);
  const claim = { ...wait, askingId: next.id, askedAtMs: nowMs, atMs: nowMs + STUCK_MS };
  const taken = await db.runTransaction(async (tx) => {
    const [fresh, person] = [await tx.get(ref), await tx.get(driverRef)];
    const b = fresh.exists ? fresh.data() : {};
    const d = person.exists ? person.data() : { active: false };
    const same = ['status', 'paymentStatus', 'adminStatus', 'dispatchStatus', 'tourDate', 'paxCount'].every((key) => b[key] === booking[key]);
    if (!b.autoNext || b.autoNext.atMs !== wait.atMs || b.autoNext.askingId || !same || millis(b.dispatchedAt) !== millis(booking.dispatchedAt)) return null;
    if (d.active === false || !(Number(d.autoOrder) > 0)) return null;
    tx.update(ref, {
      driverChatId: Number(next.id),
      driverName: d.name || '',
      driverVehicle: d.vehicle || '',
      driver: d.name || '',
      vehicleType: d.vehicle || b.vehicleType || '',
      dispatchedAt: FieldValue.serverTimestamp(),
      dispatchedBy: 'auto_next',
      dispatchedTo: { chatId: Number(next.id), name: d.name || '' },
      updatedAt: FieldValue.serverTimestamp(),
      autoNextAsked: FieldValue.arrayUnion(next.id),
      autoNext: claim,
    });
    return { booking: b, driver: d };
  });
  if (!taken) return false; // 읽은 뒤 바뀌었다 → 다음 점검이 새로 읽는다

  const { sendDispatchToDriver } = await import('./dispatch-helpers.js'); // 위에서 들이면 dispatch-sweep 과 서로를 부른다
  const result = await within(
    SEND_BUDGET_MS,
    sendDispatchToDriver({ orderID, booking: taken.booking, driverChatId: next.id, driver: taken.driver }).catch((err) => ({ ok: false, error: err.message })),
    { ok: false, error: 'timeout' },
  );
  if (result.ok) {
    if (await moveQueue(db, ref, claim, null)) await tellAsked(nameOf(wait.fromId), wait.why, next.name, orderID, missed);
    return false;
  }
  console.warn('[driver-auto-next] 배차 글이 안 감:', result.refused ? 'refused' : 'unknown');
  if (result.refused) {
    return moveQueue(db, ref, claim, { ...wait, nowId: next.id, atMs: nowMs, missed: [...(wait.missed || []), next.id] }); // nowId = 지금 예약에 적힌 기사님
  }
  if (await moveQueue(db, ref, claim, null)) await tellUnsure(next.name, orderID);
  return false;
}

/** 5분 점검: 만료된 것과 밤에 미룬 것을 묻는다. 한 번에 다섯 예약까지. */
export async function sweepNextDrivers({ db, now = Date.now, limit = 5, budgetMs = 25_000 }) {
  if (isPreviewSuppressed('telegram')) return;
  const on = await getFailClosedRuntimeFlag(db, FLAG);
  const due = await db.collection('bookings').where('autoNext.atMs', '<=', now()).limit(limit).get();
  const began = Date.now();
  for (const doc of due.docs) {
    if (Date.now() - began > budgetMs) return;
    await askNextDriver({ db, orderID: doc.id, on, now });
  }
}
