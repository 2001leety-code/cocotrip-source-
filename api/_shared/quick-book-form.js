/**
 * 관리자 봇 "빠른예약" 양식 — 읽기·검사·견적만 하는 순수 모듈 (I/O 없음, 가격표 파일 읽기 제외).
 *
 * 운영자 결정 2026-12-15:
 *  - "양식만 받기": 손님 이름·전화·메모가 AI(Claude·Gemini)로 가지 않는다. 이 파일과 부르는 쪽은
 *    LLM·번역을 부르지 않는다(tests/unit/quick-book-form-20261215.test.ts 가 잠금).
 *  - "웹 가격 그대로": 금액을 여기 적지 않는다. 손님 결제와 같은 resolveLineItemKrw 가 가격표로 센다.
 *    웹에 고정 가격이 없거나 어느 상품인지 하나로 정해지지 않으면 null → 봇이 "가격 확인 필요"를 보인다.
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

const REQUIRED = ['서비스', '차종', '출발', '도착', '날짜', '시각', '성인', '손님'];
const OPTIONAL = ['아동', '연락처', '터미널', '편명', '짐', '옵션', '숙소', '메모', '요금'];
const LABELS = new Set([...REQUIRED, ...OPTIONAL]);

export const QUICK_BOOK_TEMPLATE = ['예약:', ...[...REQUIRED, ...OPTIONAL].map((label) => `${label}: `)].join('\n');

export const quickBookGuide = () =>
  `📋 <b>빠른 예약</b> — 아래 양식을 복사해 채운 뒤 <b>새 글</b>로 보내 주세요.\n\n` +
  `<b>꼭 적을 칸</b>: ${REQUIRED.join(' · ')}\n` +
  `<b>있을 때만</b>: ${OPTIONAL.join(' · ')}\n\n` +
  `• 서비스 = ${SERVICE_HINT}\n` +
  `• 차종 = ${VEHICLE_HINT}\n` +
  `• 출발·도착 = 아래 이름을 <b>그대로 하나만</b> 적으면 요금이 나옵니다. 호텔 이름과 주소는 숙소 칸에 적어 주세요\n` +
  `• 날짜 = <code>2027-01-03</code> (연도까지) · 시각 = <code>18:00</code>\n` +
  `• 짐 = <code>S2 M1 L0</code> · 옵션 = 가이드 / 피켓 / 카시트 (야간은 시각으로 자동 계산)\n` +
  `• 요금 = 값을 직접 정할 때만 <code>150000</code> (전체 금액, 원)\n\n` +
  `<b>요금이 나오는 이름</b>\n${fareNames()}\n\n` +
  `다른 이름이면 "가격 확인 필요"로 나옵니다. 요금 칸에 값을 적어 다시 보내 주세요.`;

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
  const options = read('옵션', '가이드 / 피켓 / 카시트 중에서 하나씩 (야간은 시각으로 자동 계산, 카시트 2개는 메모에)', readOptions) || [];
  const [customerPhone, terminal, flightNumber, hotelAddress] = ['연락처', '터미널', '편명', '숙소']
    .map((label) => read(label, `${MAX_TEXT}자까지`, short) || '');
  const fareKRW = read('요금', '전체 금액을 원으로, 150000 처럼 숫자로', readFare);
  const notes = read('메모', `${MAX_MEMO}자까지`, (v) => (v.length <= MAX_MEMO ? v : null));

  // 나이가 끼어도 센다 — "아동(6세) 1명". 나이만 있으면("아동 10세 이하 없음") 아니다.
  const child = !raw['아동'] && /(아동|소아|어린이|유아|아이)(?:[^\n\d]{0,3}\d+\s*(?:세|살|개월)[^\n\d]{0,6})?\s*\d+(?!\s*(?:\d|세|살|개월))/.exec(clean(Object.values(raw).join('\n')));
  if (child) problems.push(`아동: 비어 있는데 다른 칸에 "${child[0]}"이(가) 있습니다. 아동 칸에 숫자로 적어 주세요 (없으면 0)`);

  const cap = PASSENGER_CAP[vehicle]; // 버스는 정원을 따로 정한다
  const pax = adultCount + childCount;
  if (pax > cap) problems.push(`성인: ${raw['차종']}에는 손님 ${cap}명까지 탑니다 (지금 아동 포함 ${pax}명). 차종을 바꾸거나 차마다 따로 적어 주세요`);

  const bags = luggage.small + luggage.medium + luggage.large;
  if (bags > MAX_LUGGAGE) problems.push(`짐: 모두 ${bags}개 — 최대 ${MAX_LUGGAGE}개까지 됩니다`);

  const hours = date && time ? hoursUntilDeparture(date, time, now) : Infinity;
  if (hours <= 0) problems.push('날짜·시각: 이미 지난 때입니다 (한국 시각)');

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

// ── 견적: 목록에서 고른 이름 → 웹 상품 하나 ───────────────────────────────────
// 운영자가 자유롭게 적은 글은 읽지 않는다. 층·터미널·들르는 곳·나눠 태우기를 글에서 골라내려던 방식은 새 표현이 나올 때마다
// 틀린 값을 냈다(2026-12-24까지 일곱 번). 출발·도착·터미널은 아래 목록과 글자가 그대로 같을 때만 값이 되고, 아니면 null 이다.
// 손님·연락처·숙소·메모는 값을 내지도 막지도 않는다 → 확인 글이 ONE_STOP_NOTE 를 늘 붙이고, 운영자가 값을 보고 확인을 눌러야 저장된다.
export const ONE_STOP_NOTE = '한 곳에서 태워 한 곳에 내리는 값이에요. 들르는 곳이나 나눠 태우기가 있으면 값을 직접 적으세요';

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
  GMP: { suwon: { names: ['수원'], fare: 'gimpo-seoul-gangnam', label: '수원 (GMP 픽업)' } },
};

const TERMINALS_ICN = { 1: ['t1', '1터미널', '제1터미널', '제1여객터미널'], 2: ['t2', '2터미널', '제2터미널', '제2여객터미널'] };
const TERMINALS_KR = { 국내선: ['국내선'], 국제선: ['국제선'] };
const AIRPORTS = {
  ICN: { names: ['인천공항', '인천국제공항', 'icn'], terminals: TERMINALS_ICN, city: '서울' },
  GMP: { names: ['김포공항', '김포국제공항', 'gmp'], terminals: TERMINALS_KR, city: '서울' },
  PUS: { names: ['김해공항', '김해국제공항', 'pus'], terminals: TERMINALS_KR, city: '부산' },
  CJU: { names: ['제주공항', '제주국제공항', 'cju'], terminals: TERMINALS_KR, city: '제주' },
};
// 공항 칸에 적을 수 있는 이름 전부 = 공항, 또는 공항 + 터미널 하나.
const AIRPORT_PICKS = new Map(Object.entries(AIRPORTS).flatMap(([code, { names, terminals }]) => names.flatMap((name) => [
  [name, { code, terminal: '' }],
  ...Object.entries(terminals).flatMap(([terminal, words]) => words.map((word) => [name + word, { code, terminal }])),
])));

// 당일 투어 = 가격표의 spots·keywords 이름 하나. 출발지 제한은 웹 표(DAY_TOUR_ORIGINS, 운영자 2026-12-09)와 같다.
export const TOUR_ZONES = {
  'seoul-city': { origins: ['서울'], names: ['서울시내', '서울도심'] },
  'seoul-suburb': { origins: ['서울'], names: ['서울근교'] },
  dmz: { origins: ['서울'], names: [] },
  gangwon: { origins: ['서울'], names: ['강원도'] },
  'ski-resort': { origins: ['서울'], names: ['스키장'] },
  'gyeongju-jeonju': { origins: ['서울', '부산'], names: [] },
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
    '• 투어 도착 = 가격표에 있는 곳 하나 (서울시내 · 서울근교 · DMZ · 강원도 · 스키장 · 경주 · 전주 · 부산시내 · 경복궁 · 남이섬 …)'].join('\n');
}

/** 터미널 칸은 비었거나 그 공항의 터미널 하나(공항 칸과 같은 것), 편명 칸은 비었거나 편명 하나. */
function sameAirportSpot({ code, terminal }, data) {
  const desk = squash(String(data.terminal || ''));
  const { terminals } = AIRPORTS[code];
  const picked = Object.keys(terminals).find((t) => terminals[t].includes(desk)) || null;
  if (desk && (!picked || (terminal && picked !== terminal))) return false;
  return /^([a-z\d]{2,3}[\s-]?\d{1,4})?$/i.test(String(data.flightNumber || '').trim());
}

function airportProduct(spec, data) {
  const ends = [squash(data.from), squash(data.to)];
  const at = ends.findIndex((place) => AIRPORT_PICKS.has(place));
  if (at < 0) return null;
  const airport = AIRPORT_PICKS.get(ends[at]);
  if (!sameAirportSpot(airport, data)) return null;
  const city = ends[1 - at];
  const zones = AIRPORT_ZONES[airport.code];
  const same = Object.values(SAME_FARE_ZONES[airport.code] || {}).find((zone) => zone.names.includes(city));
  const key = same ? same.fare : Object.keys(zones).find((zone) => zones[zone].includes(city));
  const price = key && spec.airport_transfer_prices[key];
  return price ? { productType: `airport_${key.replace(/-/g, '_')}`, label: same ? same.label : price.name_ko } : null;
}

function tourProduct(spec, data) {
  const plain = (name) => squash(name).replace(/_/g, '');
  const to = plain(data.to);
  const keys = Object.keys(TOUR_ZONES).filter((key) => {
    const tour = spec.daily_tour_prices[key];
    return tour && [...TOUR_ZONES[key].names, ...tour.spots, ...tour.keywords].some((name) => plain(name) === to);
  });
  if (keys.length !== 1) return null;
  const from = squash(data.from);
  const airport = AIRPORT_PICKS.get(from);
  // 시내에서 태우는데 터미널·편명이 있으면 공항에도 들르는지 알 수 없다.
  if (airport ? !sameAirportSpot(airport, data) : data.terminal || data.flightNumber) return null;
  const origin = airport ? AIRPORTS[airport.code].city : Object.keys(TOUR_PICKUPS).find((city) => TOUR_PICKUPS[city].includes(from));
  if (!TOUR_ZONES[keys[0]].origins.includes(origin)) return null;
  const productType = Object.keys(CHARTER_MAP).find((code) => CHARTER_MAP[code] === keys[0]);
  const { name_ko, hours } = spec.daily_tour_prices[keys[0]];
  return productType ? { productType, label: `${name_ko} · ${hours}시간` } : null;
}

/**
 * 웹 손님 총액과 같은 견적(옵션·야간 20% 포함). 웹에 고정 가격이 없거나 목록에 없는 이름이면 null — 추측하지 않는다.
 * 요금 칸에 직접 적은 값이 있으면 그 값이 이긴다(typed).
 * @returns {{krw: number, label: string, night: boolean, typed?: boolean}|null}
 */
export function quoteQuickBook(data, spec = loadPricingSpec()) {
  if (data.fareKRW) return { krw: data.fareKRW, label: '직접 적은 값', night: false, typed: true };
  if (!spec || data.vehicle === 'bus') return null; // 버스는 웹도 협의
  const pax = data.adultCount + data.childCount;
  const product = data.service === 'airport_transfer' ? airportProduct(spec, data)
    : data.service === 'day_tour' ? tourProduct(spec, data)
      : null; // 다일투어는 웹도 거리로 따로 견적. K팝 공연은 웹이 공연·날짜로 파는 전용 밴이라(2026-12-20) 이 양식으로 값이 정해지지 않는다.
  if (!product) return null;
  const night = deriveNightFromPickup(data.time) === true;
  const krw = resolveLineItemKrw(spec, {
    productType: product.productType,
    vehicle: data.vehicle,
    passengers: pax,
    pickupTime: data.time,
    options: {
      licensedGuide: data.options.includes('guide'),
      airportPicket: data.options.includes('picket'),
      childSeat: data.options.includes('childseat'),
    },
  });
  return krw > 0 ? { krw, label: product.label, night } : null;
}
