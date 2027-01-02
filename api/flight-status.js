// 인천공항 항공편 도착 조회 — data.go.kr 인천국제공항공사 공공API (무료).
// 고객이 항공편명(예: KE5760) 입력 → 예정 도착시간·터미널·게이트 자동 표시.
// 키 = process.env.AIRPORT_API_KEY (Vercel env, 하드코딩 금지).
// ⚠️ data.go.kr 는 https 가 Forbidden, http 로 호출해야 정상 (서버사이드라 안전).
//
// 🔧 2026-07-18 검색 미작동 fix (차터 전체점검):
//   1) 편명 정규화 — 공항 데이터 canonical 은 3자리 zero-pad(KE082, LO097)인데 구글/항공권 표기는
//      KE82·KE 82·KE0082 등 제각각 → 완전일치라 영원히 miss (prod 실증 KE82/KE0082/LO97 전부 실패).
//      canonicalFlightId 로 양쪽(입력·응답) 동일 정규화.
//   2) 예약일(date) 전달 — 미래편 API(DSOdp)는 조회일 기준 D+0~D+6 창 한정 + 날짜 파라미터 미지원.
//      창 밖 예약(차터는 통상 1주+ 전)은 조회 자체가 불가능한데 "편명 없음"으로 위장되던 것을
//      reason:'beyond_window' 로 정직하게 구분. 같은 편명이 창 내 여러 날 운항 시 예약일 인스턴스 우선.
//      매일 운항편이 '오늘' 인스턴스(오늘의 지연·게이트)로 미래 예약을 하이재킹하던 문제도 date 로 차단.
//   3) 실패 사유 구분 — not_found / beyond_window / past_date + HTTP 500(키)·502(upstream).
import { seasonalAdvice } from './_shared/icn-season.js';

export const config = { maxDuration: 15 };

const BASE = 'http://apis.data.go.kr/B551177';

// 편명 canonical 정규화 — 캐리어코드(2자리, 영숫자 혼용 허용) + 숫자부(선행 0 제거 후 3자리
// zero-pad, 4자리는 그대로) + 선택 접미문자. 비표준 입력은 원문(공백 제거) 유지.
//   KE82 · KE 82 · KE0082 → KE082 / LO97 → LO097 / KE5760 → KE5760 / 7C1403 → 7C1403
export function canonicalFlightId(raw) {
  const s = String(raw || '').trim().toUpperCase().replace(/[\s-]+/g, '');
  const m = s.match(/^([A-Z]{2}|[A-Z][0-9]|[0-9][A-Z])0*([0-9]{1,4})([A-Z]?)$/);
  if (!m) return s;
  const digits = m[2];
  const padded = digits.length >= 4 ? digits : digits.padStart(3, '0');
  return m[1] + padded + m[3];
}

// KST 기준 오늘 (YYYY-MM-DD) — 서버 TZ 무관.
export function kstTodayYmd(nowMs) {
  const ms = typeof nowMs === 'number' ? nowMs : Date.now();
  return new Date(ms + 9 * 3600 * 1000).toISOString().slice(0, 10);
}

export function addDaysYmd(ymdStr, n) {
  const d = new Date(`${ymdStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

// 예약일 vs 조회창 판정 — 'past' | 'beyond' | 'in_window'.
// 경계 규약(P10, 양끝 inclusive): 창 = [today, today+6] — 오늘(D+0)과 6일 후(D+6) 당일 포함.
//   date < today          → 'past'   (어제까지 — today 는 past 아님)
//   today ≤ date ≤ D+6    → 'in_window' (공공API DSOdp 데이터 범위와 동일)
//   date ≥ D+7            → 'beyond'
// 회귀 테스트: flight-status-normalize.test.ts (D+6 경계 포함·D+7 밖·월말 경계).
export function classifyDate(date, today) {
  if (date < today) return 'past';
  if (date > addDaysYmd(today, 6)) return 'beyond';
  return 'in_window';
}

// "0040" 또는 "202606290040" → "00:40"
function hhmm(s) {
  const t = String(s || '').slice(-4);
  return /^\d{4}$/.test(t) ? `${t.slice(0, 2)}:${t.slice(2)}` : '';
}
// "202606290040" → "2026-06-29"
function ymd(s) {
  const t = String(s || '');
  return t.length >= 8 && /^\d{8}/.test(t) ? `${t.slice(0, 4)}-${t.slice(4, 6)}-${t.slice(6, 8)}` : '';
}
// Match only the requested instance. A suffix is evidence of a possible
// relisting, never permission to substitute one flight for another.
function selectArrival(daily, weekly, flightId, date) {
  const uncertain = { found: false, flight: null, reason: 'ambiguous_arrival' };
  const day = date.replaceAll('-', '');
  if (!/^(?:[A-Z][A-Z0-9]|[0-9][A-Z])\d{3,4}[A-Z]?$/.test(flightId)) return uncertain;
  const family = flightId.replace(/[A-Z]$/, '');
  const valid = (stamp) => /^\d{8}(?:[01]\d|2[0-3])[0-5]\d$/.test(stamp)
    && Number.isFinite(Date.parse(ymd(stamp))) && new Date(ymd(stamp)).toISOString().startsWith(ymd(stamp));
  const rows = [...daily, ...weekly].filter((row) =>
    canonicalFlightId(row.flightId).replace(/[A-Z]$/, '') === family);

  // A relisting may be visible without the next regular flight. Check the
  // booked day and both adjacent calendar dates, independent of feed order.
  const adjacent = new Set([-1, 1].map((offset) => addDaysYmd(date, offset).replaceAll('-', '')));
  const alternatives = [];
  const code = (v) => String(v || '').trim().toUpperCase();
  const label = (row) => String(row.airport || '').trim().toUpperCase();
  let hit;
  for (const row of rows) {
    const id = canonicalFlightId(row.flightId);
    const scheduled = String(row.scheduleDateTime || '');
    const estimate = row.estimatedDateTime == null || row.estimatedDateTime === ''
      ? scheduled : String(row.estimatedDateTime);
    // HHMM alone cannot establish the arrival day, including a midnight delay.
    if (!valid(scheduled) || !valid(estimate)) return uncertain;
    const onDay = scheduled.startsWith(day) || estimate.startsWith(day);
    if (id !== flightId) {
      const destination = code(row.arrivalAirportCode);
      if (/^[A-Z]{3}$/.test(destination) && destination !== 'ICN') continue;
      const baseAndSuffix = id === family || flightId === family;
      if (onDay || (baseAndSuffix && [scheduled, estimate].some((t) => adjacent.has(t.slice(0, 8))))) {
        alternatives.push(row);
      }
      continue;
    }
    if (!onDay) continue;
    if (row.arrivalAirportCode && row.arrivalAirportCode !== 'ICN') return uncertain;
    if (!scheduled.startsWith(day) || !estimate.startsWith(day)) return uncertain;
    const codes = [row.terminalId, row.terminalid].filter((v) => v != null);
    if (!codes.length || codes.some((v) => v !== 'P01')) return uncertain;
    if (row.remark && !/^(scheduled|on time|정상|예정)$/i.test(String(row.remark).trim())) return uncertain;
    if (hit && (hit.scheduled !== scheduled || hit.estimate !== estimate
      || hit.row.airportCode !== row.airportCode || hit.row.gatenumber !== row.gatenumber)) return uncertain;
    // Without a shared origin code we cannot assume different names are translations.
    if (hit && !String(row.airportCode || '').trim() && label(hit.row) !== label(row)) return uncertain;
    if (!hit) hit = { row, scheduled, estimate };
  }
  // Only distinct, explicit airport codes disprove a possible shared route.
  // A missing origin or translated name cannot establish separate flights.
  const origin = code(hit?.row.airportCode);
  for (const other of alternatives) {
    const from = code(other.airportCode);
    if (!/^[A-Z]{3}$/.test(origin) || !/^[A-Z]{3}$/.test(from) || origin === from) return uncertain;
  }
  return hit ? { found: true, source: daily.includes(hit.row) ? 'today' : 'weekly', flight: mapFlight(hit.row) }
    : { found: false, flight: null, reason: 'not_found' };
}

function mapFlight(x) {
  return {
    flightId: x.flightId || '',
    airline: x.airline || '',
    scheduledTime: hhmm(x.scheduleDateTime),
    estimatedTime: hhmm(x.estimatedDateTime),
    date: ymd(x.scheduleDateTime),
    terminal: 'T1',
    gate: x.gatenumber || '',
    carousel: x.carousel || '',
    origin: x.airport || '',
    originCode: x.airportCode || '',
    status: x.remark || '',
  };
}

async function fetchJson(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`upstream ${r.status}`);
  const j = await r.json();
  const code = j && j.response && j.response.header && j.response.header.resultCode;
  if (code && code !== '00') throw new Error(`api ${code}`);
  const body = j?.response?.body;
  if (!body || body.items == null) throw new Error('missing arrival data');
  let items = body.items;
  if (items && !Array.isArray(items)) items = items.item ? [].concat(items.item) : [items];
  const rows = Array.isArray(items) ? items : [];
  if (Number(body.totalCount) > rows.length) throw new Error('incomplete arrival data');
  return rows;
}

export default function handler(req, res) {
  // TEST BRANCH ONLY, never merge: one invented flight (ZZ901) for the sandbox payment check. Two-minute life.
  if (process.env.VERCEL_ENV === 'preview' && process.env.PAYPAL_ENV === 'sandbox' && canonicalFlightId(req.query.flightId) === 'ZZ901') {
    return res.status(200).json({ ok: true, found: false, flight: null, reason: 'detail_advice', advice: {
      date: String(req.query.date || ''), flightId: 'ZZ901', scheduled: '14:05', changed: '14:05', arrived: false, suggestion: 'T2', expiresAt: Date.now() + 120000 } });
  }
  return flightStatus(req, res, null);
}

// The deployed entry point supplies no seasonal reader. Never enable via query.
export async function flightStatus(req, res, readSeasonPage, readers = {}) {
  const key = process.env.AIRPORT_API_KEY;
  if (!key && !readers.detail && !readers.season) return res.status(500).json({ ok: false, error: 'AIRPORT_API_KEY 미설정' });

  const flightId = canonicalFlightId(req.query.flightId);
  if (!flightId) return res.status(400).json({ ok: false, error: 'flightId 필요' });
  const requestedLang = String(req.query.lang || 'E').toUpperCase();
  const lang = /^[KEJC]$/.test(requestedLang) ? requestedLang : 'E';

  // 예약일 (필수, YYYY-MM-DD) — 프론트 Step5 가 state.startDate 전달. 창 밖이면 API 호출 없이
  // 정직 반환 (무료키 일일쿼터 절약 + "편명 없음" 오답 방지).
  const dateRaw = String(req.query.date || '');
  const date = /^\d{4}-\d{2}-\d{2}$/.test(dateRaw) ? dateRaw : null;
  const today = kstTodayYmd();
  if (!date || !Number.isFinite(Date.parse(date)) || !new Date(date).toISOString().startsWith(date)) {
    return res.status(200).json({ ok: true, found: false, flight: null, reason: 'ambiguous_arrival' });
  }
  const cls = classifyDate(date, today);
  if (cls === 'past') return res.status(200).json({ ok: true, found: false, flight: null, reason: 'past_date' });
  if (cls === 'beyond') {
    if (readSeasonPage || readers.season) {
      try {
        const advice = readers.season ? await readers.season(date, flightId) : await seasonalAdvice(date, flightId, readSeasonPage);
        if (advice) return res.status(200).json({
          ok: true, found: false, flight: null, reason: 'seasonal_schedule', advice,
        });
      } catch {
        // Unavailable schedule: preserve the existing manual fallback.
      }
    }
    return res.status(200).json({
      ok: true, found: false, flight: null, reason: 'beyond_window',
      availableFrom: addDaysYmd(date, -6), // 이 날짜부터 자동조회 가능
    });
  }

  if (readers.detail) {
    let advice;
    try {
      advice = await readers.detail(date, flightId);
    } catch {
      // Never fall through to another provider or a stale terminal.
    }
    return res.status(200).json({ ok: true, found: false, flight: null,
      ...(advice ? { reason: 'detail_advice', advice } : { reason: 'ambiguous_arrival' }) });
  }
  if (readers.season) return res.status(200).json({ ok: true, found: false, flight: null, reason: 'ambiguous_arrival' });

  try {
    // Today's delayed arrivals can also affect tomorrow's pickup.
    let todayRows = [];
    if (date === today || date === addDaysYmd(today, 1)) {
      const u1 = `${BASE}/StatusOfPassengerFlightsOdp/getPassengerArrivalsOdp`
        + `?serviceKey=${key}&flight_id=${encodeURIComponent(flightId)}`
        + `&type=json&lang=${lang}&numOfRows=10&pageNo=1`;
      todayRows = await fetchJson(u1);
    }

    // 2) 미래(주간 D+0~D+6) — 편명·날짜 필터 미지원(공식문서 15095074: 요청변수 airport_code/type/
    //    serviceKey 뿐)이라 ICN 전체 받아 서버 필터. 응답 flightId 도 canonical 정규화 후 비교.
    const u2 = `${BASE}/StatusOfPassengerFlightsDSOdp/getPassengerArrivalsDSOdp`
      + `?serviceKey=${key}&airport=ICN&type=json&numOfRows=3000&pageNo=1`;
    const weekly = await fetchJson(u2);
    return res.status(200).json({ ok: true, ...selectArrival(todayRows, weekly, flightId, date) });
  } catch {
    return res.status(502).json({ ok: false, error: 'arrival lookup unavailable' });
  }
}
