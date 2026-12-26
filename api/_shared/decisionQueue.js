/**
 * 의사결정 큐 — 자가운영 에이전시 P5 capstone. "운영자가 결정할 것만 한곳에" (승인/거절).
 *
 * 2026-06-10. 사무실 직원들이 "사장님 결정이 필요한 일"을 이 큐에 카드로 쌓고(enqueue),
 * 운영자는 웹/텔레그램에서 승인·거절만 한다. (감사 3층의 "사람 승인" 층 = 사장 = 사람.)
 *
 * Firestore `decision_queue`: { type, title, summary, link, status('pending'|'approved'|'rejected'),
 *   dedupeKey, createdAtMs, resolvedAtMs? }.
 * enqueue 는 멱등(같은 dedupeKey 의 pending 이 있으면 중복 추가 안 함) — cron 매일 호출해도 안전.
 *
 * v1 소스: 콘텐츠 직원(content_publish). v2: cs_tickets 응대·ops 알림·환불 검토 등 enqueue 확장.
 */

import { TRANSIT_SERVICES, activeServiceKey } from './transitServiceConfig.js';

const COLLECTION = 'decision_queue';
/** 대기 카드 조회 상한 — 50 이던 때는 카드가 쌓이면 "50건" 으로 잘려 새 카드가 안 보일 수 있었다(2026-12-22). */
export const DECISION_FETCH_LIMIT = 500;
const VALID_STATUS = new Set(['pending', 'approved', 'rejected']);

/**
 * 결정 항목 enqueue (멱등). 같은 dedupeKey 의 pending 항목이 이미 있으면 skip.
 * @param {FirebaseFirestore.Firestore} db
 * @param {{type:string, title:string, summary?:string, detail?:string, link?:string, dedupeKey:string}} item detail = 어드민에서 펼쳐 보는 긴 글(평문)
 */
export async function enqueueDecision(db, item) {
  if (!db || !item || !item.dedupeKey || !item.title) return { ok: false, reason: 'invalid' };
  try {
    const dup = await db.collection(COLLECTION)
      .where('dedupeKey', '==', item.dedupeKey).where('status', '==', 'pending').limit(1).get();
    if (!dup.empty) return { ok: true, skipped: true };
    const ref = await db.collection(COLLECTION).add({
      type: String(item.type || 'general'),
      title: String(item.title),
      summary: String(item.summary || ''),
      ...(item.detail ? { detail: String(item.detail).slice(0, 8000) } : {}),
      link: String(item.link || ''),
      status: 'pending',
      dedupeKey: String(item.dedupeKey),
      createdAtMs: Date.now(),
    });
    return { ok: true, added: true, id: ref.id };
  } catch (e) {
    return { ok: false, reason: (e && e.message) || 'error' };
  }
}

/** 결정 상태 변경 (승인/거절). status='approved'|'rejected' 만 허용. */
export async function resolveDecision(db, id, status) {
  if (!db || !id || !VALID_STATUS.has(status) || status === 'pending') return { ok: false, reason: 'invalid' };
  try {
    await db.collection(COLLECTION).doc(String(id)).update({ status, resolvedAtMs: Date.now() });
    return { ok: true };
  } catch (e) {
    return { ok: false, reason: (e && e.message) || 'error' };
  }
}

/**
 * 지금은 의미 없는 카드 — 하루 한도가 없는 교통 서비스(TMAP 유료 등)를 쓰는데 남아 있는 "교통 API 한도 임박" 카드,
 * 그리고 옛 "날짜 미기록" 카드(2026-12-25부터 아침 요약 dateWatch.js 가 매달 1일에 말한다).
 */
export function isObsoleteDecision(d, env = process.env) {
  const dedupeKey = String((d && d.dedupeKey) || '');
  if (dedupeKey.startsWith('service-undated-')) return true;
  if (!dedupeKey.startsWith('transit-quota-')) return false;
  const service = TRANSIT_SERVICES[activeServiceKey(env)];
  return !!service && !service.dailyQuotaCalls;
}

// 돈·미인도 카드는 새 카드가 많아도 맨 위에 보인다.
const URGENT_TYPES = new Set(['payment-audit', 'plan-stuck']);
const urgency = (d) => (URGENT_TYPES.has(d.type) ? 1 : 0);

/** pending 항목 집계 — 모닝브리핑/배지용 (순수). */
export function aggregateDecisionSummary(docs = []) {
  const pending = (Array.isArray(docs) ? docs : []).filter((d) => d && d.status === 'pending');
  const byType = {};
  for (const d of pending) {
    const t = d.type || 'general';
    byType[t] = (byType[t] || 0) + 1;
  }
  const top = [...pending]
    .sort((a, b) => urgency(b) - urgency(a) || (Number(b.createdAtMs) || 0) - (Number(a.createdAtMs) || 0))
    .slice(0, 3)
    .map((d) => ({ title: d.title || '', type: d.type || 'general' }));
  return { total: pending.length, byType, top };
}

/** 매일 쌓이는 맛집 글 초안 — 급한 일이 아니다. 할 일 건수·모닝브리핑에 세지 않고 결정할 일 화면에 접어 둔다. */
export const isContentDraft = (d) => Boolean(d) && d.type === 'content_publish';

export const DECISION_COLLECTION = COLLECTION;
