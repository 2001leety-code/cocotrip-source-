/**
 * GET /api/admin-paypal-money?back=0 : PayPal 로 들어온 돈 30일치(날짜, 이름, 금액, 수수료). 관리자만, 읽기만. 셈은 _shared/paypal-money.js.
 * 손님 이름과 금액이 나가므로 저장하지 않고, 캐시하지 않고, 로그에 남기지 않는다.
 */
import { verifyAdminToken } from './_shared/admin-auth.js';
import { buildAdminCors, buildAdminJsonCors, isAdminCorsOriginAllowed } from './_shared/cors.js';
import { getFailClosedRuntimeFlag } from './_shared/runtime-flags.js';
import { getPaypalAccessToken } from './_shared/paypal.js';
import { quotePayEnv } from './_shared/quote-pay-live.js';
import { moneyWindow, PAYPAL_MONEY_FLAG, readPaypalMoney } from './_shared/paypal-money.js';

export const maxDuration = 60;
export const config = { runtime: 'nodejs' };

const METHODS = 'GET, OPTIONS';
const MAX_BACK = 35; // 3년
const SAY = {
  PERMISSION: 'PayPal 앱 설정에서 "Transaction Search"를 켜야 보여요. 켠 뒤 길면 9시간 걸려요.',
  PAYPAL: 'PayPal에서 읽지 못했어요. 없다는 뜻이 아니에요.',
};

async function defaultLoadDb() {
  const { initAdminDb } = await import('./_shared/firebase-admin.js');
  return initAdminDb('admin-paypal-money');
}

export function createPaypalMoneyHandler({ authenticate = verifyAdminToken, loadDb = defaultLoadDb, envOf = quotePayEnv, getToken = getPaypalAccessToken, fetchImpl = fetch, now = Date.now } = {}) {
  return async (req, res) => {
    const send = (status, body) => {
      res.writeHead(status, { ...buildAdminJsonCors(req, { methods: METHODS, headers: 'Authorization, Content-Type' }), 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      return res.end(JSON.stringify(body));
    };
    const origin = req.headers?.origin || req.headers?.Origin || '';
    if (origin && !isAdminCorsOriginAllowed(origin)) return send(403, { ok: false, code: 'ORIGIN_NOT_ALLOWED' });
    if (req.method === 'OPTIONS') { res.writeHead(200, buildAdminCors(req, { methods: METHODS, headers: 'Authorization, Content-Type' })); return res.end(); }
    if (req.method !== 'GET') return send(405, { ok: false, code: 'METHOD_NOT_ALLOWED' });
    try {
      const auth = await authenticate(req);
      if (!auth.ok) return send(auth.status === 403 ? 403 : 401, { ok: false, code: 'ADMIN_REQUIRED', error: '다시 로그인해 주세요.' });
      const db = await loadDb();
      if (!db) return send(503, { ok: false, code: 'DB_UNAVAILABLE', error: SAY.PAYPAL });
      if (!await getFailClosedRuntimeFlag(db, PAYPAL_MONEY_FLAG)) return send(200, { ok: true, enabled: false });
      const env = envOf();
      if (!env) return send(503, { ok: false, code: 'PAYPAL', error: SAY.PAYPAL });
      const back = Number(req.query?.back || 0);
      if (!Number.isInteger(back) || back < 0 || back > MAX_BACK) return send(400, { ok: false, code: 'BACK' });
      const range = moneyWindow(now(), back);
      const money = await readPaypalMoney({ getToken: () => getToken(env === 'sandbox'), fetchImpl }, range);
      return send(200, { ok: true, enabled: true, test: env === 'sandbox', oldest: back === MAX_BACK, ...range, ...money });
    } catch (error) {
      const code = error && Object.hasOwn(SAY, error.code) ? error.code : 'PAYPAL';
      console.error('[admin-paypal-money] failed:', code, error && error.name); // PayPal 이 준 글은 남기지 않는다
      return send(502, { ok: false, code, error: SAY[code] });
    }
  };
}

export default createPaypalMoneyHandler();
