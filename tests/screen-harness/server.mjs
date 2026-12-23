// PORT=4201 node --import ./hooks.mjs server.mjs — 가짜 정보만 쓰는 홈페이지. 운영 사이트·실제 PayPal·메일·텔레그램으로 나가는 통신은 전부 막는다.
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import fs from 'node:fs';
import path from 'node:path';
const HERE = path.dirname(fileURLToPath(import.meta.url)); const ROOT = process.env.HARNESS_ROOT || '/home/claude/cocotrip-source-'; const PORT = Number(process.env.PORT || 4201);
const keep = ['PATH', 'HOME', 'TMPDIR', 'HARNESS_ROOT']; const inherited = Object.fromEntries(keep.filter((k) => process.env[k]).map((k) => [k, process.env[k]]));
Object.keys(process.env).forEach((k) => delete process.env[k]);
Object.assign(process.env, inherited, { NODE_ENV: 'development', PRERENDER: '0', PAYPAL_CLIENT_ID: 'fake', PAYPAL_SECRET: 'fake', PAYPAL_CLIENT_SECRET: 'fake', PAYPAL_SANDBOX_CLIENT_ID: 'fake', PAYPAL_SANDBOX_CLIENT_SECRET: 'fake', PAYPAL_SANDBOX_SECRET: 'fake', PAYPAL_ENV: 'live',
  FIREBASE_PROJECT_ID: 'fake', FIREBASE_CLIENT_EMAIL: 'fake@example.test', FIREBASE_PRIVATE_KEY: 'fake', VITE_FIREBASE_API_KEY: 'fake', VITE_FIREBASE_PROJECT_ID: 'fake', VITE_PAYPAL_CLIENT_ID: 'fakeclientid', VITE_PAYPAL_ME_USERNAME: 'fake-cocotrip', VITE_ADMIN_EMAIL: 'admin@example.test', ADMIN_EMAIL: 'admin@example.test' });
const { db } = await import('./fakes/db.mjs');
const mode = { perk: 'ok', capture: 'COMPLETED' }; const log = []; const orders = new Map(); let n = 0;
const J = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'Content-Type': 'application/json' } });
globalThis.fetch = async (input, init = {}) => {
  const u = new URL(typeof input === 'string' ? input : input.url || String(input)); const m = init.method || 'GET';
  log.push({ out: `${m} ${u.origin}${u.pathname}` });
  if (/paypal\.com$/.test(u.hostname)) {
    if (u.pathname === '/v1/oauth2/token') return J({ access_token: 'fake' });
    if (u.pathname === '/v2/checkout/orders' && m === 'POST') { if (mode.order === 'fail') return J({ message: 'harness: order refused' }, 500); const b = JSON.parse(init.body); const id = `FAKEORDER${String(Date.now()).slice(-6)}${++n}`; orders.set(id, { id, status: 'CREATED', purchase_units: b.purchase_units }); return J({ id, status: 'CREATED' }, 201); }
    let x = /orders\/([^/]+)(\/capture)?$/.exec(u.pathname);
    if (x) { const o = orders.get(x[1]); if (!o) return J({ name: 'RESOURCE_NOT_FOUND' }, 404);
      if (x[2]) { o.status = 'COMPLETED'; o.payer = { email_address: mode.payerEmail || 'Alice@Example.test', name: { given_name: 'Test', surname: 'Guest' }, payer_id: 'P1' }; o.purchase_units[0].payments = { captures: [{ id: `CAP${o.id}`, status: mode.capture, amount: o.purchase_units[0].amount, seller_receivable_breakdown: {}, create_time: new Date().toISOString() }] }; }
      return J(o, x[2] ? 201 : 200); }
    x = /captures\/([^/]+)\/refund$/.exec(u.pathname); if (x) return J({ id: `REF${x[1]}`, status: 'COMPLETED', amount: JSON.parse(init.body || '{}').amount || { value: '1.00', currency_code: 'USD' } }, 201);
  }
  throw new TypeError(`blocked by harness: ${u.origin}`);
};
const require = createRequire(`${ROOT}/package.json`);
const imp = async (name) => import(pathToFileURL(require.resolve(name)).href);
const vite = await import(pathToFileURL(`${ROOT}/node_modules/vite/dist/node/index.js`).href);
const react = (await imp('@vitejs/plugin-react')).default;
const read = (req) => new Promise((r) => { let s = ''; req.on('data', (c) => { s += c; }); req.on('end', () => r(s)); });
const plain = (v) => (v instanceof Date ? { __ts: v.getTime() } : Array.isArray(v) ? v.map(plain) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plain(x)])) : v);
const revive = (v) => (Array.isArray(v) ? v.map(revive) : v && typeof v === 'object' ? ('__ts' in v ? new Date(v.__ts) : v.__st ? Date.now() : Object.fromEntries(Object.entries(v).map(([k, x]) => [k, revive(x)]))) : v);
const at = (o, f) => f.split('.').reduce((a, k) => a?.[k], o); const num = (v) => (v instanceof Date ? v.getTime() : v);
const ops = {
  get: ({ path: p }) => ({ path: p, data: plain(db.__get(p)) || null }),
  query: ({ path: p, mods }) => { let docs = Object.entries(db.__dump()).filter(([k]) => k.startsWith(`${p}/`) && k.split('/').length === p.split('/').length + 1);
    for (const m of mods) { if (m.t === 'where') { const val = num(revive(m.value)); docs = docs.filter(([, d]) => { const v = num(at(d, m.field)); return m.op === '==' ? v === val : m.op === '>=' ? v >= val : m.op === '<=' ? v <= val : m.op === '>' ? v > val : m.op === '<' ? v < val : m.op === 'in' ? val.includes(v) : m.op === 'array-contains' ? v?.includes(val) : true; }); }
      if (m.t === 'order') docs = docs.filter(([, d]) => at(d, m.field) !== undefined).sort(([, a], [, b]) => (num(at(a, m.field)) < num(at(b, m.field)) ? -1 : 1) * (m.dir === 'desc' ? -1 : 1)); if (m.t === 'limit') docs = docs.slice(0, m.n); }
    return { docs: docs.map(([k, d]) => ({ path: k, data: plain(d) })) }; },
  set: ({ path: p, data, merge }) => { if (merge) db.__patch(p, revive(data)); else db.__set(p, revive(data)); return {}; },
  delete: ({ path: p }) => { db.__delete(p); return {}; },
  mode: (b) => Object.assign(mode, b), log: () => log.splice(0), dump: () => plain(db.__dump()),
  settle: ({ captureID }) => { db.__set(`paypal_webhook_log/E${Date.now()}`, { eventType: 'PAYMENT.CAPTURE.COMPLETED', status: 'processed', paypalEnvironment: 'live', detail: { paypalTxId: captureID } }); return {}; },
};
const wrap = (res) => { if (!res.status) res.status = (c) => { res.statusCode = c; return res; }; if (!res.json) res.json = (o) => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(o)); return res; }; if (!res.send) res.send = (o) => { res.end(typeof o === 'string' ? o : JSON.stringify(o)); return res; }; return res; };
const QUICK = { themes: ['Night views', 'Food'], marketingNarrative: 'A first evening of walks, night views and late food.', day1MarkdownTable: ['| 시간 | 명소 | 교통 | 팁 |', '|---|---|---|---|', '| 17:00 | 북촌 한옥마을 | 출발 지점 | 조용한 골목 |', '| 19:00 | 남산서울타워 | 버스 20분 | 저녁이 한산 |', '| 21:00 | 광장시장 | 지하철 15분 | 나눠 주문 |'].join('\n'), reflectedConditions: ['Seoul'], deferredCategories: ['Shopping'],
  spotDetails: [{ type: 'spot', spot: '북촌 한옥마을', candidateId: 's1', name: '북촌 한옥마을', address: '서울 종로구 계동길 37' }, { type: 'attraction', spot: '남산서울타워', candidateId: 's2', key: 'namsan_tower', lat: 37.5512, lng: 126.9882 }, { type: 'food', spot: '광장시장', candidateId: 's3', placeId: 'ChIJsyntheticGwangjang01' }] };
const fake = (f) => `${HERE}/fakes/${f}`;
const server = await vite.createServer({
  root: ROOT, configFile: false, envDir: path.join(ROOT, 'tests', '.empty-env'), cacheDir: `/tmp/vite-harness-${PORT}`, logLevel: 'warn', appType: 'spa',
  define: { __PRERENDER_BUILD__: 'false', __COCOTRIP_BUILD__: '"harness"' },
  resolve: { alias: [{ find: '@', replacement: `${ROOT}/src` }, ...['app', 'auth', 'firestore', 'storage'].map((x) => ({ find: `firebase/${x}`, replacement: fake(`${x}.js`) }))] },
  optimizeDeps: { exclude: ['firebase'] },
  plugins: [{ name: 'pwa', resolveId: (id) => (id === 'virtual:pwa-register/react' ? '\0pwa' : undefined), load: (id) => (id === '\0pwa' ? 'export function useRegisterSW() { return { needRefresh: [false, () => {}], offlineReady: [false, () => {}], updateServiceWorker: async () => {} }; }' : undefined) }, react(),
    { name: 'fake-api', configureServer(s) { s.middlewares.use(async (req, res, next) => {
      const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
      const f = /^\/__fake\/(\w+)$/.exec(url.pathname);
      if (f) { try { const b = await read(req); const out = ops[f[1]](b ? JSON.parse(b) : {}); res.setHeader('Content-Type', 'application/json'); return res.end(JSON.stringify(out)); } catch (e) { res.statusCode = 500; return res.end(String(e.stack)); } }
      if (url.pathname === '/dev/charter-pay') { const html = await s.transformIndexHtml('/dev/charter-pay', `<!doctype html><html lang="en" class="dark"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head><body style="background:#0a0b14;color:#fff"><div id="root"></div><script type="module" src="/@fs${HERE}/fakes/charter-pay.jsx"></script></body></html>`); res.setHeader('Content-Type', 'text/html'); return res.end(html); }
      const a = /^\/api\/([a-zA-Z0-9-]+)$/.exec(url.pathname);
      if (!a) return next();
      const raw = req.method === 'GET' ? '' : await read(req);
      try { req.body = raw ? JSON.parse(raw) : {}; } catch { req.body = raw; }
      req.query = Object.fromEntries(url.searchParams);
      if (a[1] === 'charter-plan-perk') { if (mode.perk === 'slow') await new Promise((r) => setTimeout(r, 4000)); if (mode.perk === 'fail') { res.statusCode = 500; return res.end('{"ok":false}'); } }
      res.on('finish', () => log.push({ api: a[1], method: req.method, status: res.statusCode }));
      if (a[1] === 'ai-planner-quick') { res.setHeader('Content-Type', 'application/json'); const H = { ko: '| 시간 | 명소 | 교통 | 팁 |', en: '| Time | Spot | Transit | Insider Tip |', ja: '| 時間 | スポット | 交通 | ヒント |', zh: '| 时间 | 地点 | 交通 | 贴士 |' }; return res.end(JSON.stringify({ ok: true, data: { ...QUICK, day1MarkdownTable: QUICK.day1MarkdownTable.replace(H.ko, H[req.body.language] || H.ko) } })); }
      if (a[1] === 'ai-planner-full') { log.push({ PLAN_REQUEST: { ...req.body, input: undefined }, auth: !!req.headers.authorization }); res.statusCode = 503; res.setHeader('Content-Type', 'application/json'); return res.end('{"ok":false,"error":"harness: plan maker is off","code":"HARNESS"}'); }
      const file = `${ROOT}/api/${a[1]}.js`;
      if (!fs.existsSync(file)) { res.statusCode = 404; return res.end('{"ok":false,"error":"no such api in harness"}'); }
      try { const mod = await import(pathToFileURL(file).href); await mod.default(req, wrap(res)); } catch (e) { console.error('API', a[1], e); if (!res.headersSent) { res.statusCode = 500; res.end(JSON.stringify({ ok: false, error: String(e.message) })); } }
    }); } }],
  server: { host: '127.0.0.1', port: PORT, strictPort: true, fs: { allow: [ROOT, HERE, `/tmp/vite-harness-${PORT}`] }, hmr: false, watch: null },
});
await server.listen(); console.log(`harness ready http://127.0.0.1:${PORT}`);
