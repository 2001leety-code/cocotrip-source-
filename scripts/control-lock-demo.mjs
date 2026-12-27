/**
 * 기기 잠금을 가짜 자료로 눌러 보는 자리 (개발용, 2026-12-27).
 *   node scripts/control-lock-demo.mjs   → http://localhost:5210/admin
 * 진짜 서버 코드(api/_shared/control-keys.js)와 진짜 화면을 쓰고, 데이터베이스와 로그인만 이 프로그램 안의 가짜다. 밖으로 나가는 요청은 없다.
 * 안드로이드 가상 폰에서 보려면: adb reverse tcp:5210 tcp:5210 한 뒤 폰의 크롬에서 같은 주소를 연다(지문은 localhost 에서도 된다).
 * 브라우저마다 다른 로그인이다. 껐다 켜면 처음으로 돌아간다.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { createServer } from 'vite';
import { checkControlLock } from '../api/_shared/control-lock.js';
import { KeyError, createControlKeys } from '../api/_shared/control-keys.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 5210;
const env = { CONTROL_LOCK_ENABLED: 'true', CONTROL_LOCK_SETUP_UNTIL: new Date(Date.now() + 23 * 3600_000).toISOString() };
const OPS = {
  'register-start': 'registerStart', 'register-finish': 'registerFinish', 'unlock-start': 'unlockStart', 'unlock-finish': 'unlockFinish', touch: 'touch', close: 'close', pair: 'pair',
  'make-codes': 'makeCodes', 'confirm-codes': 'confirmCodes', 'use-code': 'useCode', remove: 'remove', 'turn-on': 'turnOn', 'turn-off': 'turnOff',
};
const WITH_REQ = ['registerStart', 'registerFinish', 'unlockStart', 'unlockFinish'];

const AUTH = `
const listeners = new Set();
const saved = () => { try { return JSON.parse(localStorage.getItem('demo.login')); } catch { return null; } };
const make = (row) => row && { email: 'demo@example.com', uid: 'demo', getIdToken: async () => btoa(JSON.stringify(row)) };
export const auth = { currentUser: make(saved()) };
const enter = (row) => { localStorage.setItem('demo.login', JSON.stringify(row)); auth.currentUser = make(row); listeners.forEach((f) => f(auth.currentUser)); };
export const signInWithGoogle = async () => enter({ uid: 'demo' });
export const signInWithCustomToken = async (_auth, ctl) => enter({ uid: 'demo', ctl });
export const onAuthStateChanged = (_auth, f) => { listeners.add(f); setTimeout(() => f(auth.currentUser)); return () => listeners.delete(f); };`;
const USE_AUTH = `import { useEffect, useState } from 'react'; import { auth, onAuthStateChanged } from 'demo:auth';
export const useAuth = () => { const [state, set] = useState({ user: null, loading: true, error: null }); useEffect(() => onAuthStateChanged(auth, (user) => set({ user, loading: false, error: null })), []); return state; };`;
const MAIN = `import { createElement as h, useEffect, useState } from 'react'; import { createRoot } from 'react-dom/client'; import { BrowserRouter, Link, Route, Routes } from 'react-router-dom';
import '/src/styles/editorial.css'; import '/src/index.css'; import '/src/styles/control-glance.css';
import { AdminRoute } from '/src/components/AdminRoute.tsx'; import AdminKeys from '/src/pages/AdminKeys.tsx'; import { auth } from 'demo:auth';
function Home() { const [text, set] = useState('읽는 중'); useEffect(() => { void (async () => { const r = await fetch('/api/demo-secret', { headers: { Authorization: 'Bearer ' + await auth.currentUser.getIdToken() } }); set(r.ok ? '가짜 예약 3건이 보여요' : '서버가 막았어요 (' + r.status + ')'); })(); }, []);
  return h('div', { style: { padding: 24, fontSize: 18, lineHeight: 2, color: '#f4efe7' } }, h('b', null, '가짜 Control 첫 화면'), h('p', { 'data-home': '' }, text), h(Link, { to: '/admin/keys', style: { color: '#ffc917' } }, '들어올 수 있는 기기')); }
createRoot(document.getElementById('root')).render(h(BrowserRouter, null, h(Routes, null, h(Route, { path: '/admin/keys', element: h(AdminRoute, null, h(AdminKeys)) }), h(Route, { path: '*', element: h(AdminRoute, null, h(Home)) }))));`;
const PAGE = '<!doctype html><html lang="ko" class="dark"><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>기기 잠금 시험</title></head><body><div id="root"></div><script type="module" src="/@id/demo:main"></script></body></html>';
const VIRTUAL = { 'demo:auth': AUTH, 'demo:use-auth': USE_AUTH, 'demo:main': MAIN };

let keys;
let db;
const readBody = async (req) => { let text = ''; for await (const part of req) text += part; return text ? JSON.parse(text) : {}; };
async function api(req, res) {
  const send = (status, body) => { res.statusCode = status; res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(body)); };
  const owner = JSON.parse(Buffer.from((req.headers.authorization || '').slice(7), 'base64').toString() || '{}');
  if (req.url === '/api/demo-secret') { const gate = await checkControlLock(owner, { env, loadDb: () => db }); return send(gate.ok ? 200 : gate.status, gate); }
  if (req.url !== '/api/admin-keys') return send(404, { ok: false });
  try {
    if (req.method === 'GET') return send(200, { ok: true, ...(await keys.status(owner)) });
    const body = await readBody(req);
    const op = OPS[body.op];
    return send(200, { ok: true, ...(await (WITH_REQ.includes(op) ? keys[op](owner, req, body) : keys[op](owner, body))) });
  } catch (error) {
    if (!(error instanceof KeyError)) console.error(error);
    return send(error.status || 503, { ok: false, code: error.code || 'UNAVAILABLE' });
  }
}

const server = await createServer({
  root, configFile: false, appType: 'custom', cacheDir: 'node_modules/.vite-control-lock-demo',
  define: { 'import.meta.env.VITE_ADMIN_EMAIL': '"demo@example.com"', __PRERENDER_BUILD__: 'false', __COCOTRIP_BUILD__: '"demo"' },
  optimizeDeps: { entries: ['src/pages/AdminKeys.tsx', 'src/components/AdminRoute.tsx'], include: ['react', 'react-dom/client', 'react-router-dom'] },
  resolve: { alias: [{ find: /^@\/hooks\/useAuth$/, replacement: 'demo:use-auth' }, { find: /^(@\/lib\/firebase-auth|firebase\/auth)$/, replacement: 'demo:auth' }, { find: '@', replacement: path.join(root, 'src') }] },
  server: { port: PORT, strictPort: true, host: 'localhost' },
  plugins: [react(), {
    name: 'control-lock-demo', enforce: 'pre',
    resolveId: (id) => (Object.hasOwn(VIRTUAL, id) ? id : null),
    load: (id) => VIRTUAL[id] ?? null,
    configureServer: (vite) => { vite.middlewares.use((req, res, next) => {
      if (req.url.startsWith('/api/') && !req.url.startsWith('/api/_shared/')) return void api(req, res);
      if (req.url === '/' || req.url.startsWith('/admin')) return void vite.transformIndexHtml(req.url, PAGE).then((html) => { res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.end(html); });
      return next();
    }); },
  }],
});
({ db } = (await server.ssrLoadModule('/tests/unit/helpers/lockDb.ts')).lockDb());
keys = createControlKeys({ db, env, mintToken: async (_uid, claims) => claims.ctl, alert: async (text) => console.log(`\n[알림]\n${text}`) });
await server.listen();
console.log(`기기 잠금 시험 자리: http://localhost:${PORT}/admin`);
