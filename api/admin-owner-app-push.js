import { verifyAdminToken } from './_shared/admin-auth.js';
import { buildAdminCors, buildAdminJsonCors, isAdminCorsOriginAllowed } from './_shared/cors.js';
import { OWNER_PUSH_URL, readOwnerNotificationConfig, ownerHash } from './_shared/owner-notification-policy.js';
import { sendSingleOwnerPush } from './_shared/owner-notification-delivery.js';
import { isOwnerInstallationId, ownerAlertsDelivering, ownerAlertsFailing, ownerControlRef, ownerNativeRef, readChrome, sendNativeOwnerPush, undeliveredOwnerAlerts, validOwnerNativeRecord } from './_shared/owner-native-push.js';

/**
 * Links CocoTrip Control to owner alerts in two presses by the signed-in owner on the phone:
 *   register: remember this installation and send it one test alert. Real alerts still go the web push way.
 *   confirm:  the owner saw the test alert on this same phone. Its app gets one more message, and real alerts go to it from
 *             the moment it answers that this one showed. Until then whoever receives alerts goes on.
 *   off:      back to web push, once Chrome's push service took a message for this phone. The installation is kept, and `resume` turns on again only what was confirmed before.
 * Nothing is turned on while the sweep is not sending: a working test would hide that no real alert goes out.
 */
const METHODS = 'POST, OPTIONS';
const HEADERS = 'Authorization, Content-Type';
const TEST_INTERVAL_MS = 20_000;
const ANSWER_CHECKS = 8; // Seconds. A later answer still counts (OWNER_ASK_MS).
const defaultWait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
export const config = { runtime: 'nodejs' };
export const maxDuration = 30;

const COPY = {
  ko: ['CocoTrip Control 알림 연결', '이 알림이 보이면 화면으로 돌아가 "네, 떴어요"를 눌러 주세요.', '연결이 끝났습니다. 이제 급한 알림이 이 이름으로 옵니다.', '이제 급한 알림이 다시 크롬으로 옵니다.', '연결 확인 알림입니다. 폰이 답하면 급한 알림이 이 이름으로 옵니다.'],
  en: ['CocoTrip Control alerts', 'If you can see this, go back to the screen and press "Yes, it showed".', 'Connected. Urgent alerts now arrive under this name.', 'Urgent alerts now come through Chrome again.', 'Checking the connection. Once this phone answers, urgent alerts arrive under this name.'],
  ja: ['CocoTrip Control 通知の接続', 'この通知が見えたら、画面に戻って「はい、出ました」を押してください。', '接続しました。緊急通知はこの名前で届きます。', '緊急通知は再びChromeで届きます。', '接続の確認通知です。この端末が応答すると、緊急通知がこの名前で届きます。'],
  zh: ['CocoTrip Control 通知连接', '看到此通知后，请返回页面点击“是，已显示”。', '连接完成。紧急通知今后以此名称送达。', '紧急通知将再次通过 Chrome 送达。', '这是连接确认通知。手机应答后，紧急通知将以此名称送达。'],
};

function json(req, res, status, body) {
  res.writeHead(status, { ...buildAdminJsonCors(req, { methods: METHODS, headers: HEADERS }),
    'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  return res.end(JSON.stringify(body));
}

/** `status` says '' when the page was not opened by the app. */
const FIELDS = { status: ['installationId'], register: ['installationId'], confirm: ['revision', 'installationId'], resume: ['revision'], off: ['revision'] };
export function parseOwnerAppPushBody(req) {
  const type = String(req.headers?.['content-type'] || req.headers?.['Content-Type'] || '');
  if (!/^application\/json(?:\s*;|$)/i.test(type)) return null;
  try {
    const raw = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : req.body;
    if (Buffer.byteLength(typeof raw === 'string' ? raw : JSON.stringify(raw), 'utf8') > 1024) return null;
    const input = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!input || typeof input !== 'object' || Array.isArray(input) || !Object.hasOwn(FIELDS, input.action)) return null;
    const allowed = ['action', ...FIELDS[input.action]];
    if (Object.keys(input).length !== allowed.length || !allowed.every((key) => Object.hasOwn(input, key))) return null;
    if (allowed.includes('installationId') && !isOwnerInstallationId(input.installationId)
      && !(input.action === 'status' && input.installationId === '')) return null;
    if (allowed.includes('revision') && !(Number.isSafeInteger(input.revision) && input.revision > 0)) return null;
    return input;
  } catch { return null; }
}

/**
 * What this phone sees. A phone under test while another one receives alerts is kept apart in `next`, so that the working
 * link stays as it is until the new phone is confirmed. The installation ID itself is never returned.
 */
function view(row, config, installationId, extra = {}) {
  const valid = validOwnerNativeRecord(row, config);
  if (!valid) return { ok: true, data: { state: 'none', revision: 0, tested: false, ...extra } };
  const testing = installationId && row.next?.installationId === installationId ? row.next : null;
  return { ok: true, data: { state: testing ? 'testing' : row.status, revision: row.updatedAtMs, tested: (testing || row).tested === true,
    ...(installationId ? { phone: testing || row.installationId === installationId ? 'this' : 'other' } : {}), ...extra } };
}

export async function ownerAppPushTask({ db, auth, config, input, now = Date.now, send = sendNativeOwnerPush, sendWeb = sendSingleOwnerPush, wait = defaultWait }) {
  const ref = ownerNativeRef(db);
  const read = async (tx) => { const snap = await tx.get(ref); return snap.exists ? snap.data() : null; };
  const delivering = () => ownerAlertsDelivering({ db, auth }, config, now());
  const [title, testBody, doneBody, backBody, askBody] = COPY[config.language];
  if (input.action === 'status') {
    const snap = await ref.get();
    const row = snap.exists ? snap.data() : null;
    let missed = [];
    try { missed = await undeliveredOwnerAlerts({ db }, now()); } catch { /* The list is only extra. */ }
    const receiver = validOwnerNativeRecord(row, config) && row.status === 'on' ? 'app' : await readChrome({ db, auth }, config) ? 'chrome' : 'none';
    return view(row, config, input.installationId, { delivering: await delivering(), failing: await ownerAlertsFailing({ db }), receiver,
      ...(missed.length ? { missed } : {}) });
  }
  if (input.action === 'register') {
    const claim = await db.runTransaction(async (tx) => {
      const prior = await read(tx);
      const valid = validOwnerNativeRecord(prior, config);
      const at = now();
      const lastTest = valid ? Math.max(prior.testedAtMs || 0, prior.next?.testedAtMs || 0) : 0;
      if (at - lastTest < TEST_INTERVAL_MS) return { row: prior, limited: true };
      const updatedAtMs = Math.max(at, valid ? prior.updatedAtMs + 1 : 1);
      const linked = valid && prior.status === 'on';
      const { asking: _asking, ...kept } = prior || {}; // A new test: an earlier press no longer counts.
      const again = linked && prior.installationId === input.installationId;
      const test = { installationId: input.installationId, tested: false, testedAtMs: at };
      const row = again ? { ...kept, testedAtMs: at, updatedAtMs } : linked ? { ...kept, next: test, updatedAtMs }
        : { version: 1, uid: config.uid, status: 'testing', confirmed: false, ...test, updatedAtMs,
          // Alerts already on their way to another phone can still come back from there.
          ...(valid ? prior.installationId === input.installationId ? prior.before ? { before: prior.before } : {} : { before: { installationId: prior.installationId } } : {}) };
      tx.set(ref, row);
      return { row, again };
    });
    if (claim.limited) return view(claim.row, config, input.installationId, { test: 'RATE_LIMITED' });
    const sent = await send(input.installationId, { title, body: claim.again ? doneBody : testBody, ...(claim.again ? { linked: true } : {}),
      tag: `owner-link-${ownerHash('owner-app-link', claim.row.updatedAtMs)}` }, { ttlSeconds: 300 });
    const row = await db.runTransaction(async (tx) => {
      const latest = await read(tx);
      if (claim.again || latest?.updatedAtMs !== claim.row.updatedAtMs || !['accepted', 'unknown'].includes(sent.outcome)) return latest;
      const next = latest.next ? { ...latest, next: { ...latest.next, tested: true } } : { ...latest, tested: true };
      tx.set(ref, next);
      return next;
    });
    return view(row, config, input.installationId, { test: sent.outcome === 'accepted' ? 'SENT' : sent.outcome === 'unknown' ? 'MAYBE_SENT' : sent.code });
  }
  const shown = (await ref.get()).data();
  const fresh = validOwnerNativeRecord(shown, config) && shown.updatedAtMs === input.revision;
  if (input.action === 'off') {
    if (!fresh || shown.status !== 'on') return { ok: false, code: 'STATE_CHANGED' };
    // The registration can be missing or long expired. Turning the app off then would stop every alert, so Chrome goes first.
    const chrome = await readChrome({ db, auth }, config);
    const sent = chrome && await sendWeb(chrome.subscription, { title, body: backBody, url: OWNER_PUSH_URL, tag: 'owner-link-back' }, config, { ttlSeconds: 300 });
    if (sent?.outcome !== 'accepted') return { ok: false, code: 'CHROME_NOT_REGISTERED' };
    const off = await db.runTransaction(async (tx) => {
      const row = await read(tx);
      const control = await tx.get(ownerControlRef(db));
      if (row?.updatedAtMs !== input.revision || row.status !== 'on') return null;
      const { next: _next, asking: _asking, ...linked } = row;
      const next = { ...linked, status: 'off', updatedAtMs: Math.max(now(), row.updatedAtMs + 1) };
      tx.set(ref, next);
      if (control.exists) tx.update(ownerControlRef(db), { deliveryFailures: 0 });
      return next;
    });
    return off ? view(off, config, input.installationId) : { ok: false, code: 'STATE_CHANGED' };
  }
  if (!await delivering()) return { ok: false, code: 'DELIVERY_STOPPED' };
  if (input.action === 'confirm' && fresh && shown.status === 'on' && shown.installationId === input.installationId) return view(shown, config, input.installationId);
  // Nothing changes yet: this only notes which phone the owner confirmed. It takes over when its app answers that one more
  // message showed (answerFromOwnerApp), so whoever receives alerts now goes on until then.
  const asked = await db.runTransaction(async (tx) => {
    const row = await read(tx);
    if (!validOwnerNativeRecord(row, config) || row.updatedAtMs !== input.revision) return null;
    // Another phone may have started its own test meanwhile: what was seen here says nothing about that one.
    const test = input.action === 'resume' ? (row.status === 'off' && row.confirmed === true ? row : null)
      : row.next?.installationId === input.installationId ? row.next
        : row.status === 'testing' && row.installationId === input.installationId ? row : null;
    if (test?.tested !== true) return null;
    const updatedAtMs = Math.max(now(), row.updatedAtMs + 1);
    const next = { ...row, updatedAtMs, asking: { installationId: test.installationId, testedAtMs: test.testedAtMs, atMs: now(),
      tag: `owner-link-done-${ownerHash('owner-app-ask', updatedAtMs).slice(0, 32)}` } };
    tx.set(ref, next);
    return next;
  });
  if (!asked) return { ok: false, code: 'STATE_CHANGED' };
  const sent = await send(asked.asking.installationId, { title, body: askBody, tag: asked.asking.tag, ack: true }, { ttlSeconds: 300 });
  let latest = asked;
  for (let i = 0; i < ANSWER_CHECKS && sent.outcome !== 'rejected' && latest?.updatedAtMs === asked.updatedAtMs; i++) {
    await wait(1000);
    latest = (await ref.get()).data();
  }
  const on = latest?.status === 'on' && latest.installationId === asked.asking.installationId;
  return view(latest, config, input.installationId, on ? {} : { test: sent.outcome === 'rejected' ? sent.code : 'NO_ANSWER' });
}

async function defaultLoadServices() {
  const [{ initAdminDb }, { getAuth }] = await Promise.all([import('./_shared/firebase-admin.js'), import('firebase-admin/auth')]);
  const db = initAdminDb('admin-owner-app-push');
  return db ? { db, auth: getAuth() } : null;
}

export function createAdminOwnerAppPushHandler({ authenticate = verifyAdminToken, loadServices = defaultLoadServices, env = process.env, now = Date.now, send, sendWeb } = {}) {
  return async (req, res) => {
    const origin = req.headers?.origin || req.headers?.Origin || '';
    if (origin && !isAdminCorsOriginAllowed(origin)) return json(req, res, 403, { ok: false, code: 'ORIGIN_NOT_ALLOWED' });
    if (req.method === 'OPTIONS') { res.writeHead(200, buildAdminCors(req, { methods: METHODS, headers: HEADERS })); return res.end(); }
    if (req.method !== 'POST') return json(req, res, 405, { ok: false, code: 'METHOD_NOT_ALLOWED' });
    try {
      const auth = await authenticate(req);
      if (!auth?.ok || typeof auth.uid !== 'string' || !auth.uid.trim()) {
        return auth?.status === 403 ? json(req, res, 403, { ok: false, code: 'ADMIN_REQUIRED' }) : json(req, res, 401, { ok: false, code: 'AUTH_REQUIRED' });
      }
      const input = parseOwnerAppPushBody(req);
      if (!input) return json(req, res, 400, { ok: false, code: 'INVALID_REQUEST' });
      const ownerConfig = readOwnerNotificationConfig(env);
      if (!ownerConfig.enabled) return json(req, res, 503, { ok: false, code: ownerConfig.code });
      if (auth.uid !== ownerConfig.uid) return json(req, res, 403, { ok: false, code: 'OWNER_MISMATCH' });
      const services = await loadServices();
      if (!services?.db || !services.auth) return json(req, res, 503, { ok: false, code: 'OWNER_APP_PUSH_UNAVAILABLE' });
      const result = await ownerAppPushTask({ ...services, config: ownerConfig, input, now, send, sendWeb });
      return json(req, res, result.ok ? 200 : 409, result);
    } catch { return json(req, res, 503, { ok: false, code: 'OWNER_APP_PUSH_UNAVAILABLE' }); }
  };
}
export default createAdminOwnerAppPushHandler();
