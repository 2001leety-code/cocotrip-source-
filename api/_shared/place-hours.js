/**
 * 플래너가 가는 곳이 "그날 여는가, 몇 시부터 몇 시까지 들어가는가" (2026-12-25).
 *
 * 왜: 플래너가 여행 날짜를 몰라 월요일에 창덕궁을, 09:00 에 10:30 여는 도서관을, 없어진 박물관을 넣었다.
 *
 * - 투어도 가는 곳의 규칙은 place-facts.js 항목의 rule 에만 둔다(사본 금지). 여기는 플래너만 가는 곳이다.
 * - 이 파일은 서버만 읽는다(화면 묶음에 넣지 않는다). 공휴일은 closed-days.js 표를 쓴다.
 * - official: false = 공식 안내로 확인하지 못해 보도나 안내 글로만 안 곳. 확인하면 고친다.
 *
 * rule 의 뜻
 *  weekly: 매주 쉬는 요일(0=일 … 6=토) · weeklyMonths: 그 달에만 weekly 적용
 *  holiday: weekly 날이 공휴일일 때 — 'shift'(열고, 연휴 뒤 첫 평일에 쉼) · 'open'(그냥 엶) · 'closed'(평일 공휴일에도 쉼) · 없으면 그대로 쉼
 *  nth: [{ weekday, n: [몇째], months?, shift? }] · yearly: ['MM-DD'] · seollal/chuseok: 'day'(당일) | 'all'(연휴 전체)
 *  periods: [[부터, 까지]] · openMonths: 여는 달 · gone: 없어짐(until 이 있으면 그날까지)
 *  hours: [{ months?, open, last? }] 먼저 맞는 줄. last = 마지막 입장(모르면 비움)
 */
import { PLACE_FACTS } from './place-facts.js';
import { PUBLIC_HOLIDAYS } from './closed-days.js';

const C = '2026-12-25';
const MONDAY_SHIFT = { weekly: [1], holiday: 'shift', yearly: ['01-01'] };
const MONDAY_SHIFT_HOLIDAYS = { ...MONDAY_SHIFT, seollal: 'day', chuseok: 'day' };
const LAW = '국립박물관 전시품 관람규칙 제2조(월요일 휴관, 공휴일이면 그 뒤 첫 평일)';

/** 플래너만 가는 곳. city = 도시 키(긴 지시문에 그 도시 것만 싣는다). */
export const PLANNER_PLACES = Object.freeze({
  // ── 서울
  '창덕궁': { city: 'seoul', source: '궁능유적본부 royal.khs.go.kr', checkedOn: C, rule: { weekly: [1], holiday: 'shift', hours: [{ months: [11, 12, 1], open: '09:00', last: '16:30' }, { months: [6, 7, 8], open: '09:00', last: '17:30' }, { open: '09:00', last: '17:00' }] } },
  '덕수궁': { city: 'seoul', source: '궁능유적본부 royal.khs.go.kr', checkedOn: C, rule: { weekly: [1], holiday: 'shift', hours: [{ open: '09:00', last: '20:00' }] } },
  '창경궁': { city: 'seoul', source: '궁능유적본부 royal.khs.go.kr', checkedOn: C, rule: { weekly: [1], holiday: 'shift', hours: [{ open: '09:00', last: '20:00' }] } },
  '국립중앙박물관': { city: 'seoul', source: '국립중앙박물관 museum.go.kr', checkedOn: C, rule: { nth: [{ weekday: 1, n: [1], months: [3, 6, 9, 12] }], yearly: ['01-01'], seollal: 'day', chuseok: 'day', hours: [{ open: '09:30', last: '17:00' }] } },
  '전쟁기념관': { city: 'seoul', source: '서울시 내 손안에 서울 mediahub.seoul.go.kr/archives/2018523 (전쟁기념관 자체 화면은 못 읽음)', checkedOn: C, rule: { weekly: [1], holiday: 'shift', hours: [{ open: '09:30', last: '17:00' }] } },
  // 수요일·토요일 야간 개장은 넣지 않았다(이른 마감으로만 본다). 임시 휴관일은 해마다 달라 사람이 확인한다.
  '국립현대미술관 서울관': { city: 'seoul', source: '국립현대미술관 mmca.go.kr', checkedOn: C, rule: { yearly: ['01-01'], seollal: 'day', chuseok: 'day', hours: [{ open: '10:00', last: '17:00' }] } },
  '서울시립미술관': { also: ['서울시립미술관 서소문본관'], city: 'seoul', source: '서울시립미술관 sema.seoul.go.kr', checkedOn: C, rule: { weekly: [1], holiday: 'open', yearly: ['01-01'], hours: [{ open: '10:00', last: '17:00' }] } },
  '서울공예박물관': { city: 'seoul', source: '서울공예박물관 craftmuseum.seoul.go.kr', checkedOn: C, rule: { weekly: [1], holiday: 'open', yearly: ['01-01'], hours: [{ open: '10:00', last: '17:30' }] } },
  '운현궁': { city: 'seoul', source: '한국관광공사 VisitKorea', checkedOn: C, rule: { weekly: [1], holiday: 'shift', hours: [{ months: [11, 12, 1, 2, 3], open: '09:00', last: '17:30' }, { open: '09:00', last: '18:30' }] } },
  // 공휴일인 월요일에 여는지는 안내에 없다 — 쉬는 것으로 본다.
  '종로구립 박노수미술관': { also: ['박노수미술관'], city: 'seoul', source: '문화체육관광부 문화예술공연 안내(2026-12-06까지 전시)', checkedOn: C, rule: { weekly: [1], hours: [{ open: '10:00', last: '17:30' }] } },
  '디뮤지엄': { also: ['디뮤지엄 성수'], city: 'seoul', source: '전시 안내 글(aither.kr). 공식 화면은 못 읽음', official: false, checkedOn: C, rule: { weekly: [1], yearly: ['01-01'], hours: [{ open: '11:00', last: '17:00' }] } },
  '별마당 도서관': { also: ['스타필드 코엑스몰 별마당 도서관', '코엑스 별마당 도서관', '별마당 도서관 COEX', '스타필드 별마당 도서관'], city: 'seoul', source: '한국관광공사 access.visitkorea.or.kr', checkedOn: C, rule: { hours: [{ open: '10:30', last: '21:00' }] } },
  // 마지막 입장은 안내에 없다(매장마다 다름 / 21:00 닫음). 서울관광재단 안내의 시각(06:30~22:00)과 달라 좁은 쪽을 쓴다.
  '아이파크몰 용산점': { city: 'seoul', source: '한국관광공사 access.visitkorea.or.kr', checkedOn: C, rule: { hours: [{ open: '10:30' }] } },
  '숲속한방랜드': { city: 'seoul', source: '한국관광공사 VisitKorea(쉬는 날 없음, 08:00~21:00)', checkedOn: C, rule: { hours: [{ open: '08:00' }] } },
  // 설날은 안내가 서로 달라 쉬는 것으로 본다. 표는 14:30 까지 판다.
  '제3땅굴': { also: ['도라전망대', '도라산전망대'], city: 'seoul', source: '파주시 DMZ 평화관광 dmz.paju.go.kr', checkedOn: C, rule: { weekly: [1], holiday: 'closed', yearly: ['01-01'], seollal: 'day', chuseok: 'day', hours: [{ open: '09:00', last: '14:30' }] } },
  '국립한글박물관': { city: 'seoul', source: '뉴시스 2026-01-29(2028년 10월 다시 여는 계획). 박물관 화면은 내용을 못 읽음', official: false, checkedOn: C, rule: { gone: true, until: '2028-09-30' } },
  'HYBE Insight': { also: ['하이브 인사이트', 'HYBE INSIGHT 하이브 인사이트'], city: 'seoul', source: '밴드왜건·필리핀 스타 라이프(2023년 1월 문 닫음)', official: false, checkedOn: C, rule: { gone: true } },
  '실로암 사우나': { also: ['실로암사우나 찜질방'], city: 'seoul', source: '뉴스포스트 2020-12, 블로그(이름을 밝힌 공식 글은 없음)', official: false, checkedOn: C, rule: { gone: true } },
  '드래곤힐 스파': { also: ['드래곤힐스파 찜질방'], city: 'seoul', source: 'dragonhillspa.net 안내 글(공식 글은 없음)', official: false, checkedOn: C, rule: { gone: true } },
  // ── 부산
  '부산현대미술관': { city: 'busan', source: '한국관광공사 access.visitkorea.or.kr', checkedOn: C, rule: { ...MONDAY_SHIFT, hours: [{ open: '10:00', last: '17:30' }] } },
  '부산근대역사관': { also: ['부산근현대역사관', '부산근현대역사관 본관', '부산근현대역사관 별관'], city: 'busan', source: '한국관광공사 access.visitkorea.or.kr(지금 이름은 부산근현대역사관)', checkedOn: C, rule: { ...MONDAY_SHIFT, hours: [{ open: '09:00', last: '17:00' }] } },
  '임시수도기념관': { city: 'busan', source: '부산관광공사 visitbusan.net', checkedOn: C, rule: { ...MONDAY_SHIFT, hours: [{ open: '09:00', last: '17:00' }] } },
  // 쉬는 날 안내가 없다. 여는 시각은 확인한 날의 시각이다.
  'SEA LIFE 부산아쿠아리움': { also: ['SEA LIFE 부산 아쿠아리움', '씨라이프 부산아쿠아리움'], city: 'busan', source: 'SEA LIFE Busan visitsealife.com', checkedOn: C, rule: { hours: [{ open: '10:00', last: '19:00' }] } },
  // ── 경주·강원·충청·전라·경상·제주
  '국립경주박물관': { city: 'gyeongju', source: '한국관광공사 access.visitkorea.or.kr', checkedOn: C, rule: { nth: [{ weekday: 1, n: [2], months: [3, 11] }], yearly: ['01-01'], seollal: 'day', chuseok: 'day', hours: [{ open: '10:00', last: '17:30' }] } },
  '청남대': { city: 'cheongju', source: '충북나드리 tour.chungbuk.go.kr', checkedOn: C, rule: { weekly: [1], yearly: ['01-01'], seollal: 'day', chuseok: 'day', hours: [{ months: [12, 1], open: '09:00', last: '16:00' }, { open: '09:00', last: '17:00' }] } },
  '국립청주박물관': { city: 'cheongju', source: `한국관광공사 access.visitkorea.or.kr, ${LAW}`, checkedOn: C, rule: { ...MONDAY_SHIFT_HOLIDAYS, hours: [{ open: '09:00', last: '17:30' }] } },
  '청주고인쇄박물관': { also: ['청주 고인쇄박물관'], city: 'cheongju', source: '청주시 cheongju.go.kr/jikjiworld', checkedOn: C, rule: { weekly: [1], yearly: ['01-01'], seollal: 'day', chuseok: 'day', hours: [{ open: '09:00', last: '17:00' }] } },
  '국립부여박물관': { city: 'chungcheong', source: `한국관광공사 VisitKorea, ${LAW}`, checkedOn: C, rule: { ...MONDAY_SHIFT_HOLIDAYS, hours: [{ open: '09:00', last: '17:30' }] } },
  '국립익산박물관': { city: 'iksan', source: `한국관광공사 access.visitkorea.or.kr, ${LAW}`, checkedOn: C, rule: { ...MONDAY_SHIFT_HOLIDAYS, hours: [{ open: '09:00', last: '17:30' }] } },
  '국립중앙과학관': { city: 'daejeon', source: '국립중앙과학관 science.go.kr', checkedOn: C, rule: { ...MONDAY_SHIFT_HOLIDAYS, hours: [{ open: '09:30', last: '16:30' }] } },
  '대전시립박물관': { city: 'daejeon', source: '문화체육관광부 문화예술공연 안내(2026년 7~9월 전시)', checkedOn: C, rule: { weekly: [1], hours: [{ open: '10:00', last: '17:00' }] } },
  '대구약령시한의약박물관': { also: ['대구 약령시한의약박물관', '약령시 한의약박물관', '약령시'], city: 'daegu', source: '한국관광공사 access.visitkorea.or.kr', checkedOn: C, rule: { weekly: [1], holiday: 'open', yearly: ['01-01'], seollal: 'day', chuseok: 'day', hours: [{ open: '09:00', last: '17:30' }] } },
  '서문시장': { also: ['대구 서문시장'], city: 'daegu', source: '한국관광공사 access.visitkorea.or.kr', checkedOn: C, rule: { nth: [{ weekday: 0, n: [1, 3] }], hours: [{ open: '09:00', last: '17:00' }] } },
  '백제군사박물관': { city: 'nonsan', source: '한국관광공사 access.visitkorea.or.kr', checkedOn: C, rule: { weekly: [1], yearly: ['01-01'], seollal: 'day', chuseok: 'day', hours: [{ open: '09:00', last: '17:30' }] } },
  '이육사문학관': { city: 'andong', source: '한국관광공사 access.visitkorea.or.kr', checkedOn: C, rule: { ...MONDAY_SHIFT, seollal: 'all', chuseok: 'all', hours: [{ months: [11, 12, 1, 2], open: '09:00', last: '16:30' }, { open: '09:00', last: '17:30' }] } },
  '이효석문학관': { also: ['이효석 문학관'], city: 'pyeongchang', source: '한국관광공사 access.visitkorea.or.kr', checkedOn: C, rule: { ...MONDAY_SHIFT_HOLIDAYS, hours: [{ open: '09:00', last: '17:00' }] } },
  '태백석탄박물관': { also: ['태백 석탄박물관'], city: 'taebaek', source: '한국관광공사 access.visitkorea.or.kr', checkedOn: C, rule: { weekly: [1], hours: [{ open: '09:00', last: '17:00' }] } },
  '거제 포로수용소 유적공원': { also: ['거제도 포로수용소 유적공원'], city: 'geoje', source: '한국관광공사 access.visitkorea.or.kr', checkedOn: C, rule: { weekly: [2], holiday: 'shift', seollal: 'day', chuseok: 'day', hours: [{ months: [11, 12, 1, 2], open: '09:00', last: '16:00' }, { open: '09:00', last: '17:00' }] } },
  '목포 근대역사관': { also: ['목포근대역사관 1관'], city: 'mokpo', source: '한국관광공사 access.visitkorea.or.kr', checkedOn: C, rule: { weekly: [1], holiday: 'shift', hours: [{ open: '09:00', last: '17:00' }] } },
  '장생포 고래박물관': { also: ['장생포 고래문화마을'], city: 'ulsan', source: '한국관광공사 access.visitkorea.or.kr(공휴일인 월요일은 그때그때 공지)', checkedOn: C, rule: { weekly: [1], seollal: 'day', chuseok: 'day', hours: [{ open: '09:00', last: '17:30' }] } },
  '세미원': { city: 'yangpyeong', source: '한국관광공사 access.visitkorea.or.kr', checkedOn: C, rule: { weekly: [1], weeklyMonths: [11, 12, 1, 2, 3], holiday: 'shift', hours: [{ open: '09:00', last: '17:30' }] } },
  '담양 죽녹원': { also: ['죽녹원'], city: 'gwangju', source: '한국관광공사 VisitKorea(쉬는 날 없음)', checkedOn: C, rule: { hours: [{ months: [11, 12, 1, 2], open: '09:00', last: '17:30' }, { open: '09:00', last: '18:00' }] } },
  '오죽헌': { also: ['강릉 오죽헌'], city: 'gangneung', source: '강릉시 오죽헌·시립박물관 gn.go.kr(쉬는 날 없음, 1월 1일·설·추석은 실내만 쉼)', checkedOn: C, rule: { hours: [{ open: '09:00', last: '17:00' }] } },
  '성산일출봉': { city: 'jeju', source: '제주관광공사 visitjeju.net', checkedOn: C, rule: { nth: [{ weekday: 1, n: [1], shift: true }], hours: [{ months: [11, 12, 1, 2], open: '06:00', last: '17:00' }, { open: '05:00', last: '18:00' }] } },
  '국립제주박물관': { also: ['제주국립박물관'], city: 'jeju', source: `한국관광공사 VisitKorea, ${LAW}`, checkedOn: C, rule: { ...MONDAY_SHIFT_HOLIDAYS, hours: [{ open: '09:00', last: '17:30' }] } },
  '제주민속자연사박물관': { also: ['제주특별자치도 민속자연사박물관', '민속자연사박물관'], city: 'jeju', source: '한국관광공사 access.visitkorea.or.kr(소독 휴관 날짜는 안내에 없음)', checkedOn: C, rule: { ...MONDAY_SHIFT_HOLIDAYS, hours: [{ open: '09:00', last: '17:30' }] } },
});

/** place-facts 의 rule 항목이 속한 도시(긴 지시문용). */
const TOUR_PLACE_CITY = { '경복궁': 'seoul', 'N서울타워 (남산)': 'seoul', '오두산 통일전망대': 'seoul', '반포한강공원과 잠수교': 'seoul', '만천하스카이워크': 'danyang', '경기전': 'jeonju', '국제시장': 'busan', '자갈치시장 + 점심': 'busan' };

/** 운영 자료의 이름은 띄어쓰기·괄호가 조금씩 다르다 — 글자와 숫자만 남겨 견준다. */
const norm = (name) => String(name || '').replace(/\([^)]*\)/g, '').normalize('NFKC').replace(/[^\p{L}\p{N}]/gu, '').toLowerCase();
/** 이름 뒤에 붙어도 같은 곳인 말("N서울타워 야경"). "경복궁역 카페"처럼 다른 곳이 되는 말은 넣지 않는다. */
const SAME_PLACE_SUFFIX = /(야경|관람|투어|입장|후원|전망대|상설전시|상설전시관)$/;

const BY_NAME = new Map();
const add = (names, entry) => { for (const n of names) BY_NAME.set(norm(n), entry); };
for (const [key, f] of Object.entries(PLACE_FACTS)) {
  if (f.rule) add(f.ruleFor || [key, ...(f.also || [])], { name: (f.ruleFor || [key])[0], city: TOUR_PLACE_CITY[key], rule: f.rule });
}
for (const [key, f] of Object.entries(PLANNER_PLACES)) add([key, ...(f.also || [])], { name: key, city: f.city, rule: f.rule });

/** 이 이름의 규칙. 모르는 곳이면 null. "경복궁 + 한복 체험"처럼 이어 쓴 이름은 앞에서부터 아는 곳을 찾는다. */
export function placeEntry(name) {
  const lookup = (n) => { const k = norm(n); return BY_NAME.get(k) || BY_NAME.get(k.replace(SAME_PLACE_SUFFIX, '')) || null; };
  const whole = lookup(name);
  if (whole) return whole;
  for (const part of String(name || '').split(/[+&,/·→]/)) { const hit = lookup(part); if (hit) return hit; }
  return null;
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;
export function isIsoDate(value) {
  return typeof value === 'string' && ISO.test(value) && !Number.isNaN(new Date(`${value}T00:00:00Z`).getTime());
}
// 날짜 약속(inclusive): 시작일이 1일째다. n일째 = addDays(시작일, n-1). periods·until 의 마지막 날도 포함.
export function addDays(iso, n) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
const weekdayOf = (iso) => new Date(`${iso}T00:00:00Z`).getUTCDay();
const nthOf = (iso) => Math.ceil(Number(iso.slice(8)) / 7);
const isOffDay = (iso) => Boolean(PUBLIC_HOLIDAYS[iso]) || weekdayOf(iso) === 0 || weekdayOf(iso) === 6;
/** 명절 당일 = 연휴 둘째 날(전날·당일·다음 날 순서의 표). */
const isFeastDay = (iso, kind) => PUBLIC_HOLIDAYS[iso] === kind && PUBLIC_HOLIDAYS[addDays(iso, -1)] === kind && PUBLIC_HOLIDAYS[addDays(iso, -2)] !== kind;

function closedByRule(rule, iso) {
  const month = Number(iso.slice(5, 7));
  const inMonths = (list) => !list || list.includes(month);
  if ((rule.periods || []).some(([from, to]) => iso >= from && iso <= to)) return true;
  if (!inMonths(rule.openMonths)) return true;
  if ((rule.yearly || []).includes(iso.slice(5))) return true;
  for (const kind of ['seollal', 'chuseok']) {
    if (rule[kind] === 'all' ? PUBLIC_HOLIDAYS[iso] === kind : rule[kind] === 'day' && isFeastDay(iso, kind)) return true;
  }
  const holiday = Boolean(PUBLIC_HOLIDAYS[iso]);
  const weekday = weekdayOf(iso);
  if (rule.holiday === 'closed' && holiday && weekday >= 1 && weekday <= 5) return true;
  const regular = (d) => (inMonths(rule.weeklyMonths) && (rule.weekly || []).includes(weekdayOf(d)))
    || (rule.nth || []).some((r) => r.weekday === weekdayOf(d) && r.n.includes(nthOf(d)) && (!r.months || r.months.includes(Number(d.slice(5, 7)))));
  const shifts = rule.holiday === 'shift' || (rule.nth || []).some((r) => r.shift);
  if (regular(iso)) return !(holiday && (shifts || rule.holiday === 'open'));
  if (!shifts || isOffDay(iso)) return false;
  // 연휴 때문에 미뤄진 쉬는 날 — 바로 앞에 이어진 쉬는 날들 가운데 "공휴일이라 연 정기 휴무일"이 있으면 오늘 쉰다.
  for (let d = addDays(iso, -1); isOffDay(d); d = addDays(d, -1)) if (PUBLIC_HOLIDAYS[d] && regular(d)) return true;
  return false;
}

/**
 * 그날 이곳에 못 가는 까닭. 갈 수 있거나 모르는 곳이면 null.
 * 날짜가 없으면 없어진 곳만 거른다.
 * @param {string} name 한국어 이름
 * @param {string|null|undefined} dateISO YYYY-MM-DD
 * @returns {'gone'|'closed'|null}
 */
export function closedReason(name, dateISO) {
  const rule = placeEntry(name)?.rule;
  if (!rule) return null;
  const iso = isIsoDate(dateISO) ? dateISO : null;
  if (rule.gone) return rule.until && iso && iso > rule.until ? null : 'gone';
  return iso && closedByRule(rule, iso) ? 'closed' : null;
}

const toMin = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));
/**
 * 그날 들어갈 수 있는 시각(분). 모르는 곳이나 날짜가 없으면 null.
 * @returns {{ open: number, last: number }|null}
 */
export function visitWindow(name, dateISO) {
  if (!isIsoDate(dateISO)) return null;
  const month = Number(dateISO.slice(5, 7));
  const row = (placeEntry(name)?.rule.hours || []).find((h) => !h.months || h.months.includes(month));
  return row ? { open: toMin(row.open), last: row.last ? toMin(row.last) : 24 * 60 - 1 } : null;
}

/** 여행 날마다 그 도시에서 쉬는 곳 이름(긴 지시문용). 날짜가 없으면 빈 목록. */
export function closedPlacesByDate(startDate, days, cities) {
  if (!isIsoDate(startDate)) return [];
  const wanted = new Set(cities);
  const places = [...new Set(BY_NAME.values())].filter((p) => wanted.has(p.city) && !p.rule.gone);
  return Array.from({ length: Math.max(0, Math.min(14, Number(days) || 0)) }, (_, i) => {
    const date = addDays(startDate, i);
    return { day: i + 1, date, weekday: weekdayName(date), closed: places.filter((p) => closedReason(p.name, date)).map((p) => p.name) };
  });
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const weekdayName = (iso) => WEEKDAYS[weekdayOf(iso)];
