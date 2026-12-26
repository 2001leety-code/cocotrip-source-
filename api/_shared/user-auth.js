/**
 * Firebase ID Token user verification (non-admin variant of admin-auth.js).
 *
 * Audit P0-#2 fix (2026-05-04): /api/ai-planner-full 등에서 body.email 신뢰 → 인증된 email 사용.
 * 클라이언트는 `Authorization: Bearer <ID-token>` 헤더로 호출.
 * 서버는 firebase-admin auth().verifyIdToken() 으로 검증 후 인증된 email/uid 반환.
 *
 * 패턴 출처: api/_shared/admin-auth.js (admin 검증) — 동일한 토큰 검증 + email 추출.
 *
 * 사용 예시:
 *   import { verifyUserToken } from './_shared/user-auth.js';
 *   const auth = await verifyUserToken(req);
 *   if (!auth.ok) {
 *     res.writeHead(auth.status, { 'Content-Type': 'application/json' });
 *     return res.end(JSON.stringify({ ok: false, error: auth.error }));
 *   }
 *   const userEmail = auth.email; // 인증된 email — body.email 무시
 */
import { Buffer } from 'buffer';

async function getAuthInstance() {
  if (process.env.VERCEL_ENV === 'preview') {
    const { initAdminApp } = await import('./firebase-admin.js');
    const app = initAdminApp();
    if (!app) throw new Error('PREVIEW_FIREBASE_UNAVAILABLE');
    const { getAuth } = await import('firebase-admin/auth');
    return getAuth(app);
  }
  const { initializeApp, cert, getApps } = await import('firebase-admin/app');
  const { getAuth } = await import('firebase-admin/auth');
  if (!getApps().length) {
    const sa = JSON.parse(Buffer.from(process.env.GOOGLE_SERVICE_ACCOUNT_KEY || '', 'base64').toString('utf8'));
    initializeApp({ credential: cert(sa) });
  }
  return getAuth();
}

/**
 * 자동 검사(GitHub Actions) 전용 계정의 맞춤 권한 역할 (2026-11-21).
 * 운영자 관리자 계정 대신 이 역할을 가진 테스트 계정이 로그인한다. `admin:true` 가 아니라서
 * 관리자 API 전체가 열리지 않고, 이 역할을 명시적으로 받는 곳에서만 좁게 인정된다:
 * 읽기 관리자 API 2곳(allowRoles: admin-ai-ops-center·admin-quality-summary), paymentGate 의 자동검사 주문번호, MOOD 조회(개인정보 비움).
 * 부여 = scripts/provision-health-check-account.mjs (운영자 PC). admin-set-claims 의
 * VALID_ROLES 에는 일부러 넣지 않는다 — 그 API 로 권한을 다시 쓰면 이 역할은 지워진다(안전 쪽).
 */
export const HEALTH_CHECK_ROLE = 'health-check';

/** decoded.roles(맞춤 권한 원본)에 자동 검사 역할이 있는지. 배열이 아니면 false. */
export function hasHealthCheckRole(rawRoles) {
  return Array.isArray(rawRoles)
    && rawRoles.some((r) => typeof r === 'string' && r.trim().toLowerCase() === HEALTH_CHECK_ROLE);
}

/**
 * @param {object} req - HTTP request (Vercel/Next)
 * @returns {Promise<{ok: true, email: string, uid: string, emailVerified: boolean, healthCheck: boolean, loginAt: number, googleId: string} | {ok: false, status: number, error: string}>}
 *   loginAt: 이 로그인을 시작한 때(초). 토큰을 새로 받아도 그대로다.
 *   googleId: 이어 둔 구글 계정의 번호. 같은 메일 주소를 다른 사람이 이어받으면 달라진다. 없으면 ''.
 *   healthCheck: 이메일 확인됨 + 자동 검사 역할. 권한을 여는 곳이 따로 확인해야 의미가 있다.
 */
export async function verifyUserToken(req) {
  const authHeader = req.headers?.authorization || req.headers?.Authorization || '';
  const m = /^Bearer\s+(.+)$/.exec(authHeader);
  if (!m) {
    return { ok: false, status: 401, error: 'Authorization Bearer token required' };
  }
  try {
    const decoded = await (await getAuthInstance()).verifyIdToken(m[1], true);
    const email = (decoded.email || '').toLowerCase().trim();
    if (!email) {
      return { ok: false, status: 403, error: 'Token has no email claim' };
    }
    return {
      ok: true,
      email,
      uid: decoded.uid,
      emailVerified: !!decoded.email_verified,
      healthCheck: decoded.email_verified === true && hasHealthCheckRole(decoded.roles),
      loginAt: Number(decoded.auth_time) || 0,
      googleId: String(decoded.firebase?.identities?.['google.com']?.[0] || ''),
    };
  } catch (err) {
    return { ok: false, status: 401, error: `Token verification failed: ${err.code || err.message}` };
  }
}

/**
 * Signup benefits use the verified account uid, including phone-only sign-ins.
 * Keep verifyUserToken's email requirement unchanged for payments and bookings.
 * The reserved Firebase sign-in claim must identify a non-anonymous account;
 * only a verified phone sign-in may omit email. Body identity fields are ignored.
 * @param {object} req
 * @returns {Promise<{ok: true, uid: string, email: string|null, emailVerified: boolean} | {ok: false, status: number, error: string}>}
 */
export async function verifyOnboardingUserToken(req) {
  const header = req.headers?.authorization || req.headers?.Authorization || '';
  const match = typeof header === 'string' ? /^Bearer\s+(\S+)$/.exec(header) : null;
  if (!match) {
    return { ok: false, status: 401, error: 'Authorization Bearer token required' };
  }
  try {
    const decoded = await (await getAuthInstance()).verifyIdToken(match[1], true);
    const uid = decoded.uid;
    if (typeof uid !== 'string' || !uid.trim() || uid.length > 128 || uid.includes('/')) {
      return { ok: false, status: 401, error: 'Token has no valid uid claim' };
    }
    const provider = decoded.firebase && decoded.firebase.sign_in_provider;
    if (typeof provider !== 'string' || !provider || provider !== provider.trim() || provider === 'anonymous') {
      return { ok: false, status: 403, error: 'Signed-in account required' };
    }
    const email = typeof decoded.email === 'string' ? decoded.email.toLowerCase().trim() : '';
    if (!email && provider !== 'phone') {
      return { ok: false, status: 403, error: 'Token has no email claim' };
    }
    return { ok: true, uid, email: email || null, emailVerified: decoded.email_verified === true };
  } catch (err) {
    return { ok: false, status: 401, error: `Token verification failed: ${err?.code || 'AUTH_VERIFICATION_FAILED'}` };
  }
}

/**
 * 이메일 보유 여부와 무관하게 Firebase ID token의 uid를 검증한다.
 * 채팅처럼 전화 로그인 사용자도 허용하되 body.userId를 신뢰하면 안 되는 경로용이다.
 * Authorization 헤더가 없거나 검증에 실패하면 명시적인 401을 반환한다.
 *
 * @param {object} req
 * @returns {Promise<{ok: true, uid: string, email: string|null, emailVerified: boolean} | {ok: false, status: number, error: string}>}
 */
export async function verifyFirebaseIdentityToken(req) {
  const authHeader = req.headers?.authorization || req.headers?.Authorization || '';
  const m = /^Bearer\s+(.+)$/.exec(String(authHeader));
  if (!m) {
    return { ok: false, status: 401, error: 'Authorization Bearer token required' };
  }
  try {
    const decoded = await (await getAuthInstance()).verifyIdToken(m[1], true);
    if (!decoded.uid) {
      return { ok: false, status: 401, error: 'Token has no uid claim' };
    }
    const email = decoded.email ? String(decoded.email).toLowerCase().trim() : null;
    return {
      ok: true,
      uid: decoded.uid,
      email,
      emailVerified: !!decoded.email_verified,
    };
  } catch (err) {
    return { ok: false, status: 401, error: `Token verification failed: ${err.code || err.message}` };
  }
}

/**
 * 게스트 전용 익명 Firebase idToken 검증. 결제 인증(verifyUserToken)과 분리된 채널.
 * x-guest-anon-token 헤더에서 토큰을 읽어 sign_in_provider==='anonymous' 인 경우만 uid 반환.
 * 익명 토큰만 허용 = 실제 계정 uid 사칭(plan.uid 주입)으로 남의 플랜 목록에 주입하는 것 방지.
 *
 * @param {object} req - HTTP request (Vercel/Next)
 * @returns {Promise<{ok: true, uid: string} | {ok: false}>}
 */
export async function verifyGuestAnonToken(req) {
  const raw = req.headers?.['x-guest-anon-token'] || '';
  const tokenStr = Array.isArray(raw) ? raw[0] : String(raw || '');
  if (!tokenStr) return { ok: false };
  try {
    const decoded = await (await getAuthInstance()).verifyIdToken(tokenStr, true);
    const provider = decoded.firebase && decoded.firebase.sign_in_provider;
    if (provider !== 'anonymous') return { ok: false };
    return { ok: true, uid: decoded.uid };
  } catch {
    return { ok: false };
  }
}

/**
 * FEATURE_GUEST_ANON_AUTH: 게스트(비로그인) 플랜 소유자 uid 해석.
 * 플래그 ON + 로그인 uid 없음 + 유효한 익명 토큰일 때만 격리된 익명 uid 부여.
 * 그 외 전부 { planOwnerUid: uid(원본), forceGuestToken: false } = 기존 동작 byte-identical.
 *
 * 결제/버킷팅/로깅 이후 호출 = 그 경로엔 영향 0 (planOwnerUid 는 persistence 4곳에서만 사용).
 * graceful: verifyGuestAnonToken throw 시 게스트 uid=null 로 진행 (기존 동작).
 *
 * @param {object} req
 * @param {string|null|undefined} uid - 로그인 사용자 uid (없으면 게스트)
 * @returns {Promise<{ planOwnerUid: string|null|undefined, forceGuestToken: boolean }>}
 */
export async function resolveGuestAnonOwner(req, uid) {
  if (uid || String(process.env.FEATURE_GUEST_ANON_AUTH || '').toLowerCase() !== 'true') {
    return { planOwnerUid: uid, forceGuestToken: false };
  }
  try {
    const guestAnon = await verifyGuestAnonToken(req);
    if (guestAnon.ok) return { planOwnerUid: guestAnon.uid, forceGuestToken: true };
  } catch { /* graceful */ }
  return { planOwnerUid: uid, forceGuestToken: false };
}

/**
 * 게스트(비로그인) AI 플래너 결제 허용 여부 — 순수 함수 (handlerCore 가 사용).
 *
 * 광고 유입 손님이 가입 없이 바로 결제하게 하는 핵심 가드. 허용 조건 (전부 AND):
 *   1. authOk=false (비로그인) — 로그인 사용자는 기존 경로(이 함수 무관).
 *   2. flagOn (FEATURE_GUEST_ANON_AUTH) — OFF(기본)면 항상 false = 기존 401 byte-identical.
 *   3. !revisionOf — revision 은 원본 소유자 필요 → 게스트 불가.
 *   4. paypalOrderId 가 **일반 PayPal order**(prefix 없는 10자+ alphanumeric).
 *      ⚠️ ADMIN-BYPASS-/TEST-/MANUAL- prefix 는 '-' 를 포함 → 정규식 불일치 → 게스트 불가.
 *      = 게스트는 admin 무료우회·TEST 모드·수동결제 경로로 권한 위조 못 함(paymentGate 가드 유지).
 *      실제 결제 인증은 paymentGate 가 PayPal order API 로 수행 (이 함수는 진입 게이트일 뿐).
 *
 * @param {{authOk: boolean, flagOn: boolean, revisionOf?: any, paypalOrderId?: any}} p
 * @returns {boolean}
 */
export function isGuestCheckoutAllowed({ authOk, flagOn, revisionOf, paypalOrderId } = {}) {
  if (authOk) return false;
  if (!flagOn) return false;
  if (revisionOf) return false;
  const pid = typeof paypalOrderId === 'string' ? paypalOrderId : '';
  return /^[A-Za-z0-9]{10,}$/.test(pid);
}

export default verifyUserToken;
