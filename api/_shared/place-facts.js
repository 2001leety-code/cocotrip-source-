/**
 * 투어가 들르는 곳의 사실표 — 입장료·쉬는 날·시각·제한의 단 한 곳 (2026-12-23, CLAUDE.md "투어 코스").
 *
 * 왜: 같은 곳의 입장료가 투어 화면·차터 견적·플래너에 따로 적혀 서로 달랐다(제3땅굴 7,700 / 4,000 / 12,200원).
 *
 * - 열쇠 = 투어 일정의 한국어 이름(tours.ts stop.name.ko). 차터 견적이 쓰는 짧은 이름은 `also`.
 * - feeKRW = 한국인·외국인 구분 없는 어른 1인 요금(원). 현장에서 손님이 낸다. 온라인 청구 금액에는 들어가지 않는다.
 * - shut = [첫날, 끝날] 공사처럼 길게 닫는 기간. 이 동안은 요금을 0으로 돌려주고, 끝나면 저절로 돌아온다.
 * - checkedOn = 공식 안내를 직접 확인한 날. null 이면 아직 확인 못 한 곳이다(지어내지 않는다).
 * - 쉬는 날을 예약에서 막는 일은 closed-days.js 가 한다. 여기 closed 는 사람이 읽는 근거다.
 */
const C = '2026-12-23';
const unchecked = { feeKRW: 0, closed: '', hours: '', limits: '', source: '', checkedOn: null };

export const PLACE_FACTS = Object.freeze({
  '경복궁': {
    feeKRW: 3000, closed: '화요일(공휴일이면 열고 다음 평일에 쉼)', hours: '11~2월 09:00~17:00, 마지막 입장 16:00', limits: '',
    source: '궁능유적본부 royal.khs.go.kr', checkedOn: C,
  },
  'N서울타워 (남산)': {
    also: ['N서울타워'], feeKRW: 29000, shut: ['2027-01-01', '2027-03-31'], closed: '2027년 1~3월 전망대 공사로 휴관(아래 플라자는 영업)', hours: '평일 10:00~22:30, 주말 10:00~23:00', limits: '',
    source: '한국관광공사 VisitKorea, YTN 2026-12-03 알림', checkedOn: C,
  },
  '만천하스카이워크': {
    feeKRW: 4000, closed: '화요일(공휴일이면 엶)', hours: '겨울 09:00~17:00, 매표 16:00까지', limits: '당일 현장 발권만', source: '단양관광공사 dytc.or.kr', checkedOn: C,
  },
  '고수동굴': { feeKRW: 11000, closed: '없음', hours: '09:00부터, 마지막 입장 17:00', limits: '', source: '한국관광공사 2026-07', checkedOn: C },
  '단양강 잔도': { feeKRW: 0, closed: '없음', hours: '', limits: '', source: '한국관광공사', checkedOn: C },
  '전등사': { feeKRW: 0, closed: '없음', hours: '09:00~17:30', limits: '2023-05-04부터 무료, 주차료 별도', source: '강화군 요금표 ganghwa.go.kr', checkedOn: C },
  '광성보': { feeKRW: 1500, closed: '없음', hours: '09:00~18:00, 마지막 입장 17:00', limits: '', source: '강화군 요금표(2024-01-01부터) ganghwa.go.kr', checkedOn: C },
  '제3땅굴': {
    feeKRW: 12000, closed: '월요일, 평일 공휴일, 설과 추석 (closed-days.js)', hours: '매표 09:00~14:30, 일찍 끝날 수 있음',
    limits: '여권 원본이 꼭 필요하고 사진이나 사본은 안 됨. DMZ 평화관광 순환버스로만 들어감',
    // 12,000 = 2027-01-01 부터 걸어서 보는 개인 요금(순환버스 포함). 2026-12-31 까지는 9,200. 모노레일 새 요금은 확인 못 함.
    source: '파주시 DMZ 평화관광, 파주시 2026-12-14 요금 발표(언론 보도)', checkedOn: C,
  },
  '도라산 전망대': { also: ['도라전망대'], feeKRW: 0, closed: '제3땅굴과 같음', hours: '', limits: 'DMZ 평화관광 요금에 포함', source: '한국관광공사', checkedOn: C },
  '남이섬': { feeKRW: 19000, closed: '없음', hours: '첫 배 08:00, 마지막 배 21:00', limits: '왕복 배 포함', source: '남이섬 namisum.com', checkedOn: C },
  '쁘띠프랑스': {
    feeKRW: 12000, closed: '없음', hours: '09:00~18:00', limits: '',
    // 한국관광공사 두 쪽이 서로 다르다(12,000 / 16,000). 전화로 확인하기 전까지 checkedOn 을 비워 둔다.
    source: '한국관광공사 이탈리아마을 안내, 경기도 2025-04-10', checkedOn: null,
  },
  '불국사': { feeKRW: 0, closed: '없음', hours: '09:00부터, 겨울 마지막 입장 17:00', limits: '2023-05-04부터 무료, 주차료 별도', source: '불국사 bulguksa.or.kr', checkedOn: C },
  '석굴암': { feeKRW: 0, closed: '없음(비·눈 특보 때 제한)', hours: '불국사와 같음', limits: '2023-05-04부터 무료, 주차료 별도', source: '석굴암 seokguram.org', checkedOn: C },
  '대릉원·천마총': { feeKRW: 3000, closed: '없음', hours: '09:00~22:00, 마지막 입장 21:30', limits: '대릉원은 무료, 천마총만 3,000원', source: '경주시 gyeongju.go.kr', checkedOn: C },
  '동궁과 월지 (안압지)': { feeKRW: 3000, closed: '없음', hours: '09:00~22:00, 마지막 입장 21:30', limits: '', source: '경주시 gyeongju.go.kr', checkedOn: C },
  '용두산공원·부산타워': { feeKRW: 12000, closed: '없음', hours: '10:00~22:00, 매표 21:30까지', limits: '공원은 무료, 타워만 12,000원', source: '부산관광공사 visitbusan.net', checkedOn: C },
  '감천문화마을': { feeKRW: 0, closed: '없음', hours: '겨울 09:00~17:00 방문 권장', limits: '주민이 사는 마을이라 조용히', source: '부산관광공사 visitbusan.net', checkedOn: C },
  '자갈치시장 + 점심': { feeKRW: 0, closed: '첫째, 셋째, 다섯째 화요일', hours: '05:00~22:00', limits: '', source: '한국관광공사 2026-12-18, 부산관광공사', checkedOn: C },
  // ── 문이 없는 거리·공원·해변. 입장료는 없지만 공식 안내를 아직 확인하지 못했다.
  '북촌한옥마을': unchecked,
  '인사동·익선동 점심': unchecked,
  '명동 쇼핑': unchecked,
  '광장시장': unchecked,
  '한강공원 (반포)': unchecked,
  '명동역 3번출구 작은 공원 (집합)': unchecked,
  '북악스카이웨이': unchecked,
  '반포대교 달빛무지개분수': unchecked,
  '해방촌': unchecked,
  '명동 드랍오프': unchecked,
  '도담삼봉': unchecked,
  '동막해변': unchecked,
  '임진각 평화공원': unchecked,
  '도라산역': unchecked,
  '통일촌 점심': unchecked,
  '춘천 닭갈비 골목': unchecked,
  '광안리 해변': unchecked,
  '해운대': unchecked,
});

const BY_NAME = new Map(Object.entries(PLACE_FACTS).flatMap(([name, fact]) => [name, ...(fact.also || [])].map((key) => [key, fact])));

/**
 * 이 표에 있는 곳의 어른 1인 입장료(원). 표에 없으면 null.
 * @param {string} name
 * @param {string} [today] YYYY-MM-DD (한국 날짜)
 * @returns {number|null}
 */
export function placeFeeKrw(name, today = new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10)) {
  const fact = BY_NAME.get(name);
  if (!fact) return null;
  return fact.shut && today >= fact.shut[0] && today <= fact.shut[1] ? 0 : fact.feeKRW;
}

/** 차터 견적처럼 이름으로 찾는 화면용 — { 이름: 입장료 }. */
export function placeFees() {
  return Object.fromEntries([...BY_NAME.keys()].map((name) => [name, placeFeeKrw(name)]));
}
