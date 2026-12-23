/**
 * POST /api/manual-payment-request
 *
 * 한국 체류 외국인 사용자가 PayPal QR 로 결제 후 [결제 완료 신고] 누를 때 호출.
 * Firestore `pending_bookings/{bookingRef}` 에 저장 + 텔레그램 booking 채널 알림.
 *
 * 운영자가 PayPal 알림 받고 거래내역 확인 후 admin UI 의 [입금 확인] 버튼 클릭하면
 * /api/admin-booking-action 이 status='CONFIRMED' 로 전환 + AI 플랜 자동 생성 + 영수증.
 *
 * Body:
 *   {
 *     bookingRef,            // 'CT-YYYYMMDD-XXX' (frontend 생성)
 *     productType,           // 'ai-planner-full' / 'charter_seoul_city' / ...
 *     passengers, dateStart, dateEnd,
 *     priceKRW, priceUSD,
 *     customerEmail,         // 필수
 *     customerPhone,         // 옵션
 *     pickupLocation, dropoffLocation, vehicleType, memo,
 *     itineraryData,         // AI 플래너 input 일 때 wizard preview (PDF/플랜 생성용)
 *     airport,
 *     paymentMethod: 'paypal-me-qr',
 *     paypalMeUrl,
 *     language,              // 'ko' | 'en' | 'ja' | 'zh'
 *     plannerInput,          // ai_planner_full 필수 — 결제 전 확인(createPaypalOrder 와 같은 검사)
 *     checkOnly              // true = 송금 안내 전 확인만(쓰기 0)
 *   }
 *
 * Auth: optional (Bearer Firebase token). 비로그인 사용자도 신청 가능 — admin 이
 * customerEmail 만으로 매칭 가능.
 */
import { captureError } from './_shared/sentry.js';
import { initAdminDb } from './_shared/firebase-admin.js';
import { FieldValue } from 'firebase-admin/firestore';
import { notify } from './_shared/notify.js';
import { confirmBookingAsPaid } from './_shared/booking-confirm.js';
import { cleanPickupText } from './_shared/booking-contact.js';
import { isConcertVanProduct } from './_shared/concert-van.js';
import { addDays, blockedTripStart, tripExtraDays } from './_shared/day-blocks.js';
import { checkIpRateLimit, getClientIp } from './_shared/ip-rate-limit.js';
import { USD_TO_KRW } from './_shared/exchange-rate.js';
import { isPrepayCheckedProduct, checkPlannerOrderInput, normalizePrepayInput, checkPrepayCoverage, loadPrepayFoodIndex, prepaySnapshotFields } from './_shared/prepay-coverage.js';

// ── 어드민 bypass 허용 이메일 목록 ──────────────────────────────────────
// paymentGate.js / capturePaypalOrder.js 와 동일 패턴.
// ADMIN_BYPASS_EMAILS env var (쉼표 구분) 우선, 없으면 ADMIN_EMAIL env var,
// 없으면 하드코딩 fallback. body.customerEmail 신뢰 종료 — Firebase token 검증값 사용.
const HARDCODED_ADMIN_EMAILS = ['2001leety@gmail.com'];
function getAdminBypassEmails() {
  const raw = (process.env.ADMIN_BYPASS_EMAILS || '').trim();
  if (raw) return raw.split(',').map(e => e.toLowerCase().trim()).filter(Boolean);
  const adminEmail = (process.env.ADMIN_EMAIL || '').toLowerCase().trim();
  if (adminEmail) return [adminEmail, ...HARDCODED_ADMIN_EMAILS];
  return HARDCODED_ADMIN_EMAILS;
}

export const config = { runtime: 'nodejs' };
export const maxDuration = 15;

const JSON_HEADERS = {
  'Content-Type': 'application/json',
  'Cache-Control': 'no-store',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
};

// 가격 sanity range (KRW) — 사기성 1원 결제 / 비정상 거대 금액 차단.
const MIN_KRW = 5_000;
const MAX_KRW = 50_000_000;

const BOOKING_REF_PATTERN = /^CT-\d{8}-\d{3}$/;

function _err(error, code = 'UNKNOWN_ERROR') {
  return { ok: false, error, code };
}

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    res.writeHead(200, JSON_HEADERS);
    return res.end();
  }
  if (req.method !== 'POST') {
    res.writeHead(405, JSON_HEADERS);
    return res.end(JSON.stringify(_err('POST only', 'METHOD_NOT_ALLOWED')));
  }

  try {
    let body = req.body;
    if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
    body = body || {};

    const {
      bookingRef,
      productType,
      passengers,
      priceKRW,
      priceUSD,
      customerEmail,
      customerPhone,
      pickupLocation = '',
      dropoffLocation = '',
      vehicleType = '',
      memo = '',
      itineraryData,
      airport,
      paymentMethod = 'paypal-me-qr',
      paypalMeUrl,
      language = 'en',
    } = body;
    // 신고 기록·확인·알림이 같은 날짜를 보게 한 번에 정한다. 예약일(bookingDate)이나 이용 일수로만 온 신고도 시작일과 끝날을 남긴다.
    //   dateEnd inclusive(마지막 날도 여행하는 날): 1박2일(2일)은 다음 날, 2박3일(3일)은 이틀 뒤.
    const isDay = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));
    const dateStart = body.dateStart || (isDay(body.bookingDate) ? body.bookingDate : '');
    const extraDays = isDay(dateStart) ? tripExtraDays({ dateStart, dateEnd: body.dateEnd, durationDays: body.durationDays }) : 0;
    const dateEnd = extraDays > 0 ? addDays(dateStart, extraDays) : (body.dateEnd || '');
    // 이 예약 번호로 낸 송금 QR 전부(날짜·상품·금액). 송금 뒤 다른 견적을 열어도 처음 것이 남아야 입금과 맞춰 볼 수 있다.
    //   아주 많으면 가운데만 뺀다 — 맨 처음 것은 늘 남는다.
    const sentRows = Array.isArray(body.qrShown) ? body.qrShown : [];
    const qrShown = (sentRows.length > 100 ? [...sentRows.slice(0, 50), ...sentRows.slice(-50)] : sentRows).flatMap((row) => {
      const usd = Number(row && row.priceUSD);
      if (!row || !isDay(row.date) || !Number.isFinite(usd)) return [];
      return [{
        date: row.date, dateEnd: isDay(row.dateEnd) ? row.dateEnd : '',
        productType: String(row.productType || '').replace(/[^\w-]/g, '').slice(0, 60), priceKRW: Math.round(Number(row.priceKRW)) || 0, priceUSD: usd.toFixed(2),
        passengers: Math.round(Number(row.passengers)) || 1, vehicleType: String(row.vehicleType || '').replace(/[^\w-]/g, '').slice(0, 30),
        pickupLocation: cleanPickupText(row.pickupLocation), dropoffLocation: cleanPickupText(row.dropoffLocation), memo: cleanPickupText(row.memo),
      }];
    });

    // 🔴 2026-10-26 B6-1 r2: AI 플래너(풀) QR(paypal.me) 경로도 결제 전 확인을 거친다.
    //   QR 패널은 송금 안내(QR·링크)를 보여 주기 **전에** checkOnly 로 이 검사를 통과해야 한다 — 실패면 안내 자체를
    //   만들지 않는다. 검사 = createPaypalOrder 와 같은 함수(정규화·출발일 > KST 오늘·식이 커버리지). 쓰기 0·rate limit 전.
    const prepayChecked = isPrepayCheckedProduct(productType);
    let prepayFoodIndex = null;
    // 송금 신고는 이미 돈이 움직였을 수 있어 출발일 경과로 막지 않는다. QR 안내 전 검사만 미래 날짜를 요구한다.
    let prepayCheck = null;
    if (prepayChecked) {
      try {
        const normalized = normalizePrepayInput(body.plannerInput, { requireFutureStart: body.checkOnly === true });
        if (normalized.ok && normalized.input.diets.length) prepayFoodIndex = await loadPrepayFoodIndex();
        prepayCheck = body.checkOnly === true
          ? checkPlannerOrderInput(body.plannerInput, prepayFoodIndex, language)
          : normalized;
        if (body.checkOnly !== true && prepayCheck.ok) {
          const coverage = checkPrepayCoverage(prepayCheck.input, prepayFoodIndex);
          if (!coverage.ok) prepayCheck = coverage;
        }
      } catch (checkErr) {
        console.error('[manual-payment-request] prepay check unavailable:', checkErr.message);
        prepayCheck = { ok: false, status: 503, code: 'PREPAY_CHECK_UNAVAILABLE', message: 'Travel checks are temporarily unavailable. Please try again later.' };
      }
    }
    if (body.checkOnly === true) {
      if (!prepayChecked) {
        res.writeHead(400, JSON_HEADERS);
        return res.end(JSON.stringify(_err('checkOnly is for AI planner orders', 'CHECK_NOT_APPLICABLE')));
      }
      if (!prepayCheck.ok) {
        res.writeHead(prepayCheck.status, JSON_HEADERS);
        return res.end(JSON.stringify({ ..._err(prepayCheck.message, prepayCheck.code), ...(prepayCheck.details ? { details: prepayCheck.details } : {}) }));
      }
      res.writeHead(200, JSON_HEADERS);
      return res.end(JSON.stringify({ ok: true, data: { checked: true } }));
    }

    // 필수 필드 검증
    if (!bookingRef || !BOOKING_REF_PATTERN.test(String(bookingRef))) {
      res.writeHead(400, JSON_HEADERS);
      return res.end(JSON.stringify(_err('Invalid bookingRef format', 'INVALID_BOOKING_REF')));
    }
    if (!productType) {
      res.writeHead(400, JSON_HEADERS);
      return res.end(JSON.stringify(_err('productType required', 'MISSING_PRODUCT')));
    }
    // 공연 전용 밴은 서버가 값·공연·시각을 정하는 PayPal 주문으로만 판다(여기는 화면이 보낸 값을 저장한다).
    //   옛 1인 값 셔틀은 새 주문만 막는다(createPaypalOrder). 이미 QR 로 보낸 돈의 신고는 여기서 계속 받는다.
    if (isConcertVanProduct(productType)) {
      res.writeHead(400, JSON_HEADERS);
      return res.end(JSON.stringify(_err('This product can only be paid through PayPal checkout', 'PAYPAL_CHECKOUT_ONLY')));
    }
    if (!customerEmail || !String(customerEmail).includes('@')) {
      res.writeHead(400, JSON_HEADERS);
      return res.end(JSON.stringify(_err('customerEmail required', 'MISSING_EMAIL')));
    }
    const krw = Number(priceKRW);
    if (!Number.isFinite(krw) || krw < MIN_KRW || krw > MAX_KRW) {
      res.writeHead(400, JSON_HEADERS);
      return res.end(JSON.stringify(_err(`priceKRW out of range (${MIN_KRW}~${MAX_KRW})`, 'INVALID_PRICE')));
    }

    // 옵션 인증 — Bearer 토큰이 있으면 verify 해서 uid + email 추출.
    // 토큰 미인증 사용자도 신청 허용 (로그인 우회 케이스).
    let userId = null;
    let authenticatedEmail = null;
    const authHeader = req.headers?.authorization || req.headers?.Authorization || '';
    const tokenMatch = String(authHeader).match(/^Bearer\s+(.+)$/i);
    if (tokenMatch) {
      try {
        const { getAuth } = await import('firebase-admin/auth');
        const { getApps } = await import('firebase-admin/app');
        const app = process.env.VERCEL_ENV === 'preview'
          ? (await import('./_shared/firebase-admin.js')).initAdminApp()
          : undefined;
        if (process.env.VERCEL_ENV === 'preview' ? !!app : getApps().length > 0) {
          const decoded = await getAuth(app).verifyIdToken(tokenMatch[1]);
          userId = decoded.uid;
          authenticatedEmail = (decoded.email || '').toLowerCase().trim() || null;
        }
      } catch (e) {
        // 토큰 검증 실패해도 신청은 허용 (로그인 우회 케이스 — 이메일만 받음)
        console.warn('[manual-payment-request] token verify failed:', e.message);
      }
    }

    // Admin TEST 모드 — 인증된 email 이 getAdminBypassEmails() 목록에 있으면 결제 단계
    // 우회 후 즉시 confirm 처리. paymentGate.js / capturePaypalOrder.js 와 동일 패턴.
    // 위변조 방지: body.customerEmail 신뢰 종료 — Firebase token 의 authenticatedEmail 만 사용.
    const isAdminTestRequest = !!(authenticatedEmail && getAdminBypassEmails().includes(authenticatedEmail));

    // Firestore admin 초기화 + 멱등 저장
    const adminDb = initAdminDb('manual-payment-request');
    if (!adminDb) {
      console.error('[manual-payment-request] Firestore admin unavailable');
      res.writeHead(500, JSON_HEADERS);
      return res.end(JSON.stringify(_err('Firestore unavailable', 'FIRESTORE_UNAVAILABLE')));
    }

    // IP rate limit (PR #432 — Audit W-H13). 익명 신청 허용 + 어드민 bypass 도
    // 같은 endpoint 라 인증된 admin 도 통과시켜야 하므로 인증 확인 *전에* IP
    // throttle. 결제 endpoint 는 신고보다 spam 영향이 크니 3/h. 텔레그램
    // booking 채널 spam + 가짜 pending_bookings 쓰기 폭주 차단.
    //
    // Admin bypass 는 인증된 admin 이라 IP 가 같은 사무실 망 한 곳일 수 있어
    // rate limit 에 걸릴 수 있다 → 인증 후 admin 이라 판명되면 우회 가능하지만,
    // 본 endpoint 구조상 인증 검증이 rate limit 뒤에 있는 것이 자연스럽고 admin
    // 본인이 시간당 3건 이상 manual 결제 요청을 정말로 보내는 케이스는 없으므로
    // 모두에게 동일 cap 적용.
    const clientIp = getClientIp(req);
    const rateCheck = await checkIpRateLimit({
      db: adminDb,
      ip: clientIp,
      collection: 'manual_payment_rate_limits',
      maxRequests: 3,
      errorLabel: 'payment requests',
    });
    if (!rateCheck.ok) {
      res.setHeader?.('Retry-After', String(rateCheck.retryAfterSec));
      res.writeHead(rateCheck.status, JSON_HEADERS);
      return res.end(JSON.stringify(_err(rateCheck.error, 'RATE_LIMITED')));
    }

    const docRef = adminDb.collection('pending_bookings').doc(bookingRef);
    const existing = await docRef.get();

    if (existing.exists) {
      // 이미 신청된 booking — idempotent 응답 (사용자가 [신고] 두 번 눌러도 안전)
      console.log('[manual-payment-request] idempotent — already exists:', bookingRef);
      res.writeHead(200, JSON_HEADERS);
      return res.end(JSON.stringify({ ok: true, data: { bookingRef, idempotent: true } }));
    }

    await docRef.set({
      bookingRef,
      productType,
      passengers: Number(passengers) || 1,
      dateStart, dateEnd,
      ...(isDay(body.bookingDate) ? { bookingDate: body.bookingDate } : {}),
      ...(Number.isInteger(body.durationDays) ? { durationDays: body.durationDays } : {}),
      ...(qrShown.length > 1 ? { qrShown } : {}),
      priceKRW: krw,
      priceUSD: priceUSD || null,
      customerEmail: String(customerEmail).trim().toLowerCase(),
      customerPhone: customerPhone ? String(customerPhone).trim() : null,
      // 2026-12-12 (운영자 결정 C·2, 총괄 결정 7): 저장할 때 링크·길이 막기 — 메일·PDF·알림은 처리기 들머리에서도 한 번 더.
      pickupLocation: cleanPickupText(pickupLocation), dropoffLocation: cleanPickupText(dropoffLocation), vehicleType, memo,
      itineraryData: itineraryData || null,
      airport: airport || null,
      paymentMethod,
      paypalMeUrl: paypalMeUrl || null,
      language,
      userId,
      // 신고 시점엔 손님이 이미 송금했을 수 있다 — 검사 실패라도 신고를 버리지 않고(돈 기록 유실 금지) 결과를 남겨
      //   운영자가 입금 확인 전에 본다(옛 번들·안내 뒤 자료 변경). 통과면 createPaypalOrder 와 같은 정규 입력·지문.
      ...(prepayCheck ? (prepayCheck.ok
        ? prepaySnapshotFields(prepayCheck.input, prepayFoodIndex)
        : { prepayCheckFailed: { code: prepayCheck.code, details: prepayCheck.details || null }, operatorReviewRequired: true }) : {}),
      status: 'AWAITING_VERIFICATION',
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });

    // Admin Bypass 모드 — 결제 단계 우회 후 즉시 confirmed 상태로 처리.
    // confirmBookingAsPaid 가 status='CONFIRMED' 전환 + bookings mirror + AI/booking-processor
    // 자동 트리거 + 텔레그램 #2 + 사용자 confirm 이메일 처리.
    // paymentGate.js / capturePaypalOrder.js / booking-processor.js 와 동일 bypass 패턴.
    if (isAdminTestRequest) {
      console.log('[manual-payment-request] 🟢 ADMIN BYPASS — auto-confirm:', bookingRef, 'admin:', authenticatedEmail);

      // pending_bookings 도큐먼트에 bypass 메타데이터 추가 기록 (감사 추적)
      try {
        await docRef.set({
          paymentMethod: 'admin-bypass',
          bypassReason: 'admin-test',
          paymentVerifiedAt: FieldValue.serverTimestamp(),
        }, { merge: true });
      } catch (bypassMetaErr) {
        console.warn('[manual-payment-request] bypass 메타데이터 기록 실패:', bypassMetaErr.message);
      }

      try {
        const result = await confirmBookingAsPaid({
          db: adminDb,
          bookingRef,
          paypalTransactionId: `ADMIN-BYPASS-${bookingRef}`,
          source: 'admin',
          adminUid: userId,
          adminEmail: authenticatedEmail,
        });
        if (!result.ok) {
          console.error('[manual-payment-request] admin bypass auto-confirm failed:', result.error);
          // 일반 흐름으로 폴백 — pending_bookings 는 이미 저장됨, admin 이 UI 에서 수동 confirm 가능
        } else {
          // 텔레그램 booking 채널 알림 (운영자 본인 bypass 임 표시)
          notify('booking', [
            '🟢 <b>어드민 테스트 예약 생성 (결제 우회)</b>',
            '',
            `<b>예약번호:</b> <code>${bookingRef}</code>`,
            `<b>상품:</b> ${productType}`,
            `<b>금액:</b> ₩${krw.toLocaleString('ko-KR')}`,
            `<b>관리자:</b> ${authenticatedEmail}`,
            '',
            '<i>admin-bypass — 실제 결제 없이 수동 결제 흐름 E2E 테스트용</i>',
          ].join('\n')).catch(() => {});

          res.writeHead(200, JSON_HEADERS);
          return res.end(JSON.stringify({
            ok: true,
            data: { bookingRef, status: 'CONFIRMED', adminBypass: true, bookingId: result.bookingId },
          }));
        }
      } catch (testErr) {
        console.error('[manual-payment-request] admin bypass auto-confirm exception:', testErr.message);
        // 폴백: 일반 흐름 진행
      }
    }

    // 일반 사용자 흐름 — 텔레그램 booking 채널 알림 (운영자에게 PayPal 거래내역 확인 요청)
    try {
      const text = [
        '🏦 <b>새 PayPal QR 결제 신고</b>',
        '',
        `<b>예약번호:</b> <code>${bookingRef}</code>`,
        `<b>상품:</b> ${productType}`,
        `<b>금액:</b> ₩${krw.toLocaleString('ko-KR')} ($${priceUSD || (krw / USD_TO_KRW).toFixed(2)} USD)`,
        `<b>인원:</b> ${Number(passengers) || 1}명`,
        dateStart ? `<b>날짜:</b> ${dateStart}${dateEnd && dateEnd !== dateStart ? ` ~ ${dateEnd}` : ''}` : null,
        qrShown.length > 1 ? [
          '⚠️ <b>이 번호로 송금 QR 을 여러 번 열었습니다</b> — 입금된 금액과 맞는 것을 찾고, 손님께 확인해 주세요. 픽업 장소까지는 관리자 결제 화면에 있습니다',
          ...[...new Set([...qrShown.slice(0, 10), ...qrShown.slice(-10)])].map((r) => `• ${r.date} ${r.productType} ${r.passengers}명 $${r.priceUSD} (₩${r.priceKRW.toLocaleString('ko-KR')})`),
        ].join('\n') : null,
        `<b>이메일:</b> ${customerEmail}`,
        customerPhone ? `<b>연락처:</b> ${customerPhone}` : null,
        // 손님이 이미 송금했을 수 있어 신고는 받고, 막아 둔 날이라는 것을 알린다.
        await blockedTripStart(adminDb, { dateStart, dateEnd, bookingDate: body.bookingDate, durationDays: body.durationDays }) ? '⚠️ <b>운영 달력에서 막아 둔 날입니다</b> — 입금 확인을 누르기 전에 진행할지, 돌려드릴지 정해 주세요' : null,
        prepayCheck && !prepayCheck.ok
          ? (prepayCheck.code === 'DIETARY_COVERAGE_UNAVAILABLE'
            ? `⚠️ <b>AI 플래너 신고 시 식이 확인 실패:</b> ${prepayCheck.code}${prepayCheck.details ? ` (${prepayCheck.details})` : ''} — 입금 및 생성 요청의 식이 조건을 확인하세요`
            : `⚠️ <b>AI 플래너 신고 입력 확인 필요:</b> ${prepayCheck.code} — 결제 확인 후 정규화 가능한 첫 생성 요청이 식이 확인을 통과하면 입력이 고정됩니다`)
          : null,
        '',
        '🔍 <i>PayPal 거래내역에서 <code>' + bookingRef + '</code> 메모 또는 ' + (customerEmail) + ' 이메일로 매칭 후</i>',
        '✅ <i>admin UI 에서 [입금 확인] 클릭하세요</i>',
      ].filter(Boolean).join('\n');

      await notify('booking', text);
    } catch (notifyErr) {
      // 알림 실패해도 booking 저장은 성공 — silent log
      console.warn('[manual-payment-request] telegram notify failed:', notifyErr.message);
    }

    console.log('[manual-payment-request] saved:', bookingRef, 'product:', productType, 'amount:', krw);

    res.writeHead(200, JSON_HEADERS);
    return res.end(JSON.stringify({
      ok: true,
      data: { bookingRef, status: 'AWAITING_VERIFICATION' },
    }));
  } catch (err) {
    console.error('[manual-payment-request] failed:', err.message);
    await captureError(err, { route: '/api/manual-payment-request', method: req.method });
    res.writeHead(500, JSON_HEADERS);
    return res.end(JSON.stringify(_err(err.message || 'internal error', 'INTERNAL_ERROR')));
  }
}
