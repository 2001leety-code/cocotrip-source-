/**
 * linkSource.js — "가고 싶은 곳 링크" 1차(A1, 2026-12-09): 링크 종류 판별 + 공개 정보 받기.
 *
 * - 틱톡·유튜브·인스타는 손님 주소를 직접 열지 않는다. 각 회사 oEmbed 주소에 값으로만 넘긴다.
 *   틱톡 oEmbed 는 2026-11 부터 영상 링크에 title 을 안 준다(07b) → title 이 없으면 null(오류 아님, 붙여 넣기 길).
 *   유튜브 oEmbed 는 title 만 준다(설명 칸 없음). 인스타는 INSTAGRAM_OEMBED_TOKEN 이 있을 때만 메타 oEmbed — 없으면 바깥 요청 0.
 * - 직접 여는 것은 구글 짧은 주소(maps.app.goo.gl)뿐. 넘겨주기는 손으로 따라가고(자동 끔) 번마다 허용 목록을 다시 본다.
 *   구글 지도는 본문을 읽지 않고 마지막 주소 글자에서만 이름·좌표를 뽑는다.
 * - 주소 검사는 글자 비교가 아니라 new URL 로 풀어낸 호스트·경로로 한다.
 * - 5초 = 넘겨주기까지 합친 전체 시간(중단 신호 하나). 응답은 64KB 를 넘으면 흘려 읽다가 끊는다.
 * - 던지지 않는다. 실패는 null. 주소·글·토큰을 로그에 남기지 않는다(이 파일은 로그를 안 쓴다).
 */

export const LINK_LIMITS = Object.freeze({
  maxUrlLength: 2000,
  maxRedirects: 3,
  timeoutMs: 5000,
  maxResponseBytes: 64 * 1024,
  maxTextLength: 2000,
});

const HOST_KIND = new Map([
  ['www.tiktok.com', 'tiktok'], ['m.tiktok.com', 'tiktok'], ['vm.tiktok.com', 'tiktok'], ['vt.tiktok.com', 'tiktok'],
  ['www.youtube.com', 'youtube'], ['m.youtube.com', 'youtube'], ['youtube.com', 'youtube'], ['youtu.be', 'youtube'],
  ['www.instagram.com', 'instagram'], ['instagram.com', 'instagram'],
  ['maps.app.goo.gl', 'google_maps'], ['www.google.com', 'google_maps'],
]);
const GOOGLE_SHORT_HOST = 'maps.app.goo.gl';
const TRACKING_PARAM = /^(igsh|si|_t|_r|utm_.*)$/i;

/**
 * @param {unknown} raw
 * @returns {{ kind: 'tiktok'|'youtube'|'instagram'|'google_maps', url: string } | null}
 */
export function classifyLinkUrl(raw) {
  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  if (!s || s.length > LINK_LIMITS.maxUrlLength || s.includes('\\')) return null;
  let u;
  try { u = new URL(s); } catch { return null; }
  if (u.protocol !== 'https:' || u.username || u.password || u.port) return null;
  const kind = HOST_KIND.get(u.hostname);
  if (!kind) return null;
  if (u.hostname === 'www.google.com' && u.pathname !== '/maps' && !u.pathname.startsWith('/maps/')) return null;
  for (const key of [...u.searchParams.keys()]) {
    if (TRACKING_PARAM.test(key)) u.searchParams.delete(key);
  }
  u.hash = '';
  return { kind, url: u.href };
}

/** 본문을 64KB 까지만 흘려 읽는다. 넘으면 끊고 null. */
async function readCappedText(res) {
  const max = LINK_LIMITS.maxResponseBytes;
  if (!res.body || typeof res.body.getReader !== 'function') {
    const t = await res.text();
    return Buffer.byteLength(t) > max ? null : t;
  }
  const reader = res.body.getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function dropBody(res) {
  try { if (res && res.body && typeof res.body.cancel === 'function') res.body.cancel().catch(() => {}); } catch { /* 무시 */ }
}

function oembedEndpoint(link, env) {
  const u = encodeURIComponent(link.url);
  if (link.kind === 'tiktok') return `https://www.tiktok.com/oembed?url=${u}`;
  if (link.kind === 'youtube') return `https://www.youtube.com/oembed?format=json&url=${u}`;
  if (link.kind === 'instagram') {
    const token = String((env && env.INSTAGRAM_OEMBED_TOKEN) || '').trim();
    // ponytail: Graph 버전 v22.0 은 토큰이 생겼을 때 실제 응답으로 확인한다(1차는 토큰 없이 나감 — 운영자 답 3).
    return token ? `https://graph.facebook.com/v22.0/instagram_oembed?omitscript=true&url=${u}&access_token=${encodeURIComponent(token)}` : null;
  }
  return null;
}

async function readOembed(link, fetchImpl, env, signal) {
  const endpoint = oembedEndpoint(link, env);
  if (!endpoint) return null;
  const res = await fetchImpl(endpoint, { redirect: 'manual', signal, headers: { accept: 'application/json' } });
  if (!res || res.status !== 200) { dropBody(res); return null; }
  const body = await readCappedText(res);
  if (body === null) return null;
  let data;
  try { data = JSON.parse(body); } catch { return null; }
  const title = data && typeof data.title === 'string' ? data.title.trim() : '';
  return title ? { text: title.slice(0, LINK_LIMITS.maxTextLength) } : null;
}

/** 구글 지도 긴 주소 글자에서 이름·좌표. 좌표는 장소 표시(!3d!4d)를 먼저, 없으면 화면 중심(@). */
function googlePin(href) {
  const u = new URL(href);
  const m = u.pathname.match(/^\/maps\/place\/([^/]+)/);
  let name = m ? m[1].replace(/\+/g, ' ') : (u.searchParams.get('q') || '');
  if (m) {
    try { name = decodeURIComponent(name); } catch { /* 깨진 % — 글자 그대로 */ }
  }
  name = name.replace(/\s+/g, ' ').trim().slice(0, 200);
  if (!name) return null;
  const c = href.match(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/) || u.pathname.match(/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/);
  const lat = c ? Number(c[1]) : NaN;
  const lng = c ? Number(c[2]) : NaN;
  return Number.isFinite(lat) && Number.isFinite(lng) ? { text: name, pin: { name, lat, lng } } : { text: name };
}

async function readGoogleMaps(link, fetchImpl, signal) {
  let current = link.url;
  for (let hop = 0; ; hop += 1) {
    const c = classifyLinkUrl(current);
    if (!c || c.kind !== 'google_maps') return null;
    if (new URL(c.url).hostname !== GOOGLE_SHORT_HOST) return googlePin(c.url);
    if (hop >= LINK_LIMITS.maxRedirects) return null; // 4번째 넘겨주기는 따라가지 않는다
    const res = await fetchImpl(c.url, { redirect: 'manual', signal });
    dropBody(res);
    const loc = res && res.status >= 300 && res.status < 400 ? res.headers.get('location') : null;
    if (!loc) return null;
    current = new URL(loc, c.url).href; // 상대 Location 풀기 → 다음 바퀴에서 허용 목록 다시 검사
  }
}

async function readLink(link, fetchImpl, env, signal) {
  if (link.kind === 'google_maps') return readGoogleMaps(link, fetchImpl, signal);
  return readOembed(link, fetchImpl, env, signal);
}

/**
 * @param {{ kind: string, url: string }} link  classifyLinkUrl 의 결과
 * @param {{ fetchImpl?: typeof fetch, env?: Record<string, string|undefined> }} [opts]
 * @returns {Promise<{ text: string, pin?: { name: string, lat: number, lng: number } } | null>} 던지지 않는다.
 */
export async function fetchLinkInfo(link, { fetchImpl = globalThis.fetch, env = process.env } = {}) {
  const checked = link && classifyLinkUrl(link.url);
  if (!checked || checked.kind !== link.kind || typeof fetchImpl !== 'function') return null;
  const ac = new AbortController();
  let timer;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => { ac.abort(); resolve(null); }, LINK_LIMITS.timeoutMs);
  });
  try {
    return await Promise.race([readLink(checked, fetchImpl, env, ac.signal).catch(() => null), timeout]);
  } finally {
    clearTimeout(timer);
  }
}
