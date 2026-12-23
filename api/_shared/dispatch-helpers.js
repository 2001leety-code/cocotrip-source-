/**
 * Dispatch helpers — driver bot 배차 메시지 발송 공통 로직.
 *
 * 기존 admin /dispatch 핸들러 (telegram-webhook-admin.js) 의 로직을 추출해
 * booking-processor (결제 직후 자동 배차) 에서도 재사용할 수 있게 함.
 *
 * 흐름 (기존 admin /dispatch 와 동일):
 *   1. driver bot 으로 [✓ 수락] / [✗ 거절] 인라인 키보드 메시지 발송
 *   2. dispatch_messages/{orderID}_{driverChatId} 로그 기록 (status='sent', expiresAt=+10분)
 *   3. bookings/{orderID} 에 dispatchedAt / dispatchedTo 기록
 *
 * 콜백 처리는 telegram-webhook-driver.js 의 handleAccept / handleReject 가 담당.
 *
 * 호출처(모두 같은 글을 쓴다):
 *   - api/telegram-webhook-admin.js (/dispatch·/redispatch·빠른 예약) — sendDispatchToDriver
 *   - api/admin-update-booking.js (예약 캘린더 배차 창) — sendDispatchToDriver
 *   - api/booking-processor.js (자동 배차 broadcast, 옵션) — broadcastDispatchToDrivers
 *
 * 가는 곳마다 주의할 점은 stop-notes.js 한 벌에서 온다. 그 날 쉬는 곳이 있으면 먼저 멈추고 STOP_CLOSED 를 돌려준다(closedOk 로 다시 부르면 보낸다).
 */
import { callBot } from './telegram-bot.js';
import { escapeTelegram as esc } from './escape.js';
import { isPreviewSuppressed, operatorSuppressedReceipt } from './preview-notification-policy.js';
import { initAdminDb } from './firebase-admin.js';
import { FieldValue } from 'firebase-admin/firestore';
import { computeExpiryDate } from './dispatch-sweep.js';
import { bookingPickupTime } from './pickup-time.js';
import { isMeetingPointBooking, MEETING_POINT, MEETING_POINT_TIME, memoWithoutPickup } from './booking-details.js';
import { concertVanDriverLines } from './concert-van.js';
import { productDisplayLabel } from './pricing.js';
import { loadStopNotes, stopBriefLines, stopFullBlocks, stopReport } from './stop-notes.js';

/**
 * 처리방침 제3·7조 "렌터카 회사·기사에게 준 정보 = 운행 끝난 뒤 1개월".
 * 회사·기사 기기는 우리가 지울 수 없어 배차 글마다 부탁한다(자동 배차·수동 /dispatch·수락 뒤 글 공용).
 */
export const DISPATCH_RETENTION_NOTICE = '운행이 끝나면 1개월 안에 이 예약 정보를 지워 주세요.';

/** 상품부터 메모까지. 수락 전 글과 수락한 뒤 글이 같이 쓴다. withVan=false 면 공연 밴 줄을 뺀다(수락 뒤 글이 따로 적는다). */
export function dispatchDetails(booking, { withVan = true } = {}) {
  // 손님 바우처·메일에 찍히는 시각과 같은 값(처리기 예약·bookings 문서 둘 다). HH:MM 꼴만 통과, 없으면 줄 없음.
  const pickupTime = bookingPickupTime(booking);
  // 집합 장소 상품: 메모의 'Pickup: 손님 호텔' 조각은 기사 글에서 뺀다(저장 메모는 그대로).
  const memo = isMeetingPointBooking(booking) ? memoWithoutPickup(booking.memo) : booking.memo;
  // 배차 창에서 적은 메모. 예약 메모에 이미 합쳐져 있으면 두 번 적지 않는다.
  const extra = String(booking.dispatchMemo || '').trim();
  const van = concertVanDriverLines(booking); // 공연 전용 밴: 픽업·드롭오프 대신 공연 시작·공연장·호텔 줄
  // 2026-10-26: parse_mode HTML 직접 발송 — 동적 값은 escapeTelegram (고객 메모의 '<'·'&' 로 발송 실패 방지).
  return (
    `상품: ${esc(booking.product || booking.productType ? productDisplayLabel(booking.product || booking.productType) : '-')}\n` +
    `날짜: ${esc(booking.tourDate || '-')}\n` +
    (pickupTime ? `시간: ${pickupTime}\n` : '') +
    `인원: ${esc(booking.paxCount || '?')}명\n` +
    // 집합 장소 상품(서울 나이트투어): 손님 메일·바우처와 같은 집합 장소·시각 — 손님 호텔로 가지 않게(2026-12-14).
    (isMeetingPointBooking(booking)
      ? `집합: ${MEETING_POINT.ko.place} (${MEETING_POINT_TIME})\n`
      : van.length ? (withVan ? `${esc(van.join('\n'))}\n` : '') : `픽업: ${esc(booking.pickupLocation || '-')}\n`) +
    (booking.dropoffLocation && !van.length ? `드롭오프: ${esc(booking.dropoffLocation)}\n` : '') +
    (memo ? `\n메모: ${esc(memo)}\n` : '') +
    (extra && memo !== extra && !String(memo || '').endsWith(` / ${extra}`) ? `\n배차 메모: ${esc(extra)}\n` : '')
  );
}

/** 배차 요청 글. report = 이 예약이 들르는 곳(stopReport). */
export function buildDispatchText(orderID, booking, report = []) {
  const brief = stopBriefLines(report);
  return (
    `<b>새 배차 요청</b>\n` +
    `예약번호: <code>${esc(orderID)}</code>\n` +
    dispatchDetails(booking) +
    (brief.length ? `\n<b>가는 곳 주의</b>\n${esc(brief.join('\n'))}\n` : '') +
    (report.length ? `\n수락하시면 가는 곳마다 주차와 내려 줄 곳을 보내 드려요.\n` : '') +
    `\n10분 내 응답 부탁드립니다.\n${DISPATCH_RETENTION_NOTICE}`
  );
}

const TELEGRAM_MAX = 3500; // 한 통 한도(4096)보다 넉넉히 작게
/** 수락한 기사에게 따로 보내는 "가는 곳마다 알아 둘 것". 길면 여러 통. 들르는 곳을 모르면 빈 배열. */
export function stopNoteMessages(report) {
  const messages = [];
  for (const block of stopFullBlocks(report)) {
    const last = messages.length - 1;
    if (last >= 0 && messages[last].length + block.length < TELEGRAM_MAX) messages[last] += `\n\n${block}`;
    else messages.push(block);
  }
  return messages.map((text, i) => `<b>가는 곳마다 알아 둘 것</b>${messages.length > 1 ? ` (${i + 1}/${messages.length})` : ''}\n\n${esc(text).replace(/^(\d+\. .*)$/gm, '<b>$1</b>')}`);
}

/** 가는 날 쉬는 곳이 있으면 보내기 전에 운영자에게 되묻는 답. 없으면 null. okIds = 쉬는 것을 이미 보고 괜찮다고 한 곳. */
export function closedStopRefusal(report, okIds = []) {
  const closed = report.filter((stop) => stop.closed && !okIds.includes(stop.id)).map(({ id, name, why }) => ({ id, name, why }));
  if (!closed.length) return null;
  return { ok: false, code: 'STOP_CLOSED', closed, error: `그날 쉬는 곳이 있어요: ${closed.map((c) => `${c.name}(${c.why})`).join(', ')}` };
}

/**
 * 단일 기사에게 인라인 키보드 배차 발송 + dispatch_messages 기록.
 *
 * @param {object} opts
 * @param {string} opts.orderID — bookings 도큐먼트 ID
 * @param {object} opts.booking — booking 데이터 (product/tourDate/paxCount/pickupLocation/...)
 * @param {string|number} opts.driverChatId — 기사 chat_id
 * @param {object} [opts.driver] — drivers/{chatId} 도큐먼트 데이터 (name/vehicle). 없으면 fetch.
 * @param {string} [opts.driverBotToken] — 기사봇 토큰 (없으면 env)
 * @param {boolean} [opts.closedOk] — 쉬는 곳이 있는 것을 운영자가 알고도 보내라고 했을 때만 true
 * @param {object[]} [opts.report] — 이미 만든 stopReport (여러 명에게 보낼 때 다시 읽지 않게)
 * @returns {Promise<{ ok: boolean, messageId?: number, error?: string, code?: string, closed?: object[] }>}
 */
export async function sendDispatchToDriver(opts) {
  // Preview guard: runs before opts access, DB init, formatter or token lookup.
  if (isPreviewSuppressed('telegram')) {
    return operatorSuppressedReceipt('telegram', 'driverDispatch');
  }
  const {
    orderID,
    booking,
    driverChatId,
    driver: driverHint,
    driverBotToken: tokenOverride,
    closedOk = false,
  } = opts;

  if (!orderID || !booking || !driverChatId) {
    return { ok: false, error: 'orderID/booking/driverChatId required' };
  }

  const driverBotToken = tokenOverride || process.env.TELEGRAM_DRIVER_BOT_TOKEN;
  if (!driverBotToken) {
    return { ok: false, error: 'TELEGRAM_DRIVER_BOT_TOKEN missing' };
  }

  const db = initAdminDb('dispatch-helpers');
  if (!db) return { ok: false, error: 'firestore unavailable' };

  // driver 정보 — hint 없으면 fetch (active=false 기사는 발송 스킵)
  let driver = driverHint;
  if (!driver) {
    const snap = await db.collection('drivers').doc(String(driverChatId)).get();
    if (!snap.exists) return { ok: false, error: `driver not registered: ${driverChatId}` };
    driver = snap.data();
  }
  if (driver.active === false) {
    return { ok: false, error: `driver inactive: ${driverChatId}` };
  }

  const report = opts.report || stopReport(booking, (await loadStopNotes(db)).notes);
  const refusal = closedOk ? null : closedStopRefusal(report);
  if (refusal) return refusal;

  // 1. 인라인 키보드 메시지 발송
  const text = buildDispatchText(orderID, booking, report);
  let sent;
  try {
    sent = await callBot(driverBotToken, 'sendMessage', {
      chat_id: Number(driverChatId),
      text,
      parse_mode: 'HTML',
      reply_markup: {
        inline_keyboard: [[
          { text: '✓ 수락', callback_data: `accept:${orderID}` },
          { text: '✗ 거절', callback_data: `reject:${orderID}` },
        ]],
      },
    });
  } catch (err) {
    return { ok: false, error: `sendMessage failed: ${err.message}` };
  }

  // 2. dispatch_messages 로그
  const msgKey = `${orderID}_${driverChatId}`;
  const sentAt = new Date();
  await db.collection('dispatch_messages').doc(msgKey).set({
    orderID,
    driverChatId: Number(driverChatId),
    driverName: driver.name || '',
    driverVehicle: driver.vehicle || '',
    status: 'sent',
    telegramMessageId: sent.result?.message_id || null,
    sentAt: FieldValue.serverTimestamp(),
    expiresAt: computeExpiryDate(sentAt),
  });

  return { ok: true, messageId: sent.result?.message_id || null };
}

/**
 * 활성 기사 전원에게 배차 broadcast — first-to-accept wins.
 *
 * 두 번째 이후로 응답하는 기사는 driver-webhook의 status guard 에 의해
 * "이미 수락/거절됨" 토스트만 받음 (status !== 'sent' 체크).
 *
 * 부분 실패 허용 — 일부 기사 발송 실패해도 나머지는 계속 발송.
 *
 * @param {object} opts
 * @param {string} opts.orderID
 * @param {object} opts.booking
 * @param {string} [opts.driverBotToken]
 * @returns {Promise<{ ok: boolean, sent: number, failed: number, errors: string[] }>}
 */
export async function broadcastDispatchToDrivers(opts) {
  // Preview guard: runs before opts access and recipient (DB) lookup. No total is reported because recipients were never looked up.
  if (isPreviewSuppressed('telegram')) {
    return {
      ...operatorSuppressedReceipt('telegram', 'driverBroadcast'),
      sent: 0,
      failed: 0,
      errors: [],
      recipientLookup: 'skipped',
    };
  }
  const { orderID, booking, driverBotToken, closedOk = false } = opts;
  const db = initAdminDb('dispatch-helpers');
  if (!db) return { ok: false, sent: 0, failed: 0, errors: ['firestore unavailable'] };

  const report = stopReport(booking, (await loadStopNotes(db)).notes);
  const refusal = closedOk ? null : closedStopRefusal(report);
  if (refusal) return { ...refusal, sent: 0, failed: 0, errors: [refusal.error] };

  const driversSnap = await db.collection('drivers').where('active', '==', true).get();
  if (driversSnap.empty) {
    // active 필드가 없는 기존 도큐먼트 호환 — 전체 fetch 후 active!==false 만 사용
    const allSnap = await db.collection('drivers').get();
    if (allSnap.empty) return { ok: true, sent: 0, failed: 0, errors: ['no drivers registered'] };
    const docs = allSnap.docs.filter((d) => d.data().active !== false);
    if (!docs.length) return { ok: true, sent: 0, failed: 0, errors: ['no active drivers'] };
    return await broadcastToDocs({ orderID, booking, docs, driverBotToken, db, report });
  }

  return await broadcastToDocs({ orderID, booking, docs: driversSnap.docs, driverBotToken, db, report });
}

async function broadcastToDocs({ orderID, booking, docs, driverBotToken, db, report }) {
  let sent = 0;
  let failed = 0;
  const errors = [];

  for (const doc of docs) {
    const driver = doc.data();
    const result = await sendDispatchToDriver({
      orderID,
      booking,
      driverChatId: doc.id,
      driver,
      driverBotToken,
      report,
      closedOk: true, // 위에서 이미 확인했다
    });
    if (result.ok) sent++;
    else {
      failed++;
      errors.push(`${doc.id}: ${result.error}`);
    }
  }

  // bookings 도큐먼트에 broadcast 시각 기록
  if (sent > 0) {
    try {
      await db.collection('bookings').doc(orderID).update({
        dispatchedAt: FieldValue.serverTimestamp(),
        dispatchBroadcast: { driversNotified: sent, attemptedAt: FieldValue.serverTimestamp() },
        updatedAt: FieldValue.serverTimestamp(),
      });
    } catch (err) {
      errors.push(`bookings update: ${err.message}`);
    }
  }

  return { ok: sent > 0, sent, failed, errors };
}
