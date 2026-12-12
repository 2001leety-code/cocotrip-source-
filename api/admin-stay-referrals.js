/**
 * GET /api/admin-stay-referrals?month=YYYY-MM
 *
 * 숙소 소개 월말 표(운영자 12/9 결정 A) — 예약 문서의 stayCode 를 투어 날짜 달 기준으로 센다.
 * 결과에는 개인정보가 없다(주문번호·코드·투어 날짜·상품·상태·한국 의심 표시만). 계산은 _shared/stay-referral-report.js.
 * koreaSuspected = true / false / null(모름: 보관 규칙이 여행 1개월 뒤 전화를 지움). koreaUnknownCount 가 0 이 아니면
 * 그 줄은 운영자가 따로 확인한다 — null 을 "한국 아님"으로 읽지 말 것.
 *
 * Admin 인증 필수 (verifyAdminToken). 읽기만 한다.
 */
import { initAdminDb } from './_shared/firebase-admin.js';
import { verifyAdminToken } from './_shared/admin-auth.js';
import { captureError } from './_shared/sentry.js';
import { buildAdminJsonCors } from './_shared/cors.js';
import { buildStayReferralReport } from './_shared/stay-referral-report.js';

export const maxDuration = 15;
export const config = { runtime: 'nodejs' };

const JSON_HEADERS_STATIC = { 'Cache-Control': 'no-store' };
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

export default async function handler(req, res) {
  const JSON_HEADERS = {
    ...JSON_HEADERS_STATIC,
    ...buildAdminJsonCors(req, { methods: 'GET, OPTIONS', headers: 'Authorization' }),
  };

  if (req.method === 'OPTIONS') {
    res.writeHead(200, JSON_HEADERS);
    return res.end();
  }
  if (req.method !== 'GET') {
    res.writeHead(405, JSON_HEADERS);
    return res.end(JSON.stringify({ ok: false, error: 'GET only' }));
  }

  const auth = await verifyAdminToken(req);
  if (!auth.ok) {
    res.writeHead(auth.status, JSON_HEADERS);
    return res.end(JSON.stringify({ ok: false, error: auth.error }));
  }

  const month = req.query && req.query.month;
  if (typeof month !== 'string' || !MONTH_RE.test(month)) {
    res.writeHead(400, JSON_HEADERS);
    return res.end(JSON.stringify({ ok: false, error: 'month=YYYY-MM required' }));
  }

  const db = initAdminDb();
  if (!db) {
    res.writeHead(503, JSON_HEADERS);
    return res.end(JSON.stringify({ ok: false, error: 'Firestore 초기화 실패' }));
  }

  try {
    // stayCode 가 있는 예약만(단일 필드 부등호 = 자동 색인). 달 거르기는 tourDate 글자로 계산 파일에서.
    const snap = await db.collection('bookings').where('stayCode', '>', '').get();
    const report = buildStayReferralReport(snap.docs.map((d) => ({ id: d.id, ...d.data() })), month);
    res.writeHead(200, JSON_HEADERS);
    return res.end(JSON.stringify({ ok: true, ...report }));
  } catch (err) {
    captureError(err, { endpoint: 'admin-stay-referrals' });
    res.writeHead(500, JSON_HEADERS);
    return res.end(JSON.stringify({ ok: false, error: 'stay referral report failed' }));
  }
}
