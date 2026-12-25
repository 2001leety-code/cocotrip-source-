// Static server for a built dist/ with SPA fallback — scripts/visual-local.sh 와 필수 검사 smoke(scripts/ci/smoke-site.sh)가 쓴다.
// 127.0.0.1 에만 열고, /api/* 는 전부 503 으로 막는다. vite dev 서버는 /api 를 운영(cocotripkr.com)으로
// 넘기므로 화면 검사에 쓰면 안 된다 — 이 서버는 어떤 요청도 밖으로 넘기지 않는다.
// 사용: node scripts/ci/static-serve.mjs <dist 절대경로> [port]
import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { join, extname, normalize, resolve, sep } from 'node:path';

const root = process.argv[2] ? resolve(process.argv[2]) : '';
if (!root) { console.error('usage: static-serve.mjs <dist> [port]'); process.exit(2); }
const port = Number(process.argv[3] || 5199);
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ico': 'image/x-icon', '.txt': 'text/plain', '.webmanifest': 'application/manifest+json', '.xml': 'application/xml' };

http.createServer(async (req, res) => {
  let url;
  try { url = decodeURIComponent(new URL(req.url, 'http://x').pathname); }
  catch { res.writeHead(400); return res.end(); }
  if (url.startsWith('/api/')) { res.writeHead(503, { 'content-type': 'application/json' }); return res.end('{"error":"offline-mock"}'); }
  let file = normalize(join(root, url));
  if (file !== root && !file.startsWith(root + sep)) { res.writeHead(403); return res.end(); }
  try {
    const s = await stat(file);
    if (s.isDirectory()) file = join(file, 'index.html');
    await stat(file);
  } catch {
    // prerendered route dir? else SPA fallback
    try { await stat(join(root, url, 'index.html')); file = join(root, url, 'index.html'); } catch { file = join(root, 'index.html'); }
  }
  try {
    const body = await readFile(file);
    res.writeHead(200, { 'content-type': types[extname(file)] || 'application/octet-stream' });
    res.end(body);
  } catch { res.writeHead(404); res.end(); }
}).listen(port, '127.0.0.1', () => console.log('serving', root, 'on', port));
