/**
 * POST /api/link-places — "가고 싶은 곳 링크" → 장소 카드 (꼭 갈 곳 1차 A2, 2026-12-09).
 *
 * 요청 { url?, text?, cities: string[], language } — url 이 주소 꼴이 아니거나 없으면 text(2자 이상)로 찾는다.
 * 응답 { status: 'ok'|'candidates'|'not_found'|'unsupported'|'rate_limited'|'unavailable', kind?, places: LinkPlace[] }
 *   LinkPlace = 9칸(api/_shared/mustVisitPlaces.js) + { rating?, photo?, evidence, inTripCity, alternatives? } — 식이 근거 칸 없음.
 * HTTP: rate_limited 429, unavailable 503, POST 아님 405, 나머지 200. 어떤 경우에도 500 을 내지 않는다.
 *
 * 지키는 것
 * - POST 만. CORS 머리를 달지 않는다(우리 화면만 부른다 — '*' 를 달면 다른 사이트가 방문자 브라우저로 link 장부를 비운다).
 * - 운영(VERCEL_ENV=production)에서 한국 시각 오늘이 LINK_PLACES_OPEN_DATE 보다 앞이면 503 — IP 세기·바깥 요청·LLM 보다 먼저.
 *   미리보기·dev 는 늘 열림. 처리방침 개정 발효일까지 닫아 두는 스위치다(발효 뒤에는 걷어낸다 — 정비 목록).
 * - IP 시간당 20번(link_places_rate_limits — privacy-retention-sweep 이 지운다). LLM 은 요청 1번에 1번, 장부 'link', 하루 ≤ 100.
 * - 시간: 링크 5초(linkSource) + LLM 6초 전체 마감(linkPlaceMatch) + 네이버 2초 = 13초. vercel.json "api/*.js" maxDuration 30 이 걸린다.
 * - 링크·글·근거 문장은 저장하지 않고 로그에도 남기지 않는다(로그 = 종류·상태·개수·오류 코드만).
 */
import { initAdminDb } from './_shared/firebase-admin.js';
import { checkIpRateLimit, getClientIp } from './_shared/ip-rate-limit.js';
import { createLlmModel } from './_shared/llm/index.js';
import { classifyLinkUrl, fetchLinkInfo, LINK_LIMITS } from './_shared/linkSource.js';
import { matchLinkPlaces } from './_shared/linkPlaceMatch.js';

export const config = { runtime: 'nodejs' };

// 이 칸을 적은 처리방침 판의 발효일(이 날 한국 시각 0시에 열림). 글자 그대로 적는다 — PRIVACY_EFFECTIVE_DATE 를 가리키면
// 다음 개정 대기 때 칸이 다시 숨는다. 화면 짝 = src/pages/privacyVersions.ts LINK_PLACES_OPEN_DATE(A5) — 두 값은 같아야 한다.
// 값 = 이 칸을 적은 처리방침 2026-12-17 판의 시행일(운영자 2026-12-13: #1555 를 그 판에 합침).
export const LINK_PLACES_OPEN_DATE = '2026-12-17';

const LANGS = ['ko', 'en', 'ja', 'zh'];
const MAX_CITIES = 5;
const LLM_TIMEOUT_MS = 6000;
const JSON_HEADERS = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };

const kstToday = (ms) => new Date(ms + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
const isOpen = () => process.env.VERCEL_ENV !== 'production' || kstToday(Date.now()) >= LINK_PLACES_OPEN_DATE;

const HAS_SCHEME = /^[a-z][a-z0-9+.-]*:\/\//i; // "Onion: Anguk" 같은 가게 이름은 주소로 보지 않는다
const BARE_HOST_PATH = /^[a-z0-9-]+(\.[a-z0-9-]+)+\//i; // youtu.be/abc, www.tiktok.com/@a … (앞에 https 없이 붙여 넣은 것)

/** 본문 정리 — 던지지 않는다. url 칸이 주소 꼴이 아니면 가게 이름으로 보고 text 로 옮긴다. */
export function normalizeLinkPlacesBody(raw) {
  let b = raw;
  if (typeof b === 'string') {
    try { b = JSON.parse(b); } catch { b = null; }
  }
  if (!b || typeof b !== 'object' || Array.isArray(b)) b = {};
  const urlRaw = typeof b.url === 'string' ? b.url.trim() : '';
  let text = typeof b.text === 'string' ? b.text.trim() : '';
  let url = '';
  if (HAS_SCHEME.test(urlRaw)) url = urlRaw;
  else if (BARE_HOST_PATH.test(urlRaw)) url = `https://${urlRaw}`;
  else if (urlRaw && !text) text = urlRaw;
  text = text.slice(0, LINK_LIMITS.maxTextLength);
  if (text.length < 2) text = '';
  const cities = Array.isArray(b.cities)
    ? b.cities.filter((c) => typeof c === 'string' && c.trim()).slice(0, MAX_CITIES).map((c) => c.trim().toLowerCase().slice(0, 60))
    : [];
  const language = LANGS.includes(b.language) ? b.language : 'en';
  return { url, text, cities, language };
}

function makeModel() {
  const cap = Math.min(100, Number(process.env.LLM_DAILY_CALL_LIMIT) || 300);
  // ponytail: link 장부 상한은 ctx.env 로 넘긴다 — llm/index.js 에 인자를 만드는 것은 2차
  return createLlmModel({ generationConfig: { temperature: 0, maxOutputTokens: 800 } }, {
    role: 'classifier',
    stage: 'link_places',
    ledger: 'link',
    timeoutMs: LLM_TIMEOUT_MS,
    env: { ...process.env, LLM_DAILY_CALL_LIMIT: String(cap > 0 ? cap : 100) },
  });
}

function send(res, status, payload, extraHeaders) {
  res.writeHead(status, extraHeaders ? { ...JSON_HEADERS, ...extraHeaders } : JSON_HEADERS);
  res.end(JSON.stringify(payload));
}
function done(res, status, kind, places) {
  console.log(`[link-places] kind=${kind || 'text'} status=${status} places=${places.length}`);
  return send(res, 200, kind ? { status, kind, places } : { status, places });
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return send(res, 405, { error: 'METHOD_NOT_ALLOWED' }, { Allow: 'POST' });
  if (!isOpen()) return send(res, 503, { status: 'unavailable', places: [] });
  try {
    // 비용 DoS: 무인증 + LLM·네이버·바깥 요청. db 없으면 fail-open(다른 끝점과 같음).
    const rate = await checkIpRateLimit({ db: initAdminDb('link-places'), ip: getClientIp(req), collection: 'link_places_rate_limits', maxRequests: 20, errorLabel: 'link lookups' });
    if (!rate.ok) return send(res, 429, { status: 'rate_limited', code: 'RATE_LIMITED', places: [] }, { 'Retry-After': String(rate.retryAfterSec) });

    const input = normalizeLinkPlacesBody(req.body);
    let kind;
    let text = input.text;
    let pin = null;
    if (input.url) {
      const link = classifyLinkUrl(input.url);
      if (!link) return done(res, 'unsupported', undefined, []);
      kind = link.kind;
      if (!text) {
        const info = await fetchLinkInfo(link, { fetchImpl: globalThis.fetch, env: process.env });
        if (info && info.pin) pin = info.pin;
        else if (info) text = info.text.slice(0, LINK_LIMITS.maxTextLength);
      }
    }
    if (!text && !pin) return done(res, 'not_found', kind, []);

    const result = await matchLinkPlaces({ text, pin, cities: input.cities, language: input.language, model: pin ? null : makeModel() });
    return done(res, result.status, kind, result.places);
  } catch (e) {
    console.warn(`[link-places] unavailable code=${String((e && e.code) || 'error').slice(0, 40)}`);
    return send(res, 503, { status: 'unavailable', places: [] });
  }
}
