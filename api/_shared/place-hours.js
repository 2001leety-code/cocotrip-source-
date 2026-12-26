/**
 * 플래너가 가는 곳이 "그날 여는가" (2026-12-25).
 *
 * 왜: 플래너가 여행 날짜를 몰라 월요일에 창덕궁을, 09:00 에 10:30 여는 도서관을, 없어진 박물관을 넣었다.
 *
 * - 투어도 가는 곳의 규칙은 place-facts.js 항목의 rule 에만 둔다(사본 금지). 여기는 플래너만 가는 곳이다.
 * - 이 파일은 서버만 읽는다(화면 묶음에 넣지 않는다). 공휴일은 closed-days.js 표를 쓴다.
 * - official: false = 공식 안내로 확인하지 못해 보도나 안내 글로만 안 곳. 확인하면 고친다.
 *
 * rule 의 뜻
 *  weekly: 매주 쉬는 요일(0=일 … 6=토) · weeklyMonths: 그 달에만 weekly 적용
 *  holiday: weekly 날이 공휴일일 때 — 'shift'(열고, 연휴 뒤 첫 평일에 쉼) · 'open'(그냥 엶) · 'closed'(평일 공휴일에도 쉼) · 'all'(주말 공휴일에도 쉼) · 없으면 그대로 쉼
 *  nth: [{ weekday, n: [몇째], months?, shift? }] · yearly: ['MM-DD'] · seollal/chuseok: 'day'(당일) | 'all'(연휴 전체)
 *  periods: [[부터, 까지]] · openMonths: 여는 달 · gone: 없어짐(until 이 있으면 그날까지)
 *  street: 쉬는 날에도 길은 열려 있는 시장 — 빼지 않고 안내만 붙인다('partly')
 *  hours: 아직 읽는 코드가 없다(여는 시각과 마지막 입장을 맞추는 다음 초안에서 쓴다). 확인한 값을 출처와 함께 적어 둔다.
 *   [{ months?, weekdays?, open, last?, close? }] 먼저 맞는 줄. last = 마지막 입장(모르면 비움).
 *   마지막 입장 안내가 없고 닫는 시각만 알면 close 에 적는다 — 닫기 30분 전까지만 보낸다(우리 계획 기준).
 *   닫는 시각을 모르고 last 만 알면 last 1시간 뒤를 넘겨 머물지 않는다(여기 적힌 안내 가운데 가장 긴 간격이 1시간이다).
 *  entryOnly: last 가 닫는 시각과 상관없는 곳(입산 마감, 표 파는 마감) — 머무는 시간을 따지지 않는다.
 *
 * 공휴일 표(closed-days.js)가 끝난 뒤의 날짜는 "공휴일이 아닌 날"이 아니라 "모르는 날"이다. EXPECTED_HOLIDAYS 는 닫는 쪽으로만 쓴다.
 */
import { PLACE_FACTS } from './place-facts.js';
import { HOLIDAYS_THROUGH, PUBLIC_HOLIDAYS } from './closed-days.js';

const C = '2026-12-25';
const MONDAY_SHIFT = { weekly: [1], holiday: 'shift', yearly: ['01-01'] };
const MONDAY_SHIFT_HOLIDAYS = { ...MONDAY_SHIFT, seollal: 'day', chuseok: 'day' };
const LAW = '국립박물관 전시품 관람규칙 제2조(월요일 휴관, 공휴일이면 그 뒤 첫 평일)';

/**
 * 2028년에 쉴 것으로 보는 날. 월력요항이 나오기 전이라 확정이 아니다 — 문 닫는 쪽으로만 쓰고, 투어 예약 표에는 넣지 않는다.
 * 근거: 관공서의 공휴일에 관한 규정(날짜가 정해진 공휴일, 대체공휴일, 임기 만료 선거일)과 음력(설 1/27, 부처님오신날 5/2, 추석 10/3).
 */
const EXPECTED_THROUGH = '2028-12-31';
const EXPECTED_HOLIDAYS = Object.freeze({
  ...PUBLIC_HOLIDAYS,
  '2028-01-01': 'public',
  '2028-01-26': 'seollal', '2028-01-27': 'seollal', '2028-01-28': 'seollal',
  '2028-03-01': 'public', '2028-04-12': 'public',
  '2028-05-01': 'public', '2028-05-02': 'public', '2028-05-05': 'public',
  '2028-06-06': 'public', '2028-07-17': 'public', '2028-08-15': 'public',
  '2028-10-02': 'chuseok', '2028-10-03': 'chuseok', '2028-10-04': 'chuseok', '2028-10-05': 'public',
  '2028-10-09': 'public', '2028-12-25': 'public',
});

/** 플래너만 가는 곳. city = 도시 키(긴 지시문에 그 도시 것만 싣는다). */
export const PLANNER_PLACES = Object.freeze({
  // ── 서울
  '창덕궁': { also: ['창덕궁과 후원', '창덕궁 후원', '창덕궁 비원'], city: 'seoul', source: '궁능유적본부 royal.khs.go.kr', checkedOn: C, rule: { weekly: [1], holiday: 'shift', hours: [{ months: [11, 12, 1], open: '09:00', last: '16:30' }, { months: [6, 7, 8], open: '09:00', last: '17:30' }, { open: '09:00', last: '17:00' }] } },
  '덕수궁': { city: 'seoul', source: '궁능유적본부 royal.khs.go.kr', checkedOn: C, rule: { weekly: [1], holiday: 'shift', hours: [{ open: '09:00', last: '20:00' }] } },
  '창경궁': { also: ['창경궁 대온실'], city: 'seoul', source: '궁능유적본부 royal.khs.go.kr', checkedOn: C, rule: { weekly: [1], holiday: 'shift', hours: [{ open: '09:00', last: '20:00' }] } },
  '국립중앙박물관': { city: 'seoul', source: '국립중앙박물관 museum.go.kr', checkedOn: C, rule: { nth: [{ weekday: 1, n: [1], months: [3, 6, 9, 12] }], yearly: ['01-01'], seollal: 'day', chuseok: 'day', hours: [{ open: '09:30', last: '17:00' }] } },
  '전쟁기념관': { city: 'seoul', source: '서울시 내 손안에 서울 mediahub.seoul.go.kr/archives/2018523 (전쟁기념관 자체 화면은 못 읽음)', checkedOn: C, rule: { weekly: [1], holiday: 'shift', hours: [{ open: '09:30', last: '17:00' }] } },
  // 수요일·토요일 야간 개장은 넣지 않았다(이른 마감으로만 본다). 임시 휴관일은 해마다 달라 사람이 확인한다.
  '국립현대미술관 서울관': { city: 'seoul', source: '국립현대미술관 mmca.go.kr', checkedOn: C, rule: { yearly: ['01-01'], seollal: 'day', chuseok: 'day', hours: [{ open: '10:00', last: '17:00' }] } },
  '서울시립미술관': { also: ['서울시립미술관 서소문본관'], city: 'seoul', source: '서울시립미술관 sema.seoul.go.kr', checkedOn: C, rule: { weekly: [1], holiday: 'open', yearly: ['01-01'], hours: [{ open: '10:00', last: '17:00' }] } },
  '서울공예박물관': { city: 'seoul', source: '서울공예박물관 craftmuseum.seoul.go.kr', checkedOn: C, rule: { weekly: [1], holiday: 'open', yearly: ['01-01'], hours: [{ open: '10:00', last: '17:30' }] } },
  '운현궁': { city: 'seoul', source: '한국관광공사 VisitKorea', checkedOn: C, rule: { weekly: [1], holiday: 'shift', hours: [{ months: [11, 12, 1, 2, 3], open: '09:00', last: '17:30', close: '18:00' }, { open: '09:00', last: '18:30', close: '19:00' }] } },
  // 공휴일인 월요일에 여는지는 안내에 없다 — 쉬는 것으로 본다.
  '종로구립 박노수미술관': { also: ['박노수미술관'], city: 'seoul', source: '문화체육관광부 문화예술공연 안내(2026-12-06까지 전시)', checkedOn: C, rule: { weekly: [1], hours: [{ open: '10:00', last: '17:30', close: '18:00' }] } },
  '디뮤지엄': { also: ['디뮤지엄 성수'], city: 'seoul', source: '전시 안내 글(aither.kr). 공식 화면은 못 읽음', official: false, checkedOn: C, rule: { weekly: [1], yearly: ['01-01'], hours: [{ open: '11:00', last: '17:00', close: '18:00' }] } },
  '별마당 도서관': { also: ['스타필드 코엑스몰 별마당 도서관', '코엑스 별마당 도서관', '별마당 도서관 COEX', '스타필드 별마당 도서관'], city: 'seoul', source: '한국관광공사 access.visitkorea.or.kr', checkedOn: C, rule: { hours: [{ open: '10:30', last: '21:00' }] } },
  // 마지막 입장은 안내에 없다(매장마다 다름 / 21:00 닫음). 서울관광재단 안내의 시각(06:30~22:00)과 달라 좁은 쪽을 쓴다.
  '아이파크몰 용산점': { city: 'seoul', source: '한국관광공사 access.visitkorea.or.kr', checkedOn: C, rule: { hours: [{ open: '10:30', close: '21:00' }] } },
  '숲속한방랜드': { city: 'seoul', source: '한국관광공사 VisitKorea(쉬는 날 없음, 08:00~21:00)', checkedOn: C, rule: { hours: [{ open: '08:00', close: '21:00' }] } },
  // 시장 길은 늘 열려 있다. 코스가 권하는 도시락카페(엽전 도시락)의 쉬는 날과 엽전 파는 시각(평일 15시, 주말 16시까지)이다.
  '통인시장': { city: 'seoul', source: '서울시 내 손안에 서울 mediahub.seoul.go.kr/archives/2014553', checkedOn: C, rule: { weekly: [2], nth: [{ weekday: 0, n: [3] }], street: true } },
  '통인시장 도시락카페': { city: 'seoul', source: '서울시 내 손안에 서울 mediahub.seoul.go.kr/archives/2014553', checkedOn: C, rule: { weekly: [2], nth: [{ weekday: 0, n: [3] }], entryOnly: true, hours: [{ weekdays: [0, 6], open: '11:00', last: '16:00' }, { open: '11:00', last: '15:00' }] } },
  // 쉬는 날은 안내에 없다.
  '대오서점': { city: 'seoul', source: '한국관광공사 english.visitkorea.or.kr', checkedOn: C, rule: { hours: [{ open: '12:00', close: '21:00' }] } },
  '넥슨컴퓨터박물관': { also: ['넥슨뮤지엄'], city: 'jeju', source: '넥슨뮤지엄(2026-05 새 이름) nexonmuseum.org/ko/plan-your-visit. 공휴일인 월요일은 안내에 없음', checkedOn: '2026-12-26', rule: { weekly: [1], seollal: 'day', chuseok: 'day' } },
  '옥순봉 출렁다리': { city: 'jecheon', source: '제천시 tour.jecheon.go.kr. 비·바람·눈이 심한 날도 닫음', checkedOn: '2026-12-26', rule: { weekly: [1], holiday: 'shift', seollal: 'day', chuseok: 'day', yearly: ['05-01'] } },
  '전주공예품전시관': { city: 'jeonju', source: '전주시 tour.jeonju.go.kr, 한국관광공사 english.visitkorea.or.kr. 공휴일인 월요일은 안내에 없음', checkedOn: '2026-12-26', rule: { weekly: [1], yearly: ['01-01'], seollal: 'day', chuseok: 'day' } },
  '남부시장 청년몰': { also: ['전주 남부시장 청년몰'], city: 'jeonju', source: '전주시 tour.jeonju.go.kr(월요일 정기휴무, 가게마다 다름)', checkedOn: '2026-12-26', rule: { weekly: [1], street: true } },
  '통영 케이블카': { also: ['통영 케이블카 (미륵산)', '한려수도 조망 케이블카'], city: 'tongyeong', source: '한국관광공사 english·access.visitkorea.or.kr. 운영사 화면은 못 읽음', checkedOn: '2026-12-26', rule: { nth: [{ weekday: 3, n: [2, 4] }] } },
  '지구샵 연남점': { also: ['지구샵 제로웨이스트 홈', '지구샵 제로웨이스트홈'], city: 'seoul', source: '헤이팝 heypop.kr/place/78286(2024-01 안내). 가게 화면은 못 읽음', official: false, checkedOn: C, rule: { weekly: [2], hours: [{ open: '11:00', close: '21:30' }] } },
  '홈어스': { city: 'seoul', source: '코스 안내 글에 적힌 시각. 가게 화면이나 다른 안내를 찾지 못함', official: false, checkedOn: C, rule: { weekly: [0], hours: [{ weekdays: [6], open: '13:00', close: '20:30' }, { open: '11:00', close: '19:00' }] } },
  // 2026년 6월 "63스카이피크닉"으로 다시 열었다. 쉬는 날 없음, 표는 21:30 까지.
  '여의도 63빌딩': { also: ['63빌딩', '63스퀘어', '63스퀘어 전망대', '63빌딩 전망대', '63스카이피크닉'], city: 'seoul', source: '서울관광재단 english.visitseoul.net', checkedOn: C, rule: { hours: [{ open: '10:00', last: '21:30', close: '22:00' }] } },
  // 설날은 안내가 서로 달라 쉬는 것으로 본다. 표는 14:30 까지 판다.
  '제3땅굴': { also: ['도라전망대', '도라산전망대'], city: 'seoul', source: '파주시 DMZ 평화관광 dmz.paju.go.kr', checkedOn: C, rule: { weekly: [1], holiday: 'closed', yearly: ['01-01'], seollal: 'day', chuseok: 'day', entryOnly: true, hours: [{ open: '09:00', last: '14:30' }] } },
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
  // 공휴일에도 쉰다. 일요일은 한 시간 일찍 열고 닫는다.
  '유치환의 우체통': { also: ['유치환 우체통 전망대', '유치환 우체통'], city: 'busan', source: '한국관광공사 english.visitkorea.or.kr', checkedOn: C, rule: { weekly: [1], holiday: 'all', seollal: 'all', chuseok: 'all', hours: [{ weekdays: [0], open: '09:00', close: '18:00' }, { open: '10:00', close: '19:00' }] } },
  // ── 경주·강원·충청·전라·경상·제주
  '국립경주박물관': { city: 'gyeongju', source: '한국관광공사 access.visitkorea.or.kr', checkedOn: C, rule: { nth: [{ weekday: 1, n: [2], months: [3, 11] }], yearly: ['01-01'], seollal: 'day', chuseok: 'day', hours: [{ open: '10:00', last: '17:30' }] } },
  '청남대': { city: 'cheongju', source: '충북나드리 tour.chungbuk.go.kr', checkedOn: C, rule: { weekly: [1], yearly: ['01-01'], seollal: 'day', chuseok: 'day', hours: [{ months: [12, 1], open: '09:00', last: '16:00' }, { open: '09:00', last: '17:00' }] } },
  '국립청주박물관': { city: 'cheongju', source: `한국관광공사 access.visitkorea.or.kr, ${LAW}`, checkedOn: C, rule: { ...MONDAY_SHIFT_HOLIDAYS, hours: [{ open: '09:00', last: '17:30' }] } },
  '청주고인쇄박물관': { also: ['청주 고인쇄박물관'], city: 'cheongju', source: '청주시 cheongju.go.kr/jikjiworld', checkedOn: C, rule: { weekly: [1], yearly: ['01-01'], seollal: 'day', chuseok: 'day', hours: [{ open: '09:00', last: '17:00' }] } },
  '국립부여박물관': { city: 'chungcheong', source: `한국관광공사 VisitKorea, ${LAW}`, checkedOn: C, rule: { ...MONDAY_SHIFT_HOLIDAYS, hours: [{ open: '09:00', last: '17:30' }] } },
  '국립익산박물관': { city: 'iksan', source: `한국관광공사 access.visitkorea.or.kr, ${LAW}`, checkedOn: C, rule: { ...MONDAY_SHIFT_HOLIDAYS, hours: [{ open: '09:00', last: '17:30' }] } },
  '국립중앙과학관': { city: 'daejeon', source: '국립중앙과학관 science.go.kr', checkedOn: C, rule: { ...MONDAY_SHIFT_HOLIDAYS, hours: [{ open: '09:30', last: '16:30' }] } },
  '대전시립박물관': { city: 'daejeon', source: '문화체육관광부 문화예술공연 안내(2026년 7~9월 전시)', checkedOn: C, rule: { weekly: [1], hours: [{ open: '10:00', last: '17:00' }] } },
  '대전근현대사전시관': { also: ['대전근현대사전시관(옛 충남도청사 본관)'], city: 'daejeon', source: '한국관광공사 자료를 옮긴 info.koreacharts.com·ktriptips.com(대전시 화면에는 관람 안내가 없음)', official: false, checkedOn: C, rule: { ...MONDAY_SHIFT_HOLIDAYS, hours: [{ months: [11, 12, 1, 2], open: '10:00', last: '17:30' }, { open: '10:00', last: '18:30' }] } },
  // 전시관 기준이다(바깥 마당은 06:00~22:00). 월요일이 공휴일일 때는 안내에 없어 쉬는 것으로 본다.
  '국립아시아문화전당': { also: ['국립아시아문화전당 (ACC)', 'ACC 국립아시아문화전당'], city: 'gwangju', source: '문화체육관광부 문화예술공연 안내 mcst.go.kr(월요일 휴무), 1월 1일은 한국관광공사 자료를 옮긴 info.koreacharts.com', checkedOn: C, rule: { weekly: [1], yearly: ['01-01'], hours: [{ weekdays: [3, 6], open: '10:00', close: '20:00' }, { open: '10:00', close: '18:00' }] } },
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
  // 입산 마감이다. 한라산국립공원관리소가 2026-09-28 에 알린 시각(10~3월 12시, 여름 15시)을 보도로 확인했다(공원 화면은 못 읽음). 4~9월은 15시로 본다.
  '한라산 영실': { also: ['한라산 영실코스', '한라산 영실 코스', '영실 탐방로'], city: 'jeju', source: '파이낸셜뉴스·경북매일 2026-09-28(한라산국립공원관리소 발표)', official: false, checkedOn: C, rule: { entryOnly: true, hours: [{ months: [10, 11, 12, 1, 2, 3], open: '05:00', last: '12:00' }, { open: '05:00', last: '15:00' }] } },
  // 여름은 19:00 까지지만 몇 월부터인지 안내에 없어 늘 18:00 으로 본다.
  '오설록 티 뮤지엄': { also: ['오설록 티뮤지엄', '오설록'], city: 'jeju', source: '여행 안내 글 ktriptips.com(쉬는 날 없음). 오설록 화면은 못 읽음', official: false, checkedOn: C, rule: { hours: [{ open: '09:00', close: '18:00' }] } },
  '국립제주박물관': { also: ['제주국립박물관'], city: 'jeju', source: `한국관광공사 VisitKorea, ${LAW}`, checkedOn: C, rule: { ...MONDAY_SHIFT_HOLIDAYS, hours: [{ open: '09:00', last: '17:30' }] } },
  '제주민속자연사박물관': { also: ['제주특별자치도 민속자연사박물관', '민속자연사박물관'], city: 'jeju', source: '한국관광공사 access.visitkorea.or.kr(소독 휴관 날짜는 안내에 없음)', checkedOn: C, rule: { ...MONDAY_SHIFT_HOLIDAYS, hours: [{ open: '09:00', last: '17:30' }] } },
});

/** place-facts 의 rule 항목이 속한 도시(긴 지시문용). */
const TOUR_PLACE_CITY = { '경복궁': 'seoul', 'N서울타워 (남산)': 'seoul', '오두산 통일전망대': 'seoul', '임진각 평화곤돌라': 'seoul', '반포한강공원과 잠수교': 'seoul', '만천하스카이워크': 'danyang', '경기전': 'jeonju', '국제시장': 'busan', '자갈치시장 + 점심': 'busan' };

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

/** 이 이름에 든 아는 곳들의 규칙. "경복궁 + 창덕궁"처럼 이어 쓴 이름은 조각마다 본다. 모르는 조각은 빈 규칙(늘 엶)이다. */
const UNKNOWN = { name: '', rule: {} };
const hangul = (text) => /[가-힣]/.test(text);
/** 장소 이름 없이 하는 일만 적은 조각("굿즈 쇼핑", "산책"). "북촌한옥마을 산책"은 장소가 들어 있어 여기 들지 않는다. */
const ONLY_ACTIVITY = /^(?:(?:굿즈|기념품|소품|한복|전시|내부|외부|외관|주변|근처|야간|인증|기념|가벼운|간단한|자유|시장)\s*)*(?:쇼핑|산책|관람|구경|체험|투어|견학|촬영|사진|인증샷|식사|점심|저녁|브런치|카페|간식|휴식)$/;
const lookup = (name) => { const k = norm(name); return BY_NAME.get(k) || BY_NAME.get(k.replace(SAME_PLACE_SUFFIX, '')) || null; };
/** 한 조각에서 아는 곳. 영어를 먼저 적고 괄호에 한국어를 넣은 이름("Changdeokgung Palace (창덕궁)")은 괄호 안을 본다. */
function lookupPart(part) {
  const found = lookup(part);
  if (found || hangul(part.replace(/\([^)]*\)/g, ''))) return found;
  return [...part.matchAll(/\(([^)]*)\)/g)].map((m) => lookup(m[1])).find(Boolean) || null;
}
/** + & · → 로 이은 것은 서로 다른 곳이다("창덕궁 + DDP"). / 와 쉼표 뒤의 외국어는 같은 곳의 번역이나 주소로 본다("창덕궁 / Changdeokgung Palace"). */
function placeEntries(name) {
  const whole = lookupPart(String(name || ''));
  if (whole) return [whole];
  const entries = String(name || '').split(/[+&·→]/).filter((g) => /[\p{L}\p{N}]/u.test(g)).flatMap((group) => {
    const parts = group.split(/[,/]/).map((p) => p.trim()).filter(Boolean);
    const known = parts.some((p) => lookupPart(p));
    return parts.map((p) => lookupPart(p) || ((hangul(p) || !known) && !ONLY_ACTIVITY.test(p) ? UNKNOWN : null)).filter(Boolean);
  });
  return entries.some((e) => e !== UNKNOWN) ? [...new Set(entries)] : [];
}

/** 이 이름의 규칙. 모르는 곳이면 null. 이어 쓴 이름은 앞에서부터 처음 아는 곳. */
export const placeEntry = (name) => placeEntries(name).find((p) => p !== UNKNOWN) || null;

const ISO = /^\d{4}-\d{2}-\d{2}$/;
export function isIsoDate(value) {
  return typeof value === 'string' && ISO.test(value) && !Number.isNaN(new Date(`${value}T00:00:00Z`).getTime());
}
/** 여행 날짜(한국 날짜). 날짜만 오면 그대로, 시간대가 붙은 시각이면 한국 날짜로 바꾼다(UTC 15시 = 한국 다음 날 0시). 못 읽으면 ''. */
export function koreanDate(value) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:?\d{2})$/i.test(text)) {
    const at = new Date(text).getTime();
    if (Number.isFinite(at)) return new Date(at + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
  }
  return isIsoDate(text.slice(0, 10)) ? text.slice(0, 10) : '';
}
// 날짜 약속(inclusive): 시작일이 1일째다. n일째 = addDays(시작일, n-1). periods·until 의 마지막 날도 포함.
export function addDays(iso, n) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
const weekdayOf = (iso) => new Date(`${iso}T00:00:00Z`).getUTCDay();
const nthOf = (iso) => Math.ceil(Number(iso.slice(8)) / 7);
/** 공휴일 표가 아는 날짜인가. 아니면 공휴일 여부를 모르는 날이다. */
export const isHolidayKnown = (iso) => iso <= HOLIDAYS_THROUGH;

/** @param {Record<string, string>} holidays 공휴일 표(확정 표 또는 EXPECTED_HOLIDAYS) */
function closedByRule(rule, iso, holidays) {
  const isOffDay = (d) => Boolean(holidays[d]) || weekdayOf(d) === 0 || weekdayOf(d) === 6;
  /** 명절 당일 = 연휴 둘째 날(전날·당일·다음 날 순서의 표). */
  const isFeastDay = (kind) => holidays[iso] === kind && holidays[addDays(iso, -1)] === kind && holidays[addDays(iso, -2)] !== kind;
  const month = Number(iso.slice(5, 7));
  const inMonths = (list) => !list || list.includes(month);
  if ((rule.periods || []).some(([from, to]) => iso >= from && iso <= to)) return true;
  if (!inMonths(rule.openMonths)) return true;
  if ((rule.yearly || []).includes(iso.slice(5))) return true;
  for (const kind of ['seollal', 'chuseok']) {
    if (rule[kind] === 'all' ? holidays[iso] === kind : rule[kind] === 'day' && isFeastDay(kind)) return true;
  }
  const holiday = Boolean(holidays[iso]);
  const weekday = weekdayOf(iso);
  if (holiday && (rule.holiday === 'all' || (rule.holiday === 'closed' && weekday >= 1 && weekday <= 5))) return true;
  const regular = (d) => (inMonths(rule.weeklyMonths) && (rule.weekly || []).includes(weekdayOf(d)))
    || (rule.nth || []).some((r) => r.weekday === weekdayOf(d) && r.n.includes(nthOf(d)) && (!r.months || r.months.includes(Number(d.slice(5, 7)))));
  const shifts = rule.holiday === 'shift' || (rule.nth || []).some((r) => r.shift);
  if (regular(iso)) return !(holiday && (shifts || rule.holiday === 'open'));
  if (!shifts || isOffDay(iso)) return false;
  // 연휴 때문에 미뤄진 쉬는 날 — 바로 앞에 이어진 쉬는 날들 가운데 "공휴일이라 연 정기 휴무일"이 있으면 오늘 쉰다.
  for (let d = addDays(iso, -1); isOffDay(d); d = addDays(d, -1)) if (holidays[d] && regular(d)) return true;
  return false;
}

const FIXED_HOLIDAYS = ['01-01', '03-01', '05-01', '05-05', '06-06', '07-17', '08-15', '10-03', '10-09', '12-25'];
/** 날짜가 정해진 공휴일. withSubstitutes = 주말과 겹친 날의 대체공휴일(다음 월요일)까지 넣은 표. */
const fixedHolidaysAround = (iso, withSubstitutes) => Object.fromEntries([Number(iso.slice(0, 4)) - 1, Number(iso.slice(0, 4))].flatMap((year) => FIXED_HOLIDAYS.flatMap((day) => {
  const date = `${year}-${day}`;
  const wait = { 6: 2, 0: 1 }[weekdayOf(date)];
  return [[date, 'public'], ...(withSubstitutes && wait ? [[addDays(date, wait), 'public']] : [])];
})));

/** 확정 표로 닫는 날. 표 밖의 날은 공휴일일 수도 아닐 수도 있어, 어느 쪽으로든 닫을 수 있으면 닫는 날로 본다. */
function isClosedOn(rule, iso) {
  // 예상표도 끝난 뒤의 해는 날짜가 정해진 공휴일과 그 대체공휴일만 안다(음력 명절은 모른다). 대체공휴일이 되는지 아닌지 어느 쪽으로든 닫으면 닫는 날로 보고, 나머지는 운영자 경고(holiday_unknown)로 알린다.
  if (iso > EXPECTED_THROUGH) return closedByRule(rule, iso, fixedHolidaysAround(iso, false)) || closedByRule(rule, iso, fixedHolidaysAround(iso, true));
  if (closedByRule(rule, iso, PUBLIC_HOLIDAYS)) return true;
  if (isHolidayKnown(iso)) return false;
  return closedByRule(rule, iso, EXPECTED_HOLIDAYS);
}

/**
 * 그날 이곳에 못 가는 까닭. 갈 수 있거나 모르는 곳이면 null.
 * 날짜가 없으면 없어진 곳만 거른다.
 * @param {string} name 한국어 이름
 * @param {string|null|undefined} dateISO YYYY-MM-DD
 * @returns {'gone'|'closed'|'partly'|null} partly = 이어 쓴 이름의 일부만 닫거나, 길은 열린 시장의 쉬는 날
 */
export function closedReason(name, dateISO) {
  const iso = isIsoDate(dateISO) ? dateISO : null;
  const reasons = placeEntries(name).map(({ rule }) => {
    if (rule.gone) return rule.until && iso && iso > rule.until ? null : 'gone';
    if (!iso || !isClosedOn(rule, iso)) return null;
    return rule.street ? 'partly' : 'closed';
  });
  if (!reasons.some(Boolean)) return null;
  if (!reasons.every((r) => r && r !== 'partly')) return 'partly';
  return reasons.every((r) => r === 'gone') ? 'gone' : 'closed';
}

/** 여행 날마다 그 도시에서 쉬는 곳과 없어진 곳의 이름(긴 지시문용). 날짜가 없으면 빈 목록. */
export function closedPlacesByDate(startDate, days, cities) {
  if (!isIsoDate(startDate)) return [];
  const wanted = new Set(cities);
  const places = [...new Set(BY_NAME.values())].filter((p) => wanted.has(p.city));
  return Array.from({ length: Math.max(0, Math.min(14, Number(days) || 0)) }, (_, i) => {
    const date = addDays(startDate, i);
    return { day: i + 1, date, weekday: weekdayName(date), closed: places.filter((p) => ['closed', 'gone'].includes(closedReason(p.name, date))).map((p) => p.name) };
  });
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const weekdayName = (iso) => WEEKDAYS[weekdayOf(iso)];
