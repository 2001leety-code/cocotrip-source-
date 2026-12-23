/**
 * POST /api/charter-plan-perk — 차터 예약 손님의 AI 플래너 무료 이용권 넣기 (2026-12-23).
 * Headers: Authorization: Bearer <Firebase ID token>. 요청 본문은 읽지 않는다(신원은 토큰의 uid·확인된 이메일만).
 * 마이페이지와 플래너 구매 화면이 열릴 때, 쿠폰 탭에 들어올 때, 화면으로 돌아올 때 부른다. 답의 passes = 지금 쓸 수 있는 이용권, justUsed = 방금 쓴 코드. 여러 번 불러도 예약 하나에 한 장이다. 규칙 = _shared/charter-plan-perk.js.
 */
import { initAdminDb } from './_shared/firebase-admin.js';
import { verifyOnboardingUserToken } from './_shared/user-auth.js';
import { captureError } from './_shared/sentry.js';
import { syncCharterPlanPerks } from './_shared/charter-plan-perk.js';

export const maxDuration = 15;
export const config = { runtime: 'nodejs' };

const JSON_HEADERS = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };

export default async function handler(req, res) {
  const send = (status, body) => {
    res.writeHead(status, JSON_HEADERS);
    return res.end(JSON.stringify(body));
  };
  if (req.method !== 'POST') return send(405, { ok: false, error: 'POST only' });
  try {
    const auth = await verifyOnboardingUserToken(req);
    if (!auth.ok) return send(auth.status, { ok: false, error: auth.error });
    const db = initAdminDb('charter-plan-perk');
    if (!db) return send(503, { ok: false, error: 'Firestore unavailable' });
    const result = await syncCharterPlanPerks(db, { uid: auth.uid, email: auth.email, emailVerified: auth.emailVerified });
    return send(200, { ok: true, uid: auth.uid, passes: result.passes, justUsed: result.justUsed });
  } catch (err) {
    console.error('[charter-plan-perk] failed:', err && err.message);
    await captureError(err, { route: 'charter-plan-perk' }).catch(() => {});
    return send(500, { ok: false, error: 'Could not check the free plan' });
  }
}
