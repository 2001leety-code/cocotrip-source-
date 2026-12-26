/**
 * 예약이 취소되거나 바뀌면 가기로 한 기사님께 텔레그램으로 알린다 (2026-12-25, 스위치 driver_change_notice_enabled, 처음엔 꺼짐).
 *
 * 부르는 곳은 돈과 예약 저장이 모두 끝난 뒤 한 줄(settleAlert 안)이다: cancelBooking · modifyBooking · admin-booking-action, 답이 끊긴 환불은 refund-settle-sweep.
 * 무엇을 알릴지는 부른 쪽 말이 아니라 저장된 예약을 새로 읽어 정한다(일부 환불이면 운행하므로 알리지 않는다).
 *
 * 규칙
 *   - 기사님께: 취소·날짜·지역 이름·예약번호, 바뀐 항공편과 짐 개수만. 취소 까닭, 환불, 금액, 손님 연락처와 손님이 적은 글은 넣지 않는다.
 *     항공편 칸도 손님이 적는 글이다. 편명·터미널·개수 꼴일 때만 적고(driver-ride-notes.js rideFlight), 아니면 바뀐 것이 있다고만 하고 운영자에게 맡긴다.
 *   - 배차 상태(dispatchStatus)는 바꾸지 않는다. 날짜가 바뀌면 확정이 아니라고 말하고, 다시 확인하는 일은 운영자에게 남긴다.
 *   - 아직 답하지 않은 요청은 거둔다(취소·날짜 변경). 안 거두면 옛 날짜가 적힌 글의 [수락] 이 새 날짜로 수락된다.
 *     날짜 변경이면 옛 날짜로 보낸 것만 거둔다. 그 사이 운영자가 새 날짜로 보낸 요청은 그대로 둔다.
 *   - 보내기 전에 예약에 적고(driverNotice) 끝나면 openAtMs 를 지운다. 다시 보내지 않는다. 못 보냈거나 모르면 운영자에게 "직접 알려 주세요".
 */
import { FieldValue } from 'firebase-admin/firestore';
import { isAdminBypassBooking } from './admin-bypass-detector.js';
import { isMeetingPointBooking, MEETING_POINT } from './booking-details.js';
import { isKnownTestBooking } from './booking-test-flags.js';
import { dispatchArea } from './dispatch-area.js';
import { dispatchRefusal } from './dispatch-eligibility.js';
import { dispatchState } from './dispatch-state.js';
import { rideFlight } from './driver-ride-notes.js';
import { recordAcceptedDelivery, requestMessageIds, wipePatch } from './dispatch-wipe.js';
import { escapeTelegram as esc } from './escape.js';
import { notify, within } from './notify.js';
import { isPreviewSuppressed } from './preview-notification-policy.js';
import { getFailClosedRuntimeFlag } from './runtime-flags.js';
import { callBot } from './telegram-bot.js';

const FLAG = 'driver_change_notice_enabled';
const SEND_BUDGET_MS = 6000;
/** 이만큼 지나도 끝나지 않은 알림은 끊긴 것으로 본다. */
const STUCK_MS = 5 * 60 * 1000;
/** 한 예약에서 거둘 요청 수(전 기사에게 보낸 배차). */
const MAX_ASKED = 20;

const text = (value) => (typeof value === 'string' ? value.trim() : '');
const millis = (at) => (at && typeof at.toMillis === 'function' ? at.toMillis() : Number(at) || 0);
const same = (a, b) => JSON.stringify(a || null) === JSON.stringify(b || null);
/** 손님이 고칠 수 있는 공항 칸: 적힌 그대로의 값. 바뀌었는지 견줄 때만 쓰고 글에는 넣지 않는다. */
function airportTyped(b) {
  const { terminal, flightNumber, luggage } = b.airport && typeof b.airport === 'object' ? b.airport : {};
  const bags = ['small', 'medium', 'large'].reduce((sum, size) => sum + (Number(luggage && luggage[size]) || 0), 0);
  return { terminal: String(terminal || '').trim(), flightNumber: String(flightNumber || '').trim(), bags: bags || '' };
}
/** 기사님께 보일 한 줄: "1터미널 · KE123 · 짐 3개". 정해진 꼴이 아닌 칸은 빠진다. */
const airportText = (b) => rideFlight({ airport: b.airport });
/** 적혀 있는데 꼴이 달라 airportText 에서 빠진 칸이 있는가(편명 칸에 적은 전화번호·금액 …). */
function airportHidden(b) {
  const typed = airportTyped(b);
  const { luggage } = b.airport || {};
  return Object.entries({ terminal: typed.terminal, flightNumber: typed.flightNumber, luggage: typed.bags && luggage })
    .some(([key, value]) => value && !rideFlight({ airport: { [key]: value } }));
}

/** 정말 끝난 예약인가. 환불이 실패했거나 결과를 모르는 예약은 운영자가 정할 일이라 기사님께 "취소" 라고 하지 않는다. */
export const isOver = (b) => dispatchRefusal(null, b) === 'STOPPED' && !['REFUND_UNKNOWN', 'REFUND_FAILED'].includes(b.status);

/** 가기로 한 기사님. 운영자가 이름만 적은 예약은 chatId 가 없다. 없으면 null. */
function goingDriver(booking, rows) {
  if (booking.dispatchStatus === 'accepted') {
    const chatId = booking.dispatchedDriverId ? String(booking.dispatchedDriverId) : '';
    const row = rows.find((r) => chatId && String(r.driverChatId) === chatId); // 다른 분께 다시 보냈으면 예약의 이름은 그분이다
    return { chatId, name: text(row && row.driverName) || text(booking.driver) || text(booking.driverName) };
  }
  const { state, driver } = dispatchState(booking);
  return state === 'by_hand' ? { chatId: '', name: driver } : null;
}

const areaOf = (b) => (isMeetingPointBooking(b) ? MEETING_POINT.ko.place : dispatchArea(b.pickupLocation));
const facts = (orderID, lines) => [`예약번호: <code>${esc(orderID)}</code>`, ...lines].filter(Boolean).join('\n');

/** 기사님께 가는 글. going = 가기로 한 분, asked = 아직 답하지 않은 분(맡지 않을 분이라 어느 요청인지 알 만큼만). */
export function driverChangeTexts(orderID, booking, change) {
  const area = areaOf(booking);
  const pickup = area && `픽업: ${esc(area)}`;
  if (change.cancelled) {
    const date = `날짜: ${esc(booking.tourDate || '-')}`;
    return {
      going: `<b>이 예약은 취소됐어요. 가지 않으셔도 돼요.</b>\n${facts(orderID, [date, pickup])}`,
      asked: `<b>이 배차 요청은 취소됐어요. 답하지 않으셔도 돼요.</b>\n${facts(orderID, [date])}`,
    };
  }
  const shown = airportText(booking);
  const extra = [
    change.airport && [
      (shown || !change.airportHidden) && `바뀐 항공편과 짐: ${esc(shown) || '없음'}`,
      change.airportHidden && '여기 적지 못한 항공편이나 짐 내용이 있어요. 운영자가 알려 드릴게요.',
    ].filter(Boolean).join('\n'),
    change.memo && '손님이 요청 글도 바꿨어요. 내용은 운영자가 알려 드릴게요.',
  ];
  if (change.fromDate) {
    const from = `원래 날짜: ${esc(change.fromDate)}`;
    return {
      going: `<b>손님이 날짜를 바꿨어요.</b>\n${facts(orderID, [from, `바뀐 날짜: ${esc(booking.tourDate)}`, pickup, ...extra])}\n\n원래 날짜에는 가지 않으셔도 돼요. 새 날짜에 가실 수 있는지 운영자가 다시 여쭤볼게요. 그때까지는 확정이 아니에요.`,
      asked: `<b>날짜가 바뀌어 이 배차 요청은 거뒀어요. 답하지 않으셔도 돼요.</b>\n${facts(orderID, [from])}`,
    };
  }
  return {
    going: `${change.airport ? '<b>손님이 항공편이나 짐을 바꿨어요.</b>' : '<b>손님이 요청 글을 바꿨어요.</b>'}\n${facts(orderID, [`날짜: ${esc(booking.tourDate || '-')}`, pickup, change.airport ? extra[0] : '내용은 운영자가 알려 드릴게요.', change.airport && extra[1]])}`,
    asked: '',
  };
}

/** @returns {Promise<{ ok: boolean, messageId?: number }>} ok=false 면 안 갔거나 갔는지 모른다. 어느 쪽이든 다시 보내지 않는다. */
async function send(chatId, body) {
  const token = process.env.TELEGRAM_DRIVER_BOT_TOKEN;
  if (!token || !/^\d+$/.test(chatId)) return { ok: false };
  try {
    const sent = await within(SEND_BUDGET_MS, callBot(token, 'sendMessage', { chat_id: Number(chatId), text: body, parse_mode: 'HTML' }), null);
    return sent && sent.ok ? { ok: true, messageId: sent.result && sent.result.message_id } : { ok: false };
  } catch (err) {
    console.warn('[driver-change-notice] 기사님께 못 보냄:', err.message);
    return { ok: false };
  }
}

const called = (name) => (name ? `${esc(name)} 기사님` : '기사님');

/** 운영자에게 한 줄. 할 일이 없으면 ''. 굵은 앞부분은 디스코드에도 그대로 가므로(discord-safe-text.js) 기사님 이름은 뒤에만 적는다. */
export function ownerLine(booking, change, going, delivered, asked) {
  const dates = `${esc(change.fromDate)} → ${esc(booking.tourDate)}`;
  const what = change.cancelled ? '예약이 취소됐어요.' : change.fromDate ? `손님이 날짜를 바꿨어요(${dates}).` : `손님이 ${change.airport ? '항공편이나 짐을' : '요청 글을'} 바꿨어요.`;
  if (going && !delivered) return `<b>⚠️ 기사님께 직접 알려 주세요.</b> ${what} ${called(going.name)}께는 글을 못 보냈어요.`;
  const also = change.airportHidden ? ' 바뀐 항공편이나 짐도 직접 전해 주세요.' : '';
  if (going && change.fromDate) return `<b>기사님께 알렸어요. 갈 수 있는지 다시 확인해 주세요.</b> ${what} ${called(going.name)}${also}`;
  if (going && change.memo) return `<b>기사님께 요청 글이 바뀌었다고만 알렸어요. 내용은 직접 전해 주세요.</b> ${called(going.name)}${also}`;
  if (going && also) return `<b>기사님께 항공편이나 짐이 바뀌었다고만 알렸어요. 내용은 직접 전해 주세요.</b> ${called(going.name)}`;
  if (asked.length && change.fromDate && !change.reasked) return `<b>⚠️ 새 날짜로 다시 배차해 주세요.</b> ${what} ${asked.map((a) => called(a.name)).join(', ')}께 보낸 요청은 거뒀어요.`;
  return '';
}

/**
 * 절대 throw 하지 않는다.
 * @param {{ db: any, bookingID: string, before?: object, changeId?: string, nowMs?: number }} args
 *   before 가 없으면 취소, 있으면 변경(바꾸기 전 예약 값). changeId = 그 변경 하나를 가리키는 값
 */
export async function tellDriverOfChange({ db, bookingID, before = null, changeId = '', nowMs = Date.now() }) {
  try {
    if (!(await getFailClosedRuntimeFlag(db, FLAG)) || isPreviewSuppressed('telegram')) return;
    const ref = db.collection('bookings').doc(bookingID);
    const work = await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const booking = snap.exists ? snap.data() : null;
      if (!booking || isKnownTestBooking(bookingID, booking) || isAdminBypassBooking({ ...booking, id: bookingID })) return null;
      const change = before
        ? { fromDate: before.tourDate !== booking.tourDate ? before.tourDate : '', airport: !same(airportTyped(before), airportTyped(booking)), memo: !same(before.memo, booking.memo) }
        : { cancelled: true };
      if (before ? isOver(booking) || !(change.fromDate || change.airport || change.memo) : !isOver(booking)) return null;
      change.airportHidden = Boolean(change.airport) && airportHidden(booking);

      const docs = (await tx.get(db.collection('dispatch_messages').where('orderID', '==', bookingID))).docs;
      // 요청 글에 적힌 날짜(dispatch-helpers.js)가 지금 예약 날짜면 바꾼 뒤에 새로 보낸 것이다. 날짜 칸이 없는 옛 기록은 옛 날짜로 본다(10분이면 만료된다).
      const forNow = (row) => Boolean(change.fromDate && row.tourDate) && row.tourDate === booking.tourDate;
      const open = change.cancelled || change.fromDate ? docs.filter((doc) => doc.data().status === 'sent') : [];
      const waiting = open.filter((doc) => !forNow(doc.data())).slice(0, MAX_ASKED);
      // 그 요청을 **수락한** 기사님은 새 날짜로 가기로 한 분이다 → 날짜가 바뀌었다고 알리지 않는다. 같은 분께 묻기만 했으면(sent) 아직 옛 날짜로 알고 있다.
      const agreed = booking.dispatchStatus === 'accepted' && docs.map((doc) => doc.data())
        .some((row) => row.status === 'accepted' && forNow(row) && String(row.driverChatId) === String(booking.dispatchedDriverId) && millis(row.sentAt) > millis(booking.lastModifiedAt));
      change.reasked = agreed || open.some((doc) => forNow(doc.data()));
      const key = before ? `change:${changeId}` : `cancelled:${millis(booking.acceptedAt)}`;
      const going = agreed || (booking.driverNotice && booking.driverNotice.key === key) ? null : goingDriver(booking, docs.map((doc) => doc.data()));
      for (const doc of waiting) {
        tx.update(doc.ref, { status: 'expired', closedReason: change.cancelled ? 'STOPPED' : 'DATE_CHANGED', respondedAt: FieldValue.serverTimestamp(), ...wipePatch(requestMessageIds(doc.data())) });
      }
      if (going) tx.update(ref, { driverNotice: { key, openAtMs: nowMs } });
      return { booking, change, key, going, asked: waiting.map((doc) => ({ chatId: String(doc.data().driverChatId), name: text(doc.data().driverName) })) };
    });
    if (!work || (!work.going && !work.asked.length)) return;

    const { booking, change, key, going, asked } = work;
    const texts = driverChangeTexts(bookingID, booking, change);
    const [sent] = await Promise.all([going ? send(going.chatId, texts.going) : null, ...asked.map((one) => send(one.chatId, texts.asked))]);
    // 바뀐 항공편이 든 글도 배차를 풀 때 앞 기사님 폰에서 함께 지운다
    if (sent && sent.ok && !change.cancelled) {
      await recordAcceptedDelivery(db, db.collection('dispatch_messages').doc(`${bookingID}_${going.chatId}`), sent.messageId)
        .catch((err) => console.error('[driver-change-notice] 보낸 글 기록 실패:', err.message));
    }
    const line = ownerLine(booking, change, going, Boolean(sent && sent.ok), asked);
    if (line) await notify('dispatch', `${line}\n<code>${esc(bookingID)}</code>`);
    if (going) await closeNotice(db, ref, key);
  } catch (err) {
    console.error('[driver-change-notice] 실패:', err.message);
  }
}

/** 끝난 알림의 openAtMs 를 지운다. 그 사이 다른 변경의 알림이 열렸으면 건드리지 않는다. @returns {Promise<boolean>} */
function closeNotice(db, ref, key) {
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const open = snap.exists ? snap.data().driverNotice : null;
    if (!open || open.key !== key || !open.openAtMs) return false;
    tx.update(ref, { driverNotice: { key } });
    return true;
  });
}

/** 5분 점검: 보내다가 끊긴 알림. 갔는지 모르니 다시 보내지 않고 운영자에게 한 번 알린다. */
export async function sweepOpenNotices({ db, nowMs = Date.now() }) {
  if (isPreviewSuppressed('telegram') || !(await getFailClosedRuntimeFlag(db, FLAG))) return;
  const open = await db.collection('bookings').where('driverNotice.openAtMs', '<=', nowMs - STUCK_MS).limit(5).get();
  for (const doc of open.docs) {
    const booking = doc.data();
    if (!(await closeNotice(db, doc.ref, booking.driverNotice.key))) continue;
    const going = goingDriver(booking, []);
    await notify('dispatch', `<b>⚠️ 기사님께 직접 알려 주세요.</b> 예약이 ${isOver(booking) ? '취소된' : '바뀐'} 것을 ${called(going && going.name)}께 알렸는지 확인하지 못했어요.\n<code>${esc(doc.id)}</code>`);
  }
}
