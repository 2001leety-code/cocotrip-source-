/**
 * GET /api/food-map — 한국 사람들이 줄 서는 맛집·카페 지도 (2026-12-23).
 *
 * 누구나: 맛보기 집. 로그인 + 살아 있는 AI 플래너 구매 60일 안: 전체 목록.
 * 런타임 플래그 food_map_enabled 가 꺼져 있으면(기본) 404. 미리보기 배포에서는 화면 확인용으로 늘 열린다.
 * 규칙은 api/_shared/food-map.js 한 곳.
 */
import { initAdminDb, isIsolatedPreview } from './_shared/firebase-admin.js';
import { getFailClosedRuntimeFlag } from './_shared/runtime-flags.js';
import { verifyUidFromAuthHeader } from './_shared/ai-entitlement.js';
import { FOOD_MAP_SAMPLES } from './_shared/food-map-samples.js';
import {
  FOOD_MAP_COLLECTION, buildFoodMapView, foodMapPassUntil, visiblePlaces,
} from './_shared/food-map.js';

export const config = { runtime: 'nodejs' };

const HEADERS = { 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store' };

export default async function handler(req, res) {
  const send = (status, body) => { res.writeHead(status, HEADERS); return res.end(JSON.stringify(body)); };
  if (req.method !== 'GET') return send(405, { ok: false, code: 'METHOD_NOT_ALLOWED' });

  const preview = isIsolatedPreview();
  const db = initAdminDb('food-map');
  if (!preview && !(await getFailClosedRuntimeFlag(db, 'food_map_enabled'))) {
    return send(404, { ok: false, code: 'NOT_OPEN' });
  }
  if (!db) return send(503, { ok: false, code: 'UNAVAILABLE' });

  try {
    const authHeader = req.headers?.authorization;
    const uid = await verifyUidFromAuthHeader(authHeader);
    // 로그인한 채 왔는데 확인이 안 되면 잠긴 화면 대신 401 — 화면이 토큰을 새로 받아 한 번 더 부른다.
    if (authHeader && !uid) return send(401, { ok: false, code: 'AUTH_RETRY' });
    const [snap, until] = await Promise.all([
      db.collection(FOOD_MAP_COLLECTION).get(),
      foodMapPassUntil(db, uid, Date.now()),
    ]);
    // 읽는 사이에 끝난 이용권으로 유료 목록을 보내지 않게, 답하기 직전 시각으로 판정한다.
    const nowMs = Date.now();
    const passUntil = until > nowMs ? until : 0;
    const docs = snap.docs.map((d) => ({ ...d.data(), id: d.id }));
    const places = visiblePlaces({ samples: FOOD_MAP_SAMPLES, docs, nowMs, keepStale: preview });
    return send(200, { ok: true, ...buildFoodMapView({ places, passUntil, nowMs }) });
  } catch (e) {
    // 산 손님에게 "이용권 없음" 으로 보이면 안 된다 — 읽기 실패는 잠금이 아니라 오류로 답한다.
    console.error('[food-map] read failed:', e && e.message);
    return send(503, { ok: false, code: 'UNAVAILABLE' });
  }
}
