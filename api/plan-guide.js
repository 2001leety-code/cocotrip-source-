/**
 * GET /api/plan-guide — 손님 플랜의 새 화면(하루 안내)을 열지 (2026-12-26).
 *
 * 런타임 플래그 plan_day_guide_enabled 가 켜져 있으면 200 { open: true }, 꺼져 있거나 읽지 못하면 404 NOT_OPEN(옛 화면 그대로).
 * 미리보기 배포에서는 화면 확인용으로 늘 열린다. 손님 자료는 읽지도 돌려주지도 않는다.
 */
import { initAdminDb, isIsolatedPreview } from './_shared/firebase-admin.js';
import { getFailClosedRuntimeFlag } from './_shared/runtime-flags.js';

export const config = { runtime: 'nodejs' };

// 플랜을 열 때마다 Firestore 를 읽지 않게 1분만 나눠 쓴다. 스위치를 끄면 길어야 2분 안에 닫힌다.
const CACHE = 'public, max-age=60, s-maxage=60';

async function isOpen() {
  if (isIsolatedPreview()) return true;
  try {
    return await getFailClosedRuntimeFlag(initAdminDb('plan-guide'), 'plan_day_guide_enabled');
  } catch (e) {
    console.error('[plan-guide] flag read failed:', e && e.message);
    return false;
  }
}

export default async function handler(req, res) {
  const send = (status, body, cache) => {
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': cache });
    return res.end(JSON.stringify(body));
  };
  if (req.method !== 'GET') return send(405, { ok: false, code: 'METHOD_NOT_ALLOWED' }, 'no-store');
  return (await isOpen()) ? send(200, { open: true }, CACHE) : send(404, { ok: false, code: 'NOT_OPEN' }, CACHE);
}
