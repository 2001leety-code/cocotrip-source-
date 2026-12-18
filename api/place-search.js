/**
 * GET /api/place-search?query=롯데호텔&limit=10&lang=en
 *
 * Naver Local Search API proxy — 사용자 자유 입력 → 비즈니스/장소 후보 반환.
 * 사용처: src/components/charter/AddressAutocomplete.tsx — 차터 위저드의 출발/도착 주소 자동완성.
 *
 * 정확도 우선 — Naver Local Search 는 한국 비즈니스 색인이 가장 풍부하다 (구글/카카오 대비).
 * 응답 좌표: 현행 API 는 WGS84 × 1e7 정수, 구형은 TM128 (KATEC) × 10 —
 * naverCoordToWgs84 가 포맷을 감지해 WGS84 (lat/lng) 로 변환해서 전달한다.
 *
 * PR-S — 외국인 자동완성 정확도 4-layer:
 *   `?lang=en|ja|zh` 파라미터 전달 시 name/address/category 를 해당 언어로 번역.
 *   - originalText 별도 필드로 보존 (운영자 어드민 + 백엔드 추적용)
 *   - lang=ko 또는 미지정 → 한글 그대로
 *   - 번역 흐름: Firestore 캐시 → 매핑 테이블 → Gemini → 원문 fallback
 *
 * 환경변수 fallback (운영자가 어떤 키로 등록했는지 모르므로 모두 시도):
 *   1. NAVER_LOCAL_SEARCH_CLIENT_ID + NAVER_LOCAL_SEARCH_SECRET
 *   2. NAVER_DEVELOPERS_CLIENT_ID + NAVER_DEVELOPERS_SECRET
 *   3. NAVER_CLIENT_ID + NAVER_CLIENT_SECRET (기존 ai-planner 와 호환)
 *   4. NCP_CLIENT_ID + NCP_CLIENT_SECRET (마지막 fallback — 단, NCP 키와 Naver
 *      Developers Local Search 키는 시스템이 다르므로 401 가능; 그래도 fallback 시도).
 *
 * "모두 시도"는 요청 레벨: 앞 순위 키가 등록돼 있어도 Naver 가 401/403 으로
 * 거부하면 (만료·앱 삭제) 다음 키쌍으로 재시도한다. 성공한 키쌍은 module scope
 * 에 기억해 cold start 후 첫 요청만 폴백 비용을 낸다.
 *
 * 출력:
 *   { items: [ { name, address, roadAddress, category, lat, lng, tel,
 *                originalName?, originalAddress?, originalRoadAddress?, originalCategory?,
 *                translationSource? } ],
 *     lang: 'ko'|'en'|'ja'|'zh' }
 *   에러: 4xx/5xx + { error: 'CODE', detail?: string }
 */

import axios from 'axios';
import { translatePlaceNames, toKoreanPlaceQuery } from './_shared/translator.js';

import { initAdminDb } from './_shared/firebase-admin.js';
import { checkIpRateLimit, getClientIp } from './_shared/ip-rate-limit.js';
import { stripTags, naverCoordToWgs84, resolveCredentialCandidates, searchWithCredentialFallback, searchNaverLocal } from './_shared/naverLocalSearch.js';
const _rateDb = initAdminDb('place-search');

export const maxDuration = 15;
export const config = { runtime: 'nodejs' };

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};
const JSON_CORS = { ...CORS, 'Content-Type': 'application/json' };
const SEARCH_LEDGER = { ledger: 'search' }; // LLM 하루 장부 llm_guard/{날짜}_search (llm/index.js)

// 2026-11-16: 장소 검색 도우미는 공용 모듈(_shared/naverLocalSearch.js)로 옮겼다 — 예전 이름 그대로 다시 내보낸다.
export { naverCoordToWgs84, resolveCredentialCandidates, searchWithCredentialFallback };

// 마지막으로 성공한 키쌍 source — warm instance 는 죽은 앞순위 키를 건너뛴다.
let lastGoodSource = null;

// 2026-12-09 묶음 1: 네이버는 한글 색인이라 외국어를 그대로 물으면 엉뚱한 곳이 나온다("Wolsongjeong" → 고성 식당).
// 외국어 화면 + 검색어에 한글 없음 + (영문 4자 이상 또는 한자·가나 2자 이상) 일 때만 한글 검색어로 한 번 더 찾는다.
const HANGUL_RE = /[가-힯ᄀ-ᇿ㄰-㆏]/; // 한글 음절·자모 (translator.js HANGUL_RE 와 같은 범위)
function wantsKoreanQuery(q, lang) {
  if (lang === 'ko' || HANGUL_RE.test(q)) return false;
  return (q.match(/[A-Za-z]/g) || []).length >= 4 || (q.match(/[぀-ヿㇰ-ㇿ一-鿿]/g) || []).length >= 2; // 가나·한자
}

// 2026-12-19 web-10-03: 운영 실측 — "롯데호텔" 은 호텔 안 식당만, "명동"·"이태원" 은 주민센터가 첫 줄로 온다.
// 맞는 줄이 없을 때만 낱말을 붙여 한 번 더 찾는다 → { query, category: 앞에 올릴 분류의 앞부분 }, 필요 없으면 null.
// "스테이"는 일부러 뺐다("스테이크"에 걸린다). 강남 → 강남구청, 홍대 → 홍익대학교는 이 규칙으로 안 고친다.
const LODGING_RE = /호텔|리조트|게스트하우스|호스텔|모텔|펜션|레지던스|민박|숙소/;
const isLodging = (it) => it.category.startsWith('숙박');
const isTownOffice = (it) => it.category.includes('행정복지센터');
const squash = (s) => String(s || '').replace(/\s+/g, '');
// rows = 화면에 나갈 줄, koRows = 한글 검색 결과만. 숙박 줄이 있는지는 koRows 로 본다 — 외국어 그대로 찾은 결과에는 이름만 비슷한
// 다른 호텔이 끼어든다(2026-12-19 실측: "Lotte Hotel Seoul" 10줄의 8번째가 프레지던트 호텔이라 롯데호텔을 안 찾았다).
function extraSearchFor(koText, typed, rows, koRows) {
  const hasLodging = koRows.some(isLodging);
  // 친 이름 그대로인 곳이 있으면(호텔 안 식당 이름, 영문 상호 등) 그 줄을 첫 줄로 둔다.
  const hasExactName = rows.some((it) => [koText, typed].some((q) => squash(it.name).toLowerCase() === squash(q).toLowerCase()));
  if (LODGING_RE.test(koText) && !koText.includes('숙박') && !hasLodging && !hasExactName) {
    return { query: `${koText} 숙박`, category: '숙박' };
  }
  if (rows.length > 0 && isTownOffice(rows[0]) && !/주민센터|행정복지센터|동사무소|구청|시청|거리$|\d동$/.test(koText)) {
    return { query: `${koText}거리`, category: '여행,명소' };
  }
  return null;
}
const EXTRA_SEARCH_UNTIL_MS = 4000; // 시작 뒤 이 시간이 지났으면 더 찾지 않는다: 4 + 더 찾기 2.5 + 번역 8 < maxDuration 15초
const EXTRA_SEARCH_TIMEOUT_MS = 2500;
const EXTRA_ROWS_MAX = 3; // limit=5 로 부르는 화면에서도 예전 첫 줄이 남게

// searchNaverLocal 한 줄 → 응답 줄 모양.
const toRow = (k) => ({ name: k.title, address: k.address, roadAddress: k.roadAddress, category: k.category, tel: '', lat: k.lat, lng: k.lng });
const keyOf = (it) => `${it.name}|${it.lat}|${it.lng}`;
// 같은 곳(이름+좌표)은 먼저 나온 줄 한 번만.
function uniqueRows(rows) {
  const seen = new Set();
  return rows.filter((it) => !seen.has(keyOf(it)) && seen.add(keyOf(it)));
}

// 네이버 주소는 끝에 " " + 가게 이름이 붙는 일이 많다(`…사직로 161 경복궁`). 그 이름을 뗀 앞부분 — 없으면 null.
// 번역은 앞부분만 보내고 응답에서 이름 칸 번역을 붙인다: 같은 가게가 이름 칸과 주소 칸에서 다르게 적히지 않게
// (2026-12-09 미리보기 실측: 이름이 붙은 주소 36칸 중 5칸 — `Ihwa Sikdang` / `Ihwa Restaurant`).
// ponytail: 글자 그대로 비교 — 띄어쓰기가 다르거나 이름 뒤에 층·호가 붙은 주소는 예전처럼 통째로 번역한다.
function addressWithoutName(address, name) {
  const a = String(address || '').trim();
  const n = String(name || '').trim();
  if (!n || !a.endsWith(` ${n}`)) return null;
  return a.slice(0, a.length - n.length).trim() || null;
}

export default async function handler(req, res) {
  const startedAt = Date.now();
  if (req.method === 'OPTIONS') {
    res.writeHead(200, CORS);
    return res.end();
  }
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.writeHead(405, JSON_CORS);
    return res.end(JSON.stringify({ error: 'METHOD_NOT_ALLOWED' }));
  }

  // 비용 DoS: 무인증 + Naver Local Search(호출당 비용). per-IP 시간당 30건. db 없으면 fail-open.
  const _rate = await checkIpRateLimit({ db: _rateDb, ip: getClientIp(req), collection: 'place_search_rate_limits', maxRequests: 30, errorLabel: 'searches' });
  if (!_rate.ok) {
    res.writeHead(_rate.status, { ...JSON_CORS, 'Retry-After': String(_rate.retryAfterSec) });
    return res.end(JSON.stringify({ error: _rate.error, code: 'RATE_LIMITED' }));
  }

  const queryRaw = (req.query?.query ?? req.query?.q ?? '').toString().trim();
  const limitRaw = parseInt((req.query?.limit ?? '10').toString(), 10);
  const limit = Math.min(15, Math.max(1, isNaN(limitRaw) ? 10 : limitRaw));

  // PR-S: 사용자 언어 — 한국어 사용자 (운영자 본인 포함) 는 한글 그대로.
  const langRaw = (req.query?.lang ?? '').toString().trim().toLowerCase();
  const lang = ['en', 'ja', 'zh'].includes(langRaw) ? langRaw : 'ko';

  if (!queryRaw || queryRaw.length < 2) {
    res.writeHead(400, JSON_CORS);
    return res.end(JSON.stringify({ error: 'QUERY_TOO_SHORT', detail: 'min 2 chars' }));
  }

  const candidates = resolveCredentialCandidates();
  if (!candidates.length) {
    console.error('[place-search] no credentials — checked NAVER_LOCAL_SEARCH_*, NAVER_DEVELOPERS_*, NAVER_CLIENT_*, NCP_CLIENT_*');
    res.writeHead(500, JSON_CORS);
    return res.end(JSON.stringify({ error: 'CREDENTIALS_NOT_CONFIGURED' }));
  }

  // 묶음 1: 한글 검색어 만들기는 첫 네이버 호출과 나란히 시작한다(기다리는 시간 줄이기). throw 안 함, 실패 = null.
  const koQueryPromise = wantsKoreanQuery(queryRaw, lang) ? toKoreanPlaceQuery(queryRaw) : null;

  // ── Naver Local Search API ──────────────────────────────────────────────
  // https://openapi.naver.com/v1/search/local.json
  // 파라미터: query (필수), display (1-30, 기본 5), sort=random|comment
  const url = 'https://openapi.naver.com/v1/search/local.json';
  try {
    const doRequest = (creds) => axios.get(url, {
      params: {
        query: queryRaw,
        display: limit,
        sort: 'random', // 'comment' = 리뷰 많은 순
      },
      headers: {
        'X-Naver-Client-Id': creds.id,
        'X-Naver-Client-Secret': creds.secret,
        // 일부 SDK 가 Accept-Language 없으면 4xx 반환
        'Accept': 'application/json',
      },
      timeout: 8000,
      validateStatus: () => true, // 401/4xx 도 직접 처리
    });

    const { upstream, source, rejected } = await searchWithCredentialFallback(candidates, doRequest, lastGoodSource);
    for (const r of rejected) {
      console.error(`[place-search] auth error ${r.status} from ${r.source} — trying next key pair:`, r.data);
    }

    if (!upstream) {
      res.writeHead(401, JSON_CORS);
      return res.end(JSON.stringify({
        error: 'AUTH_FAILED',
        detail: `${rejected.map((r) => r.source).join(', ')} all rejected — check Naver Developers Local Search key registration`,
      }));
    }

    if (source !== lastGoodSource) {
      // 운영자가 로그에서 살아있는 키 / 죽은 키를 식별할 수 있도록 남긴다.
      console.log(`[place-search] source=${source}${rejected.length ? ` (fell back past: ${rejected.map((r) => r.source).join(', ')})` : ''}`);
      lastGoodSource = source;
    }

    if (upstream.status !== 200) {
      console.error(`[place-search] upstream ${upstream.status}:`, upstream.data);
      res.writeHead(502, JSON_CORS);
      return res.end(JSON.stringify({ error: 'UPSTREAM_ERROR', status: upstream.status }));
    }

    const items = Array.isArray(upstream.data?.items) ? upstream.data.items : [];
    const rawOut = [];
    for (const it of items) {
      const coord = naverCoordToWgs84(it.mapx, it.mapy);
      if (!coord) continue; // 좌표 변환 실패한 항목은 사용자 픽 불가 — drop
      rawOut.push({
        name: stripTags(it.title),
        address: stripTags(it.address),
        roadAddress: stripTags(it.roadAddress),
        category: stripTags(it.category),
        tel: stripTags(it.telephone),
        lat: coord.lat,
        lng: coord.lng,
      });
    }

    // 묶음 1: 한글 검색어가 나오면 네이버를 한 번 더 — 그 결과를 앞에 두고, 같은 곳(이름+좌표)은 한 번만,
    // 번역 전에 limit 개로 자른다(번역 LLM 호출 수가 늘지 않게). 둘째 검색 실패(null)·0건 = 예전 결과 그대로.
    // LLM 답은 검색어로만 쓴다 — 좌표·이름은 네이버 결과 그대로.
    let picked = rawOut;
    let koRows = rawOut; // 한글로 쳤으면 첫 검색이 곧 한글 검색이다
    let queryKo = null;
    const koQuery = koQueryPromise ? await koQueryPromise : null;
    if (koQuery) {
      const koItems = await searchNaverLocal(koQuery, { display: limit, timeoutMs: 3000 });
      if (Array.isArray(koItems) && koItems.length > 0) {
        koRows = koItems.map(toRow);
        const merged = uniqueRows([...koRows, ...rawOut]);
        // 자르기 전에 줄을 세운다(2026-12-09 미리보기 실측: 호텔을 한글로 찾으면 "호텔 안 식당" 5줄이 앞을 채워 진짜 호텔 줄이 잘렸다).
        //   ① 이름이 한글 검색어와 같은 줄(띄어쓰기 무시) ② 두 검색이 다 준 줄 ③ 나머지.
        //   sort 는 안정 정렬 → 같은 등급 안에서는 원래 순서(한글 검색 결과가 앞).
        const koKeys = new Set(koRows.map(keyOf));
        const rawKeys = new Set(rawOut.map(keyOf));
        const rank = (it) => {
          if (squash(it.name) === squash(koQuery)) return 0;
          const key = keyOf(it);
          return koKeys.has(key) && rawKeys.has(key) ? 1 : 2;
        };
        picked = merged.sort((a, b) => rank(a) - rank(b)).slice(0, limit);
        queryKo = koQuery;
      }
    }

    // 2026-12-19 web-10-03: 숙박 줄이 없거나 주민센터가 첫 줄이면 한 번 더 찾아 맞는 분류만 앞에 올린다(규칙 = extraSearchFor).
    // 올릴 줄이 없으면(실패·0건·다른 분류뿐) 아무것도 안 바꾼다. 번역 전에 limit 로 자른다 — 번역 호출 수는 그대로.
    const koText = queryKo || (HANGUL_RE.test(queryRaw) ? queryRaw : null);
    const extra = koText && Date.now() - startedAt <= EXTRA_SEARCH_UNTIL_MS ? extraSearchFor(koText, queryRaw, picked, koRows) : null;
    if (extra) {
      const found = await searchNaverLocal(extra.query, { display: 5, timeoutMs: EXTRA_SEARCH_TIMEOUT_MS });
      const raised = (found || []).map(toRow).filter((it) => it.category.startsWith(extra.category)).slice(0, EXTRA_ROWS_MAX);
      if (raised.length > 0) {
        // 나머지 줄: 호텔 검색이면 있던 숙박 줄이 먼저(영어 검색에만 나온 맞는 호텔이 5줄 화면에서 잘리지 않게), 거리 검색이면 주민센터가 맨 뒤.
        const front = extra.category === '숙박' ? isLodging : (it) => !isTownOffice(it);
        const rest = [...picked.filter(front), ...picked.filter((it) => !front(it))];
        picked = uniqueRows([...raised, ...rest]).slice(0, limit);
        queryKo = koText;
      }
    }

    // PR-S: lang='en'/'ja'/'zh' 면 name/address/roadAddress/category 일괄 번역.
    // 한국어 사용자 (lang='ko') 는 원문 그대로 — 운영자 본인 검수 + 한국어 외국인.
    let out = picked;
    if (lang !== 'ko') {
      // 줄마다 4칸(이름·주소·도로명·분류)을 한 배열로 펴서 번역 1번 — 검색 1번 = 번역 LLM 1번(같은 글은 번역기가 한 번만 보낸다).
      // 검색 전용 LLM 장부로 센다 — 검색이 많아도 무료 미리보기·채팅·일정 번역의 하루 상한을 안 깎는다.
      // 주소 끝에 가게 이름이 붙은 칸은 이름을 뗀 앞부분만 보낸다(addressWithoutName). 배열은 그대로 줄 × 4칸.
      const bases = picked.map((it) => [addressWithoutName(it.address, it.name), addressWithoutName(it.roadAddress, it.name)]);
      const texts = picked.flatMap((it, i) => [it.name, bases[i][0] || it.address, bases[i][1] || it.roadAddress, it.category]);
      const tr = await translatePlaceNames(texts, lang, SEARCH_LEDGER);
      out = picked.map((it, i) => {
        // 원문 보존 (운영자 어드민 + 백엔드 추적용)
        const original = {
          originalName: it.name,
          originalAddress: it.address,
          originalRoadAddress: it.roadAddress,
          originalCategory: it.category,
        };
        const [n, a, ra, c] = [0, 1, 2, 3].map((k) => tr[i * 4 + k]);
        // 번역 source 종합 — 하나라도 'fallback' 이면 클라이언트에 노출
        const sources = [n.source, a.source, ra.source, c.source];
        const translationSource = sources.includes('fallback')
          ? 'partial_fallback'
          : sources.includes('gemini')
            ? 'gemini'
            : sources.includes('mapping')
              ? 'mapping'
              : sources.includes('cache')
                ? 'cache'
                : 'original';
        // 뗀 이름은 응답 이름 칸에 나가는 글 그대로 붙인다 — 붙이는 모양 = 지금 모델이 내는 모양(미리보기 캐시 실측):
        // en 은 앞에 쉼표로(`Ihwa Sikdang Andong Branch, 276 Hahoe-ri, …` — 12/09 3건), ja·zh 는 큰 곳 → 작은 곳이라 끝에
        // (`…世宗路 1-1 景福宮` · `首尔特别市 钟路区 社稷路 161 景福宫` — 12/11).
        const name = n.text || it.name;
        const withName = (t, base, orig) => {
          if (!base) return t.text || orig;
          const rest = t.text || base; // 이름 뗀 주소의 번역
          return lang === 'en' ? `${name}, ${rest}` : `${rest} ${name}`;
        };
        return {
          ...it,
          name,
          address: withName(a, bases[i][0], it.address),
          roadAddress: withName(ra, bases[i][1], it.roadAddress),
          category: c.text || it.category,
          ...original,
          translationSource,
        };
      });
    }

    res.writeHead(200, {
      ...JSON_CORS,
      // 동일 query 5분 cache — 사용자 재입력 비용 절감
      'Cache-Control': 'public, max-age=300',
    });
    // queryKo = 서버가 줄을 다시 세웠을 때만(한글 검색 결과를 썼거나 숙박·거리 줄을 올렸다 — lang=ko 도).
    // 이 칸이 있으면 화면은 다시 줄 세우지 않는다(src/lib/placeSearch.ts orderPlaceResults). 안 바꿨으면 예전 응답 그대로.
    return res.end(JSON.stringify(queryKo ? { items: out, lang, queryKo } : { items: out, lang }));
  } catch (e) {
    console.error('[place-search] fetch error:', e?.message || e);
    res.writeHead(502, JSON_CORS);
    return res.end(JSON.stringify({ error: 'FETCH_FAILED', detail: e?.message }));
  }
}
