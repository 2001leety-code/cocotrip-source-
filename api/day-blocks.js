/**
 * GET /api/day-blocks — 운영 달력에서 전체 마감한 날짜 목록 (공개, 인증 불필요).
 *
 * 투어 달력과 차터 날짜 칸이 고르기 전에 막으려고 읽는다. 결제 서버는 이 답을 믿지 않고 달력을 직접 다시 본다.
 * 날짜만 내보낸다. 마감 까닭, 차량, 예약은 내보내지 않는다.
 */
import { initAdminDb } from './_shared/firebase-admin.js';
import { listBlockedDays } from './_shared/day-blocks.js';

export const config = { runtime: 'nodejs' };

const HEADERS = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' };
const DAY_MS = 86400000;
const kstDate = (ms) => new Date(ms + 9 * 3600000).toISOString().slice(0, 10);

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    res.writeHead(405, HEADERS);
    return res.end(JSON.stringify({ ok: false, error: 'GET only' }));
  }
  try {
    const now = Date.now();
    const days = await listBlockedDays(initAdminDb('day-blocks'), { from: kstDate(now), to: kstDate(now + 400 * DAY_MS) });
    res.writeHead(200, { ...HEADERS, 'Cache-Control': 'public, max-age=60, stale-while-revalidate=60' });
    return res.end(JSON.stringify({ ok: true, days }));
  } catch (err) {
    console.error('[day-blocks] read failed:', err.message);
    res.writeHead(503, { ...HEADERS, 'Cache-Control': 'no-store' });
    return res.end(JSON.stringify({ ok: false, error: 'UNAVAILABLE' }));
  }
}
