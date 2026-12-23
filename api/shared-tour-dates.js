/**
 * GET /api/shared-tour-dates — 같이 타는 투어(서울 나이트투어)의 오늘부터 사흘 뒤까지 중 이미 최소 인원이 모여 예약을 받는 날.
 *
 * 예약 달력이 쓴다. 이틀이 안 남은 날은 이미 최소 인원이 확정됐거나 한 팀이 최소 인원 이상일 때만 열린다(_shared/shared-tour.js).
 * 여기서는 앞의 것만 답한다. 뒤의 것은 화면이 고른 인원으로 안다.
 * 사흘 뒤까지 주는 까닭: 예약 창을 열어 둔 채 18:00 이 지나면 모레가 가까운 날로 바뀐다. 마감(당일 오전 10시)이 지난 날은 뺀다.
 * 응답은 열린 날짜뿐이다 — 인원 수나 예약 정보는 내보내지 않는다. 못 읽으면 503(화면은 닫힌 것으로 본다).
 * 여기 답은 안내용이고, 실제 거절은 createPaypalOrder·createCartOrder·modifyBooking 이 한다.
 */
import { initAdminDb } from './_shared/firebase-admin.js';
import { kstDatePlusDays } from './_shared/calendar-date.js';
import { SHARED_TOUR, isSharedTourClosed, countSharedTourGuests } from './_shared/shared-tour.js';

export const config = { runtime: 'nodejs' };

const HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Content-Type': 'application/json',
};

function send(res, status, payload, cache = 'no-store') {
  res.writeHead(status, { ...HEADERS, 'Cache-Control': cache });
  return res.end(payload ? JSON.stringify(payload) : undefined);
}

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') return send(res, 200);
  if (req.method !== 'GET') return send(res, 405, { ok: false, error: 'GET only', code: 'METHOD_NOT_ALLOWED' });
  try {
    const db = initAdminDb('shared-tour-dates');
    if (!db) throw new Error('Firestore unavailable');
    const nowMs = Date.now();
    const dates = [0, 1, 2, 3].map((days) => kstDatePlusDays(nowMs, days)).filter((date) => !isSharedTourClosed(date, new Date(nowMs)));
    const counts = await Promise.all(dates.map((date) => countSharedTourGuests(db, date)));
    return send(res, 200, { ok: true, data: { open: dates.filter((_, i) => counts[i] >= SHARED_TOUR.min) } }, 'public, s-maxage=30');
  } catch (err) {
    console.error('[shared-tour-dates] failed:', err.message);
    return send(res, 503, { ok: false, error: 'Could not check the dates right now', code: 'SHARED_TOUR_CHECK_UNAVAILABLE' });
  }
}
