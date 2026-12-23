/**
 * /api/admin-briefing — 어드민 웹 조종석의 "어제 회사 한 장" JSON.
 *
 * 2026-06-10: 자가운영 에이전시 배치 C. 텔레그램 모닝브리핑과 **같은 집계 함수**(morningBriefingAggregate)
 * 를 호출 → 웹·텔레그램 숫자 일치 보장. AI 0 = $0. verifyAdminToken 인증.
 */
import { verifyAdminToken } from './_shared/admin-auth.js';
import { buildAdminCors, buildAdminJsonCors } from './_shared/cors.js';
import { initAdminDb } from './_shared/firebase-admin.js';
import { getUsdToKrwRaw } from './_exchange-rate.js';
import {
  INQUIRY_COLLECTIONS,
  aggregateMorningBriefing, briefingFetchStartMs, kstYesterdayWindow,
} from './_shared/morningBriefingAggregate.js';
import { readWithRefundCopies } from './_shared/linked-bookings.js';
import { fetchMarketingMetrics } from './_shared/morningBriefingMarketing.js';

export const config = { maxDuration: 30 };
const CORS_METHODS = 'GET,OPTIONS';
const FALLBACK_RATE = 1450;

function json(req, res, status, body) {
  res.writeHead(status, buildAdminJsonCors(req, { methods: CORS_METHODS }));
  return res.end(JSON.stringify(body));
}

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') { res.writeHead(200, buildAdminCors(req, { methods: CORS_METHODS })); return res.end(); }
  if (req.method !== 'GET') return json(req, res, 405, { error: 'Method Not Allowed' });

  const auth = await verifyAdminToken(req);
  if (!auth.ok) return json(req, res, auth.status, { error: auth.error, code: 'AUTH_FAILED' });

  try {
    const db = initAdminDb();
    if (!db) return json(req, res, 503, { error: 'Firestore not configured' });

    const { Timestamp } = await import('firebase-admin/firestore');
    const now = new Date();
    const { yStartMs, todayStartMs } = kstYesterdayWindow(now);
    const trendStartMs = briefingFetchStartMs(now);
    const sinceTrend = Timestamp.fromMillis(trendStartMs);
    const sinceY = Timestamp.fromMillis(yStartMs);
    const untilY = Timestamp.fromMillis(todayStartMs);

    const [bk, pl, us, er, cs, pb, mb, ci, fc, rc] = await Promise.allSettled([
      db.collection('bookings').where('createdAt', '>=', sinceTrend).get(),
      db.collection('plans').where('createdAtMs', '>=', yStartMs).where('createdAtMs', '<', todayStartMs).get(),
      db.collection('users').where('createdAt', '>=', sinceY).where('createdAt', '<', untilY).get(),
      db.collection('error_log').where('createdAt', '>=', yStartMs).where('createdAt', '<', todayStartMs).get(), // number
      db.collection('cs_tickets').where('createdAt', '>=', sinceY).where('createdAt', '<', untilY).get(), // Timestamp(serverTimestamp) — number 쿼리시 0건 버그 fix 2026-06-15
      db.collection('pending_bookings').where('createdAt', '>=', sinceY).where('createdAt', '<', untilY).get(),
      db.collection('mood_bookings').where('createdAt', '>=', yStartMs).where('createdAt', '<', todayStartMs).get(), // number
      ...INQUIRY_COLLECTIONS.map((name) => db.collection(name).where('createdAt', '>=', sinceY).where('createdAt', '<', untilY).get()),
      readWithRefundCopies(db),
    ]);
    // 못 읽은 자료는 0건이 아니다. 화면이 '없음' 이라고 하지 않게 이름을 함께 보낸다.
    const failed = [[bk, '예약'], [pl, 'AI 플래너'], [us, '신규 가입'], [er, '오류'], [cs, '문의'], [pb, '입금 대기 예약'], [mb, 'MOOD 새 예약'], [ci, '홈페이지 문의'], [fc, '무료 플랜 신청'], [rc, '취소·환불 기록']].filter(([r]) => r.status === 'rejected').map(([, name]) => name);
    const docs = (r) => (r.status === 'fulfilled' ? r.value.docs.map((d) => ({ id: d.id, ...d.data() })) : []);

    const agg = aggregateMorningBriefing({
      bookingDocs: docs(bk).map((row) => (rc.status === 'fulfilled' ? { ...rc.value(row.id, row), id: row.id } : row)), waitingDocs: docs(pb), moodDocs: docs(mb), planDocs: docs(pl), userDocs: docs(us), errorDocs: docs(er), cstDocs: docs(cs), inquiryDocs: [...docs(ci), ...docs(fc)],
    }, { now });

    const marketing = await fetchMarketingMetrics(yStartMs, todayStartMs).catch(() => ({ skipped: true, reason: 'error' }));

    let rate = FALLBACK_RATE;
    try { const x = await getUsdToKrwRaw(); if (Number.isFinite(x) && x > 0) rate = x; } catch { /* fallback */ }

    return json(req, res, 200, { ...agg, failed, marketing, exchangeRate: rate, generatedAt: new Date().toISOString() });
  } catch (e) {
    console.error('[admin-briefing]', e && e.message);
    return json(req, res, 500, { error: e && e.message });
  }
}
