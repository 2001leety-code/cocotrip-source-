/**
 * 시험용: 우리 사이트(dist + api/)를 컨테이너 하나로 돌리는 서버. 운영은 여전히 Vercel 이다.
 *
 * Vercel 이 대신 해 주던 것을 여기서 한다: vercel.json 의 redirects·headers·rewrites, 정적 파일,
 * api/*.js 부르기(req.query·cookies·body, res.status·json·send), Edge/fetch 방식 함수, 함수별 제한 시간,
 * waitUntil(응답 뒤 일), 접속자 IP. 정해진 시간 작업은 Cloud Scheduler 가 /api/cron-runner 를 부른다.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import { createReadStream, readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import http from 'node:http';
import module from 'node:module';
import path from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath, pathToFileURL } from 'node:url';
import zlib from 'node:zlib';

const ROOT = path.resolve(process.env.SITE_ROOT || path.join(path.dirname(fileURLToPath(import.meta.url)), '../..'));
const DIST = path.join(ROOT, 'dist');
const PORT = Number(process.env.PORT || 8080);
const BODY_LIMIT = 4.5 * 1024 * 1024; // Vercel 함수와 같은 한도
const DEFAULT_MAX_SECONDS = 300;

// 결제 안전: VERCEL_ENV 가 비면 코드가 "진짜 결제"로 간다(api/_shared/paypal.js). 그래서 안 적혀 있으면 뜨지 않는다.
export function assertSafeEnvironment(env = process.env) {
  if (!['production', 'preview'].includes(env.VERCEL_ENV)) throw new Error('VERCEL_ENV 를 production 또는 preview 로 적어야 합니다.');
  if (env.VERCEL_ENV === 'preview' && (env.PAYPAL_ENV !== 'sandbox' || env.PAYPAL_CLIENT_SECRET || env.PAYPAL_CLIENT_ID)) {
    throw new Error('시험 사본에는 PAYPAL_ENV=sandbox 만, 진짜 PayPal 열쇠는 없이 띄웁니다.');
  }
}

/** vercel.json 의 주소 무늬(:name, :name(re), (a|b)) → 정규식. */
export function compileSource(source) {
  let out = '';
  for (let i = 0; i < source.length;) {
    const named = /^:([A-Za-z_]\w*)/.exec(source.slice(i));
    if (named || source[i] === '(') {
      let j = i + (named ? named[0].length : 0);
      let group = '[^/]+?';
      if (source[j] === '(') {
        let depth = 0; const start = j;
        do { if (source[j] === '\\') j += 1; else if (source[j] === '(') depth += 1; else if (source[j] === ')') depth -= 1; j += 1; } while (depth > 0);
        group = source.slice(start + 1, j - 1);
      }
      out += named ? `(?<${named[1]}>${group})` : `(${group})`;
      i = j;
      if (source[i] === '?') { out += '?'; i += 1; }
    } else { out += source[i].replace(/[.*+?^${}|[\]\\]/g, '\\$&'); i += 1; }
  }
  return new RegExp(`^${out}$`);
}
const fill = (target, groups = {}) => target.replace(/:([A-Za-z_]\w*)/g, (all, name) => (groups[name] !== undefined ? groups[name] : all));

export function loadRouting(config) {
  const rule = (item) => ({ ...item, re: compileSource(item.source) });
  return { redirects: (config.redirects || []).map(rule), headers: (config.headers || []).map(rule), rewrites: (config.rewrites || []).map(rule), functions: config.functions || {} };
}

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.mjs': 'application/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.avif': 'image/avif', '.gif': 'image/gif', '.ico': 'image/vnd.microsoft.icon', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.otf': 'font/otf', '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml', '.webmanifest': 'application/manifest+json', '.mp4': 'video/mp4', '.webm': 'video/webm', '.pdf': 'application/pdf', '.mp3': 'audio/mpeg' };
const TEXT = /^(text\/|application\/(javascript|json|xml|manifest))|svg/;

function staticFile(pathname) {
  const file = path.normalize(path.join(DIST, pathname));
  if (file !== DIST && !file.startsWith(DIST + path.sep)) return null;
  const stat = statSync(file, { throwIfNoEntry: false });
  if (stat?.isFile()) return { file, stat };
  if (stat?.isDirectory()) {
    const index = path.join(file, 'index.html');
    const s = statSync(index, { throwIfNoEntry: false });
    if (s?.isFile()) return { file: index, stat: s };
  }
  return null;
}

const brCache = new Map();
const etags = new Map();
/** 사진의 날짜는 일부러 고정했으므로(Dockerfile) 내용으로 만든다. */
function etagOf(file) {
  let tag = etags.get(file);
  if (!tag) { tag = `"${createHash('sha1').update(readFileSync(file)).digest('hex').slice(0, 20)}"`; etags.set(file, tag); }
  return tag;
}
function sendStatic(req, res, { file, stat }) {
  const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
  const etag = etagOf(file);
  res.setHeader('Content-Type', type);
  res.setHeader('ETag', etag);
  if (!res.hasHeader('Cache-Control')) res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
  if (req.headers['if-none-match'] === etag) { res.statusCode = 304; return res.end(); }
  const encoding = TEXT.test(type) && stat.size > 1024 && /\bbr\b/.test(req.headers['accept-encoding'] || '') ? 'br' : '';
  if (encoding) {
    res.setHeader('Vary', 'Accept-Encoding');
    res.setHeader('Content-Encoding', 'br');
    let body = brCache.get(file);
    if (!body) { body = zlib.brotliCompressSync(readFileSync(file), { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 } }); brCache.set(file, body); }
    res.setHeader('Content-Length', body.length);
    return res.end(req.method === 'HEAD' ? undefined : body);
  }
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
  res.setHeader('Accept-Ranges', 'bytes');
  let start = 0; let end = stat.size - 1;
  if (range && (range[1] || range[2])) {
    if (range[1]) { start = Number(range[1]); if (range[2]) end = Math.min(end, Number(range[2])); } else start = Math.max(0, stat.size - Number(range[2]));
    if (start > end) { res.statusCode = 416; res.setHeader('Content-Range', `bytes */${stat.size}`); return res.end(); }
    res.statusCode = 206; res.setHeader('Content-Range', `bytes ${start}-${end}/${stat.size}`);
  }
  res.setHeader('Content-Length', end - start + 1);
  if (req.method === 'HEAD') return res.end();
  createReadStream(file, { start, end }).on('error', () => res.destroy()).pipe(res);
}

// 응답 뒤 일(waitUntil). api/_shared/after-response.js 가 이 문맥을 읽는다.
// Cloud Run 의 "요청할 때만 CPU" 요금제는 응답을 보낸 뒤 CPU 를 거의 끊어서, 맡긴 일이 다음 요청까지 멈춘다.
// 그래서 기본은 맡지 않는다: 우리 코드는 맡길 곳이 없으면 일을 마친 뒤 응답한다(WhatsApp) 또는 3초까지 기다린다(결제 알림).
// "늘 CPU" 요금제에서만 AFTER_RESPONSE=background 를 적는다.
const BACKGROUND = process.env.AFTER_RESPONSE === 'background';
const requestContext = new AsyncLocalStorage();
if (BACKGROUND) globalThis[Symbol.for('@vercel/request-context')] = { get: () => requestContext.getStore() };
const pending = new Set();
function track(promise) { const p = Promise.resolve(promise).catch((e) => console.error('[waitUntil]', e?.message)).finally(() => pending.delete(p)); pending.add(p); }

const functions = new Map();
function scan(dir, prefix = '') {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('_') || entry.name.startsWith('.')) continue;
    if (entry.isDirectory()) scan(path.join(dir, entry.name), `${prefix}${entry.name}/`);
    else if (entry.name.endsWith('.js')) functions.set(`/api/${prefix}${entry.name.slice(0, -3)}`, path.join(dir, entry.name));
  }
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0;
    req.on('data', (chunk) => { size += chunk.length; if (size > BODY_LIMIT) { reject(Object.assign(new Error('too large'), { status: 413 })); req.resume(); req.removeAllListeners('data'); } else chunks.push(chunk); });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function parseBody(raw, type = '') {
  if (!raw.length) return undefined;
  const kind = type.split(';')[0].trim().toLowerCase();
  if (kind === 'application/json') { try { return JSON.parse(raw.toString('utf8')); } catch { throw Object.assign(new Error('Invalid JSON'), { statusCode: 400 }); } }
  if (kind === 'application/x-www-form-urlencoded') return Object.fromEntries(new URLSearchParams(raw.toString('utf8')));
  if (kind === 'text/plain') return raw.toString('utf8');
  return raw;
}

function addHelpers(req, res, url, raw) {
  const query = {};
  for (const [k, v] of url.searchParams) query[k] = k in query ? [].concat(query[k], v) : v;
  const replay = Readable.from(raw.length ? [raw] : [], { objectMode: false });
  // 본문은 이미 다 받았다. 손으로 읽는 함수(PayPal·WhatsApp 서명 확인)도 있으니 원래 바이트를 다시 흘려보낸다.
  const wrapped = new Proxy(req, {
    get(target, key) {
      if (key === 'query') return query;
      if (key === 'cookies') return Object.fromEntries((target.headers.cookie || '').split(/;\s*/).filter(Boolean).map((c) => { const i = c.indexOf('='); let v = c.slice(i + 1); try { v = decodeURIComponent(v); } catch { /* 그대로 */ } return [c.slice(0, i), v]; }));
      if (key === 'body') return '__body' in target ? target.__body : (target.__body = parseBody(raw, target.headers['content-type']));
      if (['on', 'once', 'addListener'].includes(key)) return (name, fn) => { (name === 'data' || name === 'end' || name === 'readable' ? replay : target)[key](name, fn); return wrapped; };
      if (['pipe', 'read', 'resume', 'pause', 'setEncoding', 'readable', 'readableEnded', Symbol.asyncIterator].includes(key)) { const v = replay[key]; return typeof v === 'function' ? v.bind(replay) : v; }
      const value = Reflect.get(target, key, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
    set(target, key, value) { if (key === 'body') target.__body = value; else target[key] = value; return true; },
  });
  res.status = (code) => { res.statusCode = code; return res; };
  res.json = (value) => { if (!res.hasHeader('Content-Type')) res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.end(JSON.stringify(value)); return res; };
  res.send = (value) => {
    if (Buffer.isBuffer(value)) { if (!res.hasHeader('Content-Type')) res.setHeader('Content-Type', 'application/octet-stream'); res.end(value); return res; }
    if (value && typeof value === 'object') return res.json(value);
    if (!res.hasHeader('Content-Type')) res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end(value === undefined ? undefined : String(value)); return res;
  };
  res.redirect = (code, to) => { if (typeof code === 'string') { to = code; code = 307; } res.writeHead(code, { Location: to }); res.end(); return res; };
  return wrapped;
}

const maxSecondsByFile = new Map();
function maxSeconds(route, mod, routing) {
  if (maxSecondsByFile.has(route)) return maxSecondsByFile.get(route);
  const file = `${route.slice(1)}.js`;
  const exact = routing.functions[file]?.maxDuration;
  const glob = /^api\/[^/]+\.js$/.test(file) ? routing.functions['api/*.js']?.maxDuration : undefined;
  const value = [exact, glob, mod.maxDuration, mod.config && mod.config.maxDuration, DEFAULT_MAX_SECONDS].find((x) => x !== undefined && x !== null);
  maxSecondsByFile.set(route, value);
  return value;
}

async function sendWebResponse(res, response) {
  res.statusCode = response.status;
  response.headers.forEach((value, key) => { if (key !== 'set-cookie') res.setHeader(key, value); });
  const cookies = response.headers.getSetCookie?.() || [];
  if (cookies.length) res.setHeader('Set-Cookie', cookies);
  if (!response.body) return res.end();
  for await (const chunk of response.body) res.write(chunk);
  res.end();
}

async function callFunction(route, req, res, url, routing) {
  const mod = await import(pathToFileURL(functions.get(route)).href);
  const raw = ['GET', 'HEAD'].includes(req.method) ? Buffer.alloc(0) : await readBody(req);
  const limit = maxSeconds(route, mod, routing);
  const timer = setTimeout(() => {
    console.error(`[timeout] ${route} ${limit}s`);
    if (!res.headersSent) { res.writeHead(504, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('FUNCTION_INVOCATION_TIMEOUT'); } else res.destroy();
  }, limit * 1000);
  res.once('close', () => clearTimeout(timer));
  return requestContext.run({ waitUntil: track }, async () => {
    const handler = mod.default;
    if (typeof handler?.fetch === 'function' || mod.config?.runtime === 'edge') {
      const request = new Request(url, { method: req.method, headers: Object.entries(req.headers).filter(([k]) => !['connection', 'transfer-encoding', 'keep-alive', 'upgrade'].includes(k)).flatMap(([k, v]) => [].concat(v).map((x) => [k, x])), body: raw.length ? raw : undefined });
      return sendWebResponse(res, await (typeof handler?.fetch === 'function' ? handler.fetch(request) : handler(request)));
    }
    return handler(addHelpers(req, res, url, raw), res);
  });
}

export function createSite({ routing }) {
  return http.createServer(async (req, res) => {
    const t0 = performance.now();
    // Cloud Run 은 손님이 보낸 X-Forwarded-For 뒤에 진짜 IP 를 덧붙인다. 앞의 값은 손님이 꾸밀 수 있어 마지막 값만 쓴다
    // (앞단이 하나 더 있으면 TRUSTED_PROXY_HOPS 로 그만큼 건너뛴다).
    const hops = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',').map((s) => s.trim()).filter(Boolean);
    const ip = hops[Math.max(0, hops.length - 1 - Number(process.env.TRUSTED_PROXY_HOPS || 0))] || '';
    req.headers['x-forwarded-for'] = ip; req.headers['x-real-ip'] = ip;
    try {
      const host = req.headers['x-forwarded-host'] || req.headers.host || 'localhost';
      const url = new URL(req.url, `${req.headers['x-forwarded-proto'] || 'http'}://${host}`);
      let pathname; try { pathname = decodeURIComponent(url.pathname); } catch { res.statusCode = 400; return res.end(); }
      if (pathname === '/__health') return res.end('ok');
      for (const r of routing.redirects) {
        const m = r.re.exec(pathname);
        if (m && (r.has || []).every((h) => h.type === 'host' && h.value === host.split(':')[0])) { res.writeHead(r.permanent ? 308 : 307, { Location: fill(r.destination, m.groups) + url.search }); return res.end(); }
      }
      for (const h of routing.headers) if (h.re.test(pathname)) for (const { key, value } of h.headers) if (!key.startsWith('x-vercel-')) res.setHeader(key, value);
      let route = pathname;
      let hit = ['GET', 'HEAD'].includes(req.method) ? staticFile(pathname) : null;
      if (hit) return sendStatic(req, res, hit);
      if (!functions.has(route)) {
        for (const r of routing.rewrites) {
          const m = r.re.exec(pathname); if (!m) continue;
          const to = new URL(fill(r.destination, m.groups), url);
          if (to.host !== url.host) { const up = await fetch(to, { headers: req.headers.range ? { range: req.headers.range } : {} }); return sendWebResponse(res, up); }
          for (const [k, v] of to.searchParams) url.searchParams.set(k, v);
          route = to.pathname; break;
        }
        hit = staticFile(route);
        if (hit) return sendStatic(req, res, hit);
      }
      if (!functions.has(route)) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('The page could not be found\n\nNOT_FOUND\n'); }
      await callFunction(route, req, res, url, routing);
    } catch (error) {
      console.error('[server]', req.method, req.url?.split('?')[0], error);
      if (!res.headersSent) { res.writeHead(error.status || 500, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end(error.status === 413 ? 'FUNCTION_PAYLOAD_TOO_LARGE' : 'FUNCTION_INVOCATION_FAILED'); } else res.destroy();
    } finally {
      if (process.env.ACCESS_LOG === '1') console.log(JSON.stringify({ m: req.method, p: req.url?.split('?')[0], s: res.statusCode, ms: Math.round(performance.now() - t0) }));
    }
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  // 상자를 지을 때 한 번: 모든 함수를 불러 번역본(NODE_COMPILE_CACHE)을 남긴다. 열쇠가 없으니 바깥에는 아무 일도 하지 않는다.
  if (process.argv.includes('--warm')) {
    scan(path.join(ROOT, 'api'));
    const failed = [];
    for (const [route, file] of functions) { try { await import(pathToFileURL(file).href); } catch (error) { failed.push(`${route}: ${error.message.split('\n')[0]}`); } }
    for (const name of ['@sparticuz/chromium', 'puppeteer-core', 'nodemailer', 'googleapis/build/src/apis/sheets/index.js']) await import(name);
    module.flushCompileCache?.();
    console.log(`[warm] ${functions.size - failed.length}/${functions.size} functions${failed.length ? `, 못 연 것: ${failed.join(' | ')}` : ''}`);
    process.exit(0);
  }
  assertSafeEnvironment();
  if (!existsSync(DIST)) throw new Error('dist 가 없습니다. 먼저 빌드하세요.');
  scan(path.join(ROOT, 'api'));
  const server = createSite({ routing: loadRouting(JSON.parse(readFileSync(path.join(ROOT, 'vercel.json'), 'utf8'))) });
  server.requestTimeout = 0; server.keepAliveTimeout = 620_000;
  server.listen(PORT, () => console.log(`[server] ready :${PORT} functions=${functions.size} boot=${Math.round(performance.now())}ms rss=${Math.round(process.memoryUsage().rss / 1048576)}MB`));
  // 새 판으로 바뀔 때 Cloud Run 은 SIGTERM 뒤 10초를 준다. 하던 일을 마치고 끈다.
  process.on('SIGTERM', async () => { server.close(); await Promise.race([Promise.allSettled([...pending]), new Promise((r) => { setTimeout(r, 9000); })]); process.exit(0); });
}
