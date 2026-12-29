/**
 * MOOD "일정 붙여넣기" — AI 가 옮겨 적은 글자를 날짜, 시각, 공항으로 읽는 순수 함수 (2026-12-29).
 *
 * 사람마다 다르게 쓴다: "1/5(화)", "6일(수)", "내일", "저녁 7시", "3시반", "0900", "새벽 1시 반".
 * 전에는 "1/5(화)" 처럼 요일만 붙어도 날짜를 못 읽어, 사흘 일정이 오늘 날짜의 예약 하나로 뭉쳤다.
 *
 * 규칙: 읽은 값과 함께 "얼마나 분명한가"를 돌려준다. 분명하지 않으면 값을 지어내지 않고
 * unclear 로 표시해 화면이 사람에게 묻게 한다. 돈(이용 시간, 거리)은 여기서 셈하지 않는다.
 */

const pad = (n) => String(n).padStart(2, '0');
const WEEKDAYS = '일월화수목금토';

function buildIso(y, mo, day) {
  if (!(mo >= 1 && mo <= 12 && day >= 1 && day <= 31)) return null;
  const d = new Date(Date.UTC(y, mo - 1, day));
  // 2/30 이 3/2 로 넘어가면 없는 날짜다.
  if (d.getUTCFullYear() !== y || d.getUTCMonth() !== mo - 1 || d.getUTCDate() !== day) return null;
  return `${y}-${pad(mo)}-${pad(day)}`;
}

/** ISO 날짜에 n 일을 더한다 (단일 날짜 변환, 구간 아님). */
export function addIsoDays(iso, n) {
  const at = Date.parse(`${iso}T00:00:00Z`);
  return Number.isFinite(at) ? new Date(at + n * 86400000).toISOString().slice(0, 10) : null;
}

/** 연도 없는 날짜: 올해로 보되 90일 넘게 지났으면 내년. */
function nearYear(mo, day, todayIso) {
  const ty = Number(String(todayIso).slice(0, 4));
  if (!Number.isFinite(ty)) return null;
  const cand = buildIso(ty, mo, day);
  if (!cand) return buildIso(ty + 1, mo, day); // 2/29 처럼 내년에만 있는 날
  return (Date.parse(todayIso) - Date.parse(cand)) / 86400000 > 90 ? buildIso(ty + 1, mo, day) : cand;
}

/** "6일" 처럼 달이 없으면 앞 날짜의 달, 앞 날짜가 없으면 오늘 달. 이미 지난 날이면 다음 달. */
function dayOnly(day, baseIso) {
  const y = Number(baseIso.slice(0, 4));
  const mo = Number(baseIso.slice(5, 7));
  const same = buildIso(y, mo, day);
  if (same && same >= baseIso) return same;
  return mo === 12 ? buildIso(y + 1, 1, day) : buildIso(y, mo + 1, day);
}

/**
 * 날짜 글자 → { date, unclear }.
 * unclear: '' | 'relative'(내일) | 'weekday'(적힌 요일과 다름) | 'day-only'(달이 없음) | 'unreadable'(글은 있는데 못 읽음)
 */
export function readScheduleDate(hint, todayIso, previousIso = null) {
  const raw = String(hint || '').trim();
  if (!raw) return { date: null, unclear: '' };
  const wd = raw.match(/[([（]\s*([일월화수목금토])\s*(?:요일)?\s*[)\]）]|([일월화수목금토])요일/);
  const weekday = wd ? wd[1] || wd[2] : '';
  const s = raw
    .replace(/[([（]\s*[일월화수목금토]\s*(?:요일)?\s*[)\]）]|[일월화수목금토]요일/g, ' ')
    .replace(/[[\]【】<>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const checked = (date, unclear = '') => {
    if (!date) return { date: null, unclear: 'unreadable' };
    const real = WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()];
    return { date, unclear: weekday && weekday !== real ? 'weekday' : unclear };
  };

  let m = s.match(/^(?:(\d{4})|'?(\d{2}))\s*(?:[-./]|년)\s*(\d{1,2})\s*(?:[-./]|월)\s*(\d{1,2})\s*일?\.?$/);
  if (m) return checked(buildIso(m[1] ? Number(m[1]) : 2000 + Number(m[2]), Number(m[3]), Number(m[4])));
  m = s.match(/^(\d{1,2})\s*[/.월-]\s*(\d{1,2})\s*일?\.?$/) || s.match(/^(\d{2})(\d{2})$/);
  if (m) return checked(nearYear(Number(m[1]), Number(m[2]), todayIso));
  m = s.match(/^(\d{1,2})\s*일$/);
  if (m) return checked(dayOnly(Number(m[1]), previousIso || todayIso), previousIso ? '' : 'day-only');
  const day = { 오늘: 0, 금일: 0, 내일: 1, 명일: 1, 모레: 2, 내일모레: 2 }[s.replace(/\s+/g, '')];
  if (day !== undefined) return checked(addIsoDays(todayIso, day), 'relative');
  return { date: null, unclear: 'unreadable' };
}

const PM_WORD = /오후|저녁|(?:^|[^a-z])pm|\d\s*pm|p\.m/i;
const AM_WORD = /오전|아침|(?:^|[^a-z])am|\d\s*am|a\.m/i;
const NIGHT_WORD = /밤|야간/;
const DAWN_WORD = /새벽/;
const NOON_WORD = /낮|점심/;
const NEXT_DAY_WORD = /새벽|자정|익일|다음\s*날|담날|(?:밤|저녁)\s*12\s*시|24\s*(?:시|:)/;

/** 오전, 저녁, 새벽처럼 하루 중 언제인지 알려 주는 말이 있는가. */
export function hasDayPart(text) {
  const s = String(text || '');
  return [PM_WORD, AM_WORD, NIGHT_WORD, DAWN_WORD, NOON_WORD, /정오|자정/].some((re) => re.test(s));
}

/** 자정을 넘긴 시각이라고 글에 적혀 있는가. */
export function saysNextDay(text) {
  return NEXT_DAY_WORD.test(String(text || ''));
}

/** 시각 글자 하나 → "HH:mm". 못 읽으면 ''. 지어내지 않는다. */
export function readScheduleTime(hint) {
  const s = String(hint || '').trim();
  if (!s) return '';
  if (/정오/.test(s)) return '12:00';
  if (/자정/.test(s)) return '00:00';
  const m = s.match(/(\d{1,2})\s*(?::|시(?!\s*간))\s*(\d{1,2})?\s*분?\s*(반(?![가-힣]))?/)
    || s.match(/^(\d{2})(\d{2})$/)
    || s.match(/^(?:[ap]\.?m\.?\s*)?(\d{1,2})\s*(?:[ap]\.?m\.?)?$/i);
  if (!m) return '';
  let h = Number(m[1]);
  const min = m[3] ? 30 : Number(m[2] || 0);
  if (h > 24 || min > 59) return '';
  if (h === 24) h = 0;
  else if (h <= 12) {
    if (AM_WORD.test(s) || DAWN_WORD.test(s)) h %= 12;
    else if (NOON_WORD.test(s)) h = h < 6 ? h + 12 : h;
    else if (NIGHT_WORD.test(s)) h = h === 12 ? 0 : h >= 6 ? h + 12 : h;
    else if (/저녁/.test(s) && h === 12) h = 0;
    else if (PM_WORD.test(s) && h < 12) h += 12;
  }
  return `${pad(h)}:${pad(min)}`;
}

const TIME_TOKEN = /(?:(?:오전|오후|아침|새벽|낮|점심|저녁|밤|정오|자정|am|pm)\s*)?(?:\d{1,2}\s*:\s*\d{2}|\d{1,2}\s*시(?:\s*(?:\d{1,2}\s*분|반(?![가-힣])))?)(?!\s*간)(?:\s*[ap]m)?|정오|자정/gi;

/** 글에 적힌 시각 표현을 나온 순서대로 뽑는다. "3시간"은 시각이 아니다. */
export function timeTokens(text) {
  return (String(text || '').match(TIME_TOKEN) || []).map((t) => t.trim());
}

export const minutesOfDay = (hhmm) => {
  const m = /^(\d{2}):(\d{2})$/.exec(String(hhmm || ''));
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

/** 원문에서 이 시각을 가리키는 표현을 찾아, 될 수 있는 시각(분)들을 준다. 때가 적혀 있으면 하나뿐이다. */
function timeChoices(hint, rawText) {
  const time = readScheduleTime(hint);
  if (!time) return null;
  const at = minutesOfDay(time);
  const token = timeTokens(rawText).find((t) => {
    const v = minutesOfDay(readScheduleTime(t));
    return v !== null && v % 720 === at % 720;
  }) || '';
  const source = hasDayPart(token) ? token : String(hint);
  if (hasDayPart(source)) {
    const exact = minutesOfDay(readScheduleTime(source));
    return { literal: exact, choices: [exact], nextDay: saysNextDay(source) };
  }
  const literal = token ? minutesOfDay(readScheduleTime(token)) : at;
  // 13시 이후나 "09:00"처럼 앞에 0 을 붙인 시각은 24시간으로 적은 것이다.
  const fixed = literal >= 720 || /^0\d/.test(token || String(hint));
  return { literal, choices: fixed ? [literal] : [literal, literal + 720], nextDay: literal < 360 && /익일|다음\s*날|담날/.test(String(rawText || '')) };
}

const clock = (min) => `${pad(Math.floor(min / 60) % 24)}:${pad(min % 60)}`;

/**
 * 하루치 장소들의 시각을 한꺼번에 정한다. "9시, 1시, 5시"처럼 때가 없으면 앞에서 뒤로 이어지는 쪽(09, 13, 17시)을
 * 고르고 unclear 로 표시한다. 어떻게 읽어도 이어지지 않으면(순서가 뒤섞인 글) 적힌 그대로 둔다.
 * @param {Array<{hint: string, rawText: string}>} items
 * @returns {Array<{time: string, unclear: boolean, nextDay: boolean}>}
 */
export function settleDayTimes(items) {
  const read = items.map((item) => timeChoices(item.hint, item.rawText));
  let previous = -1;
  let runs = true;
  const picked = read.map((r) => {
    if (!r) return null;
    const pick = r.nextDay ? r.literal + 1440 : r.choices.find((c) => c >= previous);
    if (pick === undefined || pick < previous) { runs = false; return null; }
    previous = pick;
    return pick;
  });
  return read.map((r, i) => {
    if (!r) return { time: '', unclear: false, nextDay: false };
    const min = runs ? picked[i] : r.literal;
    return {
      time: clock(min),
      unclear: r.choices.length > 1 && (min % 1440 !== r.literal || r.literal < 360),
      nextDay: r.nextDay,
    };
  });
}

const LATIN_AIRPORT = /(?:^|[^a-z0-9])(?:airport|icn|gmp|t[12]|terminal)(?![a-z0-9])/i;

/** 공항인가. 영어 약자는 낱말일 때만 본다("PICNIC" 안의 icn 은 공항이 아니다). */
export function isAirportText(...parts) {
  const hay = parts.filter(Boolean).join(' ').toLowerCase();
  return hay.includes('공항') || LATIN_AIRPORT.test(hay);
}

/** 카톡 줄임말을 검색되는 이름으로. */
export function expandPlaceShorthand(name) {
  return String(name || '').trim()
    .replace(/^인공(?=\s|t[12]|$)/i, '인천공항')
    .replace(/^김공(?=\s|t[12]|$)/i, '김포공항')
    .replace(/^인천\s*(?=t[12]$)/i, '인천공항 ');
}

const BARE_PLACE = /^(?:집|자택|본가|귀가|회사|사무실|샵|헤메샵|미용실|스튜디오|촬영장|세트장|현장|숙소|호텔|식당|카페|병원|행사장|로케이션|장소|근처|점심|저녁|식사)$/;
const PERSON_TITLE = /(?:님|씨|실장|이사|대표|팀장|매니저|감독|작가|배우|모델|스탭|스태프)$/;

/** 이름만 있고 어디인지는 없는 곳. 검색하면 엉뚱한 가게가 나오므로 사람에게 묻는다. */
export function lacksWhere(name, kind) {
  const s = String(name || '').replace(/\s+/g, '').replace(/(?:픽업|드랍|드롭|도착|출발)$/, '');
  if (!s) return true;
  return kind === 'person' || BARE_PLACE.test(s) || PERSON_TITLE.test(s);
}

/** 건물 번호까지 적힌 주소인가. "강남", "인천 강화군 불은면"은 넓은 곳이다. */
export function isExactAddress(text) {
  return /(?:로|길)\s*\d|(?:동|리|가|면|읍)\s*(?:산\s*)?\d|\d+\s*번지|\d+-\d+/.test(String(text || ''));
}

const squash = (s) => String(s || '').toLowerCase().replace(/[\s.,·()[\]~\-–→>/]+/g, '');

/** AI 가 준 말이 원문에 있는가 (띄어쓰기와 부호는 무시, 낱말 단위). */
export function isInText(words, text) {
  const hay = squash(text);
  const list = String(words || '').split(/\s+/).map(squash).filter(Boolean);
  return list.length > 0 && list.every((w) => hay.includes(w));
}

/** 원문에 적힌 시각 가운데 어느 장소에도 들어가지 않은 것. AI 가 줄을 빠뜨렸는지 보는 데 쓴다. */
export function unusedTimes(text, usedTimes) {
  const used = new Set(usedTimes.map(minutesOfDay).filter((n) => n !== null).map((n) => n % 720));
  const cleaned = String(text || '').replace(/\d{1,2}\s*(?::\s*\d{2}|시(?:\s*\d{1,2}\s*분|\s*반)?)\s*(?:에서|→|->)\s*(?=[^\n]*변경)/g, ' ');
  const left = [];
  for (const token of timeTokens(cleaned)) {
    const at = minutesOfDay(readScheduleTime(token));
    if (at !== null && !used.has(at % 720) && !left.includes(token)) left.push(token);
  }
  return left.slice(0, 5);
}

/**
 * 같은 곳에 도착했다가 다시 떠나는 두 줄을 한 장소로 묶는다 (도착 11:00, 재출발 16:00).
 * 나눠 두면 경유 5곳 한도를 헛되이 쓰고, 화면에 같은 곳이 두 번 나온다.
 */
export function joinSamePlace(stops) {
  const out = [];
  for (const stop of stops) {
    const last = out[out.length - 1];
    const same = last && last.dayKey === stop.dayKey && last.geocodeOk && stop.geocodeOk
      && last.lat === stop.lat && last.lng === stop.lng && squash(last.address) === squash(stop.address);
    const leave = stop.leaveTime || stop.timeHint;
    // 뒤 시각이 앞 시각보다 이르면 기다린 것이 아니라 순서가 뒤섞인 글이다. 묶지 않는다.
    const [came, left] = [minutesOfDay(last?.timeHint), minutesOfDay(leave)];
    if (!same || (came !== null && left !== null && left + (stop.nextDay ? 1440 : 0) < came + (last.nextDay ? 1440 : 0))) { out.push(stop); continue; }
    out[out.length - 1] = {
      ...last,
      timeHint: last.timeHint || (leave ? '' : stop.timeHint),
      leaveTime: leave && leave !== last.timeHint ? leave : last.leaveTime,
      leaveNextDay: leave && leave !== last.timeHint ? stop.nextDay : last.leaveNextDay,
      timeUnclear: last.timeUnclear || stop.timeUnclear,
    };
  }
  return out;
}
