/**
 * 정해진 코스(가격표 course_tour_prices)를 그 날짜로 받아도 되나 — 단건 결제·장바구니·날짜 변경이 함께 쓴다 (2026-12-23).
 *
 * 막는 날: 계절 코스의 마지막 날 뒤 · 출발 시각 기준 예약 마감이 지난 날 · 운영자가 닫았거나 마감한 날.
 * 마지막 날·출발 시각·투어 id 는 가격표 한 곳에만 적는다(last_date·start_time·tour_id — tours.ts 와 같은지 시험이 잠근다).
 * 가격표 칸 설명(첫 화면 묶음에 가격표가 실려서 긴 설명은 여기에 둔다):
 *   daily_tour_prices 에 안 넣는 이유 = 차터 화면 목록·키워드 찾기가 그 칸을 모두 읽는다. priceUSD = round(priceKRW / 1350).
 *   last_date = 이 날까지만 받는다(KST, 그날 포함). 겨울 코스 = 스노위랜드 공식 온라인권 사용 기간 끝(폐장일은 공지 전, 12/23 확인).
 *   폐장일이 나오면 바꾼다.
 *   on_sale: false = 아직 안 판다. 화면 목록(src/data/tours.ts TOURS)에서 빠지고 여기서 주문을 받지 않는다. 파는 날 이 칸만 지우고 사이트맵(public/sitemap.xml·seoRoutes)에 더한다.
 * 화면 = src/data/tour-availability.ts(마지막 날)와 예약 창 달력(운영자가 닫은 날)이 같은 자료를 읽는다.
 */
import { isPastCutoff } from './booking-cutoff.js';
import { isCalendarDate } from './calendar-date.js';

function courseFor(spec, productType) {
  const code = String(productType || '').trim().toLowerCase().replace(/-/g, '_');
  return Object.values((spec && spec.course_tour_prices) || {}).find((c) => c && c.product_type === code) || null;
}

/** @returns {boolean} true = 이 상품은 그날 운행하지 않는다. 계절이 없는 상품·날짜 없음은 false. */
export function isAfterCourseSeason(spec, productType, date) {
  const course = courseFor(spec, productType);
  return Boolean(course && course.last_date && typeof date === 'string' && date.slice(0, 10) > course.last_date);
}

/**
 * 정해진 코스가 아니면 늘 통과하고 아무것도 읽지 않는다. 운영자가 닫은 날을 못 읽으면 받지 않는다(돈·예약이 움직이기 전).
 * 출발 시각은 화면이 보낸 값이 아니라 가격표 값을 쓴다 — 시각을 늦게 보내 마감을 넘길 수 없다.
 * tx 를 주면 그 트랜잭션 안에서 읽는다 — 저장하는 사이에 닫힌 날도 잡힌다(날짜 변경).
 * @returns {Promise<{ok: true} | {ok: false, status: number, code: string, error: string}>}
 */
export async function checkCourseDate({ getDb, spec, productType, date, now, tx }) {
  const course = courseFor(spec, productType);
  if (!course) return { ok: true };
  if (course.on_sale === false) return { ok: false, status: 400, code: 'BOOKING_CLOSED', error: 'This tour is not on sale yet.' };
  if (!isCalendarDate(date)) return { ok: false, status: 400, code: 'INVALID_DATE', error: 'A tour date (YYYY-MM-DD) is required' };
  if (isAfterCourseSeason(spec, productType, date)) {
    return { ok: false, status: 410, code: 'SEASON_ENDED', error: 'This seasonal tour does not run on the selected date' };
  }
  if (isPastCutoff(date, course.start_time, productType, 1, now)) {
    return { ok: false, status: 400, code: 'BOOKING_CLOSED', error: 'Booking for that date is closed.' };
  }
  let status;
  try {
    const db = getDb();
    if (!db) throw new Error('Firestore unavailable');
    const ref = db.collection('tour_availability').doc(course.tour_id).collection('dates').doc(date);
    const snap = await (tx ? tx.get(ref) : ref.get());
    status = snap.exists ? (snap.data() || {}).status : 'available';
  } catch (err) {
    console.error('[course-date] operator closures unavailable → refused:', err.message);
    return { ok: false, status: 503, code: 'TOUR_DATE_CHECK_UNAVAILABLE', error: 'Could not check that date. Please try again.' };
  }
  // 쉬는 날과 만석은 손님이 읽는 말이 다르다(SLOT_REJECT_LABELS) → 이유를 나눠 보낸다.
  if (status === 'blackout') return { ok: false, status: 410, code: 'DATE_CLOSED', error: 'This tour does not run on the selected date' };
  if (status === 'fully_booked') return { ok: false, status: 410, code: 'DATE_UNAVAILABLE', error: 'This tour is fully booked on the selected date' };
  return { ok: true };
}
