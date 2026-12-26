/**
 * Inngest worker — P220 (2026-05-26).
 *
 * Event: `plan/ai.complete` (handlerCore.js 에서 Gemini + DB match 완료 직후 발행)
 *
 * 흐름 (각 step 별도 retry + Inngest 자체 timeout):
 *   0. skeleton-write     — P231 (2026-05-27): PLANNER_SKELETON_IN_WORKER=true 시만 실행.
 *                           HTTP handler 가 저장한 stub doc 을 full skeleton 으로 업그레이드.
 *                           skeletonCtx 없으면 (ENV off) skip. 실패해도 non-fatal.
 *   1. routeEnrich        — Naver Geocoding + ODsay Transit + lodging bookend
 *   2. backfillsAndTmoney — end_time / day.lodging / cross-city / T-money
 *   3. recommendedFood    — DB 기반 maxlocal-rating 식당 추천 (Gemini 미경유)
 *   4. computePricing     — KRW + USD
 *   5. persistPlan        — Firestore set merge + Loyalty (gRPC retry 가능)
 *   6. updateStatus       — _inngest_status='ready' Firestore mark + non-blocking notifications
 *
 * SAFETY-CRITICAL (CLAUDE.md J): 본 worker 는 dietary validation 을 다시 안 한다.
 *   - handlerCore.js 의 runGeminiPipeline 이 이미 validateResponse + halal/vegan
 *     critical violation throw 수행.
 *   - worker 는 enrich + persist 만. payload 의 dietary 는 persistPlan 의 doc 저장용만.
 *
 * Retry policy:
 *   - 각 step.run() 자체 3회 retry (Inngest 기본). step.run id 별 idempotency.
 *   - persistPlan 의 gRPC DEADLINE_EXCEEDED → Inngest retry 가 5min 후 재시도 → 결국 성공.
 *   - routeEnrich 의 27분 hang → Promise.race(180s cap) 유지 (P203 cap 그대로 import).
 *
 * 환각 차단 (운영자 의무 grep 검증 필수):
 *   - import path 는 모두 ../../_ai_core/* (worktree root 기준).
 *   - postResponsePipeline.js export 함수명: runRouteEnrichment / applyBackfillsAndTmoney /
 *     applyRecommendedRestaurants / computePricing / savePlan.
 *
 * Vercel 환경:
 *   - 본 함수는 api/inngest.js 의 serve() 로 expose. Vercel function timeout = 300s
 *     기본 + Fluid Compute = 800s (handlerCore P165 패턴 동일).
 *   - 단, Inngest 는 각 step.run() 을 별도 invocation 으로 호출 → 누적 시간 무관.
 *     1 step 당 300s 이내면 OK (routeEnrich 180s cap 으로 안전).
 */
import { randomUUID } from 'crypto'; // FEATURE_GUEST_ANON_AUTH: 게스트 익명 skeleton accessToken 발급용
import { NonRetriableError } from 'inngest';
import { inngest } from '../client.js';
import { restoreAiPlanCoupon } from '../../_ai_core/paymentGate.js'; // PR2 r3-11: 저장 전 결정론 실패 시 무료 쿠폰 복구
import { initAdminDb } from '../../_ai_core/firestoreAdmin.js';
import { failureDetailsOf, failureCodeOf, tripTimesFrom } from '../../_ai_core/finalItineraryGate.js';
import { resolveTourEndTime } from '../../_ai_core/constants.js';
import { mealWindowsFromCtx } from '../../_ai_core/responseValidator.js'; // 2026-10-26 (첫날 도착 PR1): 1일 끼니 창
import {
  runRouteEnrichment,
  applyBackfillsAndTmoney,
  applyRecommendedRestaurants,
  computePricing,
  savePlan,
  arrivalRestDayFromCtx,
} from '../../_ai_core/postResponsePipeline.js';
import { triggerPass3BackgroundIfPending } from '../../_ai_core/backgroundPipelines.js';
import { guestTextOfBody } from '../../_shared/guest-food-care.js';
import { keepCheckedFoodText, applyRevisitNotes } from '../../_ai_core/revisitPolicy.js';
import { tripTitleForGuest } from '../../_shared/diet-dishes.js';
import { savePlanSkeleton } from '../../_ai_core/planPersister.js'; // P231: stub → full skeleton 업그레이드
import { rootFieldsFor } from '../../_shared/ai-coupon-persistence.js';
import { guardGenerationPatch } from '../../_shared/plan-persistence-guard.js';
import { isAdminBypassOrderId } from '../../_shared/admin-bypass-detector.js';
import { initialRevisionCredits } from '../../_shared/revision-credits.js'; // 재생성 결과 = 0회
import { releasePlanIssuance } from '../../_shared/plan-issuance.js'; // P0: onFailure 시 발급권 해제
import { VEHICLE_LABELS } from '../../_ai_core/vehicleAndPrice.js';
import { sendNotificationEmail, recordLeadToSheets } from '../../_ai_core/emailNotifier.js';
import { throttledTelegramAlert } from '../../_shared/telegram-throttle.js';
import { escapeTelegram } from '../../_shared/escape.js';

const adminDb = initAdminDb();

/**
 * PR2 r3-11: 입력만으로 정해지는 실패(허용 사유 코드 — 동선 422·종단 끼니/식이 게이트)는 재시도해도 같다(구간당 ODsay/TMAP ×4 낭비)
 *   → NonRetriableError 로 바로 onFailure. cause 는 평범한 {code, details} — 실제 SDK 직렬화 왕복 뒤 StepError.cause.code 로
 *   남는 모양(오류 객체를 cause 로 넣으면 code 가 한 단계 더 깊이 묻힌다). 그 밖의 오류는 그대로(기존 재시도).
 */
export async function failFastOnPlanCode(fn) {
  try {
    return await fn();
  } catch (err) {
    const code = failureCodeOf(err);
    if (!code) throw err;
    const details = err.details || (err.cause && typeof err.cause === 'object' ? err.cause.details : undefined);
    throw new NonRetriableError(err.message, { cause: { code, details } });
  }
}

/**
 * Worker: routeEnrich → backfill+T-money → recommended_restaurants → persist.
 *
 * Event payload shape (handlerCore.js publishPlanAiComplete() 가 생성):
 *   {
 *     planId,                       // streaming skeleton planId (있으면) 또는 randomUUID
 *     itinerary,                    // Gemini + dbMatcher + 검증 완료 결과
 *     ctx: {
 *       // RouteAgent input
 *       body, hotel_address, arrival_airport, departure_airport, pax,   (apiKey 없음 — 2026-12-03, LLM 키는 env)
 *       recommendedZone, recommendedZoneAddress, hotelAddressFromBody,
 *       hotelByCity,
 *       // recommended_restaurants input
 *       area, dietPrefs, regions,
 *       // pricing input
 *       vehicle, durationDays,
 *       // persistPlan input
 *       uid, guestName, styles, duration, startDate, email,
 *       specialRequest, mobility, language,
 *       plannerMode, abReason, abBucket, blocksUsed,
 *       streamingPlanId,            // P169 skeleton 재사용
 *       // Pass3 background trigger input
 *       isAdminBypass, identifierForBucketing,
 *       // P231: skeleton-in-worker — HTTP handler 가 stub doc 만 저장 후 full skeleton 파라미터 전달.
 *       //   skeletonCtx 있으면 Step 0 에서 savePlanSkeleton 호출 (stub → full skeleton 업그레이드).
 *       //   skeletonCtx 없으면 (ENV off, 기존 동작) Step 0 skip.
 *       skeletonCtx?,               // { uid, email, area, startDate, guestName, pax, language, vehicle, priceKRW, priceUSD, body, blockModeItinerary? }
 *     },
 *   }
 */
export const processPlanAfterAI = inngest.createFunction(
  {
    id: 'process-plan-after-ai',
    name: 'Plan post-AI pipeline (routeEnrich + persist)',
    // P221 (2026-05-26): Inngest v4 createFunction 시그니처 — triggers 를
    // 첫 인자 안에 포함. v3 의 3-arg form (config, trigger, handler) 은 v4 에서
    // throw "expected a handler function as the second argument".
    triggers: [{ event: 'plan/ai.complete' }],
    // P220: 운영자 후속 액션 — Inngest 대시보드에서 동시 실행 제한 설정 가능.
    //   기본은 무제한. Vercel 동시 function invocation 한도 (Pro: 1000) 고려.
    // P307 (2026-05-30, audit B8): worker 모든 step retry 소진 후 최종 실패 시
    // Inngest 가 onFailure 호출. status='error' + _streaming_in_progress=false 즉시
    // 마킹 → 사용자 stuck 노출 단축 (P292 30분 sweep net 보완).
    // SAFETY (CLAUDE.md J): dietary validation 무관 — Firestore status mark 만.
    onFailure: async ({ event, error }) => {
      const planId = event?.data?.event?.data?.planId || event?.data?.planId;
      if (!planId) {
        console.warn('[P307] onFailure: planId 없음 — skip');
        return;
      }
      try {
        const closeout = await guardGenerationPatch(adminDb, planId,
          {
            status: 'error',
            _streaming_in_progress: false,
            _streaming_error: 'inngest_worker_failure_p307',
            _streaming_error_message: (error?.message || 'unknown').slice(0, 500),
            // PR2 r2: 손님 화면이 사유별 안내(ROUTE_DAY_INFEASIBLE·DIETARY_MEAL_COVERAGE_FAILED)를 고르게 — Inngest 는 code 를 보존한다.
            //   r3: StepError 는 최상위 code 를 복사하지 않는다 → cause.code 까지 보고 허용 목록(failureCodeOf)만 저장.
            ...(failureCodeOf(error) ? { _streaming_error_code: failureCodeOf(error) } : {}),
            // 2026-10-24: 구조화 상세(종단 끼니 실패의 날짜·끼니·사유 등)가 직렬화돼 넘어오면 같이 남긴다.
            ...(failureDetailsOf(error) ? { _streaming_error_details: failureDetailsOf(error) } : {}),
            _failed_at: new Date().toISOString(),
          },
          { kind: 'failure', merge: true, issuanceClaim: event?.data?.event?.data?.ctx?.issuanceClaim || null },
        );
        console.warn('[P307] onFailure status write:', planId, closeout.reason || 'written');
      } catch (markErr) {
        console.error(`[P307] onFailure mark failed (P292 cron sweep 가 30분 후 정리): ${markErr.message}`);
      }

      // 🔴 P0 원자 발급 (2026-07-15): worker 가 retry 를 다 쓰고 최종 실패했다 → 발급권을 되돌려
      //   사용자가 같은 결제로 재시도할 수 있게 한다. 안 풀면 lease 만료(15분)까지 409 로 잠긴다.
      //
      //   원본 이벤트는 inngest/function.failed 의 event.data.event 에 통째로 중첩된다
      //   (planId 를 꺼낼 때 이미 쓰는 그 경로).
      //
      //   ⚠️ 오래된 worker 의 onFailure 가 새 attempt 의 claim 을 지우면 안 된다 →
      //     releasePlanIssuance 가 **status===ISSUING + attemptId 일치**일 때만 삭제하므로
      //     구조적으로 안전하다. takeover 됐거나(attemptId 불일치) 이미 COMMITTING/ISSUED 면
      //     (= plans 가 저장됐을 수 있음) 건드리지 않고 reconcile 대상으로 남긴다.
      const failedClaim = event?.data?.event?.data?.ctx?.issuanceClaim;
      if (failedClaim && failedClaim.orderId && failedClaim.attemptId) {
        try {
          const rel = await releasePlanIssuance(adminDb, failedClaim);
          if (rel.released) {
            console.warn(`[P307] onFailure: 발급권 해제 — 같은 결제로 재시도 가능 (order=${String(failedClaim.orderId).slice(0, 6)}...)`);
          } else {
            // 해제 못 함 = 정상일 수 있다(COMMITTING = plan 저장됨 / 남이 takeover). fail-open 금지.
            console.warn(`[P307] onFailure: 발급권 해제 안 됨(잠금 유지): ${rel.code || ''} ${rel.detail || ''}`);
          }
        } catch (relErr) {
          console.error(`[P307] onFailure: 발급권 해제 실패 — lease 만료까지 잠김: ${relErr.message}`);
        }
      }
      // PR2 r3-11: 무료 AI 쿠폰 복구 — 허용 사유 코드(동선 422·종단 게이트) 실패만. 이 코드들은 persistPlan 전
      //   step(routeEnrich·recommendedRestaurants)에서만 던져져 플랜이 저장되지 않았다 → 손님 안내("다시 만들어 주세요")대로 재시도 가능.
      //   코드 없는 일반 실패는 저장 뒤 step 일 수 있어(정당 소비) 건드리지 않는다. restoreAiPlanCoupon 은 오류를 삼킨다.
      const failedCoupon = event?.data?.event?.data?.ctx?.consumedCoupon;
      if (failedCoupon && failedCoupon.uid && failedCoupon.code && failureCodeOf(error)) {
        await restoreAiPlanCoupon(adminDb, failedCoupon.uid, failedCoupon.code, failedCoupon.consumptionId, failedCoupon.binding || null); // r4: 같은 소비만(재실행 멱등)
      }
      // 운영자 escalation — sweep 30분 net 보다 빠르게 manual 환불 안내 시작 가능.
      try {
        await throttledTelegramAlert({
          key: `inngest-worker-fail:${planId}`,
          channel: 'admin',
          severity: 'high',
          message: `🔴 <b>Inngest worker 최종 실패 (P307 onFailure)</b>\n\nplanId=<code>${escapeTelegram(String(planId).slice(0, 8))}</code>\nerror=${escapeTelegram((error?.message || 'unknown').slice(0, 200))}\n\n→ 운영자 manual: 사용자 결제 후 plan 안 받음 → 환불 안내 + 원인 분석 (Vercel logs / Inngest run).`,
        });
      } catch (alertErr) {
        console.warn(`[P307] onFailure alert failed: ${alertErr.message}`);
      }
    },
  },
  async ({ event, step, logger }) => {
    const { planId: eventPlanId, itinerary, ctx } = event.data;
    const startMs = Date.now();
    logger.info(`[P220] worker start: planId=${eventPlanId || '(new)'}, days=${(itinerary?.days || []).length}`);

    // ── Step 0 (P231): skeleton-write — stub doc → full skeleton 업그레이드 ────
    // HTTP handler 가 PLANNER_SKELETON_IN_WORKER=true 시 stub doc 만 저장하고 full skeleton
    // 파라미터를 ctx.skeletonCtx 로 전달. 본 step 이 savePlanSkeleton 으로 full skeleton 을
    // set merge 해서 stub 을 교체 → PlanDetailPage 가 tour_title / days 등 즉시 표시 가능.
    //
    // skeletonCtx 없으면 (ENV off = 기존 동작) step 전체 skip (step ID 'skeleton-write' 신규
    // → 기존 replay 에서 memoized 값 없음 = 신규 실행). ENV off 시 ctx.skeletonCtx = undefined.
    //
    // SAFETY (CLAUDE.md J): dietary 흐름 무관 — 단순 Firestore meta write.
    // 역할: "접수증 → 풀 인수인계 문서 교체" (stub 이 접수증, full skeleton 이 인수인계 문서).
    if (ctx.skeletonCtx) {
      await step.run('skeleton-write', async () => {
        const planIdForSkeleton = ctx.streamingPlanId || eventPlanId;
        if (!planIdForSkeleton) {
          logger.warn('[P231] skeleton-write: planId 없음, skip');
          return null;
        }
        try {
          // savePlanSkeleton 은 새 planId 를 생성하므로 직접 호출 불가.
          // 대신 skeletonCtx 의 파라미터로 full skeleton doc 을 merge 구성.
          const { uid, email, area, startDate, guestName, pax, language,
                  vehicle, priceKRW, priceUSD, body: skBody, blockModeItinerary,
                  forceGuestToken } = ctx.skeletonCtx;
          // FEATURE_GUEST_ANON_AUTH: 게스트 익명 소유자 uid 면 stub→full skeleton 교체 시점에
          //   accessToken 발급 (streaming window 동안 게스트 공유 접근). forceGuestToken 이 truthy
          //   (= 플래그 ON + 익명 uid) 일 때만 accessToken 키 추가 → 아래 spread 로 조건부 포함.
          //   플래그 OFF (forceGuestToken falsy) 시 fullDoc 에 accessToken 키 자체가 없음 = 기존 동작
          //   byte-identical (이전엔 accessToken 미설정, persistPlan 이 최종 set). nullish 금지, OR 사용.
          const fullDoc = {
            ...(ctx.consumedCoupon?.binding ? rootFieldsFor(ctx.consumedCoupon.binding) : {}),
            planId: planIdForSkeleton,
            status: 'streaming',
            _streaming_in_progress: true,
            _streaming_started_at: ctx.skeletonCtx._streaming_started_at || Date.now(),
            isPublic: false,
            createdAt: new Date().toISOString(),
            createdAtMs: Date.now(),
            uid: uid || null,
            isAdminBypass: isAdminBypassOrderId(ctx.body?.paypalOrderId), // 2026-11-23: 재생성 막기용, 완성 문서와 같은 식
            ...(forceGuestToken ? { accessToken: randomUUID() } : {}),
            guestEmail: email || null,
            input: {
              guestName: guestName || 'Guest',
              pax: pax || 2,
              styles: Array.isArray(skBody?.styles) ? skBody.styles : [],
              area: area || null,
              startDate: startDate || null,
              language: language || 'en',
              vehicle: vehicle || null,
              regions: Array.isArray(skBody?.regions) && skBody.regions.length > 0 ? skBody.regions : (area ? [area] : []),
            },
            pricing: { vehicle, priceKRW: priceKRW || 0, priceUSD: priceUSD || 0 },
            revisionCredits: initialRevisionCredits(ctx.body || skBody),
            revisionCount: 0,
            // 🔴 2026-08-24 (planner-trust): block-mode raw itinerary(days 포함)를 여기서
            //   public doc 에 먼저 쓰면 Step 1(routeEnrich)~Step 3(recommendedRestaurants —
            //   종단 dietary/duplicate 게이트가 실제로 도는 곳)이 끝나기 전에 손님의
            //   onSnapshot 이 미검증 stop 을 볼 수 있다. 게이트를 통과한 결과는 Step 5
            //   persistPlan 이 쓴다 — 그 전까진 항상 빈 days. blockModeItinerary 는
            //   ctx.skeletonCtx 를 통해 이 step 안에서만 참조 가능(내부 전용), public doc 엔 안 나간다.
            itinerary: { tour_title: null, days: [], _streaming_skeleton: true },
            ...(blockModeItinerary ? { _block_mode_used: true } : {}),
            _p231_stub: false, // stub 교체 완료 표시
          };
          await guardGenerationPatch(adminDb, planIdForSkeleton, fullDoc, { kind: 'skeleton', create: true, merge: true, uid: uid || null, couponBinding: ctx.consumedCoupon?.binding || null, couponBindingRequired: typeof ctx.couponBindingRequired === 'boolean' ? ctx.couponBindingRequired : !!ctx.body?.aiCouponCode });
          logger.info(`[P231] skeleton-write done: planId=${planIdForSkeleton}`);
          return { planId: planIdForSkeleton };
        } catch (skErr) {
          // full skeleton 저장 실패 — stub doc 은 살아있으므로 client 404 안 남.
          // routeEnrich + persistPlan 은 계속 진행 (non-fatal).
          logger.warn(`[P231] skeleton-write failed (non-fatal): ${skErr.message}`);
          throttledTelegramAlert({
            key: `p231-skeleton-write-fail:${planIdForSkeleton}`,
            channel: 'admin',
            severity: 'low',
            message: `P231 skeleton-write step 실패 (non-fatal). planId=${escapeTelegram(planIdForSkeleton)}, err=${escapeTelegram(skErr.message)}. stub doc 유지 → persistPlan 이 set merge 로 완성.`,
          }).catch(() => {});
          return null;
        }
      });
    }

    // ── Step 1: routeEnrich (180s wall-clock cap 유지) ────────────────────────
    // runRouteEnrichment 가 in-place mutation 이라 step.run 의 반환값은 사용 X.
    // 단, Inngest 가 step output 으로 itinerary 를 serialize 해서 다음 step 으로 넘김.
    // → 명시적 return 으로 mutation 결과 전파.
    const itinAfterRoute = await step.run('routeEnrich', () => failFastOnPlanCode(async () => {
      await runRouteEnrichment(itinerary, {
        body: ctx.body,
        language: ctx.language,
        hotel_address: ctx.hotel_address,
        arrival_airport: ctx.arrival_airport,
        departure_airport: ctx.departure_airport,
        pax: ctx.pax,
        recommendedZone: ctx.recommendedZone,
        recommendedZoneAddress: ctx.recommendedZoneAddress,
        hotelAddressFromBody: ctx.hotelAddressFromBody,
        // P256 (2026-05-28): zone_id pass-through — Inngest worker layer 4 fix.
        //   P253 가 sync path 만 fix 했고 block_mode plan 은 Inngest 경유 → cache 0% 유지.
        //   ctx.zone_id 는 inngestDispatch.buildPlanAiCompletePayload 가 blocksUsed[0] 로 채움.
        //   다도시는 RouteAgent dayPlan.source_block_id per-day fallback 으로 보완.
        zone_id: ctx.zone_id || null,
        // 2026-12-07: legacy 여러 날 출국 컷을 길찾기 전에(sync handlerCore 와 같은 판정). 🔴 payload 에 blockModeUsed 는 없다 —
        //   dispatchOrInlineForHandlerCore 가 plannerMode 로만 넘긴다(아래 Step 3 와 같은 식). 출발 시각은 body 에서 읽는다.
        blockMode: ctx.plannerMode === 'block_mode',
        // 2026-10-24 재방문 정책 R2: 동선 계산 전 반복 식당 정규화 입력(sync handlerCore 와 같은 값).
        dietPrefs: ctx.dietPrefs,
        avoidStopNames: ctx.avoidStopNames,
      });
      return itinerary;
    }));

    // 2026-10-26 운영자 승인: 도착 휴식일 여부 — 요청 입력으로 한 번 계산(1일 여행 제외 포함, sync handlerCore 와 같은 식).
    //   안내·종단 게이트·pass3·저장이 이 한 값을 쓴다(순수 계산 — step 재실행에도 같은 값).
    const arrivalRestDay = arrivalRestDayFromCtx(ctx);
    // 2026-10-26 (첫날 도착 PR1): 1일 여행 끼니 창 — 전달 데이터는 그대로, worker 가 같은 순수 함수로 다시 계산(결과 동일).
    const mealWindows = mealWindowsFromCtx(ctx);

    // ── Step 2: backfills + T-money ──────────────────────────────────────────
    // P290 (2026-05-29): selfHealLodgingBookend personalize 위해 ctx 확장.
    //   Inngest worker path 도 sync path 와 동일 ctx 전달 (block_mode plan 의
    //   주요 처리 경로 — day.lodging 없는 zone_courses JSON 의 lodging anchor 보강).
    const itinAfterBackfill = await step.run('backfillsAndTmoney', () => {
      applyBackfillsAndTmoney(itinAfterRoute, {
        hotelByCity: ctx.hotelByCity,
        body: ctx.body,
        hotel_address: ctx.hotel_address,
        hotelAddressFromBody: ctx.hotelAddressFromBody,
        recommendedZone: ctx.recommendedZone,
        // P-launch (2026-05-31): worker path 도 tip 언어 + block_mode bookend suppress 전달.
        language: ctx.language,
        blockMode: ctx.blockModeUsed,
        // #1227 후속 (2026-08-04): 출국일 항공 컷. legacy 스트리밍 플랜은 이 worker 로 온다
        //   (handlerCore 도 worker 를 못 쓸 때 같은 함수를 직접 부른다 — 두 길 모두 같은 입력).
        //   ⚠️ 바로 위 blockMode: ctx.blockModeUsed 는 payload 에 그 값이 없어 늘 undefined(기존, 다음 묶음 — 고치면 blockMode 결과가 바뀐다).
        //   departure_airport 는 shaped 값 — requestShaper 가 미입력 시 arrival_airport
        //   로 폴백해 둔 것이라 raw body 를 쓰면 컷이 조용히 skip 된다.
        //   departureTime 은 ctx 에 없어 postResponsePipeline 이 body 에서 같은 방식
        //   (camel → snake, slice(0,5)) 으로 읽는다.
        departure_airport: ctx.departure_airport,
        arrival_airport: ctx.arrival_airport, // 2026-10-26: 도착 휴식일 안내(applyArrivalRestNote) — shaped 공항
        arrivalRestDay,
      });
      return itinAfterRoute;
    });

    // ── Step 3: recommended_restaurants ──────────────────────────────────────
    const foodIndexForQuality = await step.run('recommendedRestaurants', () => failFastOnPlanCode(async () => {
      // 2026-08-24: language/styles/blockModeUsed 전달 — 이 helper 끝의 종단 식이/중복 게이트 입력.
      //   게이트가 실패하면 이 step 이 throw → persistPlan 미실행 (위반본 저장 금지, fail-closed).
      // planner-intent-v1: avoidStopNames/blockModeUsed 도 전달해야 한다 — 없으면 이 worker
      //   경로에서 recommended_restaurants 가 avoid 필터를 안 받고, 끝의 assertNoAvoidedStopsRemain
      //   안전망이 blockModeUsed 를 몰라 stage 라벨을 잘못 찍는다 (sync 경로 handlerCore 와 동형이어야 함).
      //   blockModeUsed 누락 시 sync path(handlerCore.js)와 달리 block_mode dietary warning 이
      //   조용히 skip 된다 — ctx.plannerMode 는 dispatchOrInlineForHandlerCore 가 이미
      //   blockModeUsed ? 'block_mode' : PLANNER_MODE 로 정규화해 둔 값이라 여기서 다시 유도한다.
      return applyRecommendedRestaurants(itinAfterBackfill, {
        area: ctx.area,
        dietPrefs: ctx.dietPrefs,
        regions: ctx.regions,
        language: ctx.language,
        styles: ctx.styles,
        avoidStopNames: Array.isArray(ctx.avoidStopNames) ? ctx.avoidStopNames : [],
        blockModeUsed: ctx.plannerMode === 'block_mode',
        body: ctx.body, // 2026-10-24: 종단 게이트 필수 끼니 판정의 출국·도착 시각(departureTime 은 ctx 에 없어 body 에서)
        arrival_airport: ctx.arrival_airport, // 2026-10-26: 도착 휴식일 판정 — shaped 공항(sync 경로와 같은 값)
        // PR3 결정 ③ r8: shaped 출국 공항(생성기와 같은 값) — raw body 는 비어 있으면 출국 도시로 추론한 공항과 달라 면제 재판정이 틀린다.
        departure_airport: ctx.departure_airport,
        arrivalRestDay,
        mealWindows, // 2026-10-26 (첫날 도착 PR1): 1일 끼니 창(sync 경로와 같은 값)
      });
    }));

    // ── Step 4: pricing ──────────────────────────────────────────────────────
    const { priceKRW, priceUSD } = await step.run('computePricing', () => {
      return computePricing(ctx.vehicle, ctx.durationDays);
    });

    // ── Step 5: persistPlan (Firestore — gRPC retry 가능) ────────────────────
    // P181 alert "Plan save failed (4)" = DEADLINE_EXCEEDED 가 본 step 에서 발생.
    // Inngest retry 정책으로 5분 후 재시도 → 거의 항상 성공.
    const { planId, planUrl } = await step.run('persistPlan', async () => {
      // 이 step 만 다시 돌면 앞 step 이 고친 값이 없을 수 있다 → 식이 손님의 식당 글을 한 번 더 정리한다(여러 번 해도 같다).
      keepCheckedFoodText(itinAfterBackfill, { foodIndex: foodIndexForQuality, dietary: ctx.dietPrefs, language: ctx.language });
      applyRevisitNotes(itinAfterBackfill, { language: ctx.language });
      return savePlan(adminDb, {
        body: ctx.body,
        itinerary: itinAfterBackfill,
        uid: ctx.uid,
        verifiedHistoryUid: ctx.verifiedHistoryUid,
        vehicle: ctx.vehicle,
        priceKRW,
        priceUSD,
        guestName: ctx.guestName,
        pax: ctx.pax,
        styles: ctx.styles,
        area: ctx.area,
        duration: ctx.duration,
        startDate: ctx.startDate,
        email: ctx.email,
        specialRequest: ctx.specialRequest,
        arrival_airport: ctx.arrival_airport,
        departure_airport: ctx.departure_airport,
        hotel_address: ctx.hotel_address,
        mobility: ctx.mobility,
        language: ctx.language,
        dietary: ctx.dietPrefs,
        foodIndex: foodIndexForQuality,
        plannerIntent: ctx.plannerIntent || null,
        // 2026-10-26: input.arrival_rest_day / arrival_city 저장(sync 경로와 같은 판정 — 수정 API 가 저장 플래그 우선).
        arrivalRestDay,
        arrivalCity: String(ctx.body?.arrival_city || ctx.body?.arrivalCity || '').trim().toLowerCase() || null,
        plannerMode: ctx.plannerMode,
        abReason: ctx.abReason,
        abBucket: ctx.abBucket,
        blocksUsed: ctx.blocksUsed,
        // FEATURE_GUEST_ANON_AUTH: 게스트 익명 소유자 uid 면 accessToken 발급. ctx.forceGuestToken
        //   = inngestDispatch.buildPlanAiCompletePayload 가 채움. undefined (플래그 OFF) → persistPlan
        //   기본 false → 기존 (uid ? null : random) byte-identical.
        forceGuestToken: !!ctx.forceGuestToken,
        ...(ctx.streamingPlanId ? { planIdOverride: ctx.streamingPlanId } : (eventPlanId ? { planIdOverride: eventPlanId } : {})),
        // P266 (2026-05-28): P195 cache instrumentation persistence — worker savePlan explicit pass-through.
        //   ctx.cacheMetadata = inngestDispatch.buildPlanAiCompletePayload 가 itinerary._cache_metadata 에서 추출.
        //   fallback: itinAfterBackfill._cache_metadata (step output store reconstruction 통과한 경우)
        //   둘 다 없으면 null → persistPlan silent skip (block_mode / non-Gemini).
        cacheMetadata: ctx.cacheMetadata || itinAfterBackfill?._cache_metadata || null,
        // 🔴 P0 원자 발급 (2026-07-15): dispatch 시 handler 가 넘긴 발급권.
        //   persistPlan 이 plans 저장 직전 beginPlanCommit 으로 fencing 하고 저장 후 finalize 로 확정한다.
        //   step retry 는 event.data 를 그대로 재수화하므로 **같은 attemptId/planId** 가 유지된다
        //   (event.data 는 불변). 따라서 재시도해도 같은 발급권으로 같은 plan 문서에 쓴다.
        //   claim 이 예약한 planId 가 planIdOverride 보다 우선한다(persistPlan 이 대조·강제).
        couponBinding: ctx.consumedCoupon?.binding || null,
        couponBindingRequired: typeof ctx.couponBindingRequired === 'boolean' ? ctx.couponBindingRequired : !!ctx.body?.aiCouponCode,
        issuanceClaim: ctx.issuanceClaim || null,
      });
    });

    // ── Step 6: Pass3 background + notifications (non-blocking, fire-and-forget) ─
    // 본 step 은 retry 무의미 (e-mail 발송 / push 등은 외부 시스템 idempotency 없음).
    // step.run 안에 가두지 말고 직접 호출 (1회 시도).
    triggerPass3BackgroundIfPending({
      adminDb,
      planId,
      language: ctx.language,
      itinerary: itinAfterBackfill,
      isAdminBypass: !!ctx.isAdminBypass,
      identifierForBucketing: ctx.identifierForBucketing,
      // 2026-08-24: dietary/styles 누락이면 Pass3 background 의 종단 게이트(runFinalItineraryValidation)
      //   가 dietary=undefined 로 돌아 halal/vegan coverage 위반을 못 잡는다 — handlerCore.js 의
      //   sync 호출(dietary: dietaryAll, styles)과 동일하게 맞춘다.
      dietary: ctx.dietPrefs,
      styles: ctx.styles,
      // 2026-10-24: 종단 게이트 필수 끼니 판정(sync 경로와 동형). 2026-10-26: 도착 휴식일 입력(shaped 공항·도시) 보강.
      tripTimes: tripTimesFrom({
        departureTime: ctx.body?.departureTime || ctx.body?.departure_time,
        arrivalTime: ctx.body?.arrivalTime || ctx.body?.arrival_time,
        arrivalAirport: ctx.arrival_airport || ctx.body?.arrival_airport || ctx.body?.arrivalAirport,
        departureAirport: ctx.departure_airport || ctx.body?.departure_airport || ctx.body?.departureAirport,
        area: ctx.area || ctx.body?.area,
        regions: ctx.regions,
        tourEndTime: resolveTourEndTime(ctx.body || {}), // 2026-10-26: 종료 시각 SSOT(camel 우선 + snake)
        arrival_rest_day: arrivalRestDayFromCtx(ctx), // 2026-10-26: 휴식일 = 요청 입력 기준(sync 게이트와 같은 식)
        meal_windows: mealWindows, // 2026-10-26 (첫날 도착 PR1): 1일 끼니 창
      }),
      avoidStopNames: Array.isArray(ctx.avoidStopNames) ? ctx.avoidStopNames : [], // 2026-10-24 재방문 정책: 같은 적격 집합
      guestText: guestTextOfBody(ctx.body), // 2026-12-26: 글로 적은 알레르기도 같은 적격 집합
    });

    // step 안에서 고친 제목은 다시 돌 때 사라질 수 있다 → 메일과 알림에 쓰는 제목은 여기서 한 번 더 거른다.
    const guestTitle = tripTitleForGuest({ input: { dietaryRestrictions: ctx.dietPrefs }, itinerary: itinAfterBackfill }, ctx.language);
    if (ctx.email) {
      sendNotificationEmail({
        email: ctx.email,
        guestName: ctx.guestName,
        tourTitle: guestTitle || `${ctx.guestName}'s Korea Itinerary`,
        planId,
        planUrl,
        orderId: ctx.body?.paypalOrderId,
        isAdminBypass: ctx.isAdminBypass,
        db: adminDb,
        uid: ctx.uid,
        paidOrderId: ctx.issuanceClaim?.orderId, // 발급권 = 이 플랜을 산 결제. 쿠폰·수정 요청에는 없다.
      }).catch((e) => logger.warn(`[P220] email error: ${e.message}`));

      recordLeadToSheets({
        email: ctx.email,
        guestName: ctx.guestName,
        area: ctx.area,
        styles: ctx.styles,
        pax: ctx.pax,
        planId,
      }).catch((e) => logger.warn(`[P220] sheets error: ${e.message}`));
    }

    // Telegram + Web Push (handlerCore.js L446-449 와 동일 패턴)
    import('../../_plan-ready-push.js').then(({ sendPlanCreatedTelegram, sendPlanReadyPush }) => {
      sendPlanCreatedTelegram({
        guestName: ctx.guestName,
        email: ctx.email,
        area: ctx.area,
        durationDays: ctx.durationDays,
        pax: ctx.pax,
        planId,
        orderId: ctx.body?.paypalOrderId,
      });
      if (ctx.uid) {
        sendPlanReadyPush(adminDb, ctx.uid, {
          planId,
          planUrl,
          tourTitle: guestTitle,
          language: ctx.language,
        });
      }
    }).catch(() => {});

    const elapsedMs = Date.now() - startMs;
    logger.info(`[P220] worker done: planId=${planId}, elapsed=${elapsedMs}ms`);

    // step.run 으로 wrap 안 한 status flag — Inngest 자동 onSuccess 가 안 박힘.
    // PlanDetailPage onSnapshot listener 가 _inngest_status='ready' 감지 → 화면 자동 갱신.
    try {
      await adminDb.collection('plans').doc(planId).set(
        {
          _inngest_status: 'ready',
          _inngest_completed_at: new Date().toISOString(),
          _inngest_elapsed_ms: elapsedMs,
        },
        { merge: true },
      );
    } catch (markErr) {
      logger.warn(`[P220] status mark failed (non-fatal): ${markErr.message}`);
      // alert — 사용자 화면 자동 갱신 실패 가능성 (plan 자체는 정상 저장됨).
      throttledTelegramAlert({
        key: `inngest-status-mark-fail:${planId}`,
        channel: 'admin',
        severity: 'low',
        message: `Inngest worker 완료 후 _inngest_status mark 실패. planId=${escapeTelegram(planId)}, err=${escapeTelegram(markErr.message)}`,
      }).catch(() => {});
    }

    return {
      planId,
      planUrl,
      elapsedMs,
      priceKRW,
      priceUSD,
      vehicleLabel: VEHICLE_LABELS[ctx.vehicle] || VEHICLE_LABELS.staria_8,
    };
  },
);
