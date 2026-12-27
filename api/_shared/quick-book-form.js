/**
 * 관리자 봇 "빠른예약" 양식 — 읽기·검사·견적만 하는 순수 모듈 (I/O 없음, 가격표 파일 읽기 제외).
 *
 * 운영자 결정 2026-12-15:
 *  - "양식만 받기": 손님 이름·전화·메모가 AI(Claude·Gemini)로 가지 않는다. 이 파일과 부르는 쪽은
 *    LLM·번역을 부르지 않는다(tests/unit/quick-book-form-20261215.test.ts 가 잠금).
 * 2026-12-24: 요금은 운영자가 요금 칸에 직접 적는다(비면 등록 안 됨). 요금표 값은 참고로만 보인다 — 금액은 여기 적지 않고
 *    손님 결제와 같은 resolveLineItemKrw 가 가격표로 센다.
 */
import { loadPricingSpec } from './pricing.js';
import { resolveLineItemKrw, CHARTER_MAP } from './resolve-line-item.js';
import { deriveNightFromPickup } from './charter-extras.js';
import { hoursUntilDeparture } from './booking-cutoff.js';
import { validYmd } from './privacy-retention.js';
import { GUEST_CAP } from '../../src/lib/passengerCap.js';

const MAX_LUGGAGE = 7;
// 확인 글·오류 글이 텔레그램 한도(4096자)를 넘지 않게
const MAX_MEMO = 1000;
const MAX_TEXT = 200;
const MAX_PROBLEMS = 20;

const SERVICE_HINT = '공항이동 / 당일투어 / 다일투어 / K팝셔틀 편도 / K팝셔틀 왕복 중 하나';
const SERVICES = new Map([
  ['공항이동', 'airport_transfer'], ['공항픽업', 'airport_transfer'], ['공항샌딩', 'airport_transfer'],
  ['당일투어', 'day_tour'],
  ['다일투어', 'multi_day'],
  ['k팝셔틀편도', 'kpop_shuttle_oneway'],
  ['k팝셔틀왕복', 'kpop_shuttle_roundtrip'],
]);
// "스타리아"만 적으면 받지 않는다 — 7인승과 9인승은 웹 값이 다르다.
const VEHICLE_HINT = '스타리아 7인승 / 스타리아 9인승 / 스프린터 / 버스 중 하나';
// 손님이 탈 수 있는 인원 — 웹과 같은 값(src/lib/passengerCap.js). 넘으면 웹이 안 파는 예약.
export const PASSENGER_CAP = GUEST_CAP;
const VEHICLES = new Map([
  ['스타리아7인승', 'staria'], ['스타리아9인승', 'staria_9'], ['스프린터', 'sprinter'], ['버스', 'bus'],
]);
const OPTIONS = new Map([['가이드', 'guide'], ['피켓', 'picket'], ['카시트', 'childseat']]);

const REQUIRED = ['서비스', '차종', '출발', '도착', '날짜', '시각', '성인', '손님', '요금'];
const OPTIONAL = ['아동', '연락처', '터미널', '편명', '짐', '옵션', '숙소', '메모'];
const LABELS = new Set([...REQUIRED, ...OPTIONAL]);

export const QUICK_BOOK_TEMPLATE = ['예약:', ...[...REQUIRED, ...OPTIONAL].map((label) => `${label}: `)].join('\n');

export const quickBookGuide = () =>
  `📋 <b>빠른 예약</b> — 아래 양식을 복사해 채운 뒤 <b>새 글</b>로 보내 주세요.\n\n` +
  `<b>꼭 적을 칸</b>: ${REQUIRED.join(' · ')}\n` +
  `<b>있을 때만</b>: ${OPTIONAL.join(' · ')}\n\n` +
  `• 서비스 = ${SERVICE_HINT}\n` +
  `• 차종 = ${VEHICLE_HINT}\n` +
  `• 출발·도착 = <code>명동 롯데호텔</code>, <code>인천공항 T1</code> 처럼 자유롭게\n` +
  `• 날짜 = <code>2027-01-03</code> (연도까지) · 시각 = <code>18:00</code>\n` +
  `• 짐 = <code>S2 M1 L0</code> · 옵션 = 가이드 / 피켓 / 카시트\n` +
  `• 요금 = <code>150000</code> (손님이 낼 전체 금액, 원). 비우면 등록되지 않습니다\n\n` +
  `출발·도착이 아래 이름 그대로면 요금표 값을 참고로 보여 드립니다. 요금은 늘 직접 적은 값으로 등록됩니다.\n${fareNames()}`;

// 찾기용으로만 다듬는다(전각 기호·보이지 않는 글자·풀어쓴 한글). 손님 이름 같은 값은 친 그대로 둔다.
const clean = (v) => String(v || '').normalize('NFKC').replace(/\p{Cf}/gu, '');
const LINE = /^([^:：]*)[:：](.*)$/;
const labelOf = (line) => clean(LINE.exec(line)?.[1]).replace(/\s+/g, '');

export const isQuickBookForm = (text) => /^\s*예약\s*:/.test(clean(text));
/**
 * 답장으로 친 명령 — 앞에 안 보이는 글자가 있거나 한글이 풀려 있어도 손님에게 보낼 말이 아니다.
 * 한글 명령은 뒤에 손님 정보를 적는 것만. "예약 …"·"환불 …"은 보통 답장("예약 확인되었습니다")이라 넣지 않는다.
 */
export const isCommandText = (text) => /^\s*(?:\/|(?:검색|찾기|(?:이슈|cs)\s*추가)[\s:])/i.test(clean(text));
// 답장 막기용. 뒤의 칸들은 봇의 "예약 상세" 글에 나오는 칸(공연 전용 밴 = 공연장·호텔·호텔 픽업, concert-van.js).
// '공연 시작'은 넣지 않는다 — 공연장과 시작 시각만 알려 주는 답장은 손님 정보가 아니다.
// '요금'은 손님 정보가 아니라 뺀다 — 요금을 알려 주는 보통 답장이 막히지 않게.
const FIELD = new RegExp(`(${[...LABELS].filter((label) => label !== '요금').concat(['고객', '이메일', '전화번호', '픽업', '드롭', '투어일', '공연장', '호텔', '호텔픽업']).join('|')}):`, 'g');
// 줄 맨 앞의 손님 정보 칸은 하나만 있어도 막는다("기사 연락처: …"처럼 줄 안에 있으면 괜찮다).
const PERSONAL = /(손님|고객|예약자)(님|명)?(이름|성함|연락처|전화|전화번호|번호|이메일|메일|메모|정보)?:|(^|\n)[^\p{L}\n]*(성함|이름|연락처|전화|전화번호|이메일|숙소|호텔|호텔픽업|메모):/u;
// 봇이 운영자에게만 보여 주는 글(예약 확인·상세·검색·운행 목록)에 나오는 말.
const BOT_TEXT = /예약:|📋예약확인|👤|검색결과|다가오는운행|미배정|미배차|대기중배차|미응답문의|이메일발송실패|받는사람|읽지못한줄|\d건\)|ADMIN-QUICK/;
/** 답장에 다른 손님 정보가 들었을 만한 글인가 — 예약 양식이거나 봇 글을 복사한 것. */
export function mayHoldQuickBook(text) {
  const tight = clean(text).replace(/[^\S\n]+/g, '').replace(/=/g, ':'); // "손 님 :"·"손님=" 도 같은 칸
  return BOT_TEXT.test(tight) || PERSONAL.test(tight) || new Set(Array.from(tight.matchAll(FIELD), (m) => m[1])).size >= 2;
}
// 한 칸 안에 다른 칸이 섞였나 — "손님: 민지 / 아동: 1", 메모 뒤 "아동(6세): 1"·"아동=1". 모르고 넘기면 인원·요금이 틀린다.
// 인원 칸은 뒤에 딴 말이 붙어도 값이 숫자면 잡고("아동 6세: 1명"), 나머지는 칸 이름 그대로일 때만("손님 요청: …"은 그냥 메모다).
const HEADS = '성인|아동|소아|어린이|유아|아이|인원';
const MIXED = new RegExp(`(?:(${HEADS})(?:\\s*[:=]|[^:=\\n]{0,12}[:=]\\s*\\d)|(${[...LABELS].join('|')})\\s*[:=])`);
function mixedField(v) {
  // 시각(10:30)의 쌍점은 칸이 아니다. "아동1: 10세"는 시각이 아니다.
  const m = MIXED.exec(clean(v).replace(/(?<![\d가-힣])\d{1,2}:[0-5]\d(?![\d세])/g, ''));
  return m && (m[1] || m[2]);
}

const squash = (v) => v.normalize('NFC').replace(/\s+/g, '').toLowerCase();

function readCount(min) {
  return (v) => {
    const m = /^(\d{1,2})\s*명?$/.exec(v);
    return m && Number(m[1]) >= min ? Number(m[1]) : null;
  };
}

/** '150000'·'150,000원' → 150000. 천 원보다 적거나 1억 원이 넘으면 잘못 친 것으로 본다. */
function readFare(v) {
  const m = /^(\d+|\d{1,3}(?:,\d{3})+)\s*원?$/.exec(v);
  const krw = m ? Number(m[1].replace(/,/g, '')) : 0;
  return krw >= 1000 && krw <= 1e8 ? krw : null;
}

/** 'S2 M1 L0' → {small, medium, large}. 같은 크기를 두 번 적거나 모르는 글자가 남으면 null. */
function readLuggage(v) {
  const out = { small: 0, medium: 0, large: 0 };
  if (v === '없음' || v === '0') return out;
  const key = { s: 'small', m: 'medium', l: 'large' };
  const seen = new Set();
  let twice = false;
  const rest = v.replace(/([sml])\s*(\d{1,2})(?!\d)/gi, (_, size, n) => {
    const k = key[size.toLowerCase()];
    if (seen.has(k)) twice = true;
    seen.add(k);
    out[k] = Number(n);
    return '';
  });
  return twice || !seen.size || /[^\s,/·개]/.test(rest) ? null : out;
}

function readOptions(v) {
  const codes = v.split(/[\s,/·]+/).filter(Boolean).map((w) => OPTIONS.get(w.normalize('NFC')));
  return !codes.length || codes.includes(undefined) || new Set(codes).size < codes.length ? null : codes;
}

/**
 * 양식 글 → 예약 칸. 빠졌거나 두 번 적혔거나 못 읽은 칸은 추측하지 않고 problems 에 담는다(있으면 data = null).
 * problems 글은 운영자가 친 글자를 담을 수 있다 → 텔레그램에는 escape 해서, 서버 기록에는 남기지 않는다.
 * @param {string} text
 * @param {Date} [now]
 * @returns {{problems: string[], data: object|null, soon: boolean}} soon = 12시간 안 출발(경고만)
 */
export function parseQuickBookForm(text, now = new Date()) {
  const lines = String(text).split(/\r?\n/);
  while (lines.length && !clean(lines[0]).trim()) lines.shift();
  if (!/^\s*예약\s*:\s*$/.test(clean(lines.shift()))) {
    return { problems: ['한 줄로 쓴 예약은 받지 않습니다. 칸마다 한 줄씩 적어 주세요.'], data: null, soon: false };
  }

  const problems = [];
  const raw = {};
  const seen = new Set();
  const twice = new Set();
  let last = '';
  for (const line of lines) {
    if (!clean(line).trim()) continue;
    const label = labelOf(line);
    if (LABELS.has(label)) {
      if (seen.has(label)) twice.add(label);
      seen.add(label);
      const value = LINE.exec(line)[2].trim();
      if (clean(value).trim()) raw[label] = value;
      last = label;
    } else if (last === '메모' && !mixedField(line)) {
      raw['메모'] = `${raw['메모'] || ''}\n${line.trim()}`.trim(); // 메모만 여러 줄을 받는다
    } else {
      problems.push(`읽지 못한 줄: ${(label || clean(line).split('=')[0].trim().slice(0, 4)).slice(0, 40)}`); // 칸 이름만 — 값은 손님 정보일 수 있다
    }
  }
  for (const label of twice) problems.push(`${label}: 두 번 적혀 있습니다`);
  for (const label of Object.keys(raw)) {
    const mixed = mixedField(raw[label].split('\n')[0]);
    if (mixed) problems.push(`${label}: 안에 "${mixed}" 칸이 섞여 있습니다. 칸마다 한 줄씩 적어 주세요`);
  }

  const short = (v) => (v.length <= MAX_TEXT ? v : null);
  const read = (label, hint, convert) => {
    const value = raw[label];
    if (!value) {
      if (REQUIRED.includes(label)) problems.push(`${label}: 비어 있습니다 (${hint})`);
      return null;
    }
    const out = convert(value);
    if (out === null) problems.push(`${label}: ${hint}`);
    return out;
  };

  const service = read('서비스', SERVICE_HINT, (v) => SERVICES.get(squash(v)) || null);
  const vehicle = read('차종', VEHICLE_HINT, (v) => VEHICLES.get(squash(v)) || null);
  const from = read('출발', `출발하는 곳, ${MAX_TEXT}자까지`, short);
  const to = read('도착', `도착하는 곳, ${MAX_TEXT}자까지`, short);
  const date = read('날짜', '연도까지 2027-01-03 처럼, 달력에 있는 날짜', (v) => (validYmd(v) ? v : null));
  const time = read('시각', '24시간으로 18:00 처럼', (v) => (/^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? v : null));
  const adultCount = read('성인', '1 이상의 숫자', readCount(1));
  const customerName = read('손님', `손님 이름, ${MAX_TEXT}자까지`, short);
  const childCount = read('아동', '숫자', readCount(0));
  const luggage = read('짐', 'S2 M1 L0 처럼', readLuggage) || { small: 0, medium: 0, large: 0 };
  const options = read('옵션', '가이드 / 피켓 / 카시트 중에서 하나씩 (카시트 2개는 메모에)', readOptions) || [];
  const [customerPhone, terminal, flightNumber, hotelAddress] = ['연락처', '터미널', '편명', '숙소']
    .map((label) => read(label, `${MAX_TEXT}자까지`, short) || '');
  const notes = read('메모', `${MAX_MEMO}자까지`, (v) => (v.length <= MAX_MEMO ? v : null));

  // 나이가 끼어도 센다 — "아동(6세) 1명". 나이만 있으면("아동 10세 이하 없음") 아니다.
  const child = !raw['아동'] && /(아동|소아|어린이|유아|아이)(?:[^\n\d]{0,3}\d+\s*(?:세|살|개월)[^\n\d]{0,6})?\s*\d+(?!\s*(?:\d|세|살|개월))/.exec(clean(Object.values(raw).join('\n/\n')));
  if (child) problems.push(`아동: 비어 있는데 다른 칸에 "${child[0]}"이(가) 있습니다. 아동 칸에 숫자로 적어 주세요 (없으면 0)`);

  const cap = PASSENGER_CAP[vehicle]; // 버스는 정원을 따로 정한다
  const pax = adultCount + childCount;
  if (pax > cap) problems.push(`성인: ${raw['차종']}에는 손님 ${cap}명까지 탑니다 (지금 아동 포함 ${pax}명). 차종을 바꾸거나 차마다 따로 적어 주세요`);

  const bags = luggage.small + luggage.medium + luggage.large;
  if (bags > MAX_LUGGAGE) problems.push(`짐: 모두 ${bags}개 — 최대 ${MAX_LUGGAGE}개까지 됩니다`);

  const hours = date && time ? hoursUntilDeparture(date, time, now) : Infinity;
  if (hours <= 0) problems.push('날짜·시각: 이미 지난 때입니다 (한국 시각)');

  // 요금은 운영자가 적은 값뿐이다. 비었으면 등록하지 않고, 요금표 값은 참고로만 알려 준다.
  const note = tableFareNote({ service, vehicle, from: from || '', to: to || '', time: time || '', adultCount: adultCount || 1, childCount: childCount || 0 });
  const fareKRW = read('요금', `전체 금액을 원으로, 150000 처럼 숫자로${note ? `. ${note}` : ''}`, readFare);

  if (problems.length > MAX_PROBLEMS) problems.splice(MAX_PROBLEMS, Infinity, `그 밖에 ${problems.length - MAX_PROBLEMS}개 더`);
  if (problems.length) return { problems, data: null, soon: false };
  return {
    problems,
    soon: hours < 12,
    data: {
      service, vehicle, from, to, date, time, adultCount, childCount: childCount || 0, customerName,
      customerPhone, terminal, flightNumber, luggage, options, hotelAddress, notes: notes || '', fareKRW,
    },
  };
}

// ── 요금표 참고 값 ───────────────────────────────────────────────────────────
// 이 양식의 요금은 운영자가 요금 칸에 적은 값뿐이다(2026-12-24). 여기서 센 값은 화면에 "참고"로만 보이고 채우거나 저장하지 않는다.
// 전에는 글을 읽어 값을 냈는데, 들르는 곳·나눠 태우기·카시트 수를 글로 적는 방식이 끝이 없어 틀린 값이 저장됐다.
// 금액은 없다. 어느 공항의 어느 구역 이름인지만 적는다(이름 = 가격표 name_ko 에 있는 동네).
// 공항 구분은 웹 표(src/components/charter/destinationOrigins.ts AIRPORT_PRODUCT_ORIGIN)와 같다 — 시험이 잠근다.
const SEOUL_CENTRAL = ['명동', '홍대', '종로', '용산', '서울도심'];
export const AIRPORT_ZONES = {
  ICN: {
    'seoul-central': SEOUL_CENTRAL,
    'seoul-gangnam': ['강남', '잠실', '송파'],
    'suwon-yongin': ['수원', '용인', '에버랜드', '민속촌'],
    'gapyeong-nami': ['가평', '남이섬'],
    chuncheon: ['춘천'],
    'pyeongchang-yongpyong': ['평창', '용평', '알펜시아'],
    sokcho: ['속초'],
    gangneung: ['강릉'],
    busan: ['부산', '부산시내'],
  },
  GMP: {
    'gimpo-seoul-central': SEOUL_CENTRAL,
    'gimpo-seoul-gangnam': ['강남', '잠실'],
  },
  // 시내 값이라 "부산"·"제주"만 적으면 시내인지 알 수 없다 → "시내"까지 적어야 값이 나온다.
  PUS: { 'busan-metro': ['부산시내'] },
  CJU: { 'jeju-metro': ['제주시내'] },
};
// 요금표에 따로 줄이 없고 다른 줄과 값이 같다고 정한 곳(운영자 2026-12-23: 김포→수원 = 김포→강남). 거리표 값과 같은지 시험이 잠근다.
export const SAME_FARE_ZONES = {
  GMP: { suwon: { names: ['수원'], fare: 'gimpo-seoul-gangnam' } },
};

const AIRPORTS = {
  ICN: { names: ['인천공항', '인천국제공항', '인천공항t1', '인천공항t2'], city: '서울' },
  GMP: { names: ['김포공항', '김포국제공항'], city: '서울' },
  PUS: { names: ['김해공항', '김해국제공항'], city: '부산' },
  CJU: { names: ['제주공항', '제주국제공항'], city: '제주' },
};
const airportAt = (place) => Object.keys(AIRPORTS).find((code) => AIRPORTS[code].names.includes(place)) || null;

// 당일 투어 = 가격표의 spots·keywords 이름 하나. 출발지 제한은 웹 표(DAY_TOUR_ORIGINS, 운영자 2026-12-09)와 같다.
export const TOUR_ZONES = {
  'seoul-city': { origins: ['서울'], names: ['서울시내', '서울도심'] },
  'seoul-suburb': { origins: ['서울'], names: ['서울근교'] },
  dmz: { origins: ['서울'], names: [] },
  // 2026-12-24 곳마다 나눔 — "강원도"·"스키장"만 적으면 어느 카드인지 알 수 없어 참고 값이 없다.
  'danyang-day': { origins: ['서울'], names: ['danyang'] },
  'chuncheon-day': { origins: ['서울'], names: ['chuncheon'] },
  'sokcho-day': { origins: ['서울'], names: ['sokcho', 'seoraksan'] },
  'gangneung-day': { origins: ['서울'], names: ['gangneung'] },
  'yongpyong-day': { origins: ['서울'], names: ['yongpyong', 'alpensia'] },
  'high1-day': { origins: ['서울'], names: ['high1'] },
  'vivaldi-day': { origins: ['서울'], names: ['vivaldi'] },
  'gyeongju-day': { origins: ['서울'], names: ['gyeongju', 'bulguksa'] },
  'jeonju-day': { origins: ['서울'], names: ['jeonju'] },
  'gyeongju-jeonju': { origins: ['부산'], names: ['gyeongju', 'bulguksa', 'jeonju'] },
  'busan-day': { origins: ['부산'], names: ['부산시내'] },
};
const TOUR_PICKUPS = {
  서울: ['서울', '서울역', ...SEOUL_CENTRAL, ...AIRPORT_ZONES.ICN['seoul-gangnam'], '이태원', '여의도', '동대문', '인사동', '신촌'],
  부산: ['부산', '부산시내', '부산역', '서면', '남포동', '광안리', '해운대'],
};

/** 안내 글에 붙는 이름 목록. */
function fareNames() {
  const airports = Object.entries(AIRPORT_ZONES).map(([code, zones]) => `• ${AIRPORTS[code].names[0]} ↔ ${
    [...Object.values(zones), ...Object.values(SAME_FARE_ZONES[code] || {}).map((same) => same.names)].flat().join(' · ')}`);
  return [...airports,
    `• 투어 출발 = ${Object.values(TOUR_PICKUPS).flat().join(' · ')} 또는 공항`,
    '• 투어 도착 = 가격표에 있는 곳 하나 (서울시내 · 서울근교 · DMZ · 단양 · 춘천 · 속초 · 강릉 · 용평 · 하이원 · 비발디파크 · 경주 · 전주 · 부산시내 · 경복궁 · 남이섬 …)'].join('\n');
}

function airportKey(ends) {
  const at = ends.findIndex(airportAt);
  if (at < 0) return null;
  const code = airportAt(ends[at]);
  const city = ends[1 - at];
  const same = Object.values(SAME_FARE_ZONES[code] || {}).find((zone) => zone.names.includes(city));
  return same ? same.fare : Object.keys(AIRPORT_ZONES[code]).find((zone) => AIRPORT_ZONES[code][zone].includes(city)) || null;
}

function tourKey(spec, [from, place]) {
  const plain = (name) => squash(name).replace(/_/g, '');
  const airport = airportAt(from);
  const origin = airport ? AIRPORTS[airport].city : Object.keys(TOUR_PICKUPS).find((city) => TOUR_PICKUPS[city].includes(from));
  // 경주·전주는 서울 출발 카드와 부산 출발 카드가 따로다 → 이 출발지에서 파는 카드만 센다.
  const keys = Object.keys(TOUR_ZONES).filter((key) => {
    const tour = spec.daily_tour_prices[key];
    return tour && TOUR_ZONES[key].origins.includes(origin) && [...TOUR_ZONES[key].names, ...tour.spots, ...tour.keywords].some((name) => plain(name) === plain(place));
  });
  return keys.length === 1 ? keys[0] : null;
}

/** 요금표 값(옵션 빼고, 밤이면 할증 포함). 목록에 있는 이름이 아니거나 웹에 고정 값이 없으면 null. */
export function tableFare({ service, vehicle, from, to, time, adultCount, childCount }, spec = loadPricingSpec()) {
  if (!spec || !vehicle || vehicle === 'bus') return null; // 버스는 웹도 협의
  const ends = [squash(from), squash(to)];
  let productType = null;
  let hours = 0;
  if (service === 'airport_transfer') {
    const key = airportKey(ends);
    productType = key && `airport_${key.replace(/-/g, '_')}`;
  } else if (service === 'day_tour') {
    const key = tourKey(spec, ends);
    productType = key && Object.keys(CHARTER_MAP).find((code) => CHARTER_MAP[code] === key);
    hours = key ? spec.daily_tour_prices[key].hours : 0;
  }
  if (!productType) return null; // 다일투어·K팝 공연은 이 양식의 정보로 값이 정해지지 않는다
  const krw = resolveLineItemKrw(spec, { productType, vehicle, passengers: adultCount + childCount, pickupTime: time, options: {} });
  return krw > 0 ? { krw, night: deriveNightFromPickup(time, spec) === true, hours } : null;
}

/** 요금 칸 옆에 붙는 참고 한 줄. 값이 없으면 빈 글자. */
export function tableFareNote(data) {
  const fare = tableFare(data);
  return fare ? `참고: 요금표 ${fare.krw.toLocaleString('ko-KR')}원 (${fare.hours ? `${fare.hours}시간 투어` : '한 곳에서 한 곳'}, ${fare.night ? '밤 할증 포함, ' : ''}가이드·피켓·카시트 별도)` : '';
}
