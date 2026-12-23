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
const OPTIONAL = ['아동', '연락처', '터미널', '편명', '짐', '옵션', '숙소', '메모'];
const LABELS = new Set([...REQUIRED, ...OPTIONAL]);

export const QUICK_BOOK_TEMPLATE = ['예약:', ...[...REQUIRED, ...OPTIONAL].map((label) => `${label}: `)].join('\n');

export const QUICK_BOOK_GUIDE =
  `📋 <b>빠른 예약</b> — 아래 양식을 복사해 채운 뒤 <b>새 글</b>로 보내 주세요.\n\n` +
  `<b>꼭 적을 칸</b>: ${REQUIRED.join(' · ')}\n` +
  `<b>있을 때만</b>: ${OPTIONAL.join(' · ')}\n\n` +
  `• 서비스 = ${SERVICE_HINT}\n` +
  `• 차종 = ${VEHICLE_HINT}\n` +
  `• 출발·도착 = <code>명동 롯데호텔</code>, <code>인천공항</code> 처럼 동네 이름을 띄어 쓰기\n` +
  `• 날짜 = <code>2027-01-03</code> (연도까지) · 시각 = <code>18:00</code>\n` +
  `• 짐 = <code>S2 M1 L0</code> · 옵션 = 가이드 / 피켓 / 카시트 (야간은 시각으로 자동 계산)\n\n` +
  `견적은 웹 가격표 값입니다. 웹에 정해진 값이 없으면 "가격 확인 필요"로 나옵니다.`;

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
const FIELD = new RegExp(`(${[...LABELS, '고객', '이메일', '전화번호', '픽업', '드롭', '투어일', '공연장', '호텔', '호텔픽업'].join('|')}):`, 'g');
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
      customerPhone, terminal, flightNumber, luggage, options, hotelAddress, notes: notes || '',
    },
  };
}

// ── 견적: 장소 글 → 웹 상품 하나 ─────────────────────────────────────────────
// 금액은 없다. 어느 공항의 어느 구역 이름인지만 적는다(이름 = 가격표 name_ko 에 있는 동네).
// 공항 구분은 웹 표(src/components/charter/destinationOrigins.ts AIRPORT_PRODUCT_ORIGIN)와 같다 — 시험이 잠근다.
const SEOUL_CENTRAL = { regions: ['서울'], words: ['명동', '홍대', '종로', '용산', '서울도심'] };
export const AIRPORT_ZONES = {
  ICN: {
    'seoul-central': SEOUL_CENTRAL,
    'seoul-gangnam': { regions: ['서울'], words: ['강남', '잠실', '송파'] },
    'suwon-yongin': { regions: ['경기'], words: ['수원', '용인', '에버랜드', '민속촌', '한국민속촌'] },
    'gapyeong-nami': { regions: ['경기', '강원'], words: ['가평', '남이섬'] },
    chuncheon: { regions: ['강원'], words: ['춘천'] },
    'pyeongchang-yongpyong': { regions: ['강원'], words: ['평창', '용평', '알펜시아'] },
    sokcho: { regions: ['강원'], words: ['속초'] },
    gangneung: { regions: ['강원'], words: ['강릉'] },
    busan: { regions: ['부산'], words: ['부산', '부산시내'] },
  },
  GMP: {
    'gimpo-seoul-central': SEOUL_CENTRAL,
    'gimpo-seoul-gangnam': { regions: ['서울'], words: ['강남', '잠실'] },
  },
  // 시내 값이라 "부산"·"제주"만 적으면 시내인지 알 수 없다 → "시내"까지 적어야 값이 나온다.
  PUS: { 'busan-metro': { regions: ['부산'], words: ['부산시내'] } },
  CJU: { 'jeju-metro': { regions: ['제주'], words: ['제주시내'] } },
};
// 요금표에 따로 줄이 없고 다른 줄과 값이 같다고 정한 곳(운영자 2026-12-23: 김포→수원 = 김포→강남). 거리표 값과 같은지 시험이 잠근다.
export const SAME_FARE_ZONES = {
  GMP: { suwon: { regions: ['경기'], words: ['수원'], alone: true, fare: 'gimpo-seoul-gangnam', label: '수원 (GMP 픽업)' } },
};
const AIRPORTS = {
  ICN: /인천\s*(국제)?\s*공항|\bICN\b/i,
  GMP: /김포\s*(국제)?\s*공항|\bGMP\b/i,
  PUS: /김해\s*(국제)?\s*공항|\bPUS\b/i,
  CJU: /제주\s*(국제)?\s*공항|\bCJU\b/i,
};
// 공항 값은 공항 칸이 아래 짧은 목록 그대로일 때만 낸다: 공항, 또는 공항과 터미널 하나. 층·출구·이름 두 번·쉼표처럼 다른 글자가 하나라도 있으면
// 무슨 말인지 풀어 보지 않고 운영자가 정한다("가격 확인 필요") — 적힌 말을 읽어 내는 방식은 새 표현이 나올 때마다 틀린 값을 냈다.
const TERMINALS_ICN = { 1: ['t1', '1터미널', '제1터미널', '제1여객터미널', '터미널1'], 2: ['t2', '2터미널', '제2터미널', '제2여객터미널', '터미널2'] };
const TERMINALS_KR = { 국내선: ['국내선', '국내선청사', '국내선터미널'], 국제선: ['국제선', '국제선청사', '국제선터미널'] };
const AIRPORT_NAMES = {
  ICN: { names: ['인천공항', '인천국제공항', 'icn'], terminals: TERMINALS_ICN },
  GMP: { names: ['김포공항', '김포국제공항', 'gmp'], terminals: TERMINALS_KR },
  PUS: { names: ['김해공항', '김해국제공항', 'pus'], terminals: TERMINALS_KR },
  CJU: { names: ['제주공항', '제주국제공항', 'cju'], terminals: TERMINALS_KR },
};
const terminalIn = (text, terminals) => Object.keys(terminals).find((t) => terminals[t].includes(text)) || null;
/** 공항 칸·터미널 칸·편명을 합쳐 자리가 하나인가. */
function oneAirportSpot(place, code, { terminal, flightNumber }) {
  const { names: list, terminals } = AIRPORT_NAMES[code];
  const text = squash(place);
  const name = list.find((n) => text.startsWith(n));
  if (!name) return false;
  const [there, desk] = [text.slice(name.length), squash(String(terminal || ''))];
  if (there && !terminalIn(there, terminals)) return false;
  if (desk && !terminalIn(desk, terminals)) return false;
  if (there && desk && terminalIn(there, terminals) !== terminalIn(desk, terminals)) return false; // 출발 T1 + 터미널 칸 T2
  return /^([a-z\d]{2,3}[\s-]?\d{1,4}\s*편?)?$/i.test(String(flightNumber || '').trim()); // 편명이 둘이면 따로 태울 수 있다
}
const AIRPORT_REGION = { ICN: '서울', GMP: '서울', PUS: '부산', CJU: '제주' };

// 당일 투어 = 가격표의 spots·keywords 로 찾는다. 출발지 제한은 웹 표(DAY_TOUR_ORIGINS, 운영자 2026-12-09)와 같다.
export const TOUR_ZONES = {
  'seoul-city': { regions: ['서울'], origins: ['서울'], words: ['서울시내', '서울도심'] },
  'seoul-suburb': { regions: ['서울', '경기', '강원'], origins: ['서울'], words: ['서울근교'] },
  dmz: { regions: ['경기', '파주'], origins: ['서울'], words: [] },
  'danyang-day': { regions: ['충북', '충청북'], origins: ['서울'], words: [] },
  'chuncheon-day': { regions: ['강원'], origins: ['서울'], words: [] },
  'sokcho-day': { regions: ['강원'], origins: ['서울'], words: [] },
  'gangneung-day': { regions: ['강원'], origins: ['서울'], words: [] },
  'yongpyong-day': { regions: ['강원'], origins: ['서울'], words: [] },
  'high1-day': { regions: ['강원', '정선'], origins: ['서울'], words: [] },
  'vivaldi-day': { regions: ['강원', '홍천'], origins: ['서울'], words: [] },
  'gyeongju-day': { regions: ['경북', '경상북', '경주'], origins: ['서울'], words: ['동궁과', '월지'] },
  'jeonju-day': { regions: ['전북', '전라북', '전주'], origins: ['서울'], words: [] },
  'gyeongju-jeonju': { regions: ['경북', '경상북', '전북', '전라북', '경주', '전주'], origins: ['부산'], words: ['동궁과', '월지'] },
  'busan-day': { regions: ['부산'], origins: ['부산'], words: ['부산시내'] },
};

// 들르는 곳이 더 있거나 "…아님"이라고 쓴 칸은 한 곳으로 정할 수 없다.
const DETOUR = /경유|들[러렀렸르리]|거쳐|거치|왕복|아님|아니|말고|각각|하차|픽업.*픽업|\s후\s|곳|\d\s*(?:차|시간|명(?!동))|→|>/;
// 공항이동·셔틀의 웹 값은 한 곳 ↔ 한 곳이다 — "명동 / 여의도", "강릉 속초"는 두 곳.
const SPOTS = /^(명동|홍대|종로|용산|강남|잠실|강릉|속초|수원|용인)/;
// "과"는 받침 뒤에만 두 곳을 잇는다 — "성형외과 앞"·"피부과"·"치과"·"내과"와 "동궁과 월지"는 한 곳이다.
const JOIN = /[/,&+·]|(?:^|\s)(?:및|그리고)(?=\s)|(?<=\S)(?:(?<!동궁|[외부치내])과|와|이랑|랑|하고)\s+|(?<=[가-힣)]\s*)[-–—~](?=\s*[가-힣(])|(?<=\s)[-–—~](?=\s)/;
const oneSpot = (place) => !JOIN.test(place)
  && new Set(wordsOf(place).map((w) => SPOTS.exec(w)).filter(Boolean).map((m) => m[1])).size <= 1;
// 시·도와 시 이름(뒤쪽 = 대부분 어느 구역에도 없는 도시). "청주 강남"·"춘천시청 앞 명동"이 서울 값이 되지 않게 한다.
// ponytail: 시와 자주 가는 군만 적었다. 빠진 곳은 확인 글의 구역 이름을 보고 운영자가 거른다.
const REGION = /^(서울|인천|경기|부산|대구|대전|광주|울산|세종|강원|충[북남]|전[북남]|경[북남]|제주|충청[북남]|전라[북남]|경상[북남]|성남|고양|안양|부천|안산|평택|의정부|시흥|파주|김포|광명|군포|하남|오산|이천|안성|구리|양주|포천|의왕|여주|동두천|과천|남양주|양평|청주|천안|아산|충주|제천|서산|당진|공주|보령|논산|계룡|전주|군산|익산|정읍|남원|김제|목포|여수|순천|나주|광양|포항|경주|안동|구미|김천|영주|영천|상주|문경|경산|창원|진주|김해|양산|통영|거제|사천|밀양|원주|동해|태백|삼척|정선|홍천|영월|서귀포)/;
const PLACE_TAIL = /^(시|군|구|역|입구|입구역|시내|도심)?$/;

const wordsOf = (place) => place.normalize('NFC').toLowerCase()
  .replace(/(서울|부산|제주)\s+(시내|도심|근교)/g, '$1$2')
  .split(/[\s,./·()[\]{}<>"'~→-]+/).filter(Boolean);
const regionsOf = (words) => words.map((w) => REGION.exec(w)).filter(Boolean).map((m) => m[1]);
// 값을 줄 때 = 낱말이 통째로 같을 때만(+시·군·구·역·시내). "평창동"·"광명동"이 평창·명동으로 읽히지 않는다.
const names = (words, list) => words.some((w) => list.some((n) => w.startsWith(n) && PLACE_TAIL.test(w.slice(n.length))));
// 값을 막을 때 = 그 이름으로 시작하기만 해도. 틀린 값보다 "가격 확인 필요"가 낫다.
const hints = (words, list) => words.some((w) => list.some((n) => w.startsWith(n)));
const airportsIn = (place) => Object.keys(AIRPORTS).filter((code) => AIRPORTS[code].test(place));

const KNOWN_PLACES = Object.values(AIRPORT_ZONES).flatMap((zones) => Object.values(zones));

/** 딱 한 구역에만 맞고, 남은 낱말에 다른 구역·다른 지역 이름이 없을 때만 그 키. */
function onlyZone(place, zones) {
  const words = wordsOf(place);
  const hits = Object.keys(zones).filter((key) => names(words, zones[key].words));
  if (hits.length !== 1) return null;
  const zone = zones[hits[0]];
  const rest = words.filter((w) => !names([w], zone.words));
  const far = (p) => !p.regions.some((r) => zone.regions.includes(r));
  if (Object.values(zones).some((z) => z !== zone && hints(rest, z.words))) return null;
  // alone = 이름 하나에만 값을 정한 곳. 도 이름 말고 다른 말이 하나라도 더 있으면(다른 곳·모르는 곳) 값을 내지 않고 운영자가 정한다.
  if (zone.alone && !rest.every((w) => /^경기도?$/.test(w))) return null;
  if (KNOWN_PLACES.some((p) => far(p) && hints(rest, p.words))) return null;
  return regionsOf(words).every((r) => zone.regions.includes(r)) ? hits[0] : null;
}

// 시내 칸도 정해 둔 모양 그대로일 때만 한 곳이다: 시·도, 구, 구역 이름, 숙소나 병원 하나, 별관, 출구 하나, 앞. 순서가 다르거나 모르는 말("명동 여의도")이 있으면 운영자가 정한다.
const PLACE_PARTS = [
  ['P', new RegExp(`${REGION.source}(특별시|광역시|특별자치도|시|도)?$`)],
  ['V', /^[가-힣a-z\d]*(호텔|hotel|스테이|게스트하우스|리조트|병원|의원|[외내]과|피부과|치과)$/],
  ['B', /^(본점|본관|신관|별관)$/],
  ['X', /^\d{1,2}번$/], ['E', /^출구$/], ['Y', /^\d{1,2}번출구$/],
  ['F', /^(앞|정문|로비)$/],
  ['G', /^[가-힣]{1,3}구$/], // '출구' 다음에 본다
];
const INSIDE = { 용인: ['에버랜드', '민속촌', '한국민속촌'], 평창: ['용평', '알펜시아'] }; // 도시와 그 안의 한 곳
function onePlaceIn(place, zone) {
  const words = wordsOf(place);
  const isName = (w) => names([w], zone.words);
  const named = words.filter(isName);
  if (named.length === 2 && !(INSIDE[named[0]] || []).includes(named[1])) return false;
  const shape = words.map((w) => (isName(w) ? 'N' : (PLACE_PARTS.find(([, re]) => re.test(w)) || ['?'])[0])).join('');
  return /^P{0,2}G?N{1,2}V?B?(XE|Y)?F?$/.test(shape);
}

// 공항 자리(터미널·선·층)나 사람을 나눠 적은 말. 시내·숙소·손님 칸에 하나라도 있으면 따로 태우는지 알 수 없다.
const BOARDING = /공항|airport|터미널|terminal|\bt\s*\d|국내선|국제선|청사|입국|출국|도착|출발|층|\d\s*f\b|게이트|gate|\d\s*명/i;
// 투어를 태우는 시내 칸 = 구역 표의 동네 이름 하나, 또는 여기 적은 곳 하나(뒤에 숙소·출구 하나까지). 모르는 말이 있으면 운영자가 정한다.
const PICKUPS = { 서울: ['서울역', '이태원', '여의도', '동대문', '인사동', '신촌'], 부산: ['부산역', '서면', '남포동', '광안리'] };
/** 정해 둔 모양의 시내 한 곳이면 그 시·도(서울·부산 …) 목록, 아니면 null. */
function onePickup(place, origins) {
  if (BOARDING.test(place)) return null;
  const known = KNOWN_PLACES.filter((p) => p.regions.every((r) => origins.includes(r)));
  const words = wordsOf(place);
  const shape = words.map((w) => {
    if (PLACE_PARTS[0][1].test(w)) return 'P'; // '부산'은 공항 구역 표에도 있는 낱말이라 먼저 본다
    if (Object.values(PICKUPS).flat().includes(w) || known.some((p) => names([w], p.words))) return 'N';
    return (PLACE_PARTS.find(([, re]) => re.test(w)) || ['?'])[0];
  }).join('');
  if (!/^P{0,2}G?N?V?B?(XE|Y)?F?$/.test(shape)) return null;
  return [...regionsOf(words.filter((w) => !Object.values(PICKUPS).flat().includes(w))),
    ...Object.keys(PICKUPS).filter((r) => names(words, PICKUPS[r])), ...known.filter((p) => names(words, p.words)).flatMap((p) => p.regions)];
}
// 손님 = 이름만, 연락처 = 번호만(메신저 이름은 앞에 하나), 숙소 = 숙소 하나. 다른 글이 섞이면 거기에 다른 곳을 적었을 수 있다.
const NAME_ONLY = /^[\p{L}\p{M}\s.,'’-]*$/u;
const PHONE_ONLY = /^(whatsapp|왓츠앱|kakao(talk)?|카카오톡|카톡|line|라인|wechat|위챗|telegram|텔레그램)?\s*:?[+\d\s().-]*$/i;
function oneHotel(text) {
  const words = wordsOf(text);
  if (!words.length) return true;
  if (BOARDING.test(text) || JOIN.test(text)) return false;
  const shape = words.map((w) => {
    if (KNOWN_PLACES.some((p) => names([w], p.words))) return 'N';
    return (PLACE_PARTS.slice(0, 3).concat([PLACE_PARTS[PLACE_PARTS.length - 1]]).find(([, re]) => re.test(w)) || ['?'])[0];
  }).join('');
  return /^P{0,2}G?N?[?]?VB?$/.test(shape);
}

/** 숙소 주소에 다른 지역·다른 구역 이름이 없는가. 모르는 호텔 이름은 그대로 둔다. */
function hotelFits(address, { regions, words: own }) {
  const words = wordsOf(address);
  const rest = words.filter((w) => !hints([w], own));
  return regionsOf(words).every((r) => regions.includes(r)) && !hints(rest, KNOWN_PLACES.flatMap((p) => p.words));
}

function airportProduct(spec, data) {
  const ends = [data.from, data.to].map((place) => ({ place, codes: airportsIn(place) }));
  const airport = ends.filter((e) => e.codes.length === 1);
  const other = ends.filter((e) => !/공항|airport/i.test(e.place) && !e.codes.length);
  if (airport.length !== 1 || other.length !== 1) return null;
  if (!oneSpot(other[0].place) || BOARDING.test(other[0].place)) return null;
  const [code] = airport[0].codes;
  if (!oneAirportSpot(airport[0].place, code, data)) return null;
  // 김포 표에는 없는 동네(송파·수원 …)가 같이 적혔으면 한 곳이 아니다 → 가장 넓은 인천 표로도 센다.
  if (Object.values(AIRPORT_ZONES.ICN).filter((z) => names(wordsOf(other[0].place), z.words)).length > 1) return null;
  const zones = { ...AIRPORT_ZONES[code], ...SAME_FARE_ZONES[code] };
  const zone = onlyZone(other[0].place, zones);
  if (!zone || !onePlaceIn(other[0].place, zones[zone])) return null;
  // 숙소 칸에 그 구역 밖의 곳이 적혀 있으면 어디까지 가는지 알 수 없다.
  if (data.hotelAddress && !hotelFits(data.hotelAddress, zones[zone])) return null;
  const same = SAME_FARE_ZONES[code] && SAME_FARE_ZONES[code][zone];
  const key = same ? same.fare : zone;
  const price = key && spec.airport_transfer_prices[key];
  return price ? { productType: `airport_${key.replace(/-/g, '_')}`, label: same ? same.label : price.name_ko } : null;
}

function tourProduct(spec, data) {
  const all = [];
  for (const [key, zone] of Object.entries(TOUR_ZONES)) {
    const tour = spec.daily_tour_prices[key];
    if (tour) all.push([key, { ...zone, words: [...zone.words, ...tour.spots, ...tour.keywords].map((w) => w.toLowerCase()) }]);
  }
  if (!oneSpot(data.from)) return null;
  // 어디서 출발하는지 글에 보여야 한다 — 모르는 곳("대구공항", 호텔 이름만)은 웹이 파는 출발지인지 알 수 없다.
  const airports = airportsIn(data.from);
  // 경주·전주는 서울 출발 카드와 부산 출발 카드가 따로다 → 어디서 떠나는지 먼저 정하고 그곳에서 파는 카드만 본다.
  const from = airports.length ? [AIRPORT_REGION[airports[0]]] : onePickup(data.from, ['서울', '부산']);
  if (airports.length > 1 || !from || !from.length) return null;
  const zones = Object.fromEntries(all.filter(([, zone]) => from.every((r) => zone.origins.includes(r))));
  if (airports.length && !oneAirportSpot(data.from, airports[0], data)) return null;
  // 떠나는 곳에서 안 파는 곳이 적혀 있으면 값이 없다("서울 → 해운대").
  const key = onlyZone(data.to, zones);
  if (!key) return null;
  // 여러 곳을 적었으면 낱말 하나하나가 그 상품에 있는 곳이어야 한다("경복궁 + 모르는 곳", "서울 시내 국내선 국제선" = 값 없음).
  const listed = zones[key].words.map((w) => w.replace(/[\s_]+/g, ''));
  const spotListed = (spot) => listed.includes(squash(spot).replace(/_/g, ''))
    || (names(wordsOf(spot), zones[key].words) && wordsOf(spot).every((w) => names([w], zones[key].words) || PLACE_PARTS[0][1].test(w)));
  if (!data.to.split(JOIN).every(spotListed)) return null;
  // 시내에서 태우는데 터미널·편명이 적혀 있거나 숙소가 다른 지역이면, 공항이나 그곳에도 들르는지 알 수 없다.
  if (!airports.length && (String(data.terminal || '').trim() || String(data.flightNumber || '').trim())) return null;
  const inside = KNOWN_PLACES.filter((p) => p.regions.every((r) => zones[key].origins.includes(r))).flatMap((p) => p.words);
  if (data.hotelAddress && !hotelFits(data.hotelAddress, { regions: zones[key].origins, words: inside })) return null;
  const productType = Object.keys(CHARTER_MAP).find((code) => CHARTER_MAP[code] === key);
  const { name_ko, hours } = spec.daily_tour_prices[key];
  return productType ? { productType, label: `${name_ko} · ${hours}시간` } : null;
}

/**
 * 웹 손님 총액과 같은 견적(옵션·야간 20% 포함). 웹에 고정 가격이 없으면 null — 추측하지 않는다.
 * @returns {{krw: number, label: string, night: boolean}|null}
 */
export function quoteQuickBook(data, spec = loadPricingSpec()) {
  if (!spec || data.vehicle === 'bus') return null; // 버스는 웹도 협의
  if (DETOUR.test(data.from) || DETOUR.test(data.to)) return null;
  // 웹 값은 한 곳에서 태우고 정해진 시간만 쓸 때의 값이다. 메모에 글이 있으면 무슨 말이든 값을 내지 않고 운영자가 정한다("가격 확인 필요").
  // 들르는 말을 글에서 골라내려던 방식은 새 말이 나올 때마다 틀린 값을 냈다. 편명·짐·카시트는 양식에 칸이 따로 있다.
  if (!/^(없음|-)?$/.test(String(data.notes || '').trim())) return null;
  // 메모 대신 손님·연락처·숙소 칸에 다른 곳이나 나눠 태울 사람을 적은 것도 같다("민지(T1), 수지(T2)", "롯데호텔, 신라호텔").
  const name = String(data.customerName || '');
  if (!NAME_ONLY.test(name) || BOARDING.test(name) || KNOWN_PLACES.some((p) => hints(wordsOf(name), p.words))) return null;
  if (!PHONE_ONLY.test(String(data.customerPhone || '').trim()) || !oneHotel(String(data.hotelAddress || ''))) return null;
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
