/**
 * 투어가 들르는 곳의 사실표 — 입장료·쉬는 날·시각·제한의 단 한 곳 (2026-12-23, CLAUDE.md "투어 코스").
 *
 * 왜: 같은 곳의 입장료가 투어 화면·차터 견적·플래너에 따로 적혀 서로 달랐다(제3땅굴 7,700 / 4,000 / 12,200원 — 지금은 가지 않는 곳).
 *
 * - 열쇠 = 투어 일정의 한국어 이름(tours.ts stop.name.ko). 차터 견적이 쓰는 짧은 이름은 `also`.
 * - feeMaxKRW = 주말·공휴일이 더 비싼 곳의 비싼 값(원). 있으면 화면이 두 값을 다 보인다.
 * - feeKRW = 한국인·외국인 구분 없는 어른 1인 요금(원, 외국인 요금만 따로 있으면 그 값이고 limits 에 적는다). 현장에서 손님이 낸다. 온라인 청구 금액에는 들어가지 않는다.
 * - 공사로 닫는 기간은 요금으로 나타내지 않는다(0은 "무료"로 보인다). closed 와 투어 안내문에 적는다.
 * - checkedOn = 공식 안내를 직접 확인한 날. null 이면 아직 확인 못 한 곳이다(지어내지 않는다).
 * - 쉬는 날을 예약에서 막는 일은 closed-days.js 가 한다. 여기 closed 는 사람이 읽는 근거다.
 * - rule = closed·hours 를 플래너가 읽는 꼴로 옮긴 것(뜻은 place-hours.js 머리말). 글을 고치면 rule 도 함께 고친다.
 *   ruleFor = 그 규칙이 걸리는 이름(없으면 열쇠와 also). 플래너만 가는 곳의 규칙은 place-hours.js 에 있다.
 */
const C = '2026-12-23';
const unchecked = { feeKRW: 0, closed: '', hours: '', limits: '', source: '', checkedOn: null };

export const PLACE_FACTS = Object.freeze({
  '경복궁': {
    feeKRW: 3000, closed: '화요일(공휴일이면 열고, 공휴일이 끝난 첫날에 쉼)', hours: '11~2월 09:00~17:00, 마지막 입장 16:00', limits: '',
    source: '궁능유적본부 royal.khs.go.kr', checkedOn: C,
    // 3~10월 시각은 같은 공식 화면에서 2026-12-25 에 더 확인했다.
    rule: { weekly: [2], holiday: 'shift', hours: [{ months: [11, 12, 1, 2], open: '09:00', last: '16:00', close: '17:00' }, { months: [6, 7, 8], open: '09:00', last: '17:30' }, { open: '09:00', last: '17:00' }] },
  },
  'N서울타워 (남산)': {
    also: ['N서울타워'], feeKRW: 29000, closed: '2027년 1~3월 광장·5층·유료 전망대 공사 휴장. 1~4층 식당과 카페 영업. 4월 재개일 미정. 케이블카 이용은 당일 운행 여부에, 외관 관람은 현장 접근 가능 여부에 따름.', hours: '평일 10:00~22:30, 주말 10:00~23:00', limits: '',
    source: '한국관광공사 VisitKorea, YTN 2026-12-03 알림, 휴장 안내 YTN 2026-12-22(2026-12-31 확인)', checkedOn: C,
    ruleFor: ['N서울타워', 'N서울타워 전망대', '남산서울타워', '남산타워', '남산 N서울타워', '남산 서울타워'],
    rule: { partOnly: true, periods: [['2027-01-01', '2027-03-31']], hours: [{ weekdays: [0, 6], open: '10:00', last: '22:30', close: '23:00' }, { open: '10:00', last: '22:00', close: '22:30' }] },
  },
  '만천하스카이워크': {
    feeKRW: 4000, closed: '화요일(공휴일이면 엶)', hours: '겨울 09:00~17:00, 매표 16:00까지', limits: '당일 현장 발권만', source: '단양관광공사 dytc.or.kr', checkedOn: C,
    rule: { weekly: [2], holiday: 'open', hours: [{ open: '09:00', last: '16:00', close: '17:00' }] },
  },
  '고수동굴': { feeKRW: 11000, closed: '없음', hours: '09:00부터, 마지막 입장 17:00', limits: '', source: '한국관광공사 2026-07', checkedOn: C },
  '단양강 잔도': { feeKRW: 0, closed: '없음', hours: '', limits: '', source: '한국관광공사', checkedOn: C },
  '전등사': { feeKRW: 0, closed: '없음', hours: '09:00~17:30', limits: '2023-05-04부터 무료, 주차료 별도', source: '강화군 요금표 ganghwa.go.kr', checkedOn: C },
  '광성보': { feeKRW: 1500, closed: '없음', hours: '09:00~18:00, 마지막 입장 17:00', limits: '', source: '강화군 요금표(2024-01-01부터) ganghwa.go.kr', checkedOn: C },
  '임진각 평화공원': { also: ['임진각'], feeKRW: 0, closed: '없음', hours: '', limits: '주차 2,000원', source: '한국관광공사', checkedOn: C },
  '임진각 평화곤돌라': {
    also: ['임진각_평화곤돌라'], feeKRW: 12000, closed: '분기 점검(3·6·9·12월 첫 월요일), 국가안전점검 2027-01-18~20 (closed-days.js)', hours: '09:00~18:00, 매표 17:30까지',
    limits: '일반 캐빈 왕복. 어린이 10,000, 크리스탈 캐빈 15,000/13,000. 보안서약서와 신분증(외국인은 여권)이 필요하고 강한 바람에는 멈춤', source: '파주임진각평화곤돌라 dmzgondola.com', checkedOn: C,
    ruleFor: ['임진각 평화곤돌라', '파주임진각평화곤돌라', '평화곤돌라', 'DMZ 평화곤돌라'],
    rule: { nth: [{ weekday: 1, n: [1], months: [3, 6, 9, 12] }], periods: [['2027-01-18', '2027-01-20']], hours: [{ open: '09:00', last: '17:30', close: '18:00' }] },
  },
  '오두산 통일전망대': {
    also: ['오두산통일전망대'], feeKRW: 0, closed: '월요일(월요일이 공휴일이면 다음 날). 1월 1일·설·추석은 확인 못 함', hours: '11~2월 09:00~16:30, 3~10월 09:00~17:00',
    limits: '2024-01-01부터 무료. 위 주차장이 좁아 주말이나 붐비는 날은 차가 못 올라갈 수 있음', source: '국립평화통일민주교육원, 한국관광공사 VisitKorea', checkedOn: C,
    // 월요일이 공휴일이면 다음 날 쉼·늦게 여는 시각은 경기관광공사 ggtour.or.kr 안내(2026-12-25). 두 안내의 시각이 달라 좁은 쪽을 쓴다.
    rule: { weekly: [1], holiday: 'shift', hours: [{ months: [11, 12, 1, 2], open: '10:00', last: '16:00', close: '16:30' }, { open: '09:30', last: '16:30', close: '17:00' }] },
  },
  '점심 — 통일동산': unchecked,
  '마장호수 출렁다리': {
    also: ['마장호수'], feeKRW: 0, closed: '없음', hours: '11~2월 09:00~17:00, 3~4월 09:00~18:00, 5~10월 09:00~20:00',
    limits: '길이 220m. 5~10월 닫는 시각은 안내마다 다름(파주시 20시, 경기관광공사 18시). 바람이 세거나 얼면 다리를 닫을 수 있음. 둑 공사로 호수를 한 바퀴 돌 수 없음. 주차 소형 2,000원', source: '파주시 tour.paju.go.kr, 경기관광공사 ggtour.or.kr', checkedOn: '2026-12-28',
  },
  '파주 프리미엄 아울렛': { feeKRW: 0, closed: '설날과 추석 당일', hours: '겨울 월~목 10:30~20:30, 금~일·공휴일 10:30~21:00, 식당 11:00부터', limits: '', source: '신세계사이먼 premiumoutlets.co.kr, 한국관광공사', checkedOn: C },
  '남이섬': { feeKRW: 19000, closed: '없음', hours: '첫 배 08:00, 마지막 배 21:00', limits: '왕복 배 포함', source: '남이섬 namisum.com', checkedOn: C },
  '아침고요수목원': { also: ['아침고요수목원 별빛정원'], feeKRW: 11000, closed: '없음', hours: '08:30~19:00, 오색별빛정원전 기간 10:00~21:00(토요일 23:00)', limits: '마지막 입장은 닫기 1시간 전', source: '아침고요수목원 morningcalm.co.kr', checkedOn: C },
  '쁘띠프랑스': {
    feeKRW: 12000, closed: '없음', hours: '09:00~18:00', limits: '',
    // 한국관광공사 두 쪽이 서로 다르다(12,000 / 16,000). 전화로 확인하기 전까지 checkedOn 을 비워 둔다.
    source: '한국관광공사 이탈리아마을 안내, 경기도 2025-04-10', checkedOn: null,
  },
  '불국사': { feeKRW: 0, closed: '없음', hours: '09:00부터, 겨울 마지막 입장 17:00', limits: '2023-05-04부터 무료, 주차료 별도', source: '불국사 bulguksa.or.kr', checkedOn: C },
  '석굴암': { feeKRW: 0, closed: '없음(비·눈 특보 때 제한)', hours: '불국사와 같음', limits: '2023-05-04부터 무료, 주차료 별도', source: '석굴암 seokguram.org', checkedOn: C },
  '대릉원·천마총': { feeKRW: 3000, closed: '없음', hours: '09:00~22:00, 마지막 입장 21:30', limits: '대릉원은 무료, 천마총만 3,000원', source: '경주시 gyeongju.go.kr', checkedOn: C },
  // 천마총 안에 들어갈지는 손님이 고른다. 대릉원과 첨성대는 무료라서 0(무료)으로 보이고, 천마총 3,000원은 투어 화면 도움말이 말한다.
  '대릉원·첨성대': { feeKRW: 0, closed: '없음', hours: '09:00~22:00, 마지막 입장 21:30', limits: '천마총 안만 3,000원', source: '경주시 gyeongju.go.kr', checkedOn: C },
  '동궁과 월지 (안압지)': { also: ['동궁과 월지'], feeKRW: 3000, closed: '없음', hours: '09:00~22:00, 마지막 입장 21:30', limits: '', source: '경주시 gyeongju.go.kr', checkedOn: C },
  // 올인원 패스가 들르는 곳.
  '경기전': { feeKRW: 3000, closed: '1월 1일', hours: '11~2월 09:00~18:00, 문 닫기 1시간 전까지 입장', limits: '정전 구역은 2026-03-26부터 2027년까지 공사로 닫음(끝나는 날 추후 안내)', source: '전주시 어진박물관 jeonju.go.kr/eojinmuseum', checkedOn: C, rule: { yearly: ['01-01'], hours: [{ open: '09:00', last: '17:00', close: '18:00' }] } },
  '전동성당': { feeKRW: 0, closed: '없음(미사 때는 안을 볼 수 없음)', hours: '09:00~17:00', limits: '미사 화~금 11:00, 토 16:00·18:00, 일 여러 번', source: '전주한옥마을 hanok.jeonju.go.kr', checkedOn: C },
  '전주한옥마을': { feeKRW: 0, closed: '없음', hours: '', limits: '', source: '전주한옥마을 hanok.jeonju.go.kr', checkedOn: C },
  '첨성대': { feeKRW: 0, closed: '없음', hours: '겨울 21:00까지, 여름 22:00까지', limits: '', source: '경주시 gyeongju.go.kr', checkedOn: C },
  '해동용궁사': { feeKRW: 0, closed: '없음', hours: '04:30~19:20, 입장 18:50까지', limits: '', source: '한국관광공사, 부산관광공사 visitbusan.net', checkedOn: C },
  '국제시장': { feeKRW: 0, closed: '일요일', hours: '09:00~20:00', limits: '', source: '한국관광공사, 부산관광공사 visitbusan.net', checkedOn: C, rule: { weekly: [0] } },
  '서울숲': { feeKRW: 0, closed: '없음', hours: '', limits: '', source: '서울의 공원 parks.seoul.go.kr', checkedOn: C },
  '용두산공원·부산타워': { feeKRW: 12000, closed: '없음', hours: '10:00~22:00, 매표 21:30까지', limits: '공원은 무료, 타워만 12,000원', source: '부산관광공사 visitbusan.net', checkedOn: C, ruleFor: ['부산타워', '부산 다이아몬드타워'], rule: { hours: [{ open: '10:00', last: '21:30', close: '22:00' }] } },
  '감천문화마을': { feeKRW: 0, closed: '없음', hours: '겨울 09:00~17:00 방문 권장', limits: '주민이 사는 마을이라 조용히', source: '부산관광공사 visitbusan.net', checkedOn: C },
  '자갈치시장 + 점심': { feeKRW: 0, closed: '첫째, 셋째, 다섯째 화요일', hours: '05:00~22:00', limits: '', source: '한국관광공사 2026-12-18, 부산관광공사', checkedOn: C, ruleFor: ['자갈치시장'], rule: { nth: [{ weekday: 2, n: [1, 3, 5] }] } },
  '반포한강공원과 잠수교': {
    feeKRW: 0, closed: '없음. 잠수교는 2027년 5~8월 중 포장공사 동안과 강물이 불 때 막힘', hours: '분수 3월 15일~10월(2026년 공식 기간, 2027년은 아직 발표 전) 저녁 19:30~21:00(6~9월은 21:30까지) 30분마다 시작, 한 번에 20분',
    limits: '분수는 비·센 바람·흐린 강물에 쉼. 새해 기간은 3월 전에 다시 확인. 세빛섬 카페는 11~3월 21:00에 닫고 12~2월 월요일에 쉼', source: '서울시 미래한강본부 2026-09-14, 세빛섬 공식 사이트', checkedOn: C,
    // 규칙은 분수에만 건다(공원은 늘 열려 있다). 3월은 해마다 시작 날이 달라, 공식 화면(hangang.seoul.go.kr)의 "4월~10월"만 여는 달로 본다.
    ruleFor: ['반포대교 달빛무지개분수', '반포대교 무지개분수', '한강 반포대교 무지개분수', '달빛무지개분수'],
    rule: { openMonths: [4, 5, 6, 7, 8, 9, 10], hours: [{ open: '19:30', last: '21:00' }] },
  },
  // ── 2026-12-23 새 코스 4개가 들르는 곳
  '설악산 국립공원 (소공원)': {
    feeKRW: 0, closed: '없음. 큰눈·산불 조심 기간에도 낮은 길은 열림', hours: '', limits: '케이블카는 따로 어른 16,000, 어린이 12,000(왕복, 당일 현장 발권만, 강풍과 점검 때 멈춤)',
    source: '국립공원공단 예약통합 res.knps.or.kr, 설악케이블카 sorakcablecar.co.kr', checkedOn: '2026-12-24',
  },
  '속초관광수산시장': { feeKRW: 0, closed: '가게마다 다름', hours: '가게마다 다름', limits: '', source: '한국관광공사 VisitKorea', checkedOn: C },
  // 양양군 관광 화면에는 옛 4,000원이 남아 있고, 절의 공식 안내는 못 봤다. 절에 확인하기 전까지 checkedOn 을 비워 둔다.
  '낙산사': { feeKRW: 0, closed: '없음', hours: '겨울 06:00~17:00', limits: '2023-05-04부터 무료, 주차료 별도', source: '조계종·문화재청 발표(2023-05-04 감면 사찰 65곳, 뉴시스 보도에 낙산사 있음)', checkedOn: null },
  '황리단길': { feeKRW: 0, closed: '가게마다 다름', hours: '가게마다 다름', limits: '', source: '한국관광공사 VisitKorea', checkedOn: C },
  '월정교·교촌마을': { feeKRW: 0, closed: '없음', hours: '월정교 09:00~22:00', limits: '', source: '경주시 gyeongju.go.kr', checkedOn: C },
  '한국민속촌': {
    feeKRW: 22000, closed: '정해진 휴무 안내 없음', hours: '10:00부터, 닫는 시각은 날짜마다 다름', limits: '외국인 할인 요금(여권이나 외국인등록증 필요, 요금 화면에 "외국인 : 2026년까지"). 2027년 요금은 아직 안내 없음. 정가 주중 37,000, 주말 39,000. 재입장 불가',
    source: '한국민속촌 koreanfolk.co.kr', checkedOn: C,
  },
  '화성행궁·수원화성': { feeKRW: 2000, closed: '없음', hours: '행궁 09:00~18:00, 마지막 입장 17:00', limits: '한복을 입으면 무료, 성벽 길은 무료', source: '수원시 suwon.go.kr', checkedOn: '2026-12-24' },
  '스타필드 수원 별마당도서관': { feeKRW: 0, closed: '없음', hours: '10:00~22:00', limits: '', source: '스타필드 starfield.co.kr', checkedOn: C },
  '비발디파크 스노위랜드': {
    feeKRW: 43000, feeMaxKRW: 48000, closed: '없음. 2026-11-27~2027-03-01 운영(날씨에 따라 바뀜), 우리는 2027-02-14까지만 판다(가격표 last_date)', hours: '09:00~18:00, 금·토·공휴일 전날은 20:00까지(2027-02-13까지)',
    limits: '주중 43,000, 주말·공휴일 48,000. 24개월 이상 키 110cm 미만은 20,000/23,000', source: '소노호텔앤리조트 sonohotelsresorts.com', checkedOn: '2026-12-24',
  },
  // ── 문이 없는 거리·공원·해변. 입장료는 없지만 공식 안내를 아직 확인하지 못했다.
  '북촌한옥마을': unchecked,
  '인사동·익선동 점심': unchecked,
  '명동 쇼핑': unchecked,
  '광장시장': unchecked,
  '한강공원 (반포)': unchecked,
  '명동역 3번출구 작은 공원 (집합)': unchecked,
  '이태원에서 한국식 고기구이 저녁': unchecked,
  '이태원부군당역사공원 야경': unchecked, // 용산구소식 2025-07 이 야경 자리로 소개. 여닫는 시각은 공식 안내에서 못 찾았다
  '명동 드랍오프': unchecked,
  '도담삼봉': unchecked,
  '동막해변': unchecked,
  '춘천 닭갈비 골목': unchecked,
  '광안리 해변': unchecked,
  '해운대': unchecked,
});

const BY_NAME = new Map(Object.entries(PLACE_FACTS).flatMap(([name, fact]) => [name, ...(fact.also || [])].map((key) => [key, fact])));

/**
 * 이 표에 있는 곳의 어른 1인 입장료(원). 표에 없으면 null.
 * @param {string} name
 * @returns {number|null}
 */
export function placeFeeKrw(name) {
  const fact = BY_NAME.get(name);
  return fact ? fact.feeKRW : null;
}

/**
 * 주말·공휴일이 더 비싼 곳의 비싼 값(원). 그런 곳이 아니면 undefined.
 * @param {string} name
 * @returns {number|undefined}
 */
export function placeFeeMaxKrw(name) {
  return BY_NAME.get(name)?.feeMaxKRW;
}
