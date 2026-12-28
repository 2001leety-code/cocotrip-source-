/**
 * GET /api/get-plan
 *
 * 게스트(비로그인) 플랜을 타기기/이메일 링크로 열 때
 * Firestore 직접 읽기(onSnapshot)가 익명 uid 불일치로 막히면,
 * accessToken 으로 검증하는 서버 경유 읽기 fallback.
 *
 * Firebase Admin SDK 로 Firestore 보안 룰 우회, 토큰 일치 시에만 반환.
 *
 * Query params (GET) 또는 body (POST):
 *   planId  — 필수
 *   token   — accessToken (게스트 플랜 소유 검증용). URL 쿼리 허용.
 *
 * 권한 판정:
 *   - plan.accessToken && token 일치 → full (소유자급, PII 포함)
 *   - plan.isPublic === true         → masked (PII 제거)
 *   - 그 외                          → 403 거부
 *   - 볼 자격은 있지만 보는 기한이 지남 → 410 PLAN_CLOSED (내용 없이 마지막 날짜만)
 *
 * 주의: nullish-coalescing 연산자 금지 — || 사용.
 */

import { initAdminDb } from './_ai_core/firestoreAdmin.js';
import { projectPublicPlan } from './_shared/public-plan-projection.js';
import { isPlanClosed, PLAN_CLOSED } from './_shared/plan-access.js';
import { verifyFirebaseIdentityToken } from './_shared/user-auth.js';

export const maxDuration = 15;
export const config = { runtime: 'nodejs' };

const JSON_HEADERS = {
  'Content-Type': 'application/json',
  'Cache-Control': 'no-store',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
};

/**
 * 권한 판정 + 마스킹 순수 헬퍼.
 * @param {object} plan    Firestore 에서 읽은 플랜 원본 (deep clone 권장)
 * @param {string} token   요청자가 제출한 accessToken (없으면 '')
 * @param {number} [nowMs] 지금 시각 (시험용)
 * @returns {{ access: 'full'|'masked'|'closed'|'denied', plan?: object }}
 */
export function resolvePlanAccess(plan, token, nowMs = Date.now()) {
  const hasToken = Boolean(plan.accessToken && token && plan.accessToken === token);

  // closed: 볼 자격은 있지만 보는 기한이 지났다. 자격이 없으면 닫혔다는 사실도 알리지 않는다.
  if ((hasToken || plan.isPublic === true) && isPlanClosed(plan, nowMs)) {
    return { access: 'closed' };
  }

  // full: accessToken 일치 (소유자급)
  if (hasToken) {
    return { access: 'full', plan };
  }

  // masked: 공개 플랜
  if (plan.isPublic === true) {
    return { access: 'masked', plan: projectPublicPlan(plan) };
  }

  // 그 외: 거부
  return { access: 'denied' };
}

export default async function handler(req, res) {
  // CORS preflight
  if (req.method === 'OPTIONS') {
    res.writeHead(200, JSON_HEADERS);
    return res.end();
  }

  if (req.method !== 'GET' && req.method !== 'POST') {
    res.writeHead(405, JSON_HEADERS);
    return res.end(JSON.stringify({ ok: false, error: 'Method not allowed' }));
  }

  try {
    // planId, token: GET 쿼리 또는 POST body 모두 허용
    const query = req.query || {};
    let body = req.body || {};
    if (typeof body === 'string') {
      try { body = JSON.parse(body); } catch { body = {}; }
    }

    const planId = ((query.planId || body.planId) || '').trim();
    const token = ((query.token || body.token) || '').trim();

    // 1. planId 필수
    if (!planId) {
      res.writeHead(400, JSON_HEADERS);
      return res.end(JSON.stringify({ ok: false, error: 'planId is required' }));
    }

    // 2. Admin SDK 로 plans/{planId} 읽기
    const adminDb = initAdminDb('get-plan');
    if (!adminDb) {
      console.error('[get-plan] Firestore admin unavailable');
      res.writeHead(500, JSON_HEADERS);
      return res.end(JSON.stringify({ ok: false, error: 'Firestore unavailable' }));
    }

    const snap = await adminDb.collection('plans').doc(planId).get();

    // 3. 없으면 404
    if (!snap.exists) {
      res.writeHead(404, JSON_HEADERS);
      return res.end(JSON.stringify({ ok: false, error: 'Plan not found' }));
    }

    const planRaw = snap.data() || {};

    // 4. 권한 판정
    let result = resolvePlanAccess(planRaw, token);

    // 로그인한 주인: 기한이 지나면 브라우저의 직접 읽기를 보안 규칙이 막아 여기로 온다. 거절 대신 닫힌 까닭을 알려 준다.
    if (result.access === 'denied' && planRaw.uid && isPlanClosed(planRaw, Date.now())) {
      const identity = await verifyFirebaseIdentityToken(req);
      if (identity.ok && identity.uid === planRaw.uid) result = { access: 'closed' };
    }

    if (result.access === 'closed') {
      res.writeHead(410, JSON_HEADERS);
      return res.end(JSON.stringify({ ok: false, code: PLAN_CLOSED, error: 'Plan viewing period has ended', viewUntil: planRaw.viewUntilYmd || null }));
    }

    if (result.access === 'denied') {
      res.writeHead(403, JSON_HEADERS);
      return res.end(JSON.stringify({ ok: false, error: 'Unauthorized' }));
    }

    // 5. 응답 (full or masked)
    res.writeHead(200, JSON_HEADERS);
    return res.end(JSON.stringify({ ok: true, plan: result.plan }));

  } catch (err) {
    console.error('[get-plan] Error:', err);
    res.writeHead(500, JSON_HEADERS);
    return res.end(JSON.stringify({ ok: false, error: 'Internal server error' }));
  }
}
