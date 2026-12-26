/**
 * backgroundPipelines.js — P168/P169 background + streaming pipeline 추출 (P170, 2026-05-23).
 *
 * 기존 handlerCore.js 가 try/catch + withStep + 합성 책임만 (P129 cap 500L) 유지하도록
 * Pass3 background trigger (P168) + streaming early-response pipeline (P169) 를 분리.
 *
 * Export:
 *   - triggerPass3BackgroundIfPending({ adminDb, planId, language, apiKey, itinerary })
 *     plan Firestore 저장 후 itinerary._pass3_pending=true 면 background Gemini enrich + Firestore update.
 *     isPass3BackgroundEnabled() false 시 no-op.
 *     fail = non-critical, throttledTelegramAlert 1건.
 *
 *   - shouldUseStreaming({ itinerary, plannerMode })
 *     true 면 handlerCore 가 streaming 분기 진입.
 *     isStreamingEnabled() + block-mode 미사용 + 3pass 아닌 경우만 true.
 *
 *   - tryInitStreamingSkeleton({ adminDb, uid, email, area, startDate, guestName, pax, language, vehicle, durationDays, body })
 *     planId + planUrl 생성 + Firestore skeleton 저장.
 *     P231 (2026-05-27): PLANNER_SKELETON_IN_WORKER=true 시 stub doc 만 저장 (1-2s → ~150ms),
 *     full skeleton data 는 skeletonCtx 로 반환 → Inngest worker Step 0 가 full skeleton 저장.
 *     실패 시 null 반환 (일반 모드로 fallback 하도록 설계).
 *
 *   - tryInitBlockModeForInngest({ adminDb, uid, email, area, startDate, guestName, pax, language, vehicle, durationDays, body, itinerary })
 *     P230 (2026-05-27): block-mode + Inngest 통합. block-mode 결과를 _streaming_in_progress=true
 *     skeleton 으로 저장 + itinerary merge → handlerCore 가 streamingPlanId 확보 → Inngest dispatch.
 *     P231 (2026-05-27): PLANNER_SKELETON_IN_WORKER=true 시 stub doc 만 저장.
 *     실패 시 null 반환 → handlerCore 의 inline pipeline 으로 fallback (silent fail 차단).
 *
 *   - isSkeletonInWorkerEnabled()
 *     P231 (2026-05-27): PLANNER_SKELETON_IN_WORKER env 토글 체크. default false = 기존 동작 100% 유지.
 *
 *   - sendStreamingEarlyResponse({ res, CORS, planId, planUrl })
 *     status:'streaming' 응답 즉시 전송 (Gemini 완료 직후).
 *
 * ⚠️ 기능 변경 0 — handlerCore.js 의 inline 로직을 그대로 이동. P168/P169 동작 동일.
 *
 * Related: [[feedback_mistake_p129_ai_planner_full_decompose]]
 *          [[feedback_mistake_p168_pass3_background_async]]
 *          [[feedback_mistake_p169_gemini_streaming]]
 */
import { rootFieldsFor } from '../_shared/ai-coupon-persistence.js';
import { guardGenerationPatch } from '../_shared/plan-persistence-guard.js';
import { pass3Enrich } from './threePassPipeline.js';
import { updatePlanEnrichment, savePlanSkeleton } from './planPersister.js';
import { isPass3BackgroundEnabled, isStreamingEnabled, buildModel, loadFoodIndex } from './geminiPipeline.js';
import { throttledTelegramAlert } from '../_shared/telegram-throttle.js';
import { calcPrice } from './vehicleAndPrice.js';
import { randomUUID } from 'crypto';
import { sendNotificationEmail, recordLeadToSheets } from './emailNotifier.js';
import { runFinalItineraryValidation, runDuplicateStopGate } from './finalItineraryGate.js';
import { normalizeRevisits, applyRevisitNotes } from './revisitPolicy.js';

/**
 * plan 발급 완료 후 비차단 알림 3종 — 이메일 / Google Sheets 리드 / 텔레그램+웹푸시.
 *
 * handlerCore 에서 추출 (2026-07-15). 이유: handlerCore 는 500줄 cap(P129)의 orchestrator 이고
 * 이미 cap 에 정확히 도달해 있었다. cap 테스트 주석이 "추가 로직은 backgroundPipelines 로 추가"
 * 라고 지시하며, 이 셋은 전부 fire-and-forget 부수효과라 이 모듈(triggerPass3BackgroundIfPending
 * 과 동일 성격)이 제 집이다.
 *
 * 동작 무변경 — 호출 순서·조건·에러 삼킴 방식 그대로 옮겼다.
 *   - 이메일/시트는 email 이 있을 때만.
 *   - 셋 다 await 하지 않는다(응답 지연 금지). 실패는 warn 만 — 알림 실패가 plan 발급을 되돌리지 않는다.
 *   - push 는 동적 import (버그헌트 #12: unhandled rejection 차단용 .catch 유지).
 */
export function sendPlanReadyNotifications({
  adminDb, email, guestName, itinerary, area, styles, pax, durationDays, uid, planId, planUrl, language, orderId, isAdminBypass, paidOrderId,
}) {
  if (email) {
    sendNotificationEmail({
      email, guestName,
      tourTitle: itinerary.tour_title || `${guestName}'s Korea Itinerary`,
      planId, planUrl, orderId, isAdminBypass, db: adminDb, uid, paidOrderId,
    }).catch((e) => console.warn('[planner] Email error:', e.message));
    recordLeadToSheets({ email, guestName, area, styles, pax, planId })
      .catch((e) => console.warn('[planner] Sheets error:', e.message));
  }
  import('../_plan-ready-push.js').then(({ sendPlanCreatedTelegram, sendPlanReadyPush }) => {
    sendPlanCreatedTelegram({ guestName, email, area, durationDays, pax, planId, orderId });
    if (uid) sendPlanReadyPush(adminDb, uid, { planId, planUrl, tourTitle: itinerary.tour_title, language });
  }).catch((e) => console.warn('[ai-planner-full] plan-ready-push import/dispatch failed:', e?.message));
}

// P231 (2026-05-27): skeleton 저장을 Inngest worker 의 첫 step 으로 이동.
// ENV off (default) = 기존 동작 100% 유지 (rollback 안전).
export function isSkeletonInWorkerEnabled() {
  return String(process.env.PLANNER_SKELETON_IN_WORKER || '').toLowerCase() === 'true';
}

// ── P168: Pass3 background trigger ───────────────────────────────────────────

/**
 * P168 (2026-05-23): Pass3 background enrich.
 * itinerary._pass3_pending === true + isPass3BackgroundEnabled() 일 때만 실행.
 * fire-and-forget — 실패해도 plan 은 정상 저장됨 (non-critical).
 *
 * 🔴 2026-08-24 (planner-trust): enrich 결과를 **무검증으로 Firestore 에 덮어쓰고 있었다.**
 *   Pass3 는 Gemini 재호출이라 stop tip/이름을 바꾼다 — 식이 손님에게 위반본이 이미 저장된
 *   정상 plan 을 조용히 덮어쓸 수 있었고, 사용자는 이후 그 문서만 본다. 이제 종단 검증을
 *   통과한 경우에만 write 한다. 실패하면 **덮어쓰지 않고** 알림만 — 저장된 plan(검증 통과본)이
 *   그대로 남는 쪽이 안전하다. tip 미채움은 non-critical.
 *
 * @param {{ adminDb, planId: string, language: string, apiKey: string, itinerary: object,
 *           isAdminBypass?: boolean, dietary?: string[], styles?: string[] }} args
 *   isAdminBypass — P171 (2026-05-23): admin Test Mode 면 background Gemini 호출도
 *   GEMINI_ADMIN_BYPASS_MODEL 우선 (운영자 Pro→Flash 비교 시 background tip 도 Flash).
 *   dietary/styles — 종단 검증 입력 (없으면 식이 요구 없는 손님 = 검증 no-op).
 */
export function triggerPass3BackgroundIfPending({ adminDb, planId, language, apiKey, itinerary, isAdminBypass, identifierForBucketing, dietary, styles, tripTimes: tripTimesIn, mealWindows, avoidStopNames, guestText }) {
  // 2026-10-26 (첫날 도착 PR1): 1일 끼니 창(객체일 때만) — sync 종단 게이트와 같은 필수 끼니 기준.
  const tripTimes = tripTimesIn && mealWindows && typeof mealWindows === 'object' ? { ...tripTimesIn, meal_windows: mealWindows } : tripTimesIn;
  if (!itinerary._pass3_pending || !isPass3BackgroundEnabled()) return;

  // fire-and-forget — UnhandledPromiseRejection 방지를 위해 .catch() 필수.
  (async () => {
    try {
      // P171: admin Test Mode 만 GEMINI_ADMIN_BYPASS_MODEL 우선. 일반 사용자 영향 0.
      // P172 (2026-05-24): identifierForBucketing propagate — background Pass3 도 일관성
      // (사용자가 Flash bucket 이면 main + Pass3 tip 둘 다 Flash).
      const bgModel = buildModel(apiKey, undefined, { isAdminBypass, identifierForBucketing });
      const enriched = await pass3Enrich(bgModel, itinerary, language, dietary);

      // 종단 검증 — 실패 시 Firestore overwrite 자체를 건너뛴다 (경고 주입으로 때우지 않는다).
      const bgFoodIndex = await Promise.resolve(loadFoodIndex()).catch(() => []);
      const gate = runFinalItineraryValidation(enriched, {
        language,
        dietary,
        styles,
        foodIndex: bgFoodIndex,
        tripTimes, // 2026-10-24: 필수 끼니 판정(sync 종단 게이트와 같은 입력) — 없으면 기존 판정
      });
      // 2026-10-24 재방문 정책: 동선 계산 뒤라 교체 없이 표시만 정리(markOnly, R2) → 같은 ctx 로 중복 판정.
      // 사용자 제외 목록도 sync 게이트와 같은 적격 집합으로(없으면 []).
      const revisitCtx = { foodIndex: bgFoodIndex, dietary, language, avoidStopNames: Array.isArray(avoidStopNames) ? avoidStopNames : [], guestText };
      normalizeRevisits(enriched, revisitCtx, { mode: 'markOnly' });
      applyRevisitNotes(enriched, { language }); // pass3 가 tip 을 덮어썼으므로 재부착(R6)
      // 종단 중복 게이트 — 식이 요구 유무와 무관, 같은 지점에서 항상 (2026-08-24).
      //   background rewrite 가 정상 plan 을 중복 있는 plan 으로 덮어쓰면 안 된다.
      const dupGate = runDuplicateStopGate(enriched, revisitCtx);
      if (!gate.ok || !dupGate.ok) {
        const code = !gate.ok ? gate.code : dupGate.code;
        console.error(`[planner] P168 Pass3 background enrich FAILED final validation (${code}) — Firestore overwrite SKIPPED: planId=${planId}`);
        throttledTelegramAlert({
          key: `pass3-background-invalid:${planId}`,
          channel: 'error',
          severity: 'high',
          message: `🔴 <b>Pass3 background 결과가 종단 검증 실패 (${code})</b>\n\n<b>planId:</b> <code>${planId}</code>\n\n→ Firestore 덮어쓰기 **중단**. 저장된 검증 통과본 유지. tip 미채움.`,
          context: {
            planId,
            code,
            violations: gate.violations.slice(0, 3),
            zeroFoodDays: gate.zeroFoodDays.slice(0, 3),
            duplicates: dupGate.duplicates.slice(0, 3),
          },
        }).catch(() => {});
        return;
      }

      await updatePlanEnrichment(adminDb, planId, enriched);
      console.log(`[planner] P168 Pass3 background completed: planId=${planId}`);
    } catch (bgErr) {
      console.error('[planner] P168 Pass3 background fail:', bgErr.message);
      throttledTelegramAlert({
        key: `pass3-background-fail:${planId}`,
        channel: 'admin',
        severity: 'low',
        message: `⚠️ <b>Pass3 background 실패 (P168)</b>\n\n<b>planId:</b> <code>${planId}</code>\n<b>err:</b> ${bgErr.message}\n\n→ tip/recommended_items 미채움 (plan 은 정상 저장). 재시도: 없음 (non-critical).`,
        context: { planId, error: bgErr.message },
      }).catch(() => {});
    }
  })();
}

// ── P169: Streaming early-response pipeline ───────────────────────────────────

/**
 * P169 (2026-05-23): streaming 모드 사용 여부 판단.
 * isStreamingEnabled() + block-mode 미사용 (itinerary null) + 3pass 아닌 경우.
 *
 * @param {{ itinerary: object|null, plannerMode: string }} args
 * @returns {boolean}
 */
export function shouldUseStreaming({ itinerary, plannerMode }) {
  return isStreamingEnabled() && !itinerary && plannerMode !== '3pass';
}

/**
 * P169 (2026-05-23): planId + skeleton Firestore 저장.
 * 실패 시 null 반환 → handlerCore 가 일반 모드로 fallback.
 *
 * P231 (2026-05-27): PLANNER_SKELETON_IN_WORKER=true 시 Firestore 에 stub doc 만
 *   저장 (planId + _streaming_in_progress + status = ~150ms), full skeleton 저장은
 *   Inngest worker Step 0 에서 수행 (savePlanSkeleton 전체 호출 1-2s 절감).
 *   skeletonCtx 를 반환값에 포함 → inngestDispatch.buildPlanAiCompletePayload 가
 *   payload 에 포함 → worker Step 0 가 받아서 Firestore 에 저장.
 *   stub doc 은 404 차단 전용 — PlanDetailPage onSnapshot 이 즉시 _streaming_in_progress
 *   감지 → 로딩 인디케이터 표시 (stub + full skeleton 공통 동작).
 *   ENV off (default) = 기존 동작 100% 유지 (rollback 안전).
 *
 * @param {{ adminDb, uid: string, email: string, area: string, startDate: string,
 *           guestName: string, pax: number, language: string,
 *           vehicle: string, durationDays: number, body: object }} args
 * @returns {Promise<{ planId: string, planUrl: string, skeletonCtx?: object }|null>}
 *   skeletonCtx: P231 모드 시 worker Step 0 에 전달할 full skeleton 입력 파라미터.
 *                ENV off (기존) 시 undefined (worker 에서 무시됨).
 */
export async function tryInitStreamingSkeleton({
  adminDb, uid, email, area, startDate, guestName, pax, language, vehicle, durationDays, body,
  // FEATURE_GUEST_ANON_AUTH: 게스트 익명 소유자 uid 부여 시 true → savePlanSkeleton 이
  // accessToken 발급. 플래그 OFF (handlerCore 기본) 시 false → 기존 동작 byte-identical.
  forceGuestToken = false,
  // P0 원자 발급 (2026-07-15): claim 이 예약한 planId. 유료 PayPal 경로만 값이 있다.
  //   skeleton 과 최종 persistPlan 이 **같은 문서**를 써야 claim 이 그 planId 로 완성 여부를
  //   직접 읽어 복구할 수 있다(plans.input.paypalOrderId 는 persistPlan 이 실행돼야 생기므로
  //   streaming 창에서는 주문으로 조회가 불가능하다).
  //   null (비유료 경로) = 기존 randomUUID 동작 그대로.
  reservedPlanId = null,
  couponBinding = null,
  couponBindingRequired = !!body?.aiCouponCode,
}) {
  try {
    const { priceKRW: skPriceKRW, priceUSD: skPriceUSD } = (() => {
      try { return calcPrice(vehicle, durationDays); } catch { return { priceKRW: 0, priceUSD: 0 }; }
    })();

    // P231: skeleton-in-worker 모드 — stub doc 만 저장해 HTTP 응답 경로에서 1-2s 절감.
    if (isSkeletonInWorkerEnabled()) {
      if (!adminDb) throw new Error('[P231] Firebase not configured — cannot save stub');
      // P0 (2026-07-15): claim 이 예약한 planId 우선 — 이 경로는 savePlanSkeleton 을 우회해
      //   직접 randomUUID 를 부르므로, savePlanSkeleton 에만 구멍을 뚫으면 여기에 구멍이 남는다.
      const planId = reservedPlanId || randomUUID();
      const planUrl = `/my-plans/${planId}`;
      // stub doc: 404 차단 전용. PlanDetailPage 가 _streaming_in_progress 감지 가능.
      // P295 (2026-05-29): SAFETY-CRITICAL — uid 즉시 저장 의무.
      //   Firestore Security Rules (request.auth.uid == resource.data.uid) 통과 위해
      //   stub doc 시점부터 uid 필요. uid 없으면 사용자가 stub 시점 (worker Step 0 전,
      //   ~1-3초 race window) 에 PlanDetailPage 진입 시 permission-denied → autherror
      //   화면 = "세션이 만료되었습니다" 잘못된 표시.
      //   guest plan 은 uid=null (Firestore Rules 의 별도 guest 분기 통과).
      await guardGenerationPatch(adminDb, planId, {
        ...(couponBinding ? rootFieldsFor(couponBinding) : {}),
        planId,
        status: 'streaming',
        _streaming_in_progress: true,
        _streaming_started_at: Date.now(),
        _p231_stub: true, // P231 디버그용 — worker Step 0 가 full skeleton 으로 교체
        uid: uid || null, // P295 SAFETY
        guestEmail: email || null, // P295 SAFETY — guest plan 도 Rules 통과
      }, { kind: 'skeleton', create: true, merge: false, uid: uid || null, couponBinding, couponBindingRequired });
      console.log('[planner P231] Stub doc saved (skeleton-in-worker mode):', planId);
      // skeletonCtx: worker Step 0 에서 savePlanSkeleton 호출 시 필요한 파라미터 전체.
      // FEATURE_GUEST_ANON_AUTH: forceGuestToken 포함 → worker skeleton-write 가 accessToken 발급.
      const skeletonCtx = {
        couponBinding, couponBindingRequired,
        ...(couponBinding ? { forceGuestToken: couponBinding.forceGuestToken } : {}),
        uid, email, area, startDate, guestName, pax, language,
        vehicle, priceKRW: skPriceKRW, priceUSD: skPriceUSD, body, forceGuestToken,
      };
      return { planId, planUrl, skeletonCtx };
    }

    // 기존 동작: full skeleton Firestore 저장 (ENV off 시 100% 유지).
    const sk = await savePlanSkeleton(adminDb, {
      uid, email, area, startDate, guestName, pax, language,
      vehicle, priceKRW: skPriceKRW, priceUSD: skPriceUSD, body, forceGuestToken,
      couponBinding, couponBindingRequired,
      ...(couponBinding ? { forceGuestToken: couponBinding.forceGuestToken } : {}),
      planIdOverride: reservedPlanId,  // P0: claim 예약 planId (null = 기존 randomUUID)
    });
    console.log('[planner P169] Skeleton saved:', sk.planId);
    return { planId: sk.planId, planUrl: sk.planUrl };
  } catch (skErr) {
    console.warn('[planner P169] Skeleton save failed, falling back to normal mode:', skErr.message);
    return null;
  }
}

/**
 * P230 (2026-05-27): block-mode + Inngest 전체 path 통합 helper.
 *
 * handlerCore.js 의 P129 500L cap 보호 — skeleton init + dispatch + response 발사를
 * 한 helper 로 wrap. handlerCore 는 `if (await tryBlockModeInngestPath(...)) return;`
 * 한 줄로 호출.
 *
 * Flow:
 *   1. shouldDispatchToInngest() false → return null (handlerCore inline 진행).
 *   2. tryInitBlockModeForInngest() 실패 → return null.
 *   3. dispatchOrInline... 실패 → { streamingPlanId, streamingPlanUrl, dispatched: false }
 *      → handlerCore 의 inline path 가 같은 planId 재사용 (skeleton merge).
 *   4. dispatch 성공 → onDispatched(인계 기록) → sendEarlyResponse → { dispatched: true } → handlerCore return.
 *
 * 반환값:
 *   - null: 본 path 미진입 (handlerCore inline 진행).
 *   - { dispatched: true, streamingPlanId, streamingPlanUrl }: dispatched + response sent (handler return).
 *   - { dispatched: false, streamingPlanId, streamingPlanUrl }: skeleton 만 저장 → handlerCore inline fallback (planId 재사용).
 *
 * @param {object} args - handlerCore scope + { adminDb, dispatchFn, sendEarlyResponse, buildDebug, isInngestEnabled, onDispatched }
 */
export async function tryBlockModeInngestPath({
  adminDb, isInngestEnabled, blockModeUsed, itinerary, uid, email, area, startDate, guestName, pax,
  language, vehicle, durationDays, body, dispatchFn, sendEarlyResponse, buildDebug, handlerStart,
  // P0 (2026-07-15): claim 예약 planId. null = 기존 randomUUID 동작.
  reservedPlanId = null,
  couponBinding = null,
  couponBindingRequired = !!body?.aiCouponCode,
  // 2026-10-23: dispatch 성공 직후·응답 전에 부른다(handlerCore = issuance.handOff). buildDebug/sendEarlyResponse 가
  //   던져도 worker 는 이미 플랜을 만들고 있다 — 인계 기록이 응답 뒤면 catch 가 쿠폰 복구·발급권 해제를 해버린다.
  onDispatched = null,
}) {
  if (!blockModeUsed || !itinerary || !isInngestEnabled) return null;
  const sk = await tryInitBlockModeForInngest({ adminDb, uid, email, area, startDate, guestName, pax, language, vehicle, durationDays, body, itinerary, reservedPlanId, couponBinding, couponBindingRequired });
  if (!sk) return null;
  // P231: sk.skeletonCtx → dispatchFn 에 전달 → worker Step 0 가 full skeleton 저장.
  const dispatched = await dispatchFn({ streamingPlanId: sk.planId, streamingPlanUrl: sk.planUrl, skeletonCtx: sk.skeletonCtx || null });
  if (dispatched) {
    if (onDispatched) onDispatched();
    sendEarlyResponse({ planId: sk.planId, planUrl: sk.planUrl, debug: buildDebug() });
    console.log('[planner P230] block-mode + Inngest dispatched. Response sent, worker handles enrichment.');
    if (handlerStart) console.log('[planner] === TOTAL:', Date.now() - handlerStart, 'ms (P230 dispatched) ===');
    return { dispatched: true, streamingPlanId: sk.planId, streamingPlanUrl: sk.planUrl, skeletonCtx: sk.skeletonCtx || null };
  }
  console.warn('[planner P230] block-mode Inngest dispatch failed — falling back to inline (skeleton kept).');
  return { dispatched: false, streamingPlanId: sk.planId, streamingPlanUrl: sk.planUrl, skeletonCtx: sk.skeletonCtx || null };
}

/**
 * P230 (2026-05-27): block-mode + Inngest 통합용 skeleton init.
 *
 * 배경: block-mode (P128/P167) 가 itinerary 를 미리 생성하면 shouldUseStreaming() 이
 *   false 를 반환 → streamingPlanId 가 null → tryDispatchOrFallback 의
 *   `if (!args.streamingPlanId) return false` 가드가 Inngest dispatch 차단 →
 *   inline routeEnrich (20s) 가 진행. block-mode 가 Inngest worker 우회.
 *
 * 본 helper 는 block-mode itinerary 를 skeleton 으로 Firestore 에 미리 저장 +
 * streamingPlanId 확보 → handlerCore 가 dispatch 진행 가능. worker 는
 * planIdOverride 로 동일 planId 의 doc 을 set merge 로 enrichment 완성.
 *
 * 차이점 (tryInitStreamingSkeleton 대비):
 *   - itinerary 가 이미 존재 → skeleton 의 days 를 block-mode 결과로 채움
 *     (사용자가 PlanDetailPage 진입 시 빈 days 가 아닌 block-mode 결과 표시).
 *   - _streaming_in_progress=true 유지 → routeEnrich 완료 전 client 가 loading
 *     인디케이터 표시 (PlanDetailPage._streaming_in_progress listener 그대로).
 *   - Inngest worker 가 _inngest_status='ready' 마킹 시 client onSnapshot 자동 갱신.
 *
 * Inngest 미설정 / dispatch 실패 시 fallback 보장:
 *   - 본 helper 호출 전에 handlerCore 가 shouldDispatchToInngest() 검사.
 *   - skeleton save 실패 시 null → handlerCore 가 기존 inline pipeline 진행.
 *
 * SAFETY-CRITICAL (CLAUDE.md J):
 *   - block-mode 자체가 이미 dietary 검증 통과 (eligible: false → legacy fallback 했음).
 *   - 본 helper 는 dietary 재검증 안 함 — 단순 Firestore write.
 *
 * @param {{ adminDb, uid: string, email: string, area: string, startDate: string,
 *           guestName: string, pax: number, language: string, vehicle: string,
 *           durationDays: number, body: object, itinerary: object }} args
 * @returns {Promise<{ planId: string, planUrl: string }|null>}
 */
export async function tryInitBlockModeForInngest({
  adminDb, uid, email, area, startDate, guestName, pax, language, vehicle, durationDays, body, itinerary,
  // P0 (2026-07-15): claim 예약 planId. null = 기존 randomUUID 동작.
  reservedPlanId = null,
  couponBinding = null,
  couponBindingRequired = !!body?.aiCouponCode,
}) {
  if (!adminDb || !itinerary) return null;
  try {
    const { priceKRW: skPriceKRW, priceUSD: skPriceUSD } = (() => {
      try { return calcPrice(vehicle, durationDays); } catch { return { priceKRW: 0, priceUSD: 0 }; }
    })();

    // P231: skeleton-in-worker 모드 — stub doc 만 저장 (full skeleton + itinerary merge 는 worker Step 0).
    // 기존 2 Firestore 호출 (~2-3s) → stub 1 호출 (~150ms) 로 단축.
    if (isSkeletonInWorkerEnabled()) {
      // P0 (2026-07-15): claim 예약 planId 우선 — planId 생성점 4곳 중 하나. 여기를 빠뜨리면
      //   P231 ON + block-mode 조합에서만 claim 이 우회돼 skeleton 과 최종 plan 이 갈라진다.
      const planId = reservedPlanId || randomUUID();
      const planUrl = `/my-plans/${planId}`;
      // P295 (2026-05-29): SAFETY-CRITICAL — uid 즉시 저장 (block-mode 도 동일 fix).
      //   Firestore Rules race window 차단 (sync path 의 stub fix 와 동일 의도).
      await guardGenerationPatch(adminDb, planId, {
        ...(couponBinding ? rootFieldsFor(couponBinding) : {}),
        planId,
        status: 'streaming',
        _streaming_in_progress: true,
        _streaming_started_at: Date.now(),
        _p231_stub: true,
        uid: uid || null, // P295 SAFETY
        guestEmail: email || null, // P295 SAFETY
      }, { kind: 'skeleton', create: true, merge: false, uid: uid || null, couponBinding, couponBindingRequired });
      console.log('[planner P231] block-mode stub doc saved (skeleton-in-worker mode):', planId);
      // skeletonCtx: worker Step 0 에서 full skeleton + itinerary merge 수행.
      const skeletonCtx = {
        couponBinding, couponBindingRequired,
        ...(couponBinding ? { forceGuestToken: couponBinding.forceGuestToken } : {}),
        uid, email, area, startDate, guestName, pax, language,
        vehicle, priceKRW: skPriceKRW, priceUSD: skPriceUSD, body,
        blockModeItinerary: itinerary, // block-mode 결과 — worker 가 merge
      };
      return { planId, planUrl, skeletonCtx };
    }

    // 기존 동작: savePlanSkeleton 의 기본 itinerary (empty days) 대신 block-mode 결과를 직접 set.
    // savePlanSkeleton 은 _streaming_in_progress=true 와 planId 생성을 담당. 이후 별 doc.set merge
    // 로 block-mode itinerary 를 덮어쓰면 동일 planId 의 days 가 block-mode 결과로 채워짐.
    const sk = await savePlanSkeleton(adminDb, {
      uid, email, area, startDate, guestName, pax, language,
      vehicle, priceKRW: skPriceKRW, priceUSD: skPriceUSD, body,
      couponBinding, couponBindingRequired,
      ...(couponBinding ? { forceGuestToken: couponBinding.forceGuestToken } : {}),
      planIdOverride: reservedPlanId,  // P0: claim 예약 planId (null = 기존 randomUUID)
    });
    // 🔴 2026-08-24 (planner-trust): 예전엔 여기서 block-mode raw itinerary(days 포함)를
    //   그대로 public Firestore doc 에 merge 했다 — routeEnrich/backfill/추천/식이/중복
    //   종단 게이트(applyRecommendedRestaurants 내부, Step 3)가 돌기 *전*에 손님 브라우저의
    //   onSnapshot 이 미검증 stop 을 볼 수 있었다. 게이트 통과 전엔 days 는 항상 빈 배열 —
    //   실제 block-mode 결과는 skeletonCtx.blockModeItinerary (event.data, 내부 전용)로만 흐른다.
    try {
      await guardGenerationPatch(adminDb, sk.planId, {
        itinerary: { tour_title: null, days: [], _streaming_skeleton: true },
        _block_mode_used: true,
      }, { kind: 'block', merge: true, uid: uid || null, couponBinding, couponBindingRequired });
    } catch (mergeErr) {
      // skeleton 은 저장됐으나 이 merge 실패 — non-fatal (worker 완료 시 채워짐).
      console.warn('[planner P230] block-mode stub merge failed (non-fatal):', mergeErr.message);
    }
    console.log('[planner P230] block-mode skeleton saved for Inngest:', sk.planId);
    return { planId: sk.planId, planUrl: sk.planUrl };
  } catch (skErr) {
    console.warn('[planner P230] block-mode skeleton save failed, falling back to inline pipeline:', skErr.message);
    return null;
  }
}

/**
 * P169 (2026-05-23): streaming early response 전송.
 * Gemini 완료 직후, background pipeline 이 계속 실행되는 동안 클라이언트에 planId 전달.
 *
 * P186 (2026-05-25): admin-bypass 한정 `_debug` payload 동봉. streaming 모드에서
 * 비-streaming 분기 (handlerCore.js:407-415) 가 SKIP 되어 measure script 가 model /
 * plannerMode / abReason 식별 불가했던 P177 회귀 해소. 일반 user `debug=undefined` →
 * spread 시 미포함 (정보 leak 차단 유지).
 *
 * @param {{ res, CORS: object, planId: string, planUrl: string, debug?: object }} args
 */
export function sendStreamingEarlyResponse({ res, CORS, planId, planUrl, debug }) {
  res.writeHead(200, { ...CORS, 'Content-Type': 'application/json' });
  res.end(JSON.stringify({
    ok: true,
    data: {
      planId,
      planUrl,
      status: 'streaming',
      firestoreSaved: false,
      emailSent: false,
      ...(debug ? { _debug: debug } : {}),
    },
  }));
  console.log('[planner P169] Early streaming response sent. Continuing background pipeline...');
}
