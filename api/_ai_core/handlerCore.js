/**
 * AI Planner Full v2 — Vercel handler 진입점 (P129, 2026-05-21). Refactored from
 * api/ai-planner-full.js (800L → 50L wrapper). Behavior-preserving extraction — request
 * shaping (requestShaper) / userMessage 조립 (userMessageBuilder) / post-response
 * (postResponsePipeline) 는 각각 별 모듈. 본 모듈은 그 모듈들을 합성하는 orchestrator +
 * try/catch/finally + step instrumentation (P96).
 * Flow: CORS/method gate → verifyAuth → paymentGate → shapeRequest → decidePlannerMode → buildUserMessage →
 * avoidClause/revisionInstruction → block-mode | gemini → routeEnrich → backfills/recommended_restaurants/pricing →
 * persistPlan → respond 200 (non-blocking email/sheets/telegram/push) → catch: planCloseout.runHandlerFailureCleanup (respond → coupon → streaming 문서 마감 → 발급권 해제 → telegram+sentry) → finally: clearTimeout.
 * SAFETY-CRITICAL (CLAUDE.md J): dietary 흐름 100% 유지 — block-mode + legacy 양쪽 모두 dietPrefs forward + validateResponse + halal/vegan critical violation throw.
 */
import { resolveLlmApiKey, adoptLlmMock, enterLlmMockContext } from '../_shared/llm/index.js';
import { verifyUserToken, verifyFirebaseIdentityToken, resolveGuestAnonOwner, isGuestCheckoutAllowed } from '../_shared/user-auth.js';
import { getSpotContext } from '../_spots_helper.js';
import { enforceDietaryCoverage, mealCitiesForTrip, buildTripFoodContext } from './dietaryCoverageGate.js';
import { getAttractionsContext } from '../_attractions_helper.js';
import { getMountainContextForPrompt } from '../_mountain_helper.js'; // P191 SAFETY: Trekking/Hallasan
import { getRunningContextForPrompt } from '../_running_helper.js'; // P237: Running 코스 16개 DB
import { isPreviewSuppressed, emailSuppressedReceipt } from '../_shared/preview-notification-policy.js';
import { throttledTelegramAlert } from '../_shared/telegram-throttle.js';
import { CORS, arrivalRestDayInfo } from './constants.js';
import { arrivalRestDayCityKey, mealWindowsFromRequest } from './responseValidator.js';
import { buildSystemPrompt, logPromptMetrics, buildRevisionInstruction } from './buildPrompt.js';
import { loadFoodIndex, runGeminiPipeline } from './geminiPipeline.js';
import { guestTextOfBody } from '../_shared/guest-food-care.js';
import { initAdminDb } from './firestoreAdmin.js';
import { enforcePaymentAndRevision } from './paymentGate.js';
import { isAutomatedCheckOrderId } from '../_shared/admin-bypass-detector.js';
import { createIssuanceContext } from '../_shared/plan-issuance.js';
import { runHandlerFailureCleanup } from './planCloseout.js';
import { recoverCouponPlan } from './planPersister.js';
import { checkStartDateTooSoon } from './validateStartDate.js';
import { VEHICLE_LABELS } from './vehicleAndPrice.js';
import { buildAvoidContext } from './avoidListQuery.js';
import { decidePlannerMode, pickIdentifier } from './plannerMode.js';
import { buildAdminDebug } from './debugInfo.js';
import { tryRunBlockMode } from './blockMode.js';
import { removeAvoidedStopsOrThrow } from './avoidStops.js';
import {
  triggerPass3BackgroundIfPending,
  shouldUseStreaming,
  tryInitStreamingSkeleton,
  tryBlockModeInngestPath,
  sendStreamingEarlyResponse,
  sendPlanReadyNotifications,
} from './backgroundPipelines.js';

import { shapeRequest } from './requestShaper.js';
import { buildUserMessage } from './userMessageBuilder.js';
import { runRouteEnrichment, applyBackfillsAndTmoney, applyRecommendedRestaurants, computePricing, savePlan } from './postResponsePipeline.js';
import { tripTimesFrom } from './finalItineraryGate.js';
import { dispatchOrInlineForHandlerCore, shouldDispatchToInngest } from './inngestDispatch.js';

// 2026-10-26: 런타임 Node 버전 확인용 — 모듈 최상위(콜드스타트당 1회), 요청마다 찍지 않는다.
console.log(`[runtime] node=${process.version} region=${process.env.VERCEL_REGION || '-'}`);

// Phase 4 A/B test (2026-05-13): mode resolved per-request via
// decidePlannerMode (api/_ai_core/plannerMode.js). Inputs: uid / guestEmail /
// sessionId hash → bucket [0..99] → < PLANNER_AB_3PASS_PCT means 3-pass.
// PLANNER_MODE='3pass' env still overrides (entire population → 3-pass).
// Default behaviour with both env unset = legacy 100% (Phase 3 baseline).

// ── 표준 응답 래퍼 ──────────────────────────────────────────────────────────
const _ok  = (data) => ({ ok: true, data });
const _err = (msg, code = 'UNKNOWN_ERROR', extra) => ({ ok: false, error: msg, code, ...extra });

const adminDb = initAdminDb();

// ── 메인 핸들러 ─────────────────────────────────────────────────────────────
export default async function handler(req, res) {
  if (req.method === 'OPTIONS') { res.writeHead(200, CORS); return res.end(); }
  if (req.method !== 'POST') {
    res.writeHead(405, { ...CORS, 'Content-Type': 'application/json' });
    return res.end(JSON.stringify(_err('Method Not Allowed', 'METHOD_NOT_ALLOWED')));
  }
  enterLlmMockContext(req); // LLM 공급자 전환 (2026-10-13): CI 의 x-llm-mock → 게이트 통과 후 adoptLlmMock

  const handlerStart = Date.now();
  // Phase 4 A/B test (2026-05-13): mode trace 변수 — try 밖 선언 (초기 throw 시에도 catch 의 sentry/log 가 read).
  // try 안에서 decidePlannerMode 호출 후 덮어쓰기. body parse 전 throw 면 'unknown' 그대로 sentry 기록.
  let resolvedPlannerMode = 'unknown';
  // P96 (2026-05-19): step-level elapsed instrumentation (기존 START+TOTAL 만으론 hang 시 진단 불가).
  // withStep 으로 핵심 await 마다 ENTER+DONE/FAILED elapsed 로그. catch 의 hangWarn 은 5분 cap 30초 전 발사. P218: fmtMs.
  function fmtMs(ms) { const n=Math.round(Number(ms)||0); if(n<1000) return `${n}ms`; const t=Math.floor(n/1000),h=Math.floor(t/3600),m=Math.floor((t%3600)/60),s=t%60,p=[];if(h)p.push(`${h}h`);if(m)p.push(`${m}분`);p.push(`${s}초`);return `${n}ms (${p.join(' ')})`; }
  let currentStep = 'init';
  let currentStepStart = handlerStart;
  let lastUid = null;
  let lastEmail = null;
  let consumedCouponInfo = null; // 버그헌트 A(2026-06-27): 무료쿠폰 소비 정보 — plan 생성 실패 시 롤백용
  let planPersisted = false;     // 버그헌트 A: plan 저장 성공 여부 — 성공 후엔 정당 소비라 롤백 X
  // P0 원자 발급 (2026-07-15): 유료 PayPal 발급권 배관. 상세 = _shared/plan-issuance.js.
  const issuance = createIssuanceContext();
  let streamingPlanId = null;    // streaming skeleton planId — catch 가 실패 시 이 문서를 error 로 마감(planCloseout.js)
  async function withStep(label, fn) {
    currentStep = label;
    currentStepStart = Date.now();
    console.log(`[planner] step=${label} ENTER`);
    try {
      const result = await fn();
      const elapsed = Date.now() - currentStepStart;
      console.log(`[planner] step=${label} DONE ${elapsed}ms`);
      return result;
    } catch (err) {
      const elapsed = Date.now() - currentStepStart;
      console.error(`[planner] step=${label} FAILED ${elapsed}ms — ${err && err.message ? err.message : err}`);
      throw err;
    }
  }
  const HANG_WARN_MS = 270_000;
  const hangWarnTimer = setTimeout(() => {
    // fire-and-forget — throttledTelegramAlert dedup (5분 window, P67) 로
    // 폭주 자동 차단. clearTimeout 으로 정상 종료 시 alert 안 가게 함.
    throttledTelegramAlert({
      key: 'ai-planner-hang',
      channel: 'admin',
      severity: 'high',
      message: [
        `⚠️ <b>ai-planner-full 4분30초 경과 — Vercel 5분 cap 임박</b>`,
        ``,
        `<b>last step:</b> ${currentStep}`,
        `<b>step elapsed:</b> ${fmtMs(Date.now() - currentStepStart)}`,
        `<b>total elapsed:</b> ${fmtMs(Date.now() - handlerStart)}`,
        `<b>mode:</b> ${resolvedPlannerMode}`,
        `<b>uid:</b> ${lastUid || '-'} <b>email:</b> ${lastEmail || '-'}`,
      ].join('\n'),
      context: {
        lastStep: currentStep,
        elapsedTotal: Date.now() - handlerStart,
        lastStepStart: currentStepStart,
        mode: resolvedPlannerMode,
        uid: lastUid,
        email: lastEmail,
      },
    }).catch(() => {});
  }, HANG_WARN_MS);
  if (hangWarnTimer.unref) hangWarnTimer.unref();

  console.log('[planner] === START ===');
  // batch 9 fix (PR-N, 2026-05-09): env 변수 유무 진단 — handler 진입 즉시. 키 값 노출 X, 길이/존재만.
  console.log('[planner] env check:', {
    GEMINI_API_KEY: process.env.GEMINI_API_KEY ? `set(len=${process.env.GEMINI_API_KEY.length})` : 'MISSING',
    FIREBASE_PROJECT_ID: !!process.env.FIREBASE_PROJECT_ID,
    FIREBASE_CLIENT_EMAIL: !!process.env.FIREBASE_CLIENT_EMAIL,
    FIREBASE_PRIVATE_KEY: process.env.FIREBASE_PRIVATE_KEY ? `set(len=${process.env.FIREBASE_PRIVATE_KEY.length})` : 'MISSING',
    GOOGLE_SERVICE_ACCOUNT_KEY: !!process.env.GOOGLE_SERVICE_ACCOUNT_KEY,
    adminDb_initialized: !!adminDb,
  });

  try {
    let body = req.body;
    if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
    body = body || {};

    // Audit P0-#2(2026-05-04): Firebase ID token 검증 (body.email 신뢰 종료). 게스트 결제 가드는 user-auth.js.
    const auth = await withStep('verifyAuth', () => verifyUserToken(req));
    const guestCheckoutAllowed = isGuestCheckoutAllowed({ authOk: auth.ok, flagOn: String(process.env.FEATURE_GUEST_ANON_AUTH || '').toLowerCase() === 'true', revisionOf: body.revisionOf, paypalOrderId: body.paypalOrderId });
    if (!auth.ok && !guestCheckoutAllowed) {
      res.writeHead(auth.status, { ...CORS, 'Content-Type': 'application/json' });
      return res.end(JSON.stringify(_err(auth.error, 'AUTH_REQUIRED')));
    }
    // Trust only verified token identity; guest owner is resolved separately below.
    body.uid = auth.ok && body.uid === auth.uid ? auth.uid : null;
    const authenticatedEmail = auth.ok ? auth.email : null;
    lastEmail = authenticatedEmail;
    // ── 결제 + 재생성 게이트 (인증된 email 전달) ──────────────────────────
    const couponOwner = body.aiCouponCode && !body.revisionOf ? await resolveGuestAnonOwner(req, body.uid) : null;
    const couponContext = couponOwner ? { ...couponOwner, verifiedHistoryUid: auth.uid } : null;
    const ownerUid = auth.ok ? auth.uid : ((await verifyFirebaseIdentityToken(req)).uid || null);
    const gate = await withStep('paymentGate', () => enforcePaymentAndRevision(body, adminDb, authenticatedEmail, auth.uid, couponContext, { ownerUid, healthCheck: auth.ok && auth.healthCheck === true }));
    if (gate.rejection) {
      const { statusCode, code, message, details } = gate.rejection;
      res.writeHead(statusCode, { ...CORS, 'Content-Type': 'application/json' });
      return res.end(JSON.stringify(_err(message, code, details ? { details } : undefined)));
    }
    // 버그헌트 A(2026-06-27): 무료쿠폰이 게이트에서 소비됨 — 이후 plan 생성 실패 시 catch 에서 롤백하려고 정보 보관.
    if (gate.consumedCoupon) consumedCouponInfo = gate.consumedCoupon;
    if (gate.couponCommitted) {
      const recovered = await recoverCouponPlan(adminDb, consumedCouponInfo.binding, { ...couponContext, consumerUid: auth.uid });
      planPersisted = true;
      res.writeHead(200, { ...CORS, 'Content-Type': 'application/json' });
      return res.end(JSON.stringify(_ok({ ...recovered, firestoreSaved: true, status: 'ready', emailSent: false })));
    }
    if (gate.isAdminBypass) adoptLlmMock('admin-bypass + x-llm-mock'); // LLM 공급자 전환: CI 테스트 주문만 mock (유료 호출 0)
    issuance.adopt(gate);  // P0: 게이트가 선점한 발급권 흡수 (유료 PayPal 경로만)

    // ── AI 플래너 출발일 검증 (day1=오늘 불가, 내일 이후만). 로직=validateStartDate.js (P129 handlerCore 슬림). ──
    const tooSoon = checkStartDateTooSoon(body, gate.isRevision || gate.prepayVerified === true);
    if (tooSoon) {
      if (consumedCouponInfo) throw Object.assign(new Error('Start date must be tomorrow or later.'), { statusCode: 400, code: 'PLANNER_DATE_TOO_SOON' });
      console.warn('[ai-planner-full] day1 today rejected:', tooSoon.reqStartDate, 'today KST:', tooSoon.todayKST);
      await issuance.releaseIfUnused(adminDb, false, 'start-date-rejected');  // P0: 생성 전 거부 → 재시도 가능
      res.writeHead(400, { ...CORS, 'Content-Type': 'application/json' });
      return res.end(JSON.stringify(_err('Start date must be tomorrow or later. Today\'s trips cannot be planned via AI Planner.', 'PLANNER_DATE_TOO_SOON', { details: `Requested: ${tooSoon.reqStartDate}, today KST: ${tooSoon.todayKST}` })));
    }

    // ── 입력 정규화 (requestShaper) ────────────────────────────────────────
    const shaped = shapeRequest(body, authenticatedEmail, guestCheckoutAllowed, auth.ok ? auth.uid : null); // #8: 게스트 알림 email 폴백
    const {
      guestName, pax, styles, area, regions, duration, durationDays, startDate,
      email, specialRequest, vehicle, language,
      arrival_airport, departure_airport, hotel_address, hotelByCity,
      mobility, uid,
      recommendedZone, recommendedZones, recommendedZoneAddress, routeHotelAddress,
      dietPrefs, dietaryRestrictions, priceRange,
      revisionReason, revisionNote, avoidListBody,
      arrivalTime, departureTime, tourStartTime, tourEndTime, sessionId, companions, // P239: tourStartTime (09:00) / #tour-end: tourEndTime (21:00) / UIUX P3: companions 동행유형('' = 무영향)
      // planner-intent-v1 (2026-08-24): 정규화된 단일 intent 객체 + 그동안 통째로
      // 떨어져 나가던 필드들. 아래 block-mode / persist / Inngest 가 전부 이 값을 읽는다
      // (각 경로가 raw body 를 제각기 다시 파싱하던 구조를 끝낸다).
      plannerIntent, reservationStatus,
      arrivalCity, departureCity,
      spiceLevel, bucketDishes, luggage, pace,
      wantAccom, accomBudget,
    } = shaped;
    lastUid = uid;
    // 2026-10-26 운영자 승인: 도착 휴식일 여부 — 요청 입력으로 한 번 계산(도시 키 = arrival_city → regions[0] → area).
    //   생성 검증 body·pass3 게이트 tripTimes 가 같은 값을 쓴다(프롬프트는 userMessageBuilder 가 같은 식으로 계산).
    //   1일 여행은 휴식일 없음(도착=출국일) — 여기 한 곳에서 제외하고 모든 하위 경로가 이 값을 쓴다.
    const arrivalRestDay = arrivalRestDayInfo({
      arrivalTime, arrivalAirport: arrival_airport, cityKey: arrivalRestDayCityKey({ arrivalCity, regions, area }), tourEndTime,
    }).rest && Number(durationDays) > 1;
    // 2026-10-26 (첫날 도착 PR1): 1일 여행 끼니 창 — 요청 입력으로 한 번 계산(다일 = null). 생성 검증·프롬프트·게이트가 같은 값.
    const mealWindows = mealWindowsFromRequest(shaped);
    // P298 (2026-05-29) SAFETY-CRITICAL: 할랄/비건이 dietaryRestrictions 칸으로 들어옴 (WizardForm DIETARY_RESTRICTION_KEYS). dietPrefs 만 보던 검증·필터·추천·저장·dispatch 체인에 합집합 전달 ('None' 제외). 검증 함수(responseValidator/_food_helper)는 'Halal'/'Vegan' 문자열 처리 가능 — 값 도달만 하면 즉시 작동.
    const dietaryAll = [...new Set([...(Array.isArray(dietPrefs) ? dietPrefs : []), ...(Array.isArray(dietaryRestrictions) ? dietaryRestrictions : [])])].filter((d) => d && d !== 'None');
    // 2026-07-11 SAFETY: 검증 후보 0 도시 = 422. 2026-10-24: 식사 도시 집합(regions + 명시 입·출국 도시) 하나를
    //   사전 검사와 아래 식당 목록 주입이 함께 쓴다(dietaryCoverageGate.js mealCitiesForTrip).
    const mealCities = mealCitiesForTrip({ regions, area, arrivalCity, departureCity });
    enforceDietaryCoverage({ foodIndex: await loadFoodIndex(), regions, area, dietaryAll, arrivalCity, departureCity });

    // ── Phase 4 A/B test: planner mode 결정 (uid > guestEmail > sessionId) ───
    // sessionId 는 client 가 보낼 수 있는 anonymous 식별자 (현재 미사용이지만 향후
    // 비로그인 게스트 결제 흐름 대비). hash → bucket → PCT 미만이면 3pass.
    // 결정론적 — 동일 사용자 = 동일 mode 유지 (revision 도 같은 mode 사용).
    // SAFETY-CRITICAL (CLAUDE.md J): mode 결정은 dietary validation 에 영향 없음.
    // 1-pass / 3-pass 모두 동일한 validateResponse + hasCriticalDietaryViolation 적용.
    // P102 (2026-05-20): isAdminBypass 를 decidePlannerMode 에 전달 → admin Test
    // Mode 는 항상 'legacy'. 3-pass 는 Pass1+Pass2+Pass3 = 90-150s + retry 시 5분
    // cap 도달 → Test Mode 클릭 시 client 5min timeout (handlePaymentSuccess).
    // customer 흐름은 변동 없음 (isAdminBypass=false).
    // P172 (2026-05-24): identifier 1회 계산 → runGeminiPipeline + triggerPass3 양쪽 propagate (deterministic per-user).
    const identifierForBucketing = pickIdentifier({ uid, guestEmail: authenticatedEmail, sessionId });

    const abDecision = decidePlannerMode({
      uid,
      guestEmail: authenticatedEmail,
      sessionId,
      isAdminBypass: !!gate.isAdminBypass,
    });
    const PLANNER_MODE = abDecision.mode;
    resolvedPlannerMode = PLANNER_MODE;  // expose to catch-block sentry context
    console.log(
      `[planner] AB test: uid=${uid || '-'} hasEmail=${!!authenticatedEmail} ` +
      `mode=${abDecision.mode} reason=${abDecision.reason} ` +
      `bucket=${abDecision.bucket ?? '-'}`,
    );
    const { planOwnerUid, forceGuestToken } = couponOwner || await resolveGuestAnonOwner(req, uid); // FEATURE_GUEST_ANON_AUTH (OFF=기존 동작, 상세 user-auth.js)
    const verifiedHistoryUid = auth.ok ? auth.uid : (forceGuestToken ? planOwnerUid : null);
    console.log('[ai-planner-full] Request:', JSON.stringify({ styles, area, duration, pax, vehicle, arrival_airport, mobility }));


    // ── Gemini 호출 준비 ───────────────────────────────────────────────────
    const apiKey = resolveLlmApiKey('main'); // LLM 공급자 전환: gemini 면 GEMINI_API_KEY, claude/mock 이면 자리표시

    let spotContext = '';
    try { spotContext = getSpotContext(area, 6) || ''; }
    catch (spotErr) { console.warn('[ai-planner-full] getSpotContext failed:', spotErr.message); }

    // 2026-10-24: 식이 요청은 식사 도시마다 목록 — 어느 도시든 비거나 실패하면 모델 호출 전 422(던짐).
    //   비식이 요청은 기존 단일 도시(area) 주입 그대로, 실패 시 빈 문자열. P325: maxItems 일수비례(환각감소).
    const foodContext = buildTripFoodContext({
      cities: mealCities, area, dietaryAll, priceRange, maxItems: Math.min(40, Math.max(10, (durationDays || 1) * 4)),
    });
    if (foodContext) console.log('[ai-planner-full] Food context injected:', foodContext.length, 'chars');
    // P190 attractions + P191 Trekking/Hallasan + P237 Running 컨텍스트 주입.
    let attractionsContext = '', mountainContext = '', runningContext = '';
    try { attractionsContext = getAttractionsContext({ city: area, styles, language, maxLocations: 6 }) || ''; } catch (e) { console.warn('[ai-planner-full] getAttractionsContext failed:', e.message); }
    try { const s = Array.isArray(styles) ? styles : []; const h = s.includes('Hallasan'); if (h || s.includes('Trekking') || s.includes('NamsanHike')) mountainContext = getMountainContextForPrompt({ regions: Array.isArray(regions) && regions.length > 0 ? regions : [area], hallaOnly: h, language, maxItems: 5 }) || ''; } catch (e) { console.warn('[ai-planner-full] getMountainContextForPrompt failed (P191):', e.message); }
    try { const s = Array.isArray(styles) ? styles : []; if (s.includes('HangangRun') || s.includes('Running')) runningContext = getRunningContextForPrompt({ cities: Array.isArray(regions) && regions.length > 0 ? regions : [area], language, maxItems: 4 }) || ''; } catch (e) { console.warn('[ai-planner-full] getRunningContextForPrompt failed (P237):', e.message); }
    const userMessage = buildUserMessage({ shaped, body, spotContext, foodContext, attractionsContext, mountainContext, runningContext, mealWindows, arrivalRestDay });

    // ── AVOID 리스트 (최근 plan 식당 중복 방지) ────────────────────────────
    const { clause: avoidClause, foodNames: recentFoodNames, blockIds: recentBlockIds } = await withStep('avoidClause', () => buildAvoidContext(adminDb, { uid: verifiedHistoryUid }));
    // planner-intent-v1: revision avoid list — used below (removal) and by postResponsePipeline (assert-only).
    const avoidStopNames = gate.isRevision && plannerIntent.revision ? plannerIntent.revision.avoidStopNames : [];

    // ── W4 revision instruction (사유 → Gemini 추가 지시) ────────────────────
    // gate.isRevision이 true일 때만 revision instruction 추가 (일반 신규 플랜 불필요).
    const revisionInstruction = gate.isRevision
      ? buildRevisionInstruction(revisionReason, revisionNote, avoidListBody)
      : '';
    if (revisionInstruction) {
      console.log('[planner] W4 revisionInstruction injected:', revisionReason, '| note:', revisionNote?.slice(0, 50), '| avoidList:', avoidListBody.split(',').length, 'items');
    }

    // ── 프롬프트 계측 ───────────────────────────────────────────────────────
    const systemPrompt = buildSystemPrompt(language);
    const finalUserMessage = userMessage + avoidClause + revisionInstruction;
    logPromptMetrics(systemPrompt + finalUserMessage, {
      city: area,
      days: durationDays,
      diet: dietaryAll.join(',') || 'none',
      lang: language,
      injectedRestaurants: (foodContext.match(/•/g) || []).length,
    });

    // Block-mode (P128) — SAFETY-CRITICAL dietary unsatisfied = skipped→legacy. P240: dietaryRestrictions + P239: tour_start_time 의무. PR-E: mobility (활동 블록 SAFETY 거동 제약 필터, FEATURE_ACTIVITY_BLOCKS ON 시에만 효과).
    // P271: userInput 에 arrival_airport/departure_airport/pax 추가 — expand 가 arrival_guide/departure_guide minimal default 채움 (self_heal placeholder 회피).
    // 참고: blockMode.js 는 dietPrefs(dietaryAll 합집합)만 읽는다 — 여기 dietPrefs 는 이미 dietaryRestrictions 를 합쳐 넣었으므로 별도 필드 전달 불필요.
    // planner-intent-v1: block-mode gets the full normalized answer set below (not just
    //   a 14-field slice) — arrival/departure cities, hotels, zones, pace, spice, bucket
    //   dishes, meal budget, luggage, reservation status, and revision reason/note/avoid.
    const _blkR = await loadFoodIndex().then((fi) => withStep('blockMode', () => tryRunBlockMode({ adminDb, regions, area, apiKey, foodIndex: fi, userInput: {
      durationDays, dietPrefs: dietaryAll, styles, special_request: specialRequest, language, startDate,
      arrival_time: arrivalTime, departure_time: departureTime, tour_start_time: tourStartTime, tour_end_time: tourEndTime,
      arrival_airport, departure_airport, pax, mobility, companions,
      arrival_city: arrivalCity, departure_city: departureCity,
      arrival_rest_day: arrivalRestDay, // 2026-10-26: 블록모드도 공통 휴식일 판정(블록 도시로 따로 계산하지 않음)
      hotel_address, hotelByCity, recommended_zone: recommendedZone, recommended_zones: recommendedZones,
      tour_pace: plannerIntent.tourPace, pace,
      spice_level: spiceLevel, bucket_dishes: bucketDishes, meal_budget: priceRange,
      luggage, reservation_status: reservationStatus,
      want_accommodation: wantAccom, accommodation_budget: wantAccom ? accomBudget : '',
      revision: gate.isRevision ? (plannerIntent.revision || { reasonCodes: [], note: '', avoidStopNames: [] }) : null,
      ...(gate.isRevision ? {} : { recentFoodNames, recentBlockIds }),
      plannerIntent,
    } })));
    const blockModeUsed = !!(_blkR && !_blkR.skipped), blocksUsed = blockModeUsed ? (_blkR.blocks_used || []) : [];
    let itinerary = blockModeUsed ? _blkR.itinerary : null;

    // ── P169: Streaming 모드 — planId 먼저 + skeleton 저장. block-mode/3-pass 는 useStreaming=false.
    //   PLANNER_STREAMING_ENABLED + legacy 1-pass 만 활성. [P170] 세부 로직은 backgroundPipelines.js. P231: sk.skeletonCtx 반환.
    const useStreaming = shouldUseStreaming({ itinerary, plannerMode: PLANNER_MODE });
    let streamingPlanUrl = null;
    let streamingResponseSent = false;
    let skeletonCtx = null; // P231: worker Step 0 에 전달할 full skeleton 파라미터 (ENV off 시 null)
    if (useStreaming) {
      const sk = await tryInitStreamingSkeleton({ adminDb, couponBinding: consumedCouponInfo?.binding || null, couponBindingRequired: !gate.isRevision, uid: planOwnerUid, forceGuestToken, email, area, startDate, guestName, pax, language, vehicle, durationDays, body, reservedPlanId: consumedCouponInfo ? consumedCouponInfo.binding.planId : issuance.reservedPlanId() });
      if (sk) { streamingPlanId = sk.planId; streamingPlanUrl = sk.planUrl; skeletonCtx = sk.skeletonCtx || null; }
    }

    // ── Gemini 파이프라인 (legacy or 3pass) ────────────────────────────────
    // P0-3 SAFETY-CRITICAL (CLAUDE.md J): 사용자 dietary 전달 → validateResponse 가
    // halal/vegan/vegetarian 위반 검사 → 위반 시 1회 retry → 그래도 위반이면 throw.
    // 2026-05-12 pattern validation: body 전달 → regions/arrival_airport/
    // departure_airport 기반 lodging bookend / min stops / start_time / 출국 공항
    // 검증 (B-10/B-12/B-14/B-15). 위반 시 1회 retry → 그래도 위반이면 500 throw.
    if (!itinerary) itinerary = await withStep('gemini', () => runGeminiPipeline({
      apiKey,
      systemPrompt,
      userMessage: finalUserMessage,
      area,
      language,
      mode: PLANNER_MODE,
      dietary: dietaryAll,
      // 2026-05-19: admin Test Mode (ADMIN-BYPASS- orderId) downgrades the strict
      // validatePatternStructure throw to a soft telegram alert — admin testing
      // shouldn't be blocked by Gemini non-determinism (CLAUDE.md §F intermittent
      // PLAN_VALIDATION_FAILED). Customers still get hard validation.
      isAdminBypass: !!gate.isAdminBypass,
      identifierForBucketing, // P172: PCT bucketing 입력 (admin > PCT 우선)
      avoidStopNames, // 2026-10-24 재방문 정책: pass2 적격 집합 = 게이트와 같은 제외 목록
      body: {
        regions,
        arrival_airport,
        departure_airport,
        durationDays,
        styles, // P246: DMZ city-mismatch guard — validateResponse R-P246 needs styles
        // 2026-10-26: 도착 휴식일 여부만 미리 계산해 넘긴다(시각 자체는 넘기지 않는다 — 꺼져 있던 B-LATE-ARRIVAL·P137
        //   시각 규칙을 생성 단계에서 새로 켜지 않게). 휴식일이면 Day1 숙소만이 B-MEAL/B-12 로 거절되지 않는다.
        arrival_rest_day: arrivalRestDay,
        // 2026-10-26 (첫날 도착 PR1): 1일 끼니 창만 넘긴다(원시 시각은 넘기지 않음 — B-LATE-ARRIVAL·P137 시각 규칙은 계속 꺼짐).
        meal_windows: mealWindows,
      },
      // P169: streaming 모드에서 progressive Firestore write 용
      ...(streamingPlanId ? { adminDb, planId: streamingPlanId } : {}),
    }));

    // avoid-list removal — before route enrichment + Inngest dispatch (sync+worker adjacency correct).
    removeAvoidedStopsOrThrow(itinerary, avoidStopNames, blockModeUsed ? 'block_mode' : PLANNER_MODE);

    // P169/P186/P222/P319: PLANNER_STREAMING_EARLY_RESPONSE ENV 토글 (default false). Vercel serverless instance freeze 회피 (P222 hang lesson). admin-bypass _debug 포함. P319(2026-05-31): early-response=freeze 유발 → 뒤처리 워커 있을 때만(shouldDispatchToInngest) 전송, 없으면 동기(P222 ready 100% 보장) — 워커 미sync 시 stub-stuck 출시 blocker fix(P311 e2e), P318 dispatch 게이트와 동일 조건.
    if (streamingPlanId && !streamingResponseSent && shouldDispatchToInngest() && String(process.env.PLANNER_STREAMING_EARLY_RESPONSE || '').toLowerCase() === 'true') {
      const earlyDebug = buildAdminDebug({ gate, plannerMode: PLANNER_MODE, abDecision, identifierForBucketing, blockModeUsed, blocksUsed, useStreaming, itinerary });
      sendStreamingEarlyResponse({ res, CORS, planId: streamingPlanId, planUrl: streamingPlanUrl, debug: earlyDebug });
      streamingResponseSent = true;
    }

    // P230/P231: block-mode + Inngest 통합 — skeleton + dispatch + early response 단일 helper. 성공 시 handler return. dispatch 실패 시 streamingPlanId 만 받아 inline path 재사용(blkInn.skeletonCtx → dispatchFn 전달).
    const blkInn = blockModeUsed && !streamingPlanId
      ? await tryBlockModeInngestPath({
          adminDb, isInngestEnabled: shouldDispatchToInngest(), blockModeUsed, itinerary, uid: consumedCouponInfo ? planOwnerUid : uid, email, area,
          startDate, guestName, pax, language, vehicle, durationDays, body, handlerStart,
          couponBinding: consumedCouponInfo?.binding || null, couponBindingRequired: !gate.isRevision,
          reservedPlanId: consumedCouponInfo ? consumedCouponInfo.binding.planId : issuance.reservedPlanId(),  // P0: 예약 planId (skeleton == 최종 plan 문서)
          dispatchFn: ({ streamingPlanId: spid, skeletonCtx: spCtx }) => dispatchOrInlineForHandlerCore({
            streamingResponseSent: true, itinerary, streamingPlanId: spid, skeletonCtx: spCtx || null, body, routeHotelAddress, hotel_address,
            arrival_airport, departure_airport, pax, recommendedZone, recommendedZoneAddress, hotelByCity,
            area, dietPrefs: dietaryAll, regions, vehicle, durationDays, uid: planOwnerUid, verifiedHistoryUid, forceGuestToken, guestName, styles, duration, startDate, email,
            specialRequest, mobility, language, PLANNER_MODE, blockModeUsed, blocksUsed, abDecision,
            isAdminBypass: gate.isAdminBypass, identifierForBucketing, handlerStart, issuanceClaim: issuance.claim, avoidStopNames, plannerIntent,
            arrivalRestDay, // 2026-10-26: worker 가 재계산 없이 같은 휴식일 판정
            consumedCoupon: consumedCouponInfo, couponBindingRequired: !gate.isRevision, // PR2 r5-4: 블록모드 worker 도 결정론 422 뒤 무료 쿠폰 복구(legacy 디스패치와 같은 값)
          }),
          sendEarlyResponse: ({ planId, planUrl, debug }) => sendStreamingEarlyResponse({ res, CORS, planId, planUrl, debug }),
          buildDebug: () => buildAdminDebug({ gate, plannerMode: PLANNER_MODE, abDecision, identifierForBucketing, blockModeUsed, blocksUsed, useStreaming, itinerary }),
          // P0: dispatch 성공 = 소유권 worker 이관 → handler release·쿠폰 복구 금지. 응답 전송 **전에** 기록(응답이 던져도 인계는 유효).
          onDispatched: () => issuance.handOff(),
        })
      : null;
    if (blkInn && blkInn.dispatched) { streamingResponseSent = true; return; }
    // dispatch 실패 → inline fallback. 같은 claim 을 계속 쓴다(새로 선점하지 않는다).
    if (blkInn) { streamingPlanId = blkInn.streamingPlanId; streamingPlanUrl = blkInn.streamingPlanUrl; skeletonCtx = blkInn.skeletonCtx || null; }

    // P220/P230/P231/P0: Inngest dispatch — streaming+ENV+토글 시 post-Gemini 를 별 invocation 으로(ENV/throw 시 inline fallback). block-mode 는 위에서 처리 완료 → skip, legacy streaming 만 진입. skeletonCtx 는 worker Step 0 full skeleton 저장용. issuanceClaim 전달 + dispatch 성공 시 소유권 이관(handler release 금지).
    if (!blockModeUsed && await dispatchOrInlineForHandlerCore({ streamingResponseSent, itinerary, streamingPlanId, skeletonCtx, body, routeHotelAddress, hotel_address, arrival_airport, departure_airport, pax, recommendedZone, recommendedZoneAddress, hotelByCity, area, dietPrefs: dietaryAll, regions, vehicle, durationDays, uid: planOwnerUid, verifiedHistoryUid, forceGuestToken, guestName, styles, duration, startDate, email, specialRequest, mobility, language, PLANNER_MODE, blockModeUsed, blocksUsed, abDecision, isAdminBypass: gate.isAdminBypass, identifierForBucketing, handlerStart, issuanceClaim: issuance.claim, avoidStopNames, plannerIntent, arrivalRestDay, consumedCoupon: consumedCouponInfo, couponBindingRequired: !gate.isRevision })) { issuance.handOff(); return; }

    console.log('[planner] Step 2: Running RouteAgent...');

    // ── RouteAgent enrichment (mutates itinerary in place; P253: zone_id = blocksUsed[0]) ──
    await withStep('routeEnrich', () => runRouteEnrichment(itinerary, { apiKey, body, language, hotel_address: routeHotelAddress, arrival_airport, departure_airport, pax, recommendedZone, recommendedZoneAddress, hotelAddressFromBody: hotel_address, zone_id: blockModeUsed ? (blocksUsed[0] || null) : null, blockMode: !!blockModeUsed, departureTime, dietPrefs: dietaryAll, avoidStopNames }));

    console.log('[planner] Step 3: Saving to Firestore...');

    // ── Backfills + T-money + recommended restaurants + pricing ───────────
    // P290/#1227: ctx 확장(hotel_address/hotelAddressFromBody/recommendedZone) — lodging bookend personalize. 출국일 항공 컷은 legacy 도 shaped 값 필요(raw body 'HH:mm:ss'/snake_case 면 컷이 조용히 skip).
    applyBackfillsAndTmoney(itinerary, { hotelByCity, body, hotel_address: routeHotelAddress, hotelAddressFromBody: hotel_address, recommendedZone, language, blockMode: blockModeUsed, departureTime, departure_airport, arrivalTime, arrival_airport, arrivalRestDay });

    // ── Must-visit 맛집 추천 ──────────────────────────────────────────────
    // 저장 전 마지막 식이/식사 게이트; avoidStopNames 는 재생성에만 적용한다.
    //   PR3 결정 ③ r8: departure_airport — 게이트가 면제 끼니를 생성기(blockMode·RouteAgent)와 같은 shaped 출국 공항으로 재판정한다
    //   (빠지면 도착 공항 마감으로 떨어져 정상 면제 플랜이 422). 형제 Pass3 tripTimes(아래)와 같은 값.
    const foodIndexForQuality = await withStep('finalGate', () => applyRecommendedRestaurants(itinerary, { area, dietPrefs: dietaryAll, regions, blockModeUsed, language, styles, avoidStopNames, departureTime, arrivalTime, arrival_airport, departure_airport, tourEndTime, arrivalRestDay, mealWindows, guestText: guestTextOfBody(body) }));

    // ── 예상 여행비 (판매가 아님) — 화면·PDF 표시용. 결제/적립/환불에 절대 넘기지 말 것.
    //    원장은 결제 검증된 booking.amountUSD 만 본다(booking-processor readVerifiedLedgerBasis).
    const { priceKRW: estimatedTripKRW, priceUSD: estimatedTripUSD } = computePricing(vehicle, durationDays);
    const priceKRW = estimatedTripKRW;   // 저장 필드명은 하위호환 유지
    const priceUSD = estimatedTripUSD;

    // ── Firestore 저장 + Loyalty (Phase 4: plannerMode+abReason+abBucket — admin dashboard mode 별 qualityScore 비교용) ──
    const { planId, planUrl } = await withStep('persistPlan', () => savePlan(adminDb, {
      body, itinerary, uid: planOwnerUid, forceGuestToken, vehicle, priceKRW, priceUSD,
      verifiedHistoryUid,
      guestName, pax, styles, area, duration, startDate, email,
      specialRequest, arrival_airport, departure_airport,
      hotel_address, mobility, language,
      dietary: dietaryAll, foodIndex: foodIndexForQuality,
      plannerIntent,  // persistPlan persists this verbatim as input.planner_intent_v1.
      arrivalRestDay, arrivalCity,  // 2026-10-26: input.arrival_rest_day / arrival_city 저장(수정 API 가 저장 플래그 우선)
      cacheMetadata: itinerary?._cache_metadata || null,  // P266: P195 cache instrumentation explicit pass-through (geminiPipeline:1515 attach → debugInfo:42 pop 전)
      plannerMode: blockModeUsed ? 'block_mode' : PLANNER_MODE,  // P128 block-mode trace
      abReason: abDecision.reason, abBucket: abDecision.bucket,
      blocksUsed: blockModeUsed ? blocksUsed : null,
      ...(streamingPlanId ? { planIdOverride: streamingPlanId } : {}),  // P169: streaming 모드 skeleton planId 재사용
      couponBinding: consumedCouponInfo?.binding || null, couponBindingRequired: !gate.isRevision,
      issuanceClaim: issuance.claim,  // P0: persistPlan 이 저장 직전 fencing + 저장 후 확정
    }));
    planPersisted = true; // 버그헌트 A: plan 저장 성공 → 무료쿠폰 정당 소비(catch 롤백 안 함)

    // ── P168/P170/P171/P172/P173: Pass3 background trigger (fire-and-forget; backgroundPipelines.js 추출; gate.isAdminBypass 명시 전달)
    //   2026-08-24: dietary/styles 전달 — background enrich 결과가 종단 검증을 통과할 때만 Firestore 를 덮어쓴다.
    triggerPass3BackgroundIfPending({ adminDb, planId, language, apiKey, itinerary, isAdminBypass: !!gate.isAdminBypass, identifierForBucketing, dietary: dietaryAll, styles, mealWindows, tripTimes: tripTimesFrom({ departureTime, arrivalTime, arrivalAirport: arrival_airport, departureAirport: departure_airport, area, regions, tourEndTime, arrival_rest_day: arrivalRestDay }), avoidStopNames, guestText: guestTextOfBody(body) });

    // ── JSON 응답 ────────────────────────────────────────────────────────
    // P169: streaming 모드에서는 이미 early response 전송 완료 → skip.
    // 비스트리밍 모드 (기존 흐름) 에서만 여기서 response 전송.
    if (!streamingResponseSent) {
      // P177/P195: admin-bypass 한정 _debug 노출 (model + cache hit rate). debugInfo.js#buildAdminDebug.
      const debug = buildAdminDebug({ gate, plannerMode: PLANNER_MODE, abDecision, identifierForBucketing, blockModeUsed, blocksUsed, useStreaming, itinerary });
      res.writeHead(200, { ...CORS, 'Content-Type': 'application/json' });
      res.end(JSON.stringify(_ok({
        planId, planUrl, firestoreSaved: true, emailSent: !!email && !(gate.isAdminBypass && isAutomatedCheckOrderId(body.paypalOrderId)) && !isPreviewSuppressed('email'), itinerary,
        ...(isPreviewSuppressed('email') ? { emailDelivery: emailSuppressedReceipt() } : {}),
        pricing: { vehicle, vehicleLabel: VEHICLE_LABELS[vehicle] || VEHICLE_LABELS.staria_8, priceKRW, priceUSD, currency: 'KRW' },
        ...(debug ? { _debug: debug } : {}),
      })));
    } else {
      // P169: streaming 모드 — background pipeline 완료. Firestore 는 persistPlan 이 update 완료.
      console.log('[planner P169] Background pipeline completed. Plan finalized in Firestore:', planId);
    }

    console.log('[planner] === TOTAL:', Date.now() - handlerStart, 'ms ===');
    // ── 알림 3종: 이메일 / Sheets 리드 / Telegram+Push (전부 non-blocking) ──
    //    backgroundPipelines.js 로 추출 (2026-07-15) — cap 테스트가 지시하는 위치. 동작 무변경.
    sendPlanReadyNotifications({ adminDb, email, guestName, itinerary, area, styles, pax, durationDays, uid, planId, planUrl, language, orderId: body.paypalOrderId, isAdminBypass: gate.isAdminBypass, paidOrderId: issuance.claim?.orderId });

  } catch (error) {
    // 응답 → 쿠폰 복구 → streaming 문서 마감 → 발급권 해제 → 알림. 순서·조건 = planCloseout.js.
    await runHandlerFailureCleanup({
      req, res, adminDb, error, issuance, consumedCouponInfo, planPersisted, streamingPlanId,
      stage: currentStep, plannerMode: resolvedPlannerMode,
    });
  } finally {
    // P96: 정상 완료 + error path 모두에서 4분30초 hang alert timer 해제.
    clearTimeout(hangWarnTimer);
  }
}
