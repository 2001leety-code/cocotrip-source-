/**
 * _exchange-rate.js — 실제 환율(1달러에 몇 원) 조회
 *
 * 관리자 매출·통계·손익·브리핑 화면의 "참고 원화"에만 쓴다. 손님에게 받는 값은 가격표 환율(_shared/exchange-rate.js)이다.
 *
 *   - getBooksRate()    — 관리자 화면용. 실제로 받은 환율과 받은 때. 믿을 환율이 없으면 null (화면은 달러만 보인다)
 *   - getExchangeRate() — 텔레그램 /rate · /stats · 일일 보고용. 끝까지 못 받으면 가격표 환율에 source 'fallback-hardcoded'
 *   - getUsdToKrw()     — 쿠폰 확인(applyPromoCode)용 숫자 하나
 *
 * 2026-12-26 운영자 결정 "실제 환율로 바꿔": 2026-05-13 의 하한 1,450원을 없앴다. 그 하한은 실시간 환율로 달러 값을
 *   만들던 때 결제를 지키려던 것이다. 2026-09-24 부터 손님 값은 고정 1,350원이라 매출의 원화만 크게 보이게 했다.
 *
 * 받는 순서: exchangerate-api(키) → exchangerate-api(공개) → frankfurter(ECB) → 네이버 금융.
 *   900~2,000원을 벗어난 값은 잘못 받은 것으로 보고 다음 곳에 묻는다.
 * 모두 실패하면 마지막으로 받은 실제 환율(7일 안)을 받은 날짜와 함께 쓴다. 그것도 없으면 지어내지 않는다.
 *
 * 캐시: Firestore `system/exchange_rate`, 6시간.
 */

import { USD_TO_KRW } from './_shared/exchange-rate.js';

const RATE_MIN = 900;
const RATE_MAX = 2000;
const LAST_KNOWN_MAX_MS = 7 * 24 * 60 * 60 * 1000;
const FALLBACK_SOURCE = 'fallback-hardcoded';
const CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6h
const FETCH_TIMEOUT_MS = 4500;

/** 1달러에 900~2,000원 사이의 숫자인가. 벗어나면 잘못 받은 값이다. */
export function isRealRate(rate) {
  return Number.isFinite(rate) && rate >= RATE_MIN && rate <= RATE_MAX;
}

// ── Firestore 캐시 ───────────────────────────────────────────────────────
async function readCache() {
  try {
    const { initAdminDb } = await import('./_shared/firebase-admin.js');
    const db = initAdminDb('exchange-rate');
    if (!db) return null;
    const snap = await db.collection('system').doc('exchange_rate').get();
    if (!snap.exists) return null;
    const data = snap.data() || {};
    if (!data.krwPerUsd || !data.fetchedAt) return null;
    const fetchedAt = data.fetchedAt.toDate ? data.fetchedAt.toDate() : new Date(data.fetchedAt);
    if (!(fetchedAt instanceof Date) || isNaN(fetchedAt.getTime())) return null;
    return {
      krwPerUsd: Number(data.krwPerUsd),
      usdPerKrw: Number(data.usdPerKrw) || (1 / Number(data.krwPerUsd)),
      fetchedAt,
      source: data.source || 'cache',
    };
  } catch (e) {
    console.warn('[exchange-rate] cache read failed:', e.message);
    return null;
  }
}

async function writeCache({ krwPerUsd, usdPerKrw, source, fetchedAt }) {
  try {
    const { initAdminDb } = await import('./_shared/firebase-admin.js');
    const db = initAdminDb('exchange-rate');
    if (!db) return;
    const ref = db.collection('system').doc('exchange_rate');
    // 급변 감지: 직전 캐시 rate 대비 3%+ 변화 시 운영자 알림 (가격·마케팅 타이밍 판단용).
    try {
      const prev = await ref.get();
      const prevRate = prev.exists ? Number(prev.data()?.krwPerUsd) : 0;
      if (prevRate > 0 && Number.isFinite(krwPerUsd) && krwPerUsd > 0) {
        const pct = (Math.abs(krwPerUsd - prevRate) / prevRate) * 100;
        if (pct >= 3) {
          const { throttledTelegramAlert } = await import('./_shared/telegram-throttle.js');
          await throttledTelegramAlert({
            key: 'fx-spike',
            message: `💱 환율 급변 감지\n직전 ₩${Math.round(prevRate)} → 현재 ₩${Math.round(krwPerUsd)} (${pct.toFixed(1)}% 변화)\nsource: ${source}\n→ USD 가격·마케팅 타이밍 점검 (floor/sanity 는 결제 보호용, 급변 통지는 별도)`,
            severity: pct >= 7 ? 'high' : 'medium',
          });
        }
      }
    } catch (alertErr) {
      console.warn('[exchange-rate] spike alert failed:', alertErr.message);
    }
    await ref.set({
      krwPerUsd,
      usdPerKrw,
      source,
      fetchedAt,
    }, { merge: false });
  } catch (e) {
    console.warn('[exchange-rate] cache write failed:', e.message);
  }
}

function isCacheFresh(fetchedAt) {
  if (!fetchedAt) return false;
  return (Date.now() - fetchedAt.getTime()) < CACHE_TTL_MS;
}

// ── 외부 API 호출자들 ────────────────────────────────────────────────────
async function fetchFromExchangerateApiKeyed(timeout) {
  const apiKey = (process.env.EXCHANGE_RATE_API_KEY || '').trim();
  if (!apiKey) return null;
  try {
    const url = `https://v6.exchangerate-api.com/v6/${apiKey}/pair/USD/KRW`;
    const res = await fetch(url, { signal: AbortSignal.timeout(timeout) });
    if (!res.ok) return null;
    const json = await res.json();
    if (json.result !== 'success') return null;
    const rate = Number(json.conversion_rate);
    if (!rate || rate <= 0) return null;
    return { krwPerUsd: rate, source: 'exchangerate-api(keyed)' };
  } catch { return null; }
}

async function fetchFromExchangerateApiOpen(timeout) {
  try {
    const res = await fetch('https://api.exchangerate-api.com/v4/latest/USD', {
      signal: AbortSignal.timeout(timeout),
    });
    if (!res.ok) return null;
    const json = await res.json();
    const rate = Number(json?.rates?.KRW);
    if (!rate || rate <= 0) return null;
    return { krwPerUsd: rate, source: 'exchangerate-api(open)' };
  } catch { return null; }
}

async function fetchFromFrankfurter(timeout) {
  try {
    const res = await fetch('https://api.frankfurter.app/latest?from=USD&to=KRW', {
      signal: AbortSignal.timeout(timeout),
    });
    if (!res.ok) return null;
    const json = await res.json();
    const rate = Number(json?.rates?.KRW);
    if (!rate || rate <= 0) return null;
    return { krwPerUsd: rate, source: 'frankfurter.app' };
  } catch { return null; }
}

async function fetchFromNaverFinance(timeout) {
  // Naver Finance — fragile scraping. HTML 구조 변경 시 작동 안 함.
  // 환율 페이지: USD/KRW
  try {
    const res = await fetch('https://finance.naver.com/marketindex/exchangeDetail.naver?marketindexCd=FX_USDKRW', {
      signal: AbortSignal.timeout(timeout),
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; CocoTripBot/1.0)',
      },
    });
    if (!res.ok) return null;
    const html = await res.text();
    // <p class="no_today"><em><span class="...">1,380<span ...>.50</span>
    // 또는 <strong>1,380.50</strong> 등 다양한 패턴 시도
    const patterns = [
      /<p[^>]*class="[^"]*no_today[^"]*"[^>]*>[\s\S]*?<em[^>]*>([\d,]+\.\d+)/,
      /id="quote_p"[^>]*>([\d,]+\.\d+)/,
      />([\d,]{4,})\s*<\/em>/,
    ];
    for (const re of patterns) {
      const m = html.match(re);
      if (m) {
        const rate = Number(String(m[1]).replace(/,/g, ''));
        if (rate && rate > 0) return { krwPerUsd: rate, source: 'naver-finance' };
      }
    }
    return null;
  } catch { return null; }
}

// ── 메인 fetch (캐시 우선) ──────────────────────────────────────────────
async function fetchFresh(cached) {
  const fetchers = [
    fetchFromExchangerateApiKeyed,
    fetchFromExchangerateApiOpen,
    fetchFromFrankfurter,
    fetchFromNaverFinance,
  ];

  for (const fn of fetchers) {
    try {
      const result = await fn(FETCH_TIMEOUT_MS);
      if (result && isRealRate(result.krwPerUsd)) {
        const fetchedAt = new Date();
        const out = {
          krwPerUsd: result.krwPerUsd,
          usdPerKrw: 1 / result.krwPerUsd,
          source: result.source,
          fetchedAt,
        };
        // best-effort 캐시 쓰기 (실패 무시)
        await writeCache(out);
        return out;
      }
    } catch (e) {
      console.warn(`[exchange-rate] fetcher ${fn.name} failed:`, e.message);
    }
  }

  // 모두 실패 → 마지막으로 받은 실제 환율. 받은 때를 그대로 넘겨 화면이 며칠 것인지 말할 수 있게 한다.
  if (cached && isRealRate(cached.krwPerUsd) && Date.now() - cached.fetchedAt.getTime() <= LAST_KNOWN_MAX_MS) return cached;

  return { krwPerUsd: USD_TO_KRW, usdPerKrw: 1 / USD_TO_KRW, source: FALLBACK_SOURCE, fetchedAt: new Date() };
}

/**
 * 환율 풀 메타데이터 조회 (Firestore 6h 캐시)
 * @returns {Promise<{ krwPerUsd: number, usdPerKrw: number, fetchedAt: Date, source: string }>}
 */
export async function getExchangeRate() {
  const cached = await readCache();
  if (cached && isCacheFresh(cached.fetchedAt) && isRealRate(cached.krwPerUsd)) {
    return cached;
  }
  return fetchFresh(cached);
}

/**
 * 관리자 화면의 참고 원화용 실제 환율. 실제로 받은 값이 없으면 null — 다른 숫자로 채우지 않는다.
 * @returns {Promise<{ krwPerUsd: number, source: string, fetchedAt: Date } | null>}
 */
export async function getBooksRate() {
  try {
    const { krwPerUsd, source, fetchedAt } = await getExchangeRate();
    if (source !== FALLBACK_SOURCE && isRealRate(krwPerUsd)) return { krwPerUsd, source, fetchedAt };
  } catch (e) {
    console.warn('[exchange-rate] getBooksRate failed:', e.message);
  }
  return null;
}

/** 쿠폰 확인용 숫자 하나. 차터·투어 쿠폰은 가격표 환율을 따로 쓰므로 손님 값에는 닿지 않는다. */
export async function getUsdToKrw() {
  try {
    return (await getExchangeRate()).krwPerUsd;
  } catch (e) {
    console.warn('[exchange-rate] getUsdToKrw failed:', e.message);
  }
  return USD_TO_KRW;
}
