/**
 * 운영 달력(/admin/calendar)에서 막은 날 — 투어와 차터가 함께 쉬는 날 (2026-12-23).
 *
 * 왜: 달력의 "일정 마감"은 관리 화면에만 보이는 메모였다. 달력을 막아도 손님은 그 날을 살 수 있었고,
 *     투어를 막으려면 /admin/availability 에서 투어마다 따로 막아야 했다(차터는 막을 곳이 없었다).
 *
 * 규칙: calendar_blocks 문서에 차량(vehicle)이 비어 있으면 그 날 전체 마감이다. 차량이 적힌 마감은 그 차 한 대의
 *       일정이라 판매를 막지 않는다(다른 차로 갈 수 있다). 날짜·까닭 가운데 밖으로 나가는 것은 날짜뿐이다.
 * MOOD 예약은 자기 규칙(mood-booking-availability.js)을 따로 쓴다.
 */
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * from~to(둘 다 포함) 사이에서 전체 마감인 날.
 * @param {FirebaseFirestore.Firestore} db
 * @param {{ from: string, to: string }} range YYYY-MM-DD
 * @param {FirebaseFirestore.Transaction} [tx] 저장하는 트랜잭션 안에서 다시 읽을 때
 * @returns {Promise<string[]>} 날짜순, 겹치지 않게
 */
export async function listBlockedDays(db, { from, to }, tx) {
  const query = db.collection('calendar_blocks').where('date', '>=', from).where('date', '<=', `${to}\uf8ff`);
  const snap = await (tx ? tx.get(query) : query.get());
  const days = new Set();
  snap.forEach((doc) => {
    const block = doc.data() || {};
    const day = String(block.date || '').slice(0, 10);
    if (DATE_RE.test(day) && !String(block.vehicle || '').trim()) days.add(day);
  });
  return [...days].sort();
}

/** 이 날들 가운데 취소되지 않은 예약이 있는 날. 시험 예약은 세지 않는다. 읽지 못하면 던진다. */
export async function bookedDays(db, dates) {
  const found = new Set();
  for (let i = 0; i < dates.length; i += 10) {
    const snap = await db.collection('bookings').where('tourDate', 'in', dates.slice(i, i + 10)).get();
    for (const doc of snap.docs) { const row = doc.data(); if (row.isTest !== true && ![row.status, row.adminStatus].some((word) => /cancel|refund|reject/i.test(word || ''))) found.add(row.tourDate); }
  }
  return [...found].sort();
}

/**
 * 이 여행 기간에 전체 마감인 날이 있는가. 달력을 읽지 못하면 false 로 두고 크게 남긴다 —
 * 한 번 못 읽었다고 모든 판매를 멈추지 않는다(화면 달력이 먼저 막고, 예약은 운영자가 확인한다).
 * @param {FirebaseFirestore.Firestore|null} db
 * @param {string|null|undefined} start
 * @param {string|null|undefined} [end]
 * @returns {Promise<boolean>}
 */
export async function hasBlockedDay(db, start, end) {
  if (typeof start !== 'string' || !DATE_RE.test(start)) return false;
  const last = typeof end === 'string' && DATE_RE.test(end) && end > start ? end : start;
  try {
    if (!db) throw new Error('Firestore unavailable');
    return (await listBlockedDays(db, { from: start, to: last })).length > 0;
  } catch (err) {
    console.error('[day-blocks] 운영 달력을 읽지 못해 마감 확인을 건너뜀:', err.message);
    return false;
  }
}

/**
 * dateEnd inclusive (마지막 날도 여행하는 날). 하루짜리 0, 1박2일 1, 2박3일 2.
 * 여러 날 예약이 며칠에 걸치는가(마지막 날 - 첫날). 주문 때 저장한 날짜와 일수 가운데 긴 쪽을 쓴다.
 */
export function tripExtraDays({ dateStart, dateEnd, durationDays } = {}) {
  const span = DATE_RE.test(String(dateStart || '')) && DATE_RE.test(String(dateEnd || ''))
    ? Math.round((Date.parse(dateEnd) - Date.parse(dateStart)) / 86_400_000) : 0;
  const byCount = Number.isInteger(durationDays) ? durationDays - 1 : 0;
  return Math.min(30, Math.max(0, span || 0, byCount));
}

/** YYYY-MM-DD 에 며칠을 더한 날. */
export function addDays(dateISO, days) {
  return new Date(Date.parse(`${dateISO}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

/**
 * 이 여행에 걸린 전체 마감 날이 있으면 그 여행의 첫날, 없으면 null. 날짜가 없는 상품(디지털)은 null.
 * 주문에 적힌 날짜 칸을 모두 본다: dateStart~마지막 날(inclusive)과 bookingDate(투어 시간대 예약).
 * @returns {Promise<string|null>}
 */
export async function blockedTripStart(db, { dateStart, bookingDate, dateEnd, durationDays } = {}) {
  for (const start of new Set([dateStart, bookingDate])) {
    if (typeof start !== 'string' || !DATE_RE.test(start)) continue;
    if (await hasBlockedDay(db, start, addDays(start, tripExtraDays({ dateStart: start, dateEnd, durationDays })))) return start;
  }
  return null;
}
