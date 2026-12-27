/**
 * 운영자 화면(Control)의 기기 잠금 — 서버 쪽 문 (2026-12-27).
 *
 * 구글 로그인에 더해, 등록한 기기에서 본인 확인(지문, 얼굴, 기기 잠금)을 한 로그인만 운영자로 본다.
 * 확인하면 control_sessions/{번호} 가 열리고, 그 번호(ctl)가 그 브라우저의 로그인 토큰에만 들어 있다.
 * 서버(verifyAdminToken)와 데이터베이스 규칙(firestore.rules, storage.rules)이 같은 문서를 본다.
 *
 * 규칙
 *   - 환경값 CONTROL_LOCK_ENABLED=true 이고 control_lock/state.on 이 true 일 때만 잠근다. 그 전에는 읽기도 하지 않는다.
 *   - 켜져 있는데 확인하지 못하면 막는다(열어 두지 않는다).
 *   - 끌 때는 앱에서 먼저 끈다(state.on=false). 데이터베이스 규칙은 환경값을 모르므로 환경값만 지우면 화면의 자료가 계속 막힌다.
 *   - 자동 작업(CRON_SECRET)과 자동 검사 역할(scoped)은 사람이 아니므로 이 문을 지나지 않는다.
 */
import { initAdminDb } from './firebase-admin.js';

export const CONTROL_LOCKED = 'CONTROL_LOCKED';
export const LOCK_COLLECTION = 'control_lock';
export const DEVICE_COLLECTION = 'control_devices';
export const SESSION_COLLECTION = 'control_sessions';
export const CHALLENGE_COLLECTION = 'control_challenges';

// 무드와 데이터베이스 규칙이 보는 운영자 이메일. mood-allowlist.js 의 PRIMARY_MOOD_ADMIN_EMAIL 과 같다.
const OWNER_EMAIL = '2001leety@gmail.com';
const STATE_CACHE_MS = 15_000;
const SESSION_ID = /^[A-Za-z0-9_-]{20,64}$/;

let cached = null; // { on, at }

export function controlLockEnabled(env = process.env) {
  return String(env.CONTROL_LOCK_ENABLED || '').trim() === 'true';
}

/** 다음 요청이 새로 읽게 한다. 켜거나 끈 직후와 시험에서 쓴다. */
export function forgetLockState() { cached = null; }

/** 잠금이 켜져 있는가. 못 읽으면 throw — 부른 쪽이 막는다. */
export async function readLockOn(db, { now = Date.now, fresh = false } = {}) {
  if (!fresh && cached && now() - cached.at < STATE_CACHE_MS) return cached.on;
  const snap = await db.collection(LOCK_COLLECTION).doc('state').get();
  const on = snap.exists && snap.data()?.on === true;
  cached = { on, at: now() };
  return on;
}

export function sessionIdOf(decoded) {
  const id = decoded?.ctl;
  return typeof id === 'string' && SESSION_ID.test(id) ? id : '';
}

export function sessionIsOpen(session, uid, now) {
  return Boolean(session) && session.uid === uid && Number.isFinite(session.until) && session.until > now;
}

/**
 * 검증이 끝난 운영자 토큰(decoded)이 지금 열려 있는지.
 * @returns {Promise<{ok: true} | {ok: false, status: number, error: string}>}
 */
export async function checkControlLock(decoded, { env = process.env, loadDb = () => initAdminDb('control-lock'), now = Date.now } = {}) {
  if (!controlLockEnabled(env)) return { ok: true };
  try {
    const db = loadDb();
    if (!db) return { ok: false, status: 503, error: 'Control lock unavailable' };
    if (!(await readLockOn(db, { now }))) return { ok: true };
    const id = sessionIdOf(decoded);
    if (!id) return { ok: false, status: 403, error: CONTROL_LOCKED };
    const snap = await db.collection(SESSION_COLLECTION).doc(id).get();
    return snap.exists && sessionIsOpen(snap.data(), decoded.uid, now())
      ? { ok: true }
      : { ok: false, status: 403, error: CONTROL_LOCKED };
  } catch (err) {
    console.error('[control-lock] check failed:', err?.code || err?.name || 'unknown');
    return { ok: false, status: 503, error: 'Control lock unavailable' };
  }
}

/**
 * verifyAdminToken 을 쓰지 않고 이메일로 운영자를 가리는 곳(무드, 후기 지우기, 결제 없는 시험 주문)에서 쓴다.
 * true = 잠겨 있으니 운영자로 보지 않는다. 운영자 본인이 아닌 로그인(시험 계정, 무드 담당자)에는 잠금이 없다.
 */
export async function controlClosedFor(req, { env = process.env, loadDb = () => initAdminDb('control-lock'), verify = verifyBearer, now = Date.now } = {}) {
  if (!controlLockEnabled(env)) return false;
  try {
    const db = loadDb();
    if (!db) return true;
    if (!(await readLockOn(db, { now }))) return false;
    const header = req?.headers?.authorization || req?.headers?.Authorization || '';
    const match = /^Bearer\s+(.+)$/i.exec(String(header));
    if (!match) return true;
    const decoded = await verify(match[1]);
    const owners = [env.ADMIN_EMAIL, env.VITE_ADMIN_EMAIL, OWNER_EMAIL].map((email) => String(email || '').toLowerCase().trim());
    if (!owners.includes(String(decoded.email || '').toLowerCase().trim())) return false;
    return !(await checkControlLock(decoded, { env, loadDb, now })).ok;
  } catch {
    return true;
  }
}

async function verifyBearer(token) {
  const { initAdminApp } = await import('./firebase-admin.js');
  const { getAuth } = await import('firebase-admin/auth');
  return getAuth(initAdminApp() || undefined).verifyIdToken(token, true);
}
