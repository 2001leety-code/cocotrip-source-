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
 * 호출처:
 *   - api/telegram-webhook-admin.js (/dispatch 명령) — 직접 인라인 (legacy)
 *   - api/booking-processor.js (자동 배차 broadcast, 옵션) — broadcastDispatchToDrivers
 */
import { callBot } from './telegram-bot.js';
import { escapeTelegram as esc } from './escape.js';
import { isPreviewSuppressed, operatorSuppressedReceipt } from './preview-notification-policy.js';
import { initAdminDb } from './firebase-admin.js';
import { FieldValue } from 'firebase-admin/firestore';
import { computeExpiryDate } from './dispatch-sweep.js';
import { recordDispatchSent } from './dispatch-wipe.js';
import { bookingPickupTime } from './pickup-time.js';
import { isMeetingPointBooking, MEETING_POINT, MEETING_POINT_TIME, memoForDriverOffer, memoWithoutPickup } from './booking-details.js';
import { bookingGuestName } from './booking-contact.js';
import { concertVanDriverLines } from './concert-van.js';
import { dispatchAreaText } from './dispatch-area.js';

/**
 * 처리방침 제3·7조 "렌터카 회사·기사에게 준 정보 = 운행 끝난 뒤 1개월".
 * 회사·기사 기기는 우리가 지울 수 없어 배차 글마다 부탁한다(자동 배차·수동 /dispatch·수락 뒤 글 공용).
 */
export const DISPATCH_RETENTION_NOTICE = '운행이 끝나면 1개월 안에 이 예약 정보를 지워 주세요.';

/** 운영자가 배차 화면에 적은 안내(대개 정확한 픽업 위치)가 있으면 수락 전 글에 넣는 줄. */
export const OPERATOR_NOTE_HINT = '운영자 안내 있음 (수락하면 보입니다)';

/**
 * 수락한 기사 한 명에게만 보이는 예약 정보. 수락하면 배차 요청 글이 이 글로 바뀌므로 날짜·장소·연락처를 다시 적는다
 * (전에는 '픽업 장소에서 대기' 한 줄만 남아 기사가 볼 곳이 없었다). 예약 문서가 아직 없으면 빈 배열.
 * @param {object|null|undefined} booking — bookings 문서
 * @returns {string[]} 이스케이프 전 글자 줄
 */
export function acceptedBookingLines(booking) {
  if (!booking || !booking.tourDate) return [];
  const pickupTime = bookingPickupTime(booking);
  const meeting = isMeetingPointBooking(booking);
  const van = concertVanDriverLines(booking); // 공연 전용 밴의 장소 줄은 부르는 쪽이 따로 붙인다
  // 텔레그램 글은 4096자까지다. 요청 글이 아주 길면 수락 글이 아예 안 나가 연락처까지 못 받으므로 뒤를 줄인다(연락처·장소 조각은 요청 글보다 앞에 있다).
  const fullMemo = String((meeting ? memoWithoutPickup(booking.memo) : booking.memo) || '')
    .replace(/(^| \| )(Slot: [^|]*?) \([+-]₩[\d,]+\)(?= \| |$)/g, '$1$2'); // 예약 창이 적는 시간대 추가 요금은 손님이 낸 금액의 일부다
  const memo = fullMemo.length > 2500 ? `${Array.from(fullMemo).slice(0, 2500).join('')}… (글이 길어 줄였습니다. 나머지는 운영자에게 확인해 주세요)` : fullMemo;
  // 봇 빠른 등록 예약은 연락처·숙소·항공편이 메모가 아니라 제 칸에 있다. 메모에 이미 적힌 값은 두 번 적지 않는다.
  const extra = (label, value) => {
    const text = typeof value === 'string' ? value.trim() : '';
    return text && !memo.includes(text) ? `${label}: ${text}` : '';
  };
  return [
    `날짜: ${booking.tourDate}`,
    pickupTime ? `시간: ${pickupTime}` : '',
    booking.paxCount ? `인원: ${booking.paxCount}명` : '',
    meeting ? `집합: ${MEETING_POINT.ko.place} (${MEETING_POINT_TIME})` : !van.length && booking.pickupLocation ? `픽업: ${booking.pickupLocation}` : '',
    booking.dropoffLocation && !van.length ? `드롭오프: ${booking.dropoffLocation}` : '',
    memo ? `메모: ${memo}` : '',
    extra('손님', bookingGuestName(booking)),
    extra('연락처', booking.customerPhone),
    meeting ? '' : extra('숙소', booking.hotelAddress),
    extra('터미널', booking.terminal),
    extra('편명', booking.flightNumber),
    extra('운영자 안내', booking.dispatchMemo),
  ].filter(Boolean);
}

/**
 * 배차 메시지 텍스트 빌드 — admin /dispatch 와 동일한 포맷.
 */
function buildDispatchText(orderID, booking) {
  const productLabel = booking.product || booking.productType || '-';
  // 손님 바우처·메일에 찍히는 시각과 같은 값(처리기 예약·bookings 문서 둘 다). HH:MM 꼴만 통과, 없으면 줄 없음.
  const pickupTime = bookingPickupTime(booking);
  // 집합 장소 상품: 메모의 'Pickup: 손님 호텔' 조각은 기사 글에서 뺀다(저장 메모는 그대로).
  // 수락 전 글은 활성 기사 모두에게 간다 — 손님이 적은 글·연락처를 빼고, 타는 곳·내리는 곳은 지역 이름만("서울 명동") 보인다.
  const memo = memoForDriverOffer(isMeetingPointBooking(booking) ? memoWithoutPickup(booking.memo) : booking.memo);
  const van = concertVanDriverLines(booking, dispatchAreaText); // 공연 전용 밴: 픽업·드롭오프 대신 공연 시작·공연장·호텔 줄
  // 2026-10-26: parse_mode HTML 직접 발송 — 동적 값은 escapeTelegram (고객 메모의 '<'·'&' 로 발송 실패 방지).
  return (
    `<b>새 배차 요청</b>\n` +
    `예약번호: <code>${esc(orderID)}</code>\n` +
    `상품: ${esc(productLabel)}\n` +
    `날짜: ${esc(booking.tourDate || '-')}\n` +
    (pickupTime ? `시간: ${pickupTime}\n` : '') +
    `인원: ${esc(booking.paxCount || '?')}명\n` +
    // 집합 장소 상품(서울 나이트투어): 손님 메일·바우처와 같은 집합 장소·시각 — 손님 호텔로 가지 않게(2026-12-14).
    (isMeetingPointBooking(booking)
      ? `집합: ${MEETING_POINT.ko.place} (${MEETING_POINT_TIME})\n`
      : van.length ? `${esc(van.join('\n'))}\n` : `픽업: ${esc(dispatchAreaText(booking.pickupLocation))}\n`) +
    (booking.dropoffLocation && !van.length ? `드롭오프: ${esc(dispatchAreaText(booking.dropoffLocation))}\n` : '') +
    (memo ? `\n메모: ${esc(memo)}\n` : '') +
    (booking.dispatchMemo ? `${OPERATOR_NOTE_HINT}\n` : '') +
    `\n10분 내 응답 부탁드립니다.\n${DISPATCH_RETENTION_NOTICE}`
  );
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
 * @returns {Promise<{ ok: boolean, messageId?: number, error?: string }>}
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

  // 1. 인라인 키보드 메시지 발송
  const text = buildDispatchText(orderID, booking);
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
  const sentAt = new Date();
  await recordDispatchSent(db, { orderID, driverChatId, record: {
    orderID,
    driverChatId: Number(driverChatId),
    driverName: driver.name || '',
    driverVehicle: driver.vehicle || '',
    status: 'sent',
    telegramMessageId: sent.result?.message_id || null,
    sentAt: FieldValue.serverTimestamp(),
    expiresAt: computeExpiryDate(sentAt),
  } });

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
  const { orderID, booking, driverBotToken } = opts;
  const db = initAdminDb('dispatch-helpers');
  if (!db) return { ok: false, sent: 0, failed: 0, errors: ['firestore unavailable'] };

  const driversSnap = await db.collection('drivers').where('active', '==', true).get();
  if (driversSnap.empty) {
    // active 필드가 없는 기존 도큐먼트 호환 — 전체 fetch 후 active!==false 만 사용
    const allSnap = await db.collection('drivers').get();
    if (allSnap.empty) return { ok: true, sent: 0, failed: 0, errors: ['no drivers registered'] };
    const docs = allSnap.docs.filter((d) => d.data().active !== false);
    if (!docs.length) return { ok: true, sent: 0, failed: 0, errors: ['no active drivers'] };
    return await broadcastToDocs(orderID, booking, docs, driverBotToken, db);
  }

  return await broadcastToDocs(orderID, booking, driversSnap.docs, driverBotToken, db);
}

async function broadcastToDocs(orderID, booking, docs, driverBotToken, db) {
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
