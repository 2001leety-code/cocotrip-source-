/**
 * api/_shared/sentry.js — 서버사이드 Sentry 경량 래퍼
 *
 * 목적: backend의 모든 unhandled error를 Sentry로 보내되, 다음 조건을 만족.
 *   1. @sentry/node 설치 안 돼 있어도 빌드/실행 깨지면 안 됨 → dynamic import
 *   2. SENTRY_DSN env 없으면 no-op → 로컬·테스트 환경 무영향
 *   3. cold start 비용 최소화 → init은 첫 호출 시 lazy + 한 번만
 *
 * 활성화 절차 (운영자):
 *   1. `npm i @sentry/node`
 *   2. Vercel env: SENTRY_DSN = "https://xxx@xxx.ingest.sentry.io/xxx"
 *   3. Redeploy
 *
 * 사용 예:
 *   import { wrapHandler, captureError } from './_shared/sentry.js';
 *
 *   // 패턴 A: 핸들러 전체 감싸기
 *   export default wrapHandler(async (req, res) => { ... });
 *
 *   // 패턴 B: catch 블록에서 명시적으로
 *   try { ... } catch (e) { await captureError(e, { route: 'foo' }); throw e; }
 */

import { handToWaitUntil } from './after-response.js';

const FLUSH_TIMEOUT_MS = 2000;

let initState = 'pending'; // 'pending' | 'active' | 'disabled'
let SentryRef = null;

/** 본문에 게스트 예약 관리 토큰이 실리는 경로 — http 통합이 본문을 수집하지 않는다. */
const SENSITIVE_BODY_ROUTES = /\/api\/(booking-manage|booking-view|booking-chat|cancelBooking|modifyBooking)\b/;

/** 추적 한 칸에서 텔레그램(…/bot<열쇠>/sendMessage)·디스코드(…/webhooks/<번호>/<열쇠>) 주소의 열쇠와 접속 IP 를 가린다. */
function cleanSpan(span) {
  const hide = (value) => (typeof value === 'string' ? value.replace(/bot\d+(?::|%3A)[\w-]+/gi, 'bot***').replace(/(\/webhooks\/)[\w-]+\/[\w-]+/g, '$1***') : value);
  span.description = hide(span.description);
  for (const [key, value] of Object.entries(span.data || {})) span.data[key] = /client_ip|client\.address|user_agent\.ip/.test(key) ? '' : hide(value);
  return span;
}

/** Sentry 에 붙여도 되는 항목. 메일·PayPal 결제/환불/알림 번호처럼 여기 없는 이름은 붙이지 않는다 (2026-12-25 Astra 검토). */
const TAG_NAMES = new Set(['route', 'method', 'phase', 'step', 'tag', 'mode', 'endpoint', 'api', 'source', 'action', 'language', 'city', 'orderID', 'orderId']);

async function ensureInit() {
  if (initState !== 'pending') return SentryRef;

  const dsn = process.env.SENTRY_DSN;
  if (!dsn) {
    initState = 'disabled';
    return null;
  }

  try {
    const mod = await import('./sentry-sdk.js');
    mod.init({
      dsn,
      environment: process.env.VERCEL_ENV || process.env.NODE_ENV || 'development',
      release: process.env.VERCEL_GIT_COMMIT_SHA || undefined,
      // 2026-05-05: PR #237/#241 로 backend 12 endpoint 통합 후 1주 모니터 완료.
      // 5% 샘플링 활성화 — performance trace + error correlation 가능. 비용 미미.
      // 운영자가 SENTRY_TRACES_SAMPLE_RATE env 로 동적 조정 가능.
      tracesSampleRate: parseFloat(process.env.SENTRY_TRACES_SAMPLE_RATE || '0.05'),
      // PII는 보내지 않음. user 정보는 명시적으로 setUser 호출 시에만.
      sendDefaultPii: false,
      // 2026-12-25: 결제 처리기도 여기로 오류를 보낸다 → 오류뿐 아니라 추적(5%)에도 아래를 싣지 않는다.
      //   쿠키(주문을 이어받는 열쇠)·요청 머리글(로그인 토큰)·접속 IP·본문·조회 값.
      dataCollection: { userInfo: false, cookies: false, httpHeaders: false, urlQueryParams: false, httpBodies: [], databaseQueryData: false, genAI: { inputs: false, outputs: false } },
      //   그 전의 서버 기록 줄과 바깥 요청 주소(텔레그램·디스코드 주소에는 열쇠가 들어 있다).
      maxBreadcrumbs: 0,
      beforeSendSpan: cleanSpan,
      // 2026-10-23 (②a): 요청 본문을 이벤트에 붙이지 않는다 — 게스트 예약 관리 토큰(body.manageToken)이
      //   오류 이벤트로 새지 않게. 같은 이름의 기본 통합을 이 설정으로 대체한다.
      //   ②b: 날짜 변경(/api/modifyBooking)도 본문에 관리 토큰이 오고 응답에 새 토큰이 실린다 — 같은 목록.
      integrations: [
        mod.requestDataIntegration({ include: { data: false, cookies: false, headers: false } }),
        mod.httpIntegration({ ignoreIncomingRequestBody: (url) => SENSITIVE_BODY_ROUTES.test(String(url || '')) }),
      ],
    });
    SentryRef = mod;
    initState = 'active';
  } catch (e) {
    // @sentry/node 미설치 → 영구 disable. 로그는 한 번만.
    initState = 'disabled';
    console.warn('[sentry] @sentry/node not installed — error capture disabled');
  }

  return SentryRef;
}

/**
 * 명시적 error capture. context 는 TAG_NAMES 에 있는 이름만 Sentry tag 로 붙인다(나머지는 버린다).
 * 실패는 무시 (Sentry 자체 장애가 본 흐름을 막지 못하도록).
 * captureException 은 줄에 넣기만 한다 → 다 보낼 때까지(2초까지만) Vercel 에 맡기고, 못 맡기면 기다린다 (2026-12-25).
 *   그래서 await 없이 불러도 응답 뒤에 끊기지 않고, await 해도 운영에서는 손님 응답을 붙잡지 않는다.
 */
export async function captureError(err, context) {
  const sent = sendError(err, context);
  if (!handToWaitUntil(sent)) await sent;
}

async function sendError(err, context) {
  try {
    const Sentry = await ensureInit();
    if (!Sentry) return;
    Sentry.withScope((scope) => {
      if (context && typeof context === 'object') {
        for (const [k, v] of Object.entries(context)) {
          if (TAG_NAMES.has(k) && ['string', 'number', 'boolean'].includes(typeof v) && !String(v).includes('@')) scope.setTag(k, String(v));
        }
      }
      Sentry.captureException(err);
    });
    await Sentry.flush(FLUSH_TIMEOUT_MS);
  } catch (sentryErr) {
    console.warn('[sentry] capture failed:', sentryErr.message);
  }
}

/**
 * Vercel handler wrapper. 핸들러가 throw하면 Sentry로 전송 + 500 응답.
 * 이미 응답을 보낸 경우(res.headersSent)는 응답을 다시 안 보냄.
 */
export function wrapHandler(handler) {
  return async function wrapped(req, res) {
    try {
      return await handler(req, res);
    } catch (err) {
      const route = (req && req.url ? req.url.split('?')[0] : 'unknown');
      await captureError(err, {
        route,
        method: (req && req.method) || 'unknown',
      });
      console.error(`[handler:${route}] uncaught:`, err && err.stack ? err.stack : err);
      if (res && !res.headersSent) {
        res.statusCode = 500;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ ok: false, error: 'Internal Server Error', code: 'INTERNAL_ERROR' }));
      }
    }
  };
}
