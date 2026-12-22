/**
 * 마케팅 콘텐츠 직원 cron — 매일 아침 SNS 캡션 초안을 어드민 결정 카드로. 자가운영 에이전시 P3.
 *
 * 2026-12-22: 텔레그램으로 따로 보내지 않는다. 글 전체는 /admin/decisions 카드에 있고, 08:30 아침 요약이 건수만 알린다.
 *
 * 2026-06-10. 모닝브리핑과 동형: 순수함수(셀렉터·빌더·포맷) 분리 + cron 은 fetch+AI+저장만.
 * AI = 캡션 윤문 1회(최저가 gemini-3.5-flash-lite, 월 ~13원). 사실은 코드가 잠금 → 환각 3층 방어.
 *
 * 🔒 안전:
 *   - CONTENT_WORKER_ENABLED='true' 일 때만 동작. 미설정=즉시 return(prod 무영향, 운영자 스위치).
 *   - 발행 토큰(IG/TikTok) import 0 → 자동 발행 물리적 불가. draft 만 생성·전달.
 *   - 고객 데이터(bookings/users/plans) 미조회. 공개 맛집 DB 만.
 *
 * cron-runner JOBS + vercel.json("0 23 * * *" = KST 08:00) 등록.
 */
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { randomUUID } from 'node:crypto';
import { GoogleGenerativeAI } from '@google/generative-ai';
import { initAdminDb } from '../_shared/firebase-admin.js';
import { verifyCronRequest } from '../_shared/cron-auth.js';
import { resolveGeminiModel } from '../_ai_core/geminiModelResolver.js';
import { selectFoodMaterials, pickDailyMaterial, kstDayIndex } from '../_shared/contentDraftSelector.js';
import { buildContentPrompt } from '../_shared/contentPromptBuilder.js';
import { parseContentJson, sanitizeDraft, formatDraftDetail } from '../_shared/contentDraftFormat.js';
import { enqueueDecision } from '../_shared/decisionQueue.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

/** Gemini 1콜 — 캡션 초안 생성. 실패 시 null (카드 없이 끝, 다음 실행에서 재시도). */
async function generateDraft(material) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;
  try {
    const { systemInstruction, userPrompt } = buildContentPrompt(material);
    const genAI = new GoogleGenerativeAI(apiKey);
    const model = genAI.getGenerativeModel({ model: resolveGeminiModel('classifier'), systemInstruction });
    const result = await model.generateContent({ contents: [{ role: 'user', parts: [{ text: userPrompt }] }] });
    return sanitizeDraft(parseContentJson(result.response.text()));
  } catch (e) {
    console.error('[content-draft] Gemini 실패:', e && e.message);
    return null;
  }
}

const DRAFT_LEASE_MS = 10 * 60 * 1000;

function draftRef(db, dayIndex) {
  return db.collection('content_drafts').doc(`kst-${dayIndex}`);
}

async function claimDraft(db, ref, material, now) {
  if (!db || typeof db.runTransaction !== 'function') return { kind: 'unavailable' };
  const ownerToken = randomUUID();
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const prior = snap.exists ? snap.data() : null;
    if (prior && prior.hasDraft && prior.draft) return { kind: 'cached', draft: prior.draft, material: prior.material || material };
    if (prior && prior.generationLeaseUntilMs > now) return { kind: 'busy' };
    tx.set(ref, {
      material,
      status: 'generating',
      generationLeaseUntilMs: now + DRAFT_LEASE_MS,
      generationLeaseToken: ownerToken,
      channel: 'instagram',
      published: false,
    }, { merge: true });
    return { kind: 'generate', ownerToken };
  });
}

async function saveDraft(db, ref, material, draft, ownerToken) {
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const prior = snap.exists ? snap.data() : null;
    if (!prior || prior.generationLeaseToken !== ownerToken) return false;
    tx.set(ref, {
      material,
      draft: draft || null,
      hasDraft: !!draft,
      status: draft ? 'ready' : 'failed',
      generationLeaseUntilMs: 0,
      generationLeaseToken: null,
      createdAtMs: Date.now(),
      channel: 'instagram',
      published: false,
    }, { merge: true });
    return true;
  });
}

export async function contentDraftTask() {
  if (process.env.CONTENT_WORKER_ENABLED !== 'true') {
    return { statusCode: 200, body: 'disabled (CONTENT_WORKER_ENABLED 미설정)' };
  }

  let foodIndex = [];
  try { foodIndex = JSON.parse(readFileSync(join(__dirname, '../_food_index.json'), 'utf-8')); } catch (e) { console.error('[content-draft] food_index 로드 실패:', e && e.message); }

  const materials = selectFoodMaterials(foodIndex);
  const dayIndex = kstDayIndex(new Date());
  let material = pickDailyMaterial(materials, dayIndex);
  if (!material) return { statusCode: 200, body: 'no-material' };

  const db = initAdminDb('cron/content-draft');
  // 저장할 곳이 없으면 AI 를 부르지 않는다(글을 볼 방법이 없는데 비용만 든다).
  if (!db) return { statusCode: 503, body: 'no-db' };
  const ref = typeof db.runTransaction === 'function' ? draftRef(db, dayIndex) : null;
  let useFallbackStorage = !ref;
  let draft = null;
  if (ref) {
    const claim = await claimDraft(db, ref, material, Date.now()).catch(() => ({ kind: 'unavailable' }));
    if (claim.kind === 'busy') return { statusCode: 200, body: 'already-running' };
    if (claim.kind === 'cached') {
      draft = claim.draft;
      material = claim.material;
    }
    if (claim.kind === 'generate') {
      draft = await generateDraft(material); // null 이면 카드 없이 끝
      await saveDraft(db, ref, material, draft, claim.ownerToken).catch((e) => console.error('[content-draft] Firestore 저장 실패:', e && e.message));
    }
    if (claim.kind === 'unavailable') {
      draft = await generateDraft(material);
      useFallbackStorage = true;
    }
  } else {
    draft = await generateDraft(material); // null 이면 카드 없이 끝
  }

  // Firestore 보관. 실패해도 결정 카드는 만든다.
  try {
    if (useFallbackStorage) {
      await db.collection('content_drafts').add({
        material, draft: draft || null, hasDraft: !!draft,
        createdAtMs: Date.now(), channel: 'instagram', published: false,
      });
    }
  } catch (e) { console.error('[content-draft] Firestore 저장 실패:', e && e.message); }

  if (!draft) return { statusCode: 200, body: `no-draft (${material.name})` };

  // P5 의사결정 큐: "발행 검토" 카드 enqueue (멱등=하루 1건). 글 전체는 detail 로 — 어드민에서 펼쳐 본다.
  const card = await enqueueDecision(db, {
    type: 'content_publish',
    title: `오늘 콘텐츠 발행 검토 — ${material.name}`,
    summary: `${material.cityLabel}${material.dong ? ' ' + material.dong : ''} 맛집 캡션 초안 ${draft.variants.length}안. 검토 후 인스타 발행.`,
    detail: formatDraftDetail(material, draft),
    link: '',
    dedupeKey: `content-${dayIndex}`,
  }).catch((e) => ({ ok: false, reason: e && e.message }));
  if (!card || !card.ok) {
    console.error('[content-draft] 결정 카드 저장 실패:', card && card.reason);
    return { statusCode: 500, body: 'card-fail' };
  }
  return { statusCode: 200, body: `saved (${material.name}, draft=${draft.variants.length})` };
}

export default async function vercelHandler(req, res) {
  if (req && req.method === 'OPTIONS') return res.status(200).end();
  const auth = await verifyCronRequest(req);
  if (!auth.ok) return res.status(auth.status).json({ ok: false, code: 'AUTH_REQUIRED', error: auth.error });
  try {
    const r = await contentDraftTask();
    return res.status(r.statusCode || 200).json({ ok: (r.statusCode || 200) < 400, body: r.body });
  } catch (e) {
    console.error('[content-draft] 실패:', e && e.message);
    return res.status(500).json({ error: e && e.message });
  }
}
